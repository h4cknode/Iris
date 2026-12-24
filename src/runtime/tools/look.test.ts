import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { host } from "../host.ts";
import type { ToolResult } from "../types.ts";
import { createTools } from "./index.ts";

const root = mkdtempSync(join(tmpdir(), "iris-look-"));
// As its header says, 40 pixels by 40.
const png = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(8),
  Buffer.from([0, 0, 0, 40, 0, 0, 0, 40]), Buffer.alloc(24, 7)]);
writeFileSync(join(root, "shot.png"), png);
writeFileSync(join(root, "notes.png"), "not a picture");
const signal = new AbortController().signal;
const call = (path: string) => ({ id: "c1", name: "look", input: { path } });

test("an agent whose model sees looks at a picture, and the result names a copy that stays", async () => {
  const tools = createTools({ root, host, sees: true });
  expect(tools.specs().map((spec) => spec.name)).toContain("look");
  const result = await tools.execute(call("shot.png"), signal) as ToolResult;
  expect(result.isError).toBe(false);
  expect(result.pictures).toHaveLength(1);
  const [seen] = result.pictures!;
  expect(seen!.type).toBe("image/png");
  // The file looked at may change: what was seen is kept apart, under a name of its content.
  writeFileSync(join(root, "shot.png"), "changed");
  expect(readFileSync(seen!.path)).toEqual(png);
  const wrong = await tools.execute(call("notes.png"), signal) as ToolResult;
  expect(wrong).toMatchObject({ isError: true });
  expect(wrong.pictures).toBeUndefined();
  const elsewhere = join(mkdtempSync(join(tmpdir(), "iris-else-")), "shot.png");
  writeFileSync(elsewhere, png);
  const outside = await tools.execute(call(elsewhere), signal) as ToolResult;
  expect(outside.output).toContain("outside the workspace");
});

test("an agent whose model does not see has nothing to look with", () => {
  expect(createTools({ root, host }).specs().map((spec) => spec.name)).not.toContain("look");
});

// The first bytes of a picture of each kind, as large as asked.
const large: Record<string, (width: number, height: number) => Buffer> = {
  png(width, height) {
    const bytes = Buffer.alloc(40);
    bytes.write("\x89PNG\r\n\x1a\n", "latin1");
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
  },
  gif(width, height) {
    const bytes = Buffer.alloc(40);
    bytes.write("GIF89a", "latin1");
    bytes.writeUInt16LE(width, 6);
    bytes.writeUInt16LE(height, 8);
    return bytes;
  },
  jpg(width, height) {
    // A comment of ten bytes and a table stand before the segment that says the size.
    const bytes = Buffer.alloc(60);
    bytes.set([0xff, 0xd8, 0xff, 0xfe, 0, 10], 0);
    bytes.set([0xff, 0xc4, 0, 6], 14);
    bytes.set([0xff, 0xff, 0xc2, 0, 17, 8], 22);
    bytes.writeUInt16BE(height, 28);
    bytes.writeUInt16BE(width, 30);
    return bytes;
  },
  webp(width, height) {
    const bytes = Buffer.alloc(40);
    bytes.write("RIFF....WEBPVP8X", "latin1");
    bytes.writeUIntLE(width - 1, 24, 3);
    bytes.writeUIntLE(height - 1, 27, 3);
    return bytes;
  },
};

test("a picture larger than services take is refused with its size, before anyone is shown it", async () => {
  const tools = createTools({ root, host, sees: true });
  for (const [ends, made] of Object.entries(large)) {
    writeFileSync(join(root, `fine.${ends}`), made(1200, 3000));
    writeFileSync(join(root, `large.${ends}`), made(1200, 9000));
    const fine = await tools.execute(call(`fine.${ends}`), signal) as ToolResult;
    expect([ends, fine.isError]).toEqual([ends, false]);
    const refused = await tools.execute(call(`large.${ends}`), signal) as ToolResult;
    expect(refused).toMatchObject({ isError: true, output: expect.stringContaining("1200 by 9000 pixels") });
  }
});
