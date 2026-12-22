import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { host } from "../host.ts";
import type { ToolResult } from "../types.ts";
import { createTools } from "./index.ts";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "iris-files-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

async function use(name: string, input: object, fullAccess = false): Promise<ToolResult> {
  const tools = createTools({ root, host, fullAccess });
  return await tools.execute({ id: "1", name, input }, new AbortController().signal) as ToolResult;
}
const change = async (old: string, text: string) => {
  const { output, isError } = await use("edit", { path: "a.txt", old, new: text });
  return { output, isError, text: readFileSync(join(root, "a.txt"), "utf8") };
};

test("a read shows as many lines as fit, and says where to go on when they do not", async () => {
  const lines = (many: number) => Array.from({ length: many }, (_, at) => `line ${at + 1}`).join("\n");
  put("a.txt", lines(1200));
  expect((await use("read", { path: "a.txt" })).output).toEndWith("1200\tline 1200");
  put("a.txt", lines(9000));
  const { output } = await use("read", { path: "a.txt" });
  const offset = Number(/use offset (\d+)/.exec(output)?.[1]);
  const next = await use("read", { path: "a.txt", offset, limit: 1 });
  expect(next.output).toStartWith(`${offset}\tline ${offset}\n`);
});

test("a search passes over what nobody wrote, unless it is asked to look there", async () => {
  for (const path of ["src/a.txt", "node_modules/b/b.txt", ".git/c.txt"]) put(path, "needle");
  for (const full of [false, true]) {
    expect((await use("search", { pattern: "needle" }, full)).output).toBe("src/a.txt:1: needle");
    const named = await use("search", { pattern: "needle", path: "node_modules/b" }, full);
    expect(named.output).toBe("node_modules/b/b.txt:1: needle");
  }
});

test("an edit replaces the one passage it names, whatever is in the new text", async () => {
  put("a.txt", "one (1)\ntwo\nthree\n");
  const { output, text } = await change("one (1)\ntwo", "$& and $1");
  expect(output).toBe("Edited a.txt.");
  expect(text).toBe("$& and $1\nthree\n");
});

test("spaces at line ends and Windows line ends do not stand in the way of an edit", async () => {
  put("a.txt", "one  \ntwo\t\nthree\n");
  const spaced = await change("one\ntwo\nthree", "1\n2\n3");
  expect(spaced.text).toBe("1\n2\n3\n");
  expect(spaced.output).toContain("ended in spaces");
  put("a.txt", "one\r\ntwo\r\nthree\r\n");
  const windows = await change("one\ntwo", "1\n2");
  expect(windows.text).toBe("1\r\n2\r\nthree\r\n");
  expect(windows.output).toBe("Edited a.txt.");
});

test("an edit that names no passage changes nothing, and is shown the nearest as it is", async () => {
  const text = "def one():\n    return 1\n\ndef two():\n    say(“hi”)\n    return 2\n";
  put("a.txt", text);
  const near = "Lines 4-6 come nearest, and are exactly:\ndef two():\n    say(“hi”)\n    return 2";
  for (const old of [
    "def two():\n  say(“hi”)\n  return 2",
    'def two():\n    say("hi")\n    return 2',
    "4\tdef two():\n5\t    say(“hi”)\n6\t    return 2",
  ]) {
    expect(await change(old, "x")).toEqual({ isError: true, text, output: expect.stringContaining(near) });
  }
  expect(await change("def three():\n    pass", "x")).toMatchObject({ isError: true, text,
    output: "The text to replace is not in the file. Read it again: it must match exactly." });
});

test("an edit that names several passages says where they are", async () => {
  put("a.txt", "same\nother\nsame\n");
  expect((await change("same", "x")).output).toContain("appears 2 times, at lines 1, 3.");
});
