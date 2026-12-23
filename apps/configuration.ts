/** Data shared by Iris interfaces when displaying settings, models and conversations. */
import { readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Iris } from "../src/runtime/iris.ts";
import type { Agent, Offered, StartupModel } from "../src/runtime/types.ts";

/** The saved agent and the values in effect for its current model and catalog. */
export type AgentSettings = Agent & {
  effectiveModel: string;
  effectiveContextLimit: number;
  effectiveToolAssignments: readonly string[];
  contextRange: { least: number; most: number };
  identityFolder: string;
  rulesFile: string;
};

/** Resolve settings from current runtime data, including older unrestricted assignments. */
export function agentSettings(iris: Iris, agent: Agent): AgentSettings {
  const contextRange = iris.contextOf(agent);
  return { ...agent, effectiveModel: agent.model ?? iris.models()[0]!.name, contextRange,
    effectiveToolAssignments: agent.toolAssignments ?? iris.toolChoices().map(tool => tool.id),
    effectiveContextLimit: Math.min(agent.context, contextRange.most),
    identityFolder: iris.memory.folder(agent), rulesFile: iris.memory.rulesFile(agent) };
}

// Where the bar of a context stops: close together where a step matters, wide apart further up.
const STOPS = [20, 30, 40, 50, 60, 80, 90, 100, 150, 200, 300, 400, 500, 600, 800, 1000].map((k) => k * 1000);

/**
 * The stops of a context between `least` and `most`, both among them, and `now` too: what the
 * agent has is on the bar even when it is not a round number.
 */
export function contextStops(bounds: { least: number; most: number }, now: number): number[] {
  const within = STOPS.filter((stop) => stop >= bounds.least && stop <= bounds.most);
  const held = Math.min(bounds.most, Math.max(bounds.least, now));
  return [...new Set([bounds.least, ...within, held, bounds.most])].sort((one, other) => one - other);
}

/** When a conversation is summed up, in words, for an agent whose context is of so many `tokens`. */
export function whenSummed(tokens: string): string {
  return `once it passes ${tokens} tokens, and may do it sooner when a long one falls quiet`;
}

/** Filters shared with the terminal provider picker. */
export type ModelFilter = { provider?: string; free?: boolean; search?: string; includeUnavailable?: boolean };

/** Filter the most recently published catalogs, retaining reasons for unavailable entries on request. */
export function modelCatalog(iris: Iris, filter: ModelFilter): Offered[] {
  const offered = iris.models();
  const startup = offered[0]!;
  const extensions = iris.extensions();
  if (filter.provider && !startup.name.startsWith(filter.provider + "/") &&
      !extensions.some(p => p.name === filter.provider && (p.models.length || p.catalog))) {
    throw new Error("Unknown model provider: " + filter.provider);
  }
  const catalog = filter.includeUnavailable ? [startup, ...extensions.flatMap(p => p.models.map(m =>
    ({ ...m, unavailable: m.unavailable ?? p.problem ?? undefined })))] : offered;
  const query = filter.search?.toLowerCase();
  return catalog.filter(m => (!filter.provider || m.name.startsWith(filter.provider + "/")) &&
    (!filter.free || m.free) && (!query || (m.name + " " + m.about).toLowerCase().includes(query)));
}

/** All conversation IDs of this agent, including sessions which only have a scheduled timer. */
export function sessionIds(iris: Iris, agent: Agent): string[] {
  const ids = new Set<string>();
  let offset = 0;
  for (;;) {
    const page = iris.sessions(agent.id, offset);
    if (!page.length) break;
    for (const session of page) ids.add(session.id);
    offset += page.length;
  }
  for (const timer of iris.timers.waiting(agent)) if (timer.sessionId) ids.add(timer.sessionId);
  return [...ids];
}

/** Reject a missing conversation or an ID belonging to a different agent. */
export function checkSession(iris: Iris, agent: Agent, id: string): string {
  const exists = iris.events({ agentId: agent.id, sessionId: id, limit: 1 }).length > 0 ||
    iris.timers.waiting(agent).some(timer => timer.sessionId === id);
  if (!exists) throw new Error("Unknown session for " + agent.name + ": " + id);
  return id;
}

/** Check what a home asks of its models before persisting any part of the update. */
export function validateStartup(options: StartupModel): void {
  if (options.model !== undefined && !options.model.trim()) throw new Error("A startup model needs a name.");
  if (options.effort !== undefined && !["low", "medium", "high", "xhigh", "max"].includes(options.effort)) {
    throw new Error("Invalid startup model effort.");
  }
  for (const [value, min, label] of [[options.window, 2, "window"], [options.maxTokens, 1, "maxTokens"]] as const) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < min)) {
      throw new Error(label + " must be a whole number of at least " + min + ".");
    }
  }
}

/** What a folder of the computer holds to choose from: its folders, the hidden ones left out. */
export type Folders = { path: string; parent: string | null; folders: string[] };

/** The folders in `path`, and the one above it. A link to a folder counts as one. */
export function foldersIn(path: string): Folders {
  const isFolder = (name: string): boolean =>
    statSync(join(path, name), { throwIfNoEntry: false })?.isDirectory() === true;
  const folders = readdirSync(path, { withFileTypes: true })
    .filter((each) => !each.name.startsWith(".") &&
      (each.isDirectory() || (each.isSymbolicLink() && isFolder(each.name))))
    .map((each) => each.name)
    .sort((one, other) => one.localeCompare(other));
  const parent = dirname(path);
  return { path, parent: parent === path ? null : parent, folders };
}

/**
 * Give an agent another folder to work in, one that is there already: Iris makes none, and moves
 * nothing from the folder it leaves. Every interface changes it through here.
 */
export function moveAgent(iris: Iris, agent: Agent, folder: string): Agent {
  const dir = resolve(folder);
  if (statSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error(`not a directory: ${dir}`);
  }
  return iris.setWorkspace(agent.id, dir);
}
