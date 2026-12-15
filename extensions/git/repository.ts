/**
 * The repository a tool reads, and the one way Git is started on it.
 *
 * These tools say they only look, so Iris lets them run without the person's yes. Two things
 * keep that true. A repository's own configuration can name programs for Git to run (a pager, a
 * watcher of files, a hook, a filter): every command here is started with those switched off,
 * because an agent that may write files could otherwise write such a line and have a command run.
 * And a repository is read only when all of it is in the workspace: a checkout whose history is
 * kept elsewhere would let these tools read what the file tools cannot.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { devNull } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// How long one Git command may take, and how much it may print before it is ended.
const SECONDS = 100;
const MOST_BYTES = 32_000_000;
// How many repositories are named when the one asked for is not there, and how far they are looked for.
const NAMED = 20;
const DEPTH = 2;

// Said before every command, and stronger than what any configuration file says. Each line closes
// a place where a configuration can name a program, or where a command that looks would write.
const FIXED = [
  "--no-pager",
  "--no-optional-locks",
  "-c", "core.fsmonitor=false",
  "-c", `core.hooksPath=${devNull}`,
  "-c", "diff.autoRefreshIndex=false",
  "-c", "diff.submodule=short",
  "-c", "status.submoduleSummary=false",
  "-c", "log.showSignature=false",
  "-c", "core.quotePath=false",
  "-c", "color.ui=never",
];
// The filters a configuration can name: programs Git runs on a file to compare it with the index.
const FILTERS = "^filter\\..*\\.(clean|smudge|process)$";
// Where the person's own configuration is kept, outside any workspace: what it names is theirs.
const PERSONS = ["global", "system"];
const OUTSIDE =
  "This checkout keeps its history outside your workspace, as a linked worktree does: these " +
  "tools read a repository only when all of it is in the workspace.";

/** One repository in the workspace, opened for looking. */
export type Repository = {
  /** Its top folder. Git runs there, and the paths it prints start there. */
  root: string;
  /** Where Git keeps this checkout's own state: an unfinished merge, the last fetch. */
  gitDir: string;
  /** What the agent is told with any result: what was switched off in this repository. */
  notes: string[];
  /** Run one Git command and hand back what it printed. One that fails throws what Git said. */
  git(args: readonly string[]): Promise<string>;
  /** The same, for a command that may fail: null then. */
  tries(args: readonly string[]): Promise<string | null>;
  /** The full hash of the commit that a hash, a branch or a tag stands for. */
  commit(name: string): Promise<string>;
};

type Ended = { code: number; out: string; err: string };

// One Git command, to its end. It resolves when Git ran, whatever it answered, and rejects when
// it could not start, took too long or printed more than can be read.
function started(cwd: string, env: NodeJS.ProcessEnv, args: readonly string[]): Promise<Ended> {
  return new Promise((done, failed) => {
    const limits = { cwd, env, maxBuffer: MOST_BYTES, timeout: SECONDS * 1000, encoding: "utf8" as const };
    execFile("git", [...FIXED, ...args], limits, (error, out, err) => {
      if (error === null) {
        done({ code: 0, out, err });
      } else if (error.code === "ENOENT") {
        failed(new Error("Git is not installed on this machine, or is not where Iris can find it."));
      } else if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        failed(new Error("That is more than can be read at once: ask for less, such as one path."));
      } else if (error.killed === true) {
        failed(new Error(`Git did not finish in ${SECONDS} seconds: ask for less, such as one path.`));
      } else {
        done({ code: typeof error.code === "number" ? error.code : 1, out, err });
      }
    });
  });
}

// What Git is told of its surroundings. Nothing named GIT_ is handed on: such a variable can
// point Git at another repository or name a program. Git looks for a repository no higher than
// the workspace, and asks nobody for a password.
function environment(ceiling: string): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_"));
  return { ...Object.fromEntries(kept), GIT_CEILING_DIRECTORIES: ceiling, GIT_TERMINAL_PROMPT: "0" };
}

// True when `path` is `base` or under it. Both are given with their links followed.
function within(base: string, path: string): boolean {
  const from = relative(base, path);
  return from === "" || (from !== ".." && !from.startsWith(`..${sep}`) && !isAbsolute(from));
}

// The folders of the workspace that hold a repository, to name them when the one asked for is not there.
function repositoriesIn(base: string, depth = DEPTH, under = ""): string[] {
  const entries = readdirSync(join(base, under), { withFileTypes: true });
  const folders = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."));
  const kept = folders.filter((entry) => entry.name !== "node_modules");
  const names = kept.map((entry) => join(under, entry.name));
  const here = names.filter((name) => existsSync(join(base, name, ".git")));
  const deeper = depth > 1 ? names.flatMap((name) => repositoriesIn(base, depth - 1, name)) : [];
  return [...here, ...deeper].slice(0, NAMED);
}

// The filters this repository's own configuration names, switched off. The person's own
// configuration is theirs and is left as it is: a filter they set for every repository still runs.
async function filtersOff(root: string, env: NodeJS.ProcessEnv, notes: string[]): Promise<string[]> {
  const asked = ["--includes", "--name-only", "-z", "--get-regexp", FILTERS];
  let named = await started(root, env, ["config", "--show-scope", ...asked]);
  // A Git too old to say where a line comes from: every filter is then switched off.
  const scoped = named.code === 0 || named.code === 1;
  if (!scoped) {
    named = await started(root, env, ["config", ...asked]);
  }
  // With the scope asked for, Git prints it before each name: scope, name, scope, name.
  const words = named.out.split("\0").filter((word) => word !== "");
  const theirs = (at: number): boolean => at % 2 === 1 && !PERSONS.includes(words[at - 1] ?? "");
  const keys = scoped ? words.filter((_, at) => theirs(at)) : words;
  const drivers = [...new Set(keys.map((key) => key.slice("filter.".length, key.lastIndexOf("."))))];
  if (drivers.some((name) => /[=\n]/.test(name))) {
    const why = "names a filter that cannot be switched off: it is not read.";
    throw new Error(`This repository's configuration ${why}`);
  }
  if (drivers.length > 0) {
    notes.push(
      `This repository's configuration names programs to run on its files (${drivers.join(", ")}). ` +
        "They are not run here, so a file they would rewrite can show as changed when it is not.",
    );
  }
  return drivers.flatMap((name) => [
    "-c", `filter.${name}.clean=`, "-c", `filter.${name}.smudge=`,
    "-c", `filter.${name}.process=`, "-c", `filter.${name}.required=false`,
  ]);
}

/** Open the repository at `folder` of the workspace, or the workspace itself when it is empty. */
export async function openRepository(workspace: string, folder: string): Promise<Repository> {
  const base = realpathSync(workspace);
  const where = folder === "" ? "Your workspace" : `"${folder}"`;
  if (!existsSync(resolve(base, folder))) {
    throw new Error(`${where} is not a folder of your workspace.`);
  }
  const at = realpathSync(resolve(base, folder));
  if (!within(base, at)) {
    throw new Error(`${where} is outside your workspace.`);
  }
  const env = environment(dirname(base));
  const asked = ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"];
  const found = await started(at, env, asked);
  const [top = "", own = "", shared = ""] = found.out.split("\n");
  if (found.code !== 0 || top === "" || own === "") {
    const others = repositoriesIn(base);
    const named = others.length === 0 ? "" : ` Repositories in your workspace: ${others.join(", ")}.`;
    throw new Error(`${where} is not in a Git repository that starts in your workspace.${named}`);
  }
  const root = realpathSync(top);
  const gitDir = realpathSync(own);
  if (![root, gitDir, realpathSync(resolve(at, shared))].every((path) => within(base, path))) {
    throw new Error(OUTSIDE);
  }
  const notes: string[] = [];
  const off = await filtersOff(root, env, notes);
  const tries = async (args: readonly string[]): Promise<string | null> => {
    const ended = await started(root, env, [...off, ...args]);
    return ended.code === 0 ? ended.out : null;
  };
  return {
    root,
    gitDir,
    notes,
    tries,
    async git(args) {
      const ended = await started(root, env, [...off, ...args]);
      if (ended.code !== 0) {
        throw new Error(ended.err.trim() || `Git ended with code ${ended.code}.`);
      }
      return ended.out;
    },
    async commit(name) {
      // A name is never taken for an option: one that begins like an option is refused.
      if (name.startsWith("-") || /[\s\0]/.test(name)) {
        throw new Error(`"${name}" is not the name of a commit, a branch or a tag.`);
      }
      const hash = await tries(["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
      if (hash !== null) {
        return hash.trim();
      }
      const any = await tries(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
      const none = "This repository has no commits yet.";
      throw new Error(any === null ? none : `There is no commit, branch or tag named "${name}" here.`);
    },
  };
}
