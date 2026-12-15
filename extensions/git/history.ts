/**
 * The tools that read what was committed: the list of commits, one commit, the differences, who
 * changed a line, a file as it was, and a search of the history. Every name a tool is given is
 * turned into its commit before Git sees it, and a path always comes after `--`.
 */
import { posix } from "node:path";
import type { Repository } from "./repository.ts";
import { PAGE, fitting, linesOf, numberOf, paged } from "./text.ts";
import type { Input } from "./text.ts";

/** How many commits a list holds when none is asked for, and the most it holds. */
export const COMMITS = 30;
export const MOST_COMMITS = 100;

// A commit on one line. The unit separator cannot be in a subject, an author or a name.
const ROW = "%h%x1f%ad%x1f%an%x1f%s%x1f%D";
const DATED = "--date=format:%Y-%m-%d %H:%M";
// A patch as Git itself makes it: no program of the repository's choosing draws or converts it.
const PLAIN = ["--no-ext-diff", "--no-textconv"];

// A path as Git names it: from the repository's top, with no way out of it.
function pathOf(said: string): string {
  const path = posix.normalize(said.replaceAll("\\", "/")).replace(/^\/+/, "").replace(/\/$/, "");
  if (path === ".." || path.startsWith("../") || path.includes("\0")) {
    throw new Error(`"${said}" is outside the repository.`);
  }
  return path === "." ? "" : path;
}

// What comes after the names of commits: nothing, or the one path asked for.
function only(input: Input): string[] {
  const path = pathOf(input.path ?? "");
  return path === "" ? ["--"] : ["--", path];
}

// A range as Git takes it, with each name turned into its commit: a..b, a...b, or one name.
async function rangeOf(repo: Repository, said: string): Promise<string> {
  const cut = /^(.*?)(\.{2,3})(.*)$/.exec(said);
  if (cut === null) {
    return repo.commit(said);
  }
  const [, from = "", dots = "..", to = ""] = cut;
  return `${await repo.commit(from || "HEAD")}${dots}${await repo.commit(to || "HEAD")}`;
}

// A list of commits, with a note that says how to read on when there are more than `count`.
async function commits(
  repo: Repository,
  args: readonly string[],
  count: number,
  skip: number,
): Promise<string> {
  // Said first, in words: a repository with no commit yet makes Git fail with a riddle.
  await repo.commit("HEAD");
  // One more than asked for is fetched, to know whether there is anything to read on.
  const asked = ["log", `--format=${ROW}`, DATED, `--max-count=${count + 1}`, `--skip=${skip}`, ...args];
  const rows = linesOf(await repo.git(asked)).map((row) => {
    const [hash = "", date = "", author = "", subject = "", names = ""] = row.split("\x1f");
    return `${hash}  ${date}  ${author}  ${subject}${names === "" ? "" : `  (${names})`}`;
  });
  if (rows.length === 0) {
    return skip === 0 ? "(no commits match)" : `(no more commits: there are fewer than ${skip + 1})`;
  }
  const kept = fitting(rows, count);
  const more = kept.length < rows.length;
  const next = skip + kept.length;
  const note = `[${kept.length} commits shown, and there are more. To read on, use skip ${next}.]`;
  return more ? `${kept.join("\n")}\n${note}` : kept.join("\n");
}

/** git_log: the commits of a branch or a range, newest first. */
export async function log(repo: Repository, input: Input): Promise<string> {
  const count = numberOf(input, "count", COMMITS, 1, MOST_COMMITS);
  const skip = numberOf(input, "skip", 0, 0, 1_000_000);
  const range = input.range ? [await rangeOf(repo, input.range)] : [];
  // What the person types is looked for as it is, in any case: not as a pattern.
  const author = input.author ? [`--author=${input.author}`, "--fixed-strings", "--regexp-ignore-case"] : [];
  const since = input.since ? [`--since=${input.since}`] : [];
  return commits(repo, [...author, ...since, ...range, ...only(input)], count, skip);
}

/** git_search: the commits whose message holds a text, or that added or removed it in the code. */
export async function search(repo: Repository, input: Input): Promise<string> {
  const text = input.text ?? "";
  if (text === "") {
    throw new Error('"text" is what to look for: it cannot be empty.');
  }
  const kind = input.in || "messages";
  if (kind !== "messages" && kind !== "code") {
    throw new Error('"in" is messages or code.');
  }
  const skip = numberOf(input, "skip", 0, 0, 1_000_000);
  const wanted = kind === "code"
    ? [`-S${text}`, ...PLAIN]
    : [`--grep=${text}`, "--fixed-strings", "--regexp-ignore-case"];
  return commits(repo, [...wanted, ...only(input)], COMMITS, skip);
}

/** git_show: one commit, with its message, the files it touched and its patch. */
export async function show(repo: Repository, input: Input): Promise<string> {
  const hash = await repo.commit(input.commit || "HEAD");
  const offset = numberOf(input, "offset", 1, 1, 10_000_000);
  const head = "commit %H%nAuthor: %an <%ae>%nDate:   %ad%nParents: %p%nNames: %D%n%n%B";
  const said = await repo.git(["show", "--no-patch", `--format=${head}`, "--date=iso", hash]);
  // A merge is shown against its first parent: what it brought into the branch it was made on.
  const patch = ["show", "--format=", "--stat=100", "--patch", "-m", "--first-parent", ...PLAIN];
  const changed = await repo.git([...patch, hash, ...only(input)]);
  const nothing = input.path ? `(this commit did not touch "${input.path}")` : "(no file changed)";
  return paged(`${said.trimEnd()}\n\n${changed.trim() === "" ? nothing : changed}`, offset, false);
}

/** git_diff: what differs in the working tree, in what is staged, or between two commits. */
export async function diff(repo: Repository, input: Input): Promise<string> {
  const what = input.what ?? "";
  const offset = numberOf(input, "offset", 1, 1, 10_000_000);
  let compared: string[] = [];
  if (what === "staged") {
    compared = ["--cached"];
  } else if (what !== "") {
    compared = [await rangeOf(repo, what)];
  }
  const asked = ["diff", "--stat=100", "--patch", "--ignore-submodules=dirty", ...PLAIN];
  const changed = await repo.git([...asked, ...compared, ...only(input)]);
  return changed.trim() === "" ? "(no differences)" : paged(changed, offset, false);
}

// The lines a blame was asked for: 40-80, or 40 for a page from there, or nothing for the first
// page. `open` says the end was not named, or was further than one call shows.
function spanOf(said: string): { first: number; last: number; open: boolean } {
  const cut = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(said);
  if (said !== "" && cut === null) {
    throw new Error('"lines" is a range such as 40-80, or one line to start from.');
  }
  const first = Math.max(1, Number(cut?.[1] ?? 1));
  const most = first + PAGE - 1;
  const end = cut?.[2] === undefined ? undefined : Number(cut[2]);
  if (end !== undefined && end < first) {
    throw new Error(`"lines" ends before it starts: ${said}.`);
  }
  return { first, last: Math.min(end ?? most, most), open: end === undefined || end > most };
}

/** git_blame: who last changed each line of a file as committed, in which commit and when. */
export async function blame(repo: Repository, input: Input): Promise<string> {
  const path = pathOf(input.path ?? "");
  const at = input.ref || "HEAD";
  const hash = await repo.commit(at);
  const whole = path === "" ? null : await repo.tries(["cat-file", "blob", `${hash}:${path}`]);
  if (whole === null) {
    throw new Error(`"${input.path ?? ""}" is not a file in ${at}.`);
  }
  const total = linesOf(whole).length;
  const span = spanOf(input.lines ?? "");
  const first = span.first;
  if (first > total) {
    throw new Error(`The file has ${total} lines: line ${first} is past its end.`);
  }
  const last = Math.min(span.last, total);
  // The file is read as committed: comparing with the working tree would run the repository's filters.
  const asked = ["blame", "--no-textconv", "--date=short", `-L${first},${last}`, hash, "--", path];
  const told = await repo.git(asked);
  const kept = fitting(linesOf(told));
  const shown = first + kept.length - 1;
  // All that was asked for is here when the last line asked for is, unless the end was left open.
  if (shown >= total || (shown === last && !span.open)) {
    return kept.join("\n");
  }
  const next = `${shown + 1}-${Math.min(shown + PAGE, total)}`;
  return `${kept.join("\n")}\n[lines ${first}-${shown} of ${total}. To read on, use lines ${next}.]`;
}

/** git_file_at: a file as it was at a commit, or what a folder held then. */
export async function fileAt(repo: Repository, input: Input): Promise<string> {
  const path = pathOf(input.path ?? "");
  const at = input.ref || "HEAD";
  const hash = await repo.commit(at);
  const offset = numberOf(input, "offset", 1, 1, 10_000_000);
  const named = `${hash}:${path}`;
  const kind = (await repo.tries(["cat-file", "-t", named]))?.trim();
  if (kind === undefined) {
    throw new Error(`"${input.path ?? ""}" was not there at ${at}.`);
  }
  if (kind === "tree") {
    const held = linesOf(await repo.git(["ls-tree", named])).map((row) => {
      const [about = "", name = ""] = row.split("\t");
      return about.includes(" tree ") ? `${name}/` : name;
    });
    return paged(held.join("\n") || "(an empty folder)", offset, false);
  }
  const text = await repo.git(["cat-file", "blob", named]);
  if (text.includes("\0")) {
    const size = (await repo.git(["cat-file", "-s", named])).trim();
    return `(a binary file of ${size} bytes: it cannot be shown as text)`;
  }
  return text === "" ? "(empty file)" : paged(text, offset, true);
}
