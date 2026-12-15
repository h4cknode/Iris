/**
 * The tasks of an agent: where each piece of work that outlasts a conversation stands. One file
 * per open task in the agent's memory, plain text a person can open and correct. Its first line
 * says where the task stands; the rest is its progress: what is done, what remains, and what is
 * needed to pick the work up cold.
 *
 * The agent is always shown its open tasks, by name and by where they stand. That list is read
 * from the files, so the two cannot disagree. A task's progress is read only when the agent picks
 * the work up, so a long job costs nothing while nobody works on it. It is a place to write, not a
 * rule: the agent decides what deserves one, and its person can tell it.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Tool, ToolSchema } from "../types.ts";
import { readable } from "./plain.ts";

/** How many tasks may be open at once, and how long a name, a state and a progress may be. */
export const TASKS = { open: 12, name: 40, state: 120, progress: 4_000 } as const;

/** One open task: its name, and where it stands. */
export type Task = { name: string; state: string };

// A name is also a file name, on every system: nothing in it can lead out of the folder.
const NAMED = /^[a-z0-9][a-z0-9-]*$/;

/** The open tasks kept in `folder`, an agent's memory, in the order of their names. */
export function tasksIn(folder: string): Task[] {
  const dir = join(folder, "tasks");
  const files = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".md")) : [];
  return files.sort().map((file) => {
    const [first = ""] = readFileSync(join(dir, file), "utf8").split("\n");
    return { name: file.slice(0, -".md".length), state: first.trim().slice(0, TASKS.state) };
  });
}

/** How its open tasks read to the agent, with the rest of its memory. Empty when it has none. */
export function tasksShown(folder: string): string {
  const open = tasksIn(folder);
  if (open.length === 0) {
    return "";
  }
  const title = `Your open tasks (${open.length} of ${TASKS.open}), with where each stands`;
  const lines = open.map((task) => `- ${task.name}: ${task.state}`);
  return `${title}. The progress of each is on file: pick_up reads it.\n${lines.join("\n")}`;
}

/** The tools an agent keeps its tasks with, over its memory `folder`. */
export function taskTools(folder: string): Tool[] {
  const fileOf = (name: string): string => join(folder, "tasks", `${name}.md`);
  const open = (): string => tasksIn(folder).map((task) => task.name).join(", ") || "none";
  // The file of a task that is open, or the reason there is none, with the ones there are.
  const kept = (given: unknown): string => {
    const name = nameOf(given);
    if (!existsSync(fileOf(name))) {
      throw new Error(`There is no open task named "${name}". Open now: ${open()}.`);
    }
    return fileOf(name);
  };
  return [
    {
      name: "track",
      needs: "read",
      description:
        "Keep where a piece of work stands, when it will outlast this conversation: a job of " +
        "several steps, something you wait on, work to carry on later. Name it, say in one line " +
        "where it stands, and write its progress: what is done and what shows it, what remains, " +
        "who owes what by when, and what you would " +
        "need to pick it up without remembering anything. Call it again as the work moves: the " +
        "new progress takes the place of the old. Your open tasks are always shown to you by name " +
        "and by where they stand; the progress is read with pick_up.",
      input: fields({
        name:
          `A short name in lowercase letters, digits and dashes, at most ${TASKS.name} characters, ` +
          "such as invoice-export. The name of an open task brings that task up to date.",
        state: "The current outcome and next step or decision, in one short, readable line of " +
          `at most ${TASKS.state} characters.`,
        progress: "What is done, what remains, what you need to go on. It replaces what was kept. " +
          `At most ${TASKS.progress} characters.`,
      }),
      async run(input) {
        const name = nameOf(input.name);
        const state = lineOf(input.state);
        const progress = String(input.progress ?? "").replaceAll("\r\n", "\n").trim();
        readable(progress);
        if (progress.length > TASKS.progress) {
          const most = `at most ${TASKS.progress} characters; this is ${progress.length}`;
          throw new Error(`The progress of a task is ${most}. Keep what you need to go on.`);
        }
        const fresh = !existsSync(fileOf(name));
        if (fresh && tasksIn(folder).length >= TASKS.open) {
          const full = `You have ${TASKS.open} open tasks, which is the most`;
          throw new Error(`${full}: finish one first. Open now: ${open()}.`);
        }
        mkdirSync(join(folder, "tasks"), { recursive: true });
        writeFileSync(fileOf(name), `${state}\n\n${progress}\n`);
        const count = `${tasksIn(folder).length} of ${TASKS.open} tasks open`;
        return `Kept: ${name} is ${fresh ? "open" : "up to date"} (${count}).`;
      },
    },
    {
      name: "pick_up",
      needs: "read",
      looks: true,
      description: "Read the progress you kept for one of your open tasks, before you go on with it.",
      input: fields({ name: "The name of the task, as your open tasks show it." }),
      async run(input) {
        const file = kept(input.name);
        const how = { dateStyle: "medium", timeStyle: "short" } as const;
        const when = statSync(file).mtime.toLocaleString("en-GB", how);
        return `Last brought up to date on ${when}.\n\n${readFileSync(file, "utf8").trim()}`;
      },
    },
    {
      name: "finish_task",
      needs: "read",
      description:
        "Close one of your open tasks, when its work is done or was called off: it leaves your " +
        "open tasks, and its progress is removed.",
      input: fields({ name: "The name of the task, as your open tasks show it." }),
      async run(input) {
        rmSync(kept(input.name));
        return `Closed. Open now: ${open()}.`;
      },
    },
  ];
}

// The name of a task as it is kept: short, and made only of what a file name can always hold.
function nameOf(given: unknown): string {
  const name = String(given ?? "").trim();
  if (!NAMED.test(name) || name.length > TASKS.name) {
    const how = `lowercase letters, digits and dashes, at most ${TASKS.name} characters`;
    throw new Error(`A task is named in ${how}: "${name}" is not.`);
  }
  return name;
}

// Where a task stands: one line, short, with nothing in it a person could not see.
function lineOf(given: unknown): string {
  const state = String(given ?? "").replace(/\s*\n\s*/g, " ").trim();
  readable(state);
  if (state === "" || state.length > TASKS.state) {
    const most = `at most ${TASKS.state} characters`;
    throw new Error(`Say where the task stands in one line of ${most}; this is ${state.length}.`);
  }
  return state;
}

function fields(described: Record<string, string>): ToolSchema {
  const properties: ToolSchema["properties"] = {};
  for (const [name, description] of Object.entries(described)) {
    properties[name] = { type: "string", description };
  }
  return { type: "object", properties, required: Object.keys(described), additionalProperties: false };
}
