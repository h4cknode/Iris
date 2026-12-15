/**
 * The tools that read a repository's branches and one of its commits: where each branch stands
 * beside the default one, and what a commit says, which files it changed and how.
 */
import { contentOf, pathOf, repoPath } from "./code.ts";
import { patch } from "./diff.ts";
import { get } from "./http.ts";
import type { Query } from "./http.ts";
import { day, firstLine, listed, numberOf, paged } from "./text.ts";
import type { Input } from "./text.ts";

/** How many branches one list holds, and how many changed files of a commit one call shows. */
export const BRANCHES = 100;
export const CHANGED = 200;

type Who = { name?: string; date?: string };
type Commit = { commitId: string; comment?: string; author?: Who; committer?: Who; parents?: string[] };
type Branch = {
  name: string;
  aheadCount?: number;
  behindCount?: number;
  isBaseVersion?: boolean;
  commit?: Commit;
};
type Changed = { path?: string; isFolder?: boolean; gitObjectType?: string };
type Change = { changeType?: string; item?: Changed };

/** ado_branches: the branches of a repository, with where each stands beside the default one. */
export async function branches(input: Input): Promise<string> {
  const found = (await get<{ value: Branch[] }>(`${repoPath(input)}/stats/branches`)).value;
  const part = (input.name ?? "").toLowerCase();
  const wanted = found.filter((branch) => branch.name.toLowerCase().includes(part));
  if (wanted.length === 0) {
    return found.length === 0 ? "(no branches)" : `(no branch has "${input.name ?? ""}" in its name)`;
  }
  const base = found.find((branch) => branch.isBaseVersion === true)?.name ?? "the default branch";
  // The branch last worked on comes first: it is the one most often meant.
  const at = (branch: Branch): number => Date.parse(branch.commit?.author?.date ?? "") || 0;
  const rows = [...wanted].sort((a, b) => at(b) - at(a)).map((branch) => {
    const { author, comment } = branch.commit ?? {};
    const beside = `${branch.aheadCount ?? 0} ahead, ${branch.behindCount ?? 0} behind ${base}`;
    const stands = branch.isBaseVersion === true ? "the default branch" : beside;
    const last = `${day(author?.date)}  ${author?.name ?? "?"}  ${firstLine(comment)}`;
    return `${branch.name}  (${stands})  ${last}`;
  });
  return listed(rows, BRANCHES, 'give part of a name in "name"');
}

// The text of a file at a commit, empty when the file is not there: added after, or deleted by then.
async function textAt(repo: string, path: string, at: string | undefined): Promise<string | null> {
  if (at === undefined) {
    return "";
  }
  const version: Query = { "versionDescriptor.version": at, "versionDescriptor.versionType": "commit" };
  return contentOf(repo, path, version).catch((error: unknown) => {
    if (error instanceof Error && error.message.includes("did not find it")) {
      return "";
    }
    throw error;
  });
}

/** ado_commit: one commit whole with the files it changed, or what it changed in one of them. */
export async function commit(input: Input): Promise<string> {
  const repo = repoPath(input);
  const hash = input.commit ?? "";
  if (!/^[0-9a-f]{40}$/i.test(hash)) {
    throw new Error('"commit" is the full hash of the commit, 40 characters: ado_commits gives it.');
  }
  const one = await get<Commit>(`${repo}/commits/${hash}`);
  const parents = one.parents ?? [];
  if (input.path) {
    const wanted = pathOf(input.path);
    const offset = numberOf(input, "offset", 1, 1, 10_000_000);
    // A merge is compared with its first parent: the branch it was merged into.
    const before = await textAt(repo, wanted, parents[0]);
    const after = await textAt(repo, wanted, hash);
    if (before === null || after === null) {
      return `${wanted}\n(a binary file: its differences cannot be shown)`;
    }
    if (before === after) {
      const hint = 'leave "path" empty to list what it does';
      return `(commit ${hash.slice(0, 8)} does not change ${wanted}: ${hint})`;
    }
    const made = patch(before, after);
    const why = "the two versions are too different to compare line by line: read the file instead";
    return paged(`${wanted}\n${made ?? `(${why})`}`, offset, false);
  }
  const skip = numberOf(input, "skip", 0, 0, 1_000_000);
  const asked = { top: CHANGED + 1, skip };
  const told = await get<{ changes?: Change[] }>(`${repo}/commits/${hash}/changes`, asked);
  const all = told.changes ?? [];
  // A folder is named beside the files in it: only the files are what changed.
  const folder = (item: Changed | undefined): boolean => {
    return item?.isFolder === true || item?.gitObjectType === "tree";
  };
  const files = all.slice(0, CHANGED).filter((each) => !folder(each.item));
  const rows = files.map((each) => `${each.changeType ?? "?"}  ${each.item?.path ?? "?"}`);
  const next = skip + CHANGED;
  const onward = `[There are more changed files. To read on, use skip ${next}.]`;
  const more = all.length > CHANGED ? `\n${onward}` : "";
  if (skip > 0) {
    return rows.length === 0 ? "(no more changed files)" : `${rows.join("\n")}${more}`;
  }
  const { author, committer } = one;
  const other = committer?.name === undefined || committer.name === author?.name ? "" : committer.name;
  const from = parents.length === 0 ? "none: the first commit" : parents.join(", ");
  const lines = [
    `Commit ${one.commitId}`,
    `Author: ${author?.name ?? "?"}, ${day(author?.date)}.${other === "" ? "" : ` Committed by ${other}.`}`,
    `Parents: ${from}${parents.length > 1 ? " (a merge: compared with the first)" : ""}`,
    "",
    (one.comment ?? "").trim(),
    "",
    rows.length === 0 ? "(no file changed)" : "Changed files:",
    ...rows,
  ];
  return `${listed(lines.join("\n").split("\n"), 100_000, "the message is long")}${more}`;
}
