import { expect, test } from "bun:test";
import { gistOf, tookOf } from "./tool_activity.ts";

test("how long a call took is said as a person reads it, and not at all without a result", () => {
  const from = "2026-12-16T10:00:00.000Z";
  expect(tookOf(from, "2026-12-16T10:00:00.080Z")).toBe("80ms");
  expect(tookOf(from, "2026-12-16T10:00:01.240Z")).toBe("1.2s");
  expect(tookOf(from, "2026-12-16T10:03:10.000Z")).toBe("3m");
  expect(tookOf(from)).toBe("");
  expect(tookOf(from, "2026-12-16T09:59:59.000Z")).toBe("");
  expect(tookOf(from, "not a date")).toBe("");
});

test("the gist of a result is its first line that says something, without terminal controls", () => {
  expect(gistOf("\n   \n  \x1b[32mok\x1b[0m: 3 files  \nmore")).toBe("ok: 3 files");
  expect(gistOf("")).toBe("");
  expect(gistOf(undefined)).toBe("");
});
