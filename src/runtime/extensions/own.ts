/**
 * The tools an agent makes for itself. Each is a folder in the agent's own folder in Iris's home,
 * in the shape of an extension: a description and one script for Bun, which the agent writes
 * through `make_tool`. The folders are read again at every use, so a tool made during a run is in
 * the agent's hands at its next step. They are given to the agent that made them and to no other,
 * and whatever their description says they reach as far as a command: they are code it wrote.
 * One that is given a rhythm is a check, which Iris runs by itself: checks.ts.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PersonalTool, Tool, ToolSchema } from "../types.ts";
import { found } from "./folder.ts";
import type { Extension, Machine, ToolEntry } from "./folder.ts";
import { toolOf } from "./program.ts";

/** How many tools an agent may have made, how long a description may be, and the shortest rhythm. */
export const OWN = { most: 40, about: 500, least: 60_000 } as const;

/** What a check leaves in its folder: when it last ran and whether it spoke, and why it failed. */
export const RAN = "ran";
export const FAILED = "failed";
/** Beside them, the conversation a check was made in: what it prints returns there. */
export const MADE_IN = "made_in";

// A name that tells them apart at a glance, and can never be that of a tool Iris or an extension
// brings. It is also the name of a folder, on every system.
const NAMED = /^my_[a-z][a-z0-9_]{0,39}$/;
const FIELD = /^[a-z][a-z0-9_]*$/;
const SCRIPT = "tool.ts";
const MISNAMED = "its folder is not named my_ and then lowercase letters, digits or _";
const UNIT: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/**
 * The tools an agent made, kept in `root`, and the two it makes and drops them with. `madeIn` is
 * the conversation the agent is working in, kept with a check it makes now.
 */
export function ownTools(root: string, host: Machine, madeIn?: string): Tool[] {
  const made = kept(root, host).flatMap((each) => {
    const entry = entryOf(each);
    const usable = each.problem === null && entry !== undefined;
    // Whatever it says of itself, it reaches as far as a command and may act: the agent wrote it.
    if (!usable) return [];
    const { looks: _, ...tool } = toolOf(each, entry);
    return [{ ...tool, needs: "shell" as const }];
  });
  return [...made, ...makers(root, host, madeIn)];
}

/** The conversation a check was made in, or null when its folder does not say. */
export function madeIn(dir: string): string | null {
  const path = join(dir, MADE_IN);
  return existsSync(path) ? readFileSync(path, "utf8").trim() || null : null;
}

/** The checks among the tools kept in `root`: the ones with a rhythm, and how often each runs. */
export function checksIn(root: string, host: Machine): { extension: Extension; everyMs: number }[] {
  return kept(root, host).flatMap((each) => {
    const everyMs = each.problem === null ? rhythmOf(entryOf(each)?.every) : null;
    return everyMs === null ? [] : [{ extension: each, everyMs }];
  });
}

/**
 * What an agent made, as its person reads it: each tool, how often it runs when it is a check,
 * what it does or why it cannot be used, and its folder.
 */
export function personalTools(root: string, host: Machine): PersonalTool[] {
  return kept(root, host).map(each => {
    const failed = join(each.dir, FAILED);
    return { name: each.name, version: version(each.dir), about: each.manifest?.about ?? "", folder: each.dir,
      every: entryOf(each)?.every, problem: each.problem,
      stopped: existsSync(failed) ? readFileSync(failed, "utf8") : null };
  });
}

export function madeShown(personal: PersonalTool[]): string {
  const lines = personal.map(tool => {
    const rhythm = !tool.problem && tool.every ? `every ${tool.every} · ` : "";
    const stopped = tool.stopped ? `\n  stopped since it failed: ${tool.stopped}` : "";
    return `${tool.name}  ${rhythm}${tool.problem ? "cannot be used: " + tool.problem : tool.about}\n  ${tool.folder}${stopped}`;
  });
  return lines.length === 0 ? "It has made no tool of its own yet." : lines.join("\n");
}

// A replaced tool keeps its name. Confirm removal against the definition that was shown.
function version(dir: string): string {
  return [dir, join(dir, "extension.json"), join(dir, SCRIPT)].map(path => {
    const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
    return stat ? stat.ino + "/" + (path === dir ? stat.birthtimeNs : stat.mtimeNs) : "";
  }).join(":");
}

export function dropPersonal(root: string, host: Machine, name: string, expected?: string): string {
  const installed = kept(root, host);
  const tool = installed.find(each => each.name === name);
  if (!tool) throw new Error(`You have no tool named ${name}. Yours: ${installed.map(t => t.name).join(", ") || "none"}.`);
  if (expected !== undefined && version(tool.dir) !== expected) {
    throw new Error("The tool changed. Review it before confirming removal.");
  }
  rmSync(tool.dir, { recursive: true });
  return `Dropped ${name}. It is gone from your tools at your next step.`;
}

// The tool a folder is for: the one in its description that is called as the folder is.
function entryOf(extension: Extension): ToolEntry | undefined {
  return extension.manifest?.tools?.find((tool) => tool.name === extension.name);
}

// How often a check runs, in milliseconds, from words such as 5m, 2h or 1d. Null for a tool that
// is no check. Throws on anything else: a rhythm nobody can read must not pass for none.
function rhythmOf(every: string | undefined): number | null {
  const typed = (every ?? "").trim();
  const [, count, unit = ""] = /^(\d+)([mhd])$/.exec(typed) ?? [];
  const ms = Number(count) * (UNIT[unit] ?? Number.NaN);
  if (typed !== "" && !(ms >= OWN.least)) {
    throw new Error(`"${typed}" is not a rhythm: write it as 5m, 2h or 1d, at least 1m`);
  }
  return typed === "" ? null : ms;
}

// Every folder there, with why it cannot be used when it cannot: its name, what an extension can
// have wrong, a description with no tool called as its folder is, or a rhythm nobody can read.
function kept(root: string, host: Machine): Extension[] {
  return found(root, host).map((each) => {
    const entry = entryOf(each);
    let wrong = entry === undefined ? `its description has no tool named ${each.name}` : null;
    try {
      rhythmOf(entry?.every);
    } catch (error) {
      wrong = error instanceof Error ? error.message : String(error);
    }
    return { ...each, problem: NAMED.test(each.name) ? (each.problem ?? wrong) : MISNAMED };
  });
}

// The two tools an agent makes and drops its own with. Both reach as far as a command: making a
// tool is writing code that will run.
function makers(root: string, host: Machine, madeIn?: string): Tool[] {
  const names = (): string[] => kept(root, host).map((each) => each.name);
  const count = (): string => `You have ${names().length} of your own, of ${OWN.most} at most.`;
  return [
    {
      name: "make_tool",
      description:
        "Make yourself a tool: a small program you call by name from now on, in every conversation. " +
        "Make one when the person asks for something they will ask again, or when you find yourself " +
        "doing the same steps for them again. It is yours alone and stays until you drop it. It is " +
        "among your tools from your next step: try it at once, on something real. Made again under " +
        "the same name it is replaced, which is how you correct one. Given a rhythm it is a check: " +
        "Iris runs it by itself, to watch whether something happened. Tell them what you made.",
      input: texts(["every"], {
        name: "Its name: lowercase letters, digits and _. You will call it my_<name>.",
        about:
          `What it does and when to use it, at most ${OWN.about} characters. You read this at every ` +
          "step, as you read this line now: keep it short and exact.",
        input:
          "What it is given, one line for each field, as `field: what it is`. Every field is text. " +
          "Empty when it needs nothing.",
        code:
          "The program: TypeScript for Bun, in one file. It runs once for each call, in your " +
          "workspace, and has two minutes. It reads what it is given with `await Bun.stdin.json()`, " +
          "an object with the fields above. What it prints is the result. To fail, print why and " +
          "exit with a code other than 0. It may keep files of its own in the folder named by " +
          "`process.env.EXTENSION_DIR`.",
        every:
          "Left out for a tool only you call. For a check, how often Iris runs it with nobody " +
          "calling: 5m, 2h or 1d, at least 1m. A check is for what only a program can tell, whether " +
          "something happened: a file changed, a line appeared. It is not a clock: to be woken at " +
          "a time, once or again and again, set a timer. A check takes no input. What it prints " +
          "wakes you, as news in this conversation, where you made it, and every waking costs: it " +
          "must print nothing when nothing is new, and keep what it saw last in `EXTENSION_DIR` to " +
          "tell. After it woke you it rests ten minutes. If it fails you are told once, and it " +
          "waits to be made again.",
      }),
      needs: "shell",
      run: async (input) => {
        const name = nameOf(input.name);
        const about = String(input.about).trim();
        if (about === "" || about.length > OWN.about) {
          throw new Error(`Say what it does in 1 to ${OWN.about} characters: you wrote ${about.length}.`);
        }
        const fields = fieldsOf(String(input.input));
        const every = String(input.every ?? "").trim();
        if (rhythmOf(every) !== null && Object.keys(fields).length > 0) {
          throw new Error("A check runs with nobody calling, so it takes no input: leave one empty.");
        }
        const code = String(input.code);
        try {
          new Bun.Transpiler({ loader: "ts" }).transformSync(code);
        } catch (error) {
          const why = error instanceof Error ? error.message : String(error);
          const line = (error as { position?: { line?: number } }).position?.line;
          const where = line === undefined ? "" : ` at line ${line}`;
          throw new Error(`The code cannot be read as TypeScript, so nothing was kept: ${why}${where}.`);
        }
        const replaced = names().includes(name);
        if (!replaced && names().length >= OWN.most) {
          throw new Error(`${count()} Drop one you no longer use, then make this one.`);
        }
        const dir = join(root, name);
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(join(dir, SCRIPT), code);
        // What the one before it left is not this one's: it starts with a clean slate.
        for (const left of [RAN, FAILED, MADE_IN]) {
          rmSync(join(dir, left), { force: true });
        }
        if (every !== "" && madeIn !== undefined) {
          // Where it was asked for: what it prints is heard there, with what was said of it.
          writeFileSync(join(dir, MADE_IN), madeIn);
        }
        // The description last, and moved into place: a tool is there whole, or not there.
        const entry = { name, about, input: fields, ...(every === "" ? {} : { every }) };
        const described = { script: SCRIPT, about, tools: [entry] };
        writeFileSync(join(dir, "extension.json.new"), `${JSON.stringify(described, null, 2)}\n`);
        renameSync(join(dir, "extension.json.new"), join(dir, "extension.json"));
        const did = `${replaced ? "Replaced" : "Made"} ${name}. It is among your tools from your next step.`;
        return `${did} Its files are in ${dir}. ${count()}`;
      },
    },
    {
      name: "drop_tool",
      description: "Drop a tool you made, for good: one you no longer use, or one that was a mistake.",
      input: texts([], { name: "The tool, by the name you call it." }),
      needs: "shell",
      run: async input => dropPersonal(root, host, nameOf(input.name)),
    },
  ];
}

// The name of a tool of the agent's own, from what it wrote: with or without the my_ before it.
function nameOf(given: unknown): string {
  const typed = String(given).trim();
  const name = typed.startsWith("my_") ? typed : `my_${typed}`;
  if (!NAMED.test(name)) {
    throw new Error(`"${typed}" cannot be a tool's name: lowercase letters, digits and _, at most 40.`);
  }
  return name;
}

// The fields a tool is given, from the lines the agent wrote: `field: what it is`.
function fieldsOf(lines: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of lines.split("\n").map((each) => each.trim())) {
    const at = line.indexOf(":");
    const [field, what] = [line.slice(0, Math.max(at, 0)).trim(), line.slice(at + 1).trim()];
    if (line !== "" && (!FIELD.test(field) || what === "")) {
      const how = "Write each as `field: what it is`, the field in lowercase letters, digits and _.";
      throw new Error(`"${line}" is not a field. ${how}`);
    }
    if (line !== "") {
      fields[field] = what;
    }
  }
  return fields;
}

// The input of a tool whose fields are all text, and all needed but the ones in `optional`.
function texts(optional: string[], fields: Record<string, string>): ToolSchema {
  const properties: ToolSchema["properties"] = {};
  for (const [name, description] of Object.entries(fields)) {
    properties[name] = { type: "string", description };
  }
  const required = Object.keys(fields).filter((name) => !optional.includes(name));
  return { type: "object", properties, required, additionalProperties: false };
}
