/**
 * The file tools: look (read, list, search) and change (write, edit). Scoped profiles resolve paths
 * with their links followed and require the result to stay in the workspace.
 */
import { lstatSync, realpathSync } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { linesOf } from "./lines.ts";
import { OUTPUTS } from "./output.ts";
import { SHOWN, schema } from "./tool.ts";
import type { Tool } from "./tool.ts";

// The largest file that edit and search take whole. Read takes a file of any size, in parts.
const MAX_FILE_BYTES = 1_000_000;
const READ_LINES = 400;
const LIST_ENTRIES = 500;
const SEARCH_MATCHES = 200;
// How much of a matching line search shows: a line of a minified file can be a whole file long.
const MATCH_SHOWN = 500;
// Omitted from ordinary workspace listings and searches.
const SKIPPED = new Set([".git", "node_modules", OUTPUTS]);
const PATH = "Path to use. Relative paths start at the workspace root.";

export const read: Tool = {
  name: "read",
  needs: "read",
  looks: true,
  description:
    "Read a text file of any size. Returns numbered lines. Call it before answering anything " +
    "about a file's content. A long file is shown in parts, and a note at the end says the offset " +
    "to read on from.",
  input: schema(
    {
      path: ["string", PATH],
      offset: ["integer", "First line to return, starting at 1. Default 1."],
      limit: ["integer", `How many lines to return. Default ${READ_LINES}.`],
    },
    ["path"],
  ),
  async run(input, root, signal, fullAccess) {
    const path = fullAccess ? resolve(root, String(input.path)) : inside(root, String(input.path));
    if ((await stat(path)).isDirectory()) {
      throw new Error(`"${String(input.path)}" is a folder: list shows what it holds.`);
    }
    const first = Math.max(1, Number(input.offset ?? 1));
    const count = Math.max(1, Number(input.limit ?? READ_LINES));
    const { kept, total, full, long } = await linesOf(path, { first, count, room: SHOWN }, signal);
    if (total === 0) {
      return "(empty file)";
    }
    if (first > total) {
      throw new Error(`The file has ${total} lines: line ${first} is past its end.`);
    }
    const body = kept.map((line, index) => `${first + index}\t${line}`).join("\n");
    const last = first + kept.length - 1;
    const notes: string[] = [];
    if (long !== undefined) {
      const start = kept[0]?.length ?? 0;
      notes.push(`line ${first} has ${long} characters, and only its first ${start} fit in one read`);
    }
    if (last < total) {
      const fit = full && long === undefined ? ", as many as fit in one read" : "";
      notes.push(`lines ${first}-${last} of ${total}${fit}. To read on, use offset ${last + 1}`);
    }
    return notes.length === 0 ? body : `${body}\n[${notes.join(". ")}.]`;
  },
};

export const list: Tool = {
  name: "list",
  needs: "read",
  looks: true,
  description:
    "List what a folder contains, one level deep. Folders end with a slash. " +
    "Call it to find out which files exist before reading them.",
  input: schema({ path: ["string", PATH + " Default: the workspace root."] }, []),
  async run(input, root, _signal, fullAccess) {
    const path = String(input.path ?? ".");
    const folder = fullAccess ? resolve(root, path) : inside(root, path);
    const entries = await readdir(folder, { withFileTypes: true });
    const names = entries
      .filter((entry) => fullAccess || !SKIPPED.has(entry.name))
      .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
      .sort();
    const shown = names.slice(0, LIST_ENTRIES);
    const note = names.length > shown.length ? `\n[${shown.length} of ${names.length} entries]` : "";
    return shown.length === 0 ? "(empty folder)" : shown.join("\n") + note;
  },
};

export const search: Tool = {
  name: "search",
  needs: "read",
  looks: true,
  description:
    "Search files with a regular expression. Returns matching lines as " +
    "path:line: text. Call it to find where something is mentioned or defined.",
  input: schema(
    {
      pattern: ["string", "A JavaScript regular expression, without flags. Letter case is ignored."],
      path: ["string", PATH + " A folder, or one file. Default: the workspace root."],
    },
    ["pattern"],
  ),
  async run(input, root, signal, fullAccess = false) {
    // Case is ignored because a model asked "where is X mentioned" rarely knows how X is written.
    const expression = new RegExp(String(input.pattern), "i");
    const matches: string[] = [];
    let used = 0;
    const path = String(input.path ?? ".");
    const folder = fullAccess ? resolve(root, path) : inside(root, path);
    const narrow = "Narrow the pattern or the path to see the rest.";
    const files = (await stat(folder)).isFile() ? [folder] : filesUnder(folder, fullAccess);
    for await (const file of files) {
      signal.throwIfAborted();
      const text = await textOf(file).catch(() => null);
      if (text === null) {
        continue;
      }
      for (const [index, line] of text.split("\n").entries()) {
        const found = expression.exec(line);
        if (found === null) {
          continue;
        }
        const match = `${relative(root, file)}:${index + 1}: ${around(line, found.index)}`;
        if (used + match.length + 1 > SHOWN) {
          return `${matches.join("\n")}\n[stopped at ${matches.length} matches, as many as fit. ${narrow}]`;
        }
        matches.push(match);
        used += match.length + 1;
        if (matches.length >= SEARCH_MATCHES) {
          return `${matches.join("\n")}\n[stopped at ${SEARCH_MATCHES} matches. ${narrow}]`;
        }
      }
    }
    return matches.length === 0 ? "No matches." : matches.join("\n");
  },
};

// A matching line as search shows it: whole when it is short, the stretch around the match when not.
function around(line: string, at: number): string {
  const text = line.trim();
  if (text.length <= MATCH_SHOWN) {
    return text;
  }
  const lead = line.length - line.trimStart().length;
  const start = Math.max(0, Math.min(at - lead - MATCH_SHOWN / 2, text.length - MATCH_SHOWN));
  const end = start + MATCH_SHOWN;
  const before = start > 0 ? "…" : "";
  const after = end < text.length ? "…" : "";
  return `${before}${text.slice(start, end)}${after} [a line of ${text.length} characters]`;
}

export const write: Tool = {
  name: "write",
  needs: "write",
  description:
    "Create a text file, or replace one that exists, with exactly this content. " +
    "Folders that are missing are created. To change part of a file, use edit instead.",
  input: schema(
    {
      path: ["string", PATH],
      content: ["string", "The whole content of the file."],
    },
    ["path", "content"],
  ),
  async run(input, root, _signal, fullAccess) {
    const path = fullAccess ? resolve(root, String(input.path)) : place(root, String(input.path));
    const existed = exists(path);
    const content = String(input.content);
    await mkdir(dirname(path), { recursive: true });
    await Bun.write(path, content);
    const lines = content.split("\n").length;
    return `${existed ? "Replaced" : "Created"} ${relative(root, path)}: ${lines} lines.`;
  },
};

export const edit: Tool = {
  name: "edit",
  needs: "write",
  description:
    "Change part of a text file in the workspace: replace one passage with another. The passage " +
    "must appear exactly once, so include enough of the lines around it to make it unique. " +
    "Read the file first.",
  input: schema(
    {
      path: ["string", PATH],
      old: ["string", "The exact text to replace, as it is in the file."],
      new: ["string", "The text that takes its place. Empty removes the passage."],
    },
    ["path", "old", "new"],
  ),
  async run(input, root, _signal, fullAccess) {
    const path = fullAccess ? resolve(root, String(input.path)) : place(root, String(input.path));
    const text = await textOf(path);
    // In a file whose lines all end the Windows way, the passage and its replacement are given the
    // same line ends: read shows lines without them, so the model writes plain ones.
    const windows = text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
    const ends = (passage: string): string => (windows ? passage.replace(/\r?\n/g, "\r\n") : passage);
    const old = ends(String(input.old));
    const replacement = ends(String(input.new));
    const times = old === "" ? 0 : text.split(old).length - 1;
    if (times === 0) {
      throw new Error("The text to replace is not in the file. Read it again: it must match exactly.");
    }
    if (times > 1) {
      throw new Error(`The text to replace appears ${times} times. Include more of the lines around it.`);
    }
    // A function, so that a "$" in the new text is not taken for a replacement pattern.
    await Bun.write(path, text.replace(old, () => replacement));
    return `Edited ${relative(root, path)}.`;
  },
};

// Every file below `folder`, skipping the folders nobody wants searched.
async function* filesUnder(folder: string, fullAccess: boolean): AsyncGenerator<string> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!fullAccess && SKIPPED.has(entry.name)) {
      continue;
    }
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      yield* filesUnder(path, fullAccess);
    } else if (entry.isFile()) {
      yield path;
    }
  }
}

// The real location of `path`, which must exist and lie inside the workspace. Links are followed
// first, so one that points outside is refused like any other outside path.
export function inside(root: string, path: string): string {
  return within(root, realpathSync(resolve(root, path)), path);
}

// Where `path` would be written. The file need not exist yet, so links are followed on the part
// of the path that does: what is still to be created holds none.
function place(root: string, path: string): string {
  let existing = resolve(root, path);
  const missing: string[] = [];
  while (!exists(existing)) {
    missing.unshift(basename(existing));
    existing = dirname(existing);
  }
  const real = within(root, join(realpathSync(existing), ...missing), path);
  // A repository's own files run code when the person next uses git: writing them is a way out.
  if (relative(root, real).split(sep).includes(".git")) {
    throw new Error(`"${path}" is inside .git, which is off limits.`);
  }
  return real;
}

function within(root: string, real: string, asked: string): string {
  const fromRoot = relative(root, real);
  if (isAbsolute(fromRoot) || fromRoot === ".." || fromRoot.startsWith(".." + sep)) {
    throw new Error(`"${asked}" is outside the workspace.`);
  }
  return real;
}

// True for anything at `path`, a link that leads nowhere included: writing "into" one would
// create its target, wherever that is.
function exists(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

async function textOf(path: string): Promise<string> {
  const info = await stat(path);
  if (info.size > MAX_FILE_BYTES) {
    throw new Error(`The file is ${info.size} bytes, over the ${MAX_FILE_BYTES} byte limit.`);
  }
  const text = await Bun.file(path).text();
  if (text.includes("\0")) {
    throw new Error("The file is binary, not text.");
  }
  return text;
}
