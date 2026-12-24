/**
 * An extension as its folders hold it. Its description and its program are in one place: beside
 * Iris's code for the ones Iris comes with, in Iris's home for the person's own. What it was
 * given, and what it keeps, is always in its folder in the home. Reading and writing those
 * folders is all this file does; running the program is program.ts.
 */
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DraftAction, Host, Offered, Reach, Setting } from "../types.ts";

/** What the extensions ask of the machine: how a program is found there, started and ended. */
export type Machine = Pick<Host, "programs" | "starts" | "apart" | "end">;

/**
 * A tool as `extension.json` describes it. `every` is the rhythm of a check, a tool an agent made
 * that Iris runs by itself: 5m, 2h, 1d. `looks` says it only brings information and changes
 * nothing, so that a suggested follow-up may use it; the tools an agent makes cannot say it.
 */
export type ToolEntry = {
  sessionScoped?: boolean;
  draftAction?: DraftAction;
  name: string;
  about: string;
  input?: Record<string, string>;
  needs?: Reach;
  every?: string;
  looks?: boolean;
};

// A setting as it is described: in a few words, or with what kind of thing it is as well. One
// that is `optional` may be left out: the extension is used without it.
type Asked = string | { about?: string; kind?: Setting["kind"]; optional?: boolean };

/**
 * A model as `extension.json` describes it: its name, and how much it reads in one request. That
 * is a number, or the name of a setting that holds it, for a model whose size only its person knows.
 */
export type ModelEntry = Pick<Offered, "name" | "free" | "tools" | "unavailable"> & {
  about?: string; window?: number | string;
};

/**
 * What `extension.json` holds. `login` says, in a few words, what signing in to it is. `script`
 * names its program when that is a file for Bun: it is then run by the Bun that runs Iris, the
 * same way on every system, and the folder needs no program named run. `channel` is a way to
 * reach the person and to hear them; `news` is a program kept listening only to say what happens.
 * `working` is for a channel that can show the person an agent is at work: its `deliver` is then
 * handed a "working" while that is so. `rings` names the service whose devices it can ring.
 */
export type Manifest = {
  about?: string;
  script?: string;
  channel?: boolean;
  working?: boolean;
  suggestionsSetting?: string;
  news?: boolean;
  rings?: string;
  tools?: ToolEntry[];
  models?: ModelEntry[];
  /** Its models take the pictures a tool shows: its program reads each file a result names. */
  sees?: boolean;
  catalog?: boolean;
  login?: string;
  logout?: boolean;
  settings?: Record<string, Asked>;
};

/**
 * One extension. `program` is the folder with its description and its program; `dir` is its
 * folder in Iris's home, with what it was given and what its program keeps. For a person's own
 * they are the same folder. `argv` is what starts its program, on the machine `host`. `problem`
 * is why it cannot be used as it is, when it cannot.
 */
export type Extension = {
  name: string;
  program: string;
  dir: string;
  manifest: Manifest | null;
  argv: readonly string[];
  host: Machine;
  problem: string | null;
};

/** Why an extension that asks for a sign-in cannot be used before it. */
export const UNSIGNED = "it still needs you to sign in";

/**
 * Every extension there is, usable or not: the ones in `shipped`, which Iris comes with, then
 * the person's own in `home`. A name Iris comes with is Iris's: the folder of that name in the
 * home holds what it was given, and no program of its own.
 */
export function found(home: string, host: Machine, shipped?: string): Extension[] {
  const ours = shipped === undefined ? [] : folders(shipped);
  const theirs = folders(home).filter((name) => !ours.includes(name));
  return [
    ...ours.map((name) => read(name, join(shipped ?? "", name), join(home, name), host)),
    ...theirs.map((name) => read(name, join(home, name), join(home, name), host)),
  ];
}

function folders(root: string): string[] {
  const entries = existsSync(root) ? readdirSync(root, { withFileTypes: true }) : [];
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

// An extension as its folders describe it, or what is wrong with them.
function read(name: string, program: string, dir: string, host: Machine): Extension {
  const broken = (problem: string): Extension => {
    return { name, program, dir, manifest: null, argv: [], host, problem };
  };
  if (!/^[\w-]+$/.test(name)) {
    return broken("its name is not letters, digits, - and _ only");
  }
  // The description is read first only to learn whether it names its program: what is wrong with
  // the program is still said before what is wrong with the description.
  let manifest: Manifest;
  let unread: string | null = null;
  try {
    manifest = JSON.parse(readFileSync(join(program, "extension.json"), "utf8")) as Manifest;
  } catch (error) {
    manifest = {};
    unread = `extension.json cannot be read: ${error instanceof Error ? error.message : String(error)}`;
  }
  const argv = startOf(program, manifest.script, host);
  if (typeof argv === "string" || unread !== null) {
    return broken(typeof argv === "string" ? argv : (unread ?? ""));
  }
  try {
    const needed = settingsOf({ dir, manifest }).filter((setting) => setting.optional !== true);
    const missing = needed.filter((setting) => !setting.set);
    // One that names settings is left alone until it has them all, and one that asks the person
    // to sign in until they have.
    const needs = missing.map((setting) => setting.name).join(", ");
    const unsigned = manifest.login !== undefined && signedOf(dir) === null;
    let problem: string | null = null;
    if (missing.length) problem = `it still needs ${needs}`;
    else if (unsigned) problem = UNSIGNED;
    return { name, program, dir, manifest, argv, host, problem };
  } catch (error) {
    return broken(`extension.json cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// What starts the program in `folder`: the script its description names, run by the Bun that runs
// Iris, or its own program under one of the names it may have on this machine. A string is why
// it cannot be started, said when the extension is listed and not when it is first used.
function startOf(folder: string, script: string | undefined, host: Machine): string[] | string {
  if (script !== undefined) {
    const file = join(folder, script);
    const gone = `its description names the script ${script}, which is not in its folder`;
    return existsSync(file) ? [process.execPath, file] : gone;
  }
  const names = host.programs;
  const file = names.map((name) => join(folder, name)).find((each) => existsSync(each));
  if (file === undefined) {
    return `it has no program named ${names.join(" or ")}`;
  }
  try {
    accessSync(file, constants.X_OK);
  } catch {
    return "its file named run is not marked as a program: chmod +x run";
  }
  return host.starts(file);
}

/** The settings an extension names, with what each is set to. A secret's value is never given. */
export function settingsOf(extension: Pick<Extension, "dir" | "manifest">): Setting[] {
  const given = secretsOf(extension.dir);
  return Object.entries(extension.manifest?.settings ?? {}).map(([name, asked]) => {
    const about = typeof asked === "string" ? asked : (asked.about ?? "");
    const kind = typeof asked === "string" ? "text" : (asked.kind ?? "text");
    const value = given[name] ?? "";
    const shown = value === "" || kind === "secret" ? null : value;
    const spare = typeof asked !== "string" && asked.optional === true ? { optional: true } : {};
    return { name, about, kind, set: value !== "", value: shown, ...spare };
  });
}

/** Static offerings or the last complete catalog published by the provider. */
export function modelsOf(extension: Extension): ModelEntry[] {
  if (!extension.manifest?.catalog) return extension.manifest?.models ?? [];
  const file = join(extension.dir, "models.json");
  if (!existsSync(file)) return [];
  try {
    const entries = JSON.parse(readFileSync(file, "utf8")) as ModelEntry[];
    return Array.isArray(entries) ? entries.filter(m => m && typeof m.name === "string") : [];
  } catch {
    // Opening the provider fetches a fresh catalog, including after damage to its local copy.
    return [];
  }
}

/** How much a model reads in one request, in tokens: as its description says, or as a setting does. */
export function windowOf(extension: Pick<Extension, "dir">, entry: ModelEntry): number | undefined {
  const given = typeof entry.window === "string" ? secretsOf(extension.dir)[entry.window] : entry.window;
  const said = given === undefined ? undefined : Number(given);
  return said !== undefined && Number.isInteger(said) && said > 0 ? said : undefined;
}

/**
 * What an extension was given, from the NAME=value lines of its `secrets` file. They reach its
 * program and nothing else: not the model, not the log, not another extension.
 */
export function secretsOf(dir: string): Record<string, string> {
  const file = join(dir, "secrets");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  const pairs = lines.flatMap((line) => {
    const at = line.indexOf("=");
    return at > 0 && !line.startsWith("#") ? [[line.slice(0, at).trim(), line.slice(at + 1).trim()]] : [];
  });
  return Object.fromEntries(pairs);
}

/** When what an extension was given last changed. A program that listens is started again then. */
export function givenAt(dir: string): number {
  return statSync(join(dir, "secrets"), { throwIfNoEntry: false })?.mtimeMs ?? 0;
}

/**
 * Give an extension one of the settings it names: a NAME=value line in a file that is the
 * owner's alone. A name it does not have is refused, so that a slip is not kept in silence. An
 * empty value takes away a setting that may be left out, and is refused for any other.
 */
export function give(extension: Extension, name: string, value: string | null): void {
  const names = Object.keys(extension.manifest?.settings ?? {});
  if (!names.includes(name)) {
    const has = names.length === 0 ? "It has none" : `It has: ${names.join(", ")}`;
    throw new Error(`${extension.name} has no setting named "${name}". ${has}`);
  }
  const asked = settingsOf(extension).find((setting) => setting.name === name);
  const empty = value === null || value.trim() === "";
  if (!empty && name === extension.manifest?.suggestionsSetting && !["on", "off"].includes(value.trim())) {
    throw new Error(name + " accepts on or off.");
  }
  if (value !== null && (/[\r\n]/.test(value) || (empty && asked?.optional !== true))) {
    throw new Error("a setting is one line, and not an empty one");
  }
  if (!empty && asked?.kind === "number" && !/^[1-9]\d*$/.test(value.trim())) {
    throw new Error(`${name} is a whole number, such as 64000`);
  }
  mkdirSync(extension.dir, { recursive: true, mode: 0o700 });
  const file = join(extension.dir, "secrets");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  const others = lines.filter((line) => line !== "" && !line.startsWith(`${name}=`));
  const kept = empty ? others : [...others, `${name}=${value.trim()}`];
  // Written beside it and moved into place: whoever reads the file never finds half of it.
  writeFileSync(`${file}.new`, kept.map((line) => `${line}\n`).join(""), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

/**
 * Who is signed in to an extension, in the one line its program leaves in the file `login`. The
 * file being there is what "signed in" means: the program removes it when its credentials are
 * refused for good. It never holds a secret.
 */
export function signedOf(dir: string): string | null {
  const file = join(dir, "login");
  const [line = ""] = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  return existsSync(file) ? line.trim() || "signed in" : null;
}

/**
 * What a channel has to say to the person, in the file `note`: what its program asks them to do
 * next, or how it is. It is the program's word while it listens, and Iris's when it fell.
 */
export function noteOf(dir: string): string | null {
  const file = join(dir, "note");
  const note = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  return note === "" ? null : note;
}

/** Leave a note in the program's place, or take away the one that is there. */
export function leaveNote(dir: string, note: string | null): void {
  const file = join(dir, "note");
  if (note === null) {
    rmSync(file, { force: true });
  } else if (existsSync(dir)) {
    writeFileSync(file, `${note}\n`, { mode: 0o600 });
  }
}
