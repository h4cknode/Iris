import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { host } from "../host.ts";
import type { ToolResult } from "../types.ts";
import { createTools } from "./index.ts";

const root = mkdtempSync(join(tmpdir(), "iris-look-"));
const png = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(40, 7)]);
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
