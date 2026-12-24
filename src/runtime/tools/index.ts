/**
 * The tools: what the agent can do in its workspace. It can look (read, list, search), change
 * files (write, edit) and run commands (shell). Every tool declares its reach; this block
 * runs whatever it is asked to, and the permissions block decides who may ask.
 */
import { realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { ToolCall, ToolResult, ToolSchema, Tools } from "../types.ts";
import { edit } from "./edit.ts";
import { list, read, search, write } from "./files.ts";
import { look } from "./look.ts";
import { HIDDEN, hidden, WRITES_MARK } from "./secrets.ts";
import { shellOn } from "./shell.ts";
import type { Shell } from "./shell.ts";
import { isAssigned } from "./choices.ts";
import { MAX_OUTPUT } from "./tool.ts";
import type { Tool } from "./tool.ts";

export type { Tool } from "./tool.ts";
export { MAX_OUTPUT } from "./tool.ts";
export { DEFAULT_TOOL_ASSIGNMENTS, editedAssignments, isAssigned, toolChoices, validateToolIds } from "./choices.ts";

const readers = [read, list, search];
export function workspaceTools(host: Shell, sees = false): Tool[] {
  // Only a model that takes pictures has something to look with.
  return [...readers, ...(sees ? [look] : []), write, edit, shellOn(host)];
}

/**
 * Build the tools over one workspace folder, on the machine `host`: its shell is the one commands
 * run in. `extra` adds tools to the six built in. `live` adds the ones that may change while a
 * run is at work: it is asked again at every use, so a tool made at one step is there at the next.
 */
export function createTools(options: {
  root: string;
  host: Shell;
  assignments?: readonly string[] | null;
  extra?: readonly Tool[];
  live?: () => readonly Tool[];
  fullAccess?: boolean;
  /** The agent's model takes pictures: without it there is nothing to look with. */
  sees?: boolean;
  /** A follow-up button requests information only. It cannot perform a write or external action. */
  informational?: boolean;
  /** A draft assignment may only use classified operations of its chosen connector. */
  draftConnector?: string;
  /** A private repository review has only the built-in file readers, even if others share its process. */
  review?: { available(): boolean; read(path: string): void };
  /** How many bytes of a result the agent's model has room for now. Without it, for all of any. */
  room?: () => number;
}): Tools {
  // A folder that is gone fails the run with what to do, not with the system's own words.
  if (statSync(options.root, { throwIfNoEntry: false })?.isDirectory() !== true) {
    const how = "Give the agent another folder (iris folder), or put this one back.";
    throw new Error(`The folder this agent works in is not there: ${resolve(options.root)}. ${how}`);
  }
  // Resolved once: a link that points out of the workspace must not move the boundary later.
  const root = realpathSync(resolve(options.root));
  const selected = (tool: Tool): boolean => {
    if (!isAssigned(options.assignments ?? null, tool)) return false;
    if (options.draftConnector === undefined) return true;
    return tool.assignment === `extension/${options.draftConnector}/${tool.name}` && !!tool.draftAction;
  };
  const built = workspaceTools(options.host, options.sees === true);
  const fixed = [...built, ...(options.extra ?? [])].filter(selected);
  // A suggested follow-up only looks: the tools that say so, and the list of timers, which can also
  // cancel one and is held to looking below. The tools an agent made never count: it wrote them.
  const looking = (tool: Tool): boolean => tool.looks === true || tool.name === "timers";
  const every = (): Tool[] => [...fixed, ...(options.live?.() ?? []).filter(selected)];
  const all = (): Tool[] => {
    if (options.review) return readers.filter(selected);
    if (options.informational) return fixed.filter(looking);
    return every();
  };
  return {
    // Everything about a tool but the function that does its work.
    specs: () => all().map(({ run: _work, assignment: _selection, ...spec }) => spec),
    async execute(call: ToolCall, signal: AbortSignal): Promise<ToolResult> {
      const told = (given: string, isError: boolean): ToolResult => {
        const output = clip(hidden(given));
        const whole = options.room === undefined || Buffer.byteLength(output) <= options.room();
        return { callId: call.id, output, isError, whole };
      };
      const fail = (output: string): ToolResult => told(output, true);
      if (options.review && !options.review.available()) {
        return fail("The repository approved for this review is no longer available.");
      }
      if (options.informational && call.name === "timers" &&
          Object.keys(call.input ?? {}).some(key => key !== "status")) {
        return fail("A suggested follow-up can only inspect timers.");
      }
      const tool = all().find((candidate) => candidate.name === call.name);
      const held = options.informational && every().some((each) => each.name === call.name);
      if (tool === undefined && held) {
        return fail(
          `"${call.name}" is not available now: this turn began with a suggested follow-up the person ` +
            "tapped, and such a turn only looks. Tell them so: if they write the request " +
            "themselves, it can be done.",
        );
      }
      if (tool === undefined) {
        return fail(`There is no tool named "${call.name}".`);
      }
      const problem = mismatch(tool.input, call.input);
      if (problem !== null) {
        // The model's own input goes back to it, so it can see what it sent and try again.
        return fail(JSON.stringify({ INVALID_JSON: JSON.stringify(call.input ?? null), reason: problem }));
      }
      if (tool.needs !== "read" && JSON.stringify(call.input).includes(HIDDEN)) return fail(WRITES_MARK);
      try {
        const done = await tool.run(call.input as Record<string, unknown>, root, signal,
          options.fullAccess && !options.review);
        const output = typeof done === "string" ? done : done.output;
        const shows = typeof done !== "string" && done.pictures.length > 0;
        const pictures = shows ? { pictures: done.pictures } : {};
        if (tool === read && output.trim() !== "") {
          options.review?.read((call.input as { path: string }).path);
        }
        return { ...told(output, false), ...pictures };
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    },
  };
}

// The last guard, for a tool that does not keep within the limit by itself, as an extension's may
// not. The start and the end are kept: a file begins at its top, and a command fails at its bottom.
function clip(output: string): string {
  if (output.length <= MAX_OUTPUT) {
    return output;
  }
  const half = MAX_OUTPUT / 2;
  const cut = output.length - MAX_OUTPUT;
  return `${output.slice(0, half)}\n[cut: ${cut} characters from the middle]\n${output.slice(-half)}`;
}

// Why `input` does not fit `shape`, or null when it does. The model's input is checked here
// because nothing upstream guarantees it: a reply can arrive cut short or malformed.
function mismatch(shape: ToolSchema, input: unknown): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return "the input must be an object";
  }
  const given = input as Record<string, unknown>;
  for (const name of shape.required) {
    if (given[name] === undefined) {
      return `"${name}" is required`;
    }
  }
  for (const [name, value] of Object.entries(given)) {
    const property = shape.properties[name];
    if (property === undefined) {
      return `"${name}" is not a field of this tool`;
    }
    if (property.type === "array") {
      if (!Array.isArray(value)) {
        return `"${name}" must be a list`;
      }
      for (const [at, item] of value.entries()) {
        const problem = mismatch(property.items, item);
        if (problem !== null) {
          return `"${name}", item ${at + 1}: ${problem}`;
        }
      }
      continue;
    }
    const fits = property.type === "integer" ? Number.isInteger(value) : typeof value === property.type;
    if (!fits) {
      return `"${name}" must be ${property.type === "integer" ? "an integer" : `a ${property.type}`}`;
    }
    if (property.enum !== undefined && !property.enum.includes(String(value))) {
      return `"${name}" must be one of: ${property.enum.join(", ")}`;
    }
  }
  return null;
}
