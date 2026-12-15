/** Scriptable access to the same documents, assignments and timer edits as the terminal panels. */
import { agentSettings, checkSession, sessionIds } from "../../configuration.ts";
import { readFile } from "node:fs/promises";
import type { Iris } from "../../../src/runtime/iris.ts";
import { timerLine } from "../../../src/runtime/iris.ts";
import type { Agent } from "../../../src/runtime/types.ts";
import type { Flags } from "./cli_args.ts";

export async function document(
  iris: Iris, scope: "identity" | "rules" | "workspace" | "system", agent: Agent, file?: string,
): Promise<number> {
  const { memory } = iris;
  const original = scope === "identity" ? memory.identity(agent) : memory.instructionFile(agent, scope);
  if (file === undefined) {
    process.stdout.write(original);
    return 0;
  }
  if (file === "-" && process.stdin.isTTY) throw new Error("Pipe the document to stdin or choose a file.");
  const text = file === "-" ? await Bun.stdin.text() : await readFile(file, "utf8");
  if (scope === "identity") memory.saveIdentity(agent, original, text);
  else memory.saveInstructionFile(agent, scope, original, text);
  console.log("Saved " + scope + ".");
  return 0;
}

function selected(iris: Iris, agent: Agent): readonly string[] {
  return agent.toolAssignments ?? iris.toolChoices().map(tool => tool.id);
}

export function settings(iris: Iris, agent: Agent): number {
  console.log(JSON.stringify(agentSettings(iris, agent), null, 2));
  return 0;
}

export function tools(iris: Iris, agent: Agent, action = "personal", value?: string): number {
  if (["add", "remove", "set", "drop"].includes(action) !== (value !== undefined)) {
    throw new Error("Wrong number of tool arguments. Try iris tools --help.");
  }
  switch (action) {
    case "personal": console.log(iris.made(agent)); return 0;
    case "assigned": console.log(JSON.stringify(selected(iris, agent))); return 0;
    case "available": console.log(JSON.stringify(iris.toolChoices(), null, 2)); return 0;
    case "catalog": console.log(JSON.stringify(iris.catalog(agent), null, 2)); return 0;
    case "drop": {
      const tool = iris.personal(agent).find(tool => tool.name === value);
      if (!tool) throw new Error("Unknown personal tool: " + value);
      iris.dropPersonal(agent, tool);
      console.log("Removed personal tool " + tool.name + ".");
      return 0;
    }
    case "set":
    case "add":
    case "remove": {
      const ids = action === "set" && value?.trim() === "none" ? [] : value!.split(",").map(id => id.trim());
      if (!ids.every(Boolean)) throw new Error("Give comma-separated tool IDs. Use set none to clear the selection.");
      if (action === "remove") {
        const known = new Set([...selected(iris, agent), ...iris.toolChoices().map(tool => tool.id)]);
        for (const id of ids) if (!known.has(id)) throw new Error("Unknown tool: " + id);
      }
      const updated = action === "set" ? iris.replaceToolAssignments(agent.id, ids) :
        iris.updateToolAssignments(agent.id, { add: action === "add" ? ids : [], remove: action === "remove" ? ids : [] });
      console.log(JSON.stringify(selected(iris, updated)));
      return 0;
    }
    default: throw new Error("Unknown tools action: " + action + ". Try iris tools --help.");
  }
}

export { sessionIds as sessions };

export function checkedSession(iris: Iris, agent: Agent, id?: string): string | undefined {
  return id === undefined ? undefined : checkSession(iris, agent, id);
}

export function editTimer(iris: Iris, agent: Agent, flags: Flags): number {
  const original = iris.timers.status(agent, flags.edit!);
  if (!original) throw new Error("Unknown timer for " + agent.name + ": " + flags.edit);
  const { when, title, text = original.text } = flags;
  const timer = iris.timers.edit(agent, original, { when, title, text });
  console.log("Updated " + timerLine(timer));
  return 0;
}
