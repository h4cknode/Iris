/**
 * The branch a folder is on, read from the files of its repository: no program is started, so it
 * costs nothing to ask again every second. Git writes HEAD anew at every checkout.
 */
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** What a HEAD file names: its branch, the short hash of a commit checked out by itself, or null. */
export function headOf(text: string): string | null {
  const line = text.trim();
  const ref = /^ref:\s*refs\/(?:heads\/)?(.+)$/.exec(line);
  if (ref?.[1] !== undefined) {
    return ref[1];
  }
  return /^[0-9a-f]{7,64}$/i.test(line) ? line.slice(0, 7) : null;
}

/**
 * The HEAD file of the repository `dir` is in, looked for in it and then in each folder above;
 * null outside a repository. In a worktree or a submodule `.git` is a file that says where.
 */
export function headFile(dir: string): string | null {
  let at = resolve(dir);
  for (;;) {
    const git = join(at, ".git");
    try {
      if (statSync(git).isDirectory()) {
        return join(git, "HEAD");
      }
      const where = /^gitdir:\s*(.+)$/m.exec(readFileSync(git, "utf8"))?.[1];
      return where === undefined ? null : join(resolve(at, where.trim()), "HEAD");
    } catch {
      // No `.git` here: the repository, if there is one, starts further up.
    }
    const up = dirname(at);
    if (up === at) {
      return null;
    }
    at = up;
  }
}

/** The branch the first of these folders that is in a repository is on; null when none is. */
export function branchOf(...dirs: string[]): string | null {
  for (const dir of dirs) {
    const file = headFile(dir);
    if (file === null) {
      continue;
    }
    try {
      return headOf(readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  }
  return null;
}
