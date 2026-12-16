import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchOf, headFile, headOf } from "./branch.ts";

const root = mkdtempSync(join(tmpdir(), "iris-branch-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a HEAD names its branch, or the short hash of a commit checked out by itself", () => {
  expect(headOf("ref: refs/heads/main\n")).toBe("main");
  expect(headOf("ref: refs/heads/feature/pins\n")).toBe("feature/pins");
  expect(headOf("0123456789abcdef0123456789abcdef01234567\n")).toBe("0123456");
  expect(headOf("not a head")).toBeNull();
});

test("the branch is found from a folder inside the repository", () => {
  const repo = join(root, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(join(repo, "a", "b"), { recursive: true });
  writeFileSync(join(repo, ".git", "HEAD"), "ref: refs/heads/develop\n");
  expect(branchOf(join(repo, "a", "b"))).toBe("develop");
});

test("a worktree's .git is a file that says where its HEAD is", () => {
  const tree = join(root, "tree");
  const kept = join(root, "repo", ".git", "worktrees", "tree");
  mkdirSync(tree, { recursive: true });
  mkdirSync(kept, { recursive: true });
  writeFileSync(join(tree, ".git"), `gitdir: ${kept}\n`);
  writeFileSync(join(kept, "HEAD"), "ref: refs/heads/fix\n");
  expect(headFile(tree)).toBe(join(kept, "HEAD"));
  expect(branchOf(tree)).toBe("fix");
});

test("the first folder in a repository answers, and none gives null", () => {
  const bare = mkdtempSync(join(tmpdir(), "iris-nogit-"));
  try {
    // A temporary folder may itself sit in a repository on some machines: then there is nothing to tell.
    if (headFile(bare) === null) {
      expect(branchOf(bare)).toBeNull();
      expect(branchOf(bare, join(root, "repo"))).toBe("develop");
    }
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});
