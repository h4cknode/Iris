import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collect, OUTPUTS } from "./output.ts";
import { preview } from "./result-preview.ts";

test("a second preview still points to the complete shell log", () => {
  const root = mkdtempSync(join(tmpdir(), "iris-log-"));
  try {
    const log = collect(root);
    const lines = "line\n".repeat(7_000);
    log.add("begin\n" + lines);
    log.add("end");
    const output = log.text();
    expect(output).toEndWith("end");
    expect(output).toContain("characters are left out");
    const result = { callId: "command", isError: false, output };
    for (const limit of [2000, 3000, 4000]) {
      const shown = preview(result, 5, limit).output;
      expect(shown).toContain("begin");
      expect(shown).toEndWith("end");
      const file = shown.match(/\[Full output: ([^\]]+)\]/)?.[1];
      expect(file).toBeDefined();
      expect(readFileSync(join(root, file!), "utf8")).toBe("begin\n" + lines + "end");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("short results are unchanged and unavailable logs are never promised", () => {
  const root = mkdtempSync(join(tmpdir(), "iris-log-"));
  try {
    const short = collect(root);
    short.add("FAIL: expected\n");
    expect(short.text()).toBe("FAIL: expected\n");
    writeFileSync(join(root, OUTPUTS), "not a directory");
    const long = collect(root);
    long.add("x".repeat(40_000));
    const output = long.text();
    expect(output).toStartWith("[The whole output could not be kept:");
    expect(output).not.toContain("[Full output:");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
