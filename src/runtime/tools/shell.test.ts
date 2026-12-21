import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { host } from "../host.ts";
import { createTools } from "./index.ts";

function command(root: string, command: string, seconds = 10) {
  const tools = createTools({ root, host, assignments: ["shell"] });
  return tools.execute({ id: "shell-test", name: "shell", input: { command, seconds } }, new AbortController().signal);
}

test.skipIf(process.platform === "win32")("shell output retains meaningful prefixes, blank lines and whitespace-only output", async () => {
  const root = mkdtempSync(join(tmpdir(), "iris-prefix-"));
  try {
    for (const contents of ["    return value\n", "\tmake test\n", "\n\n   42\n", " \t", "\n", "\ufefftext\n"]) {
      writeFileSync(join(root, "snippet"), contents);
      expect(await command(root, "cat snippet")).toMatchObject({ isError: false, output: contents });
    }
    expect(await command(root, ":")).toMatchObject({ isError: false, output: "(no output)" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("shell keeps the first status column of a real Git worktree", async () => {
  const root = mkdtempSync(join(tmpdir(), "iris-status-"));
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git("init", "-q", "--template=");
    writeFileSync(join(root, "example.py"), "pass\n");
    git("add", "--intent-to-add", "example.py");
    const status = git("status", "--porcelain=v1");
    expect(status).toStartWith(" A ");
    expect(await command(root, "git status --porcelain=v1")).toMatchObject({ isError: false, output: status });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test.skipIf(process.platform === "win32")("shell diagnostics preserve command output and have no leading separator when empty", async () => {
  const root = mkdtempSync(join(tmpdir(), "iris-stderr-"));
  try {
    const failed = await command(root, "printf '  line 14' >&2\nexit 7");
    expect(failed).toMatchObject({ isError: true, output: "  line 14\n[exit code 7]" });
    expect(await command(root, "exit 3")).toMatchObject({ isError: true, output: "[exit code 3]" });
    const timed = await command(root, "printf '  before timeout'\nsleep 8", 1);
    expect(timed).toMatchObject({ isError: true, output: "  before timeout\n[stopped after 1 seconds]" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
