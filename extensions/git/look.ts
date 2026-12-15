/**
 * The tools that say where a repository stands now: its state, its branches, its tags, its
 * stashes and its remotes. None reaches a remote: what is shown of one is as of the last fetch.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Repository } from "./repository.ts";
import { linesOf, listed, numberOf, paged, stamp } from "./text.ts";
import type { Input } from "./text.ts";

/** The most branches, tags or changed files one list holds. */
export const LISTED = 100;
export const CHANGED = 300;

// What Git leaves in its folder while something is unfinished.
const UNFINISHED: readonly [string, string][] = [
  ["MERGE_HEAD", "a merge"],
  ["rebase-merge", "a rebase"],
  ["rebase-apply", "a rebase"],
  ["CHERRY_PICK_HEAD", "a cherry-pick"],
  ["REVERT_HEAD", "a revert"],
  ["BISECT_LOG", "a bisect"],
];
const LEGEND =
  "Changes (two letters before each path: the first is what is staged, the second what is not; " +
  "?? is not tracked):";

/** git_status: the branch, what changed, what is unfinished, and how fresh the remote's side is. */
export async function status(repo: Repository): Promise<string> {
  const head = await repo.tries(["log", "-1", "--format=%h %s (%cr)"]);
  const asked = ["status", "--short", "--branch", "--untracked-files=normal", "--ignore-submodules=dirty"];
  const [branch = "", ...files] = linesOf(await repo.git(asked));
  const stashes = linesOf((await repo.tries(["reflog", "show", "--format=%gd", "refs/stash"])) ?? "").length;
  const left = UNFINISHED.filter(([file]) => existsSync(join(repo.gitDir, file)));
  const unfinished = left.map(([, name]) => name);
  const fetched = statSync(join(repo.gitDir, "FETCH_HEAD"), { throwIfNoEntry: false })?.mtime;
  const lines = [
    `HEAD: ${head?.trim() || "no commits yet"}`,
    `Branch: ${branch.replace(/^## /, "")}`,
  ];
  if (unfinished.length > 0) {
    lines.push(`Unfinished: ${[...new Set(unfinished)].join(", ")}`);
  }
  if (files.length === 0) {
    lines.push("Nothing changed: the working tree matches the last commit.");
  } else {
    lines.push(LEGEND, listed(files, CHANGED, "a diff of one folder shows its part"));
  }
  if (stashes > 0) {
    lines.push(`Stashes: ${stashes}`);
  }
  // A branch with an upstream is compared with it as it was fetched: said, since nothing here fetches.
  if (fetched !== undefined) {
    lines.push(`Last fetch: ${stamp(fetched)}. What is shown of a remote is as of then.`);
  } else if (branch.includes("...")) {
    lines.push("Last fetch: none recorded. What is shown of a remote is as of the clone.");
  }
  return lines.join("\n");
}

/** git_branches: the branches, most recently committed first, with their upstream and whether merged. */
export async function branches(repo: Repository, input: Input): Promise<string> {
  const which = input.which || "local";
  const places: Record<string, string[]> = {
    local: ["refs/heads"],
    remote: ["refs/remotes"],
    all: ["refs/heads", "refs/remotes"],
  };
  const refs = places[which];
  if (refs === undefined) {
    throw new Error('"which" is local, remote or all.');
  }
  const row = ["%(HEAD)", "%(refname:short)", "%(objectname:short)", "%(committerdate:short)",
    "%(upstream:short)", "%(upstream:track)", "%(contents:subject)"].join("%1f");
  const printed = await repo.git(["for-each-ref", "--sort=-committerdate", `--format=${row}`, ...refs]);
  const merged = await repo.tries(["for-each-ref", "--merged=HEAD", "--format=%(refname:short)", ...refs]);
  const into = new Set(linesOf(merged ?? ""));
  const wanted = (input.name ?? "").toLowerCase();
  const rows = linesOf(printed).flatMap((line) => {
    const [here = " ", name = "", hash = "", date = "", ...rest] = line.split("\x1f");
    const [upstream = "", track = "", subject = ""] = rest;
    // A remote's HEAD is a pointer to its default branch, not a branch of its own.
    if (name.endsWith("/HEAD") || !name.toLowerCase().includes(wanted)) {
      return [];
    }
    const tracks = upstream === "" ? "" : `  -> ${upstream}${track === "" ? "" : ` ${track}`}`;
    const state = here === "*" ? "" : into.has(name) ? "  merged" : "  not merged";
    return [`${here === "*" ? "*" : " "} ${name}  ${hash}  ${date}${tracks}${state}  ${subject}`];
  });
  if (rows.length === 0) {
    return wanted === "" ? "(no branches)" : `(no branch has "${input.name ?? ""}" in its name)`;
  }
  const legend = "* is the current branch; merged and not merged are said of the current branch.";
  return `${legend}\n${listed(rows, LISTED, "give name to narrow the list")}`;
}

/** git_tags: the tags, newest first, and where HEAD stands after the last one. */
export async function tags(repo: Repository, input: Input): Promise<string> {
  const row = ["%(refname:short)", "%(creatordate:short)", "%(contents:subject)"].join("%1f");
  const printed = await repo.git(["for-each-ref", "--sort=-creatordate", `--format=${row}`, "refs/tags"]);
  const wanted = (input.name ?? "").toLowerCase();
  const rows = linesOf(printed).flatMap((line) => {
    const [name = "", date = "", subject = ""] = line.split("\x1f");
    return name.toLowerCase().includes(wanted) ? [`${name}  ${date}  ${subject}`] : [];
  });
  if (rows.length === 0) {
    return wanted === "" ? "(no tags)" : `(no tag has "${input.name ?? ""}" in its name)`;
  }
  return `${await standing(repo)}\n${listed(rows, LISTED, "give name to narrow the list")}`;
}

// Where the current commit stands among the tags: on one, some commits after one, or after none.
async function standing(repo: Repository): Promise<string> {
  const near = (await repo.tries(["describe", "--tags", "--long", "HEAD"]))?.trim() ?? "";
  // As Git says it: the last tag before the commit, how many commits since, and the commit's hash.
  const cut = /^(.+)-(\d+)-g[0-9a-f]+$/.exec(near);
  if (cut === null) {
    return "No tag is before the current commit.";
  }
  const [, tag = "", since = "0"] = cut;
  const after = `The current commit is ${since} commits after tag ${tag}.`;
  return since === "0" ? `The current commit is tag ${tag}.` : after;
}

/** git_stashes: the stashes, or what one of them holds. */
export async function stashes(repo: Repository, input: Input): Promise<string> {
  if ((input.show ?? "") === "") {
    const printed = await repo.tries(["log", "-g", "--format=%gd%x1f%cr%x1f%gs", "refs/stash"]);
    const rows = linesOf(printed ?? "").map((line) => line.split("\x1f").join("  "));
    return rows.length === 0 ? "(no stashes)" : listed(rows, LISTED, "the older ones are past the end");
  }
  const number = numberOf(input, "show", 0, 0, 10_000);
  const hash = await repo.tries(["rev-parse", "--verify", "--quiet", `stash@{${number}}^{commit}`]);
  if (hash === null) {
    throw new Error(`There is no stash ${number}. Leave "show" empty to list them.`);
  }
  // A stash is a commit on top of the one it was made from: what it holds is the difference.
  const range = `${hash.trim()}^1..${hash.trim()}`;
  const asked = ["diff", "--stat=100", "--patch", "--no-ext-diff", "--no-textconv", range];
  const held = await repo.git(asked);
  return paged(held, 1, false, (next) => `use git_diff with what "${range}" and offset ${next}`);
}

/** git_remotes: where this repository fetches from and pushes to, with no password shown. */
export async function remotes(repo: Repository): Promise<string> {
  const rows = linesOf(await repo.git(["remote", "-v"]));
  if (rows.length === 0) {
    return "(no remotes: this repository is on this machine only)";
  }
  const names = [...new Set(rows.map((row) => row.split("\t")[0] ?? ""))];
  const told: string[] = [];
  for (const name of names) {
    told.push(name);
    for (const row of rows.filter((each) => each.startsWith(`${name}\t`))) {
      const [url = "", kind = ""] = (row.split("\t")[1] ?? "").split(" ");
      // An address can carry a name and a password before the host: neither is shown.
      told.push(`  ${kind.replace(/[()]/g, "")}: ${url.replace(/:\/\/[^/@\s]+@/, "://***@")}`);
    }
    const main = await repo.tries(["symbolic-ref", "--short", `refs/remotes/${name}/HEAD`]);
    if (main !== null) {
      told.push(`  default branch: ${main.trim()}`);
    }
  }
  return told.join("\n");
}
