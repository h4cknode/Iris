/**
 * Running an extension's program. The core knows six commands of it and nothing about what is
 * behind them. `run <tool>` does the work of a tool: its input arrives as JSON on standard input,
 * what it prints is the result, and any exit but zero is a failure. `run listen` stays up and
 * prints one JSON line for each thing the person says to an agent. `run deliver` is given
 * something to take to the person, as JSON, and exits with zero once it has. `run ring` is given a
 * device and what to ring it with, the same way. The two that talk to a service for the person,
 * `run model` and `run login`, are in service.ts.
 *
 * The program finds what it was given in its environment, and with it EXTENSION_DIR: its folder
 * in Iris's home, the one place where it may keep files of its own.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createInterface } from "node:readline";
import type { ToolScope, Heard, Reach, Tool, ToolSchema } from "../types.ts";
import { leaveNote, secretsOf } from "./folder.ts";
import type { Extension, ToolEntry } from "./folder.ts";

// How much of what a program prints is kept, and how long a tool may take.
const KEPT = 200_000;
const TOOL_SECONDS = 120;
const REACHES: readonly Reach[] = ["read", "write", "shell"];
// Never handed to a program: the credentials Iris itself runs on.
const WITHHELD = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

/** Where a command runs, how long it may take, and what stops it early. */
export type Limits = { scope?: ToolScope; cwd: string; seconds: number; signal?: AbortSignal };

/**
 * Run one command of an extension's program to its end, giving it `input` on standard input.
 * Resolves to what it printed; rejects when it could not start, was stopped, or did not exit zero.
 */
export function run(extension: Extension, command: string, input: string, limits: Limits): Promise<string> {
  return new Promise((done, failed) => {
    const child = start(extension, command, limits.cwd, limits.scope);
    let output = "";
    let stopped: string | null = null;
    const stop = (why: string): void => {
      stopped ??= why;
      end(extension, child.pid);
    };
    const onAbort = (): void => stop("stopped");
    const timer = setTimeout(() => stop(`stopped after ${limits.seconds} seconds`), limits.seconds * 1000);
    limits.signal?.addEventListener("abort", onAbort, { once: true });
    if (limits.signal?.aborted === true) {
      onAbort();
    }
    const settle = (act: () => void): void => {
      clearTimeout(timer);
      limits.signal?.removeEventListener("abort", onAbort);
      act();
    };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        output = (output + chunk).slice(-KEPT);
      });
    }
    child.on("error", (error) => settle(() => failed(error)));
    child.on("close", (code) => {
      settle(() => {
        const why = stopped ?? (code === 0 ? null : `exit code ${code}`);
        if (why !== null) {
          failed(new Error(`${output}\n[${why}]`.trimStart()));
        } else {
          done(output === "" ? "(no output)" : output);
        }
      });
    });
    // A program that does not read its input must not take Iris down with it.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** A tool as a description gives it: a call runs the program's command of that name, to its end. */
export function toolOf(extension: Extension, entry: ToolEntry, scope?: ToolScope): Tool {
  const properties: ToolSchema["properties"] = {};
  for (const [field, description] of Object.entries(entry.input ?? {})) {
    properties[field] = { type: "string", description };
  }
  return {
    name: entry.name,
    description: entry.about,
    ...(entry.draftAction === "read" || entry.draftAction === "draft" || entry.draftAction === "submit"
      ? { draftAction: entry.draftAction } : {}),
    input: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
    // One that does not say how far it reaches is taken to reach as far as a command can.
    needs: entry.needs !== undefined && REACHES.includes(entry.needs) ? entry.needs : "shell",
    // Only the word true: a tool that half says it only looks is taken to act.
    ...(entry.looks === true ? { looks: true as const } : {}),
    run: (input, workspace, signal) => {
      if (entry.sessionScoped === true && !scope) throw Error("Missing tool scope");
      return run(extension, entry.name, JSON.stringify(input), { cwd: workspace, seconds: TOOL_SECONDS, signal, scope });
    },
  };
}

/**
 * Have a channel's program listen until it ends or `signal` aborts. Each line it prints for an
 * agent goes to `heard`; what it says of itself goes to `said`. Resolves to true when the program
 * ended by itself: that is then said, to `said` and in the note the person reads.
 */
export async function listenTo(
  extension: Extension,
  heard: (channel: string, line: Heard) => void,
  signal: AbortSignal,
  said?: (line: string) => void,
): Promise<boolean> {
  // The note is the word of the program that runs: the one that starts writes its own.
  leaveNote(extension.dir, null);
  const child = start(extension, "listen", extension.dir);
  const leave = (): void => end(extension, child.pid);
  signal.addEventListener("abort", leave, { once: true });
  if (signal.aborted) {
    leave();
  }
  child.stdin.on("error", () => {});
  child.stdin.end();
  // What it says of itself is passed on: a channel that hears nothing must be able to say why.
  let last = "";
  createInterface({ input: child.stderr }).on("line", (line) => {
    last = line;
    said?.(`${extension.name}: ${line}`);
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    const told = lineOf(line);
    try {
      if (told !== null) {
        heard(extension.name, told);
      }
    } catch (error) {
      // The log did not take it. Said, so that it is not lost without a word; and whoever keeps
      // the agents awake is not brought down by one line.
      const why = error instanceof Error ? error.message : String(error);
      said?.(`${extension.name}: a line it heard could not be taken, and is lost: ${why}`);
    }
  });
  await new Promise<void>((ended) => {
    child.on("close", () => ended());
    child.on("error", (error) => {
      // It could not even start. Why goes where a line of its own would have gone.
      last = error.message;
      said?.(`${extension.name}: ${last}`);
      ended();
    });
  });
  signal.removeEventListener("abort", leave);
  if (signal.aborted) {
    leaveNote(extension.dir, null);
    return false;
  }
  // It fell. Not in silence: the log says so, and so does the note, until it is up again.
  const why = last === "" ? "" : `: ${last}`;
  said?.(`${extension.name}: its program stopped listening, and is started again`);
  leaveNote(extension.dir, `Its program stopped${why}\nIt is started again by itself.`);
  return true;
}

// What a channel's program printed, when it is a line for an agent. Anything else is not for us.
function lineOf(line: string): Heard | null {
  try {
    const said = JSON.parse(line) as Partial<Heard> | null;
    const whole = typeof said?.agent === "string" && typeof said.text === "string";
    // Where a check was made is Iris's to say: a program's line never carries it.
    const { madeIn: _, ...heard } = said ?? {};
    return whole ? (heard as Heard) : null;
  } catch {
    return null;
  }
}

/** Start one command of an extension's program, apart, so that ending it also ends what it started. */
export function start(extension: Extension, command: string, cwd: string, scope?: ToolScope) {
  mkdirSync(extension.dir, { recursive: true, mode: 0o700 });
  const given = { ...secretsOf(extension.dir), EXTENSION_DIR: extension.dir };
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of WITHHELD) {
    delete env[name];
  }
  // What the person gave this extension is its own, a key under one of those names included.
  Object.assign(env, given);
  delete env.IRIS_TOOL_SCOPE;
  if (scope) env.IRIS_TOOL_SCOPE = JSON.stringify(scope);
  const [program = "", ...args] = extension.argv;
  return spawn(program, [...args, command], { cwd, env, ...extension.host.apart, stdio: "pipe" });
}

/** End a program of an extension that was started, with everything it started. */
export function end(extension: Extension, pid: number | undefined): void {
  extension.host.end(pid);
}
