import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conventionsFile, instructionText, workspaceText } from "./instructions.ts";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "iris-conventions-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (name: string, text: string) => writeFileSync(join(root, name), text);
const told = () => instructionText(join(root, "rules.md"), root);

test("a project that keeps its conventions in CLAUDE.md alone has them told, under that name", () => {
  expect(told()).toBe("");
  expect(conventionsFile(root)).toBe(join(root, "AGENTS.md"));
  put("CLAUDE.md", "Use tabs.\n");
  expect(told()).toBe("Project conventions (workspace CLAUDE.md):\nUse tabs.");
  put("AGENTS.md", "Use spaces.\n");
  expect(told()).toBe("Project conventions (workspace AGENTS.md):\nUse spaces.");
});

test("where one of the two names is a link to the other, the file itself is read", () => {
  put("CLAUDE.md", "Use tabs.\n");
  symlinkSync("CLAUDE.md", join(root, "AGENTS.md"));
  expect(conventionsFile(root)).toBe(join(root, "CLAUDE.md"));
  expect(told()).toBe("Project conventions (workspace CLAUDE.md):\nUse tabs.");
});

test("a link that leads elsewhere is never followed, and is said", () => {
  put("elsewhere", "secret");
  symlinkSync("elsewhere", join(root, "CLAUDE.md"));
  expect(told()).toBe("Project conventions (workspace CLAUDE.md):\n(Skipped a symbolic link.)");
  expect(() => workspaceText(root, true)).toThrow("Skipped a symbolic link.");
});
