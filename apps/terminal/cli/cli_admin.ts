/**
 * The small commands of the command line: the ones that ask what exists, or change it. Each takes
 * the facade and what was typed, prints what it did, and returns the exit code. cli.ts picks one.
 * What is asked of a person on the terminal, a value or a sign-in, is in cli_ask.ts, and what is
 * shown of an agent's log in cli_log.ts.
 */
import { modelCatalog } from "../../configuration.ts";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { type Iris, timerLine } from "../../../src/runtime/iris.ts";
import type { Agent, Installed, Offered, Profile } from "../../../src/runtime/types.ts";
import type { Flags } from "./cli_args.ts";
import { hidden, shown } from "./cli_ask.ts";

/** The agent a person named, or a complaint that lists the ones there are. */
export function find(iris: Iris, name: string | undefined): Agent {
  const agent = name === undefined ? null : iris.agent(name);
  if (agent === null) {
    const known = iris.agents().map((each) => each.name);
    const asked = name === undefined ? "which agent?" : `no agent named "${name}".`;
    throw new Error(`${asked} There ${known.length === 0 ? "are none yet" : `are: ${known.join(", ")}`}`);
  }
  return agent;
}

/** List the agents. */
export function list(iris: Iris): number {
  const agents = iris.agents();
  if (agents.length === 0) {
    console.log('No agents yet. Create one: iris new <name> "<mission>"');
  }
  for (const agent of agents) {
    const model = agent.model === null ? "" : `  ${agent.model}`;
    console.log(`${agent.name}  ${agent.profile}${model}  ${agent.workspace}\n  ${agent.mission}`);
    for (const question of iris.asked(agent.id)) {
      // On one line: a list is read at a glance, and the conversation holds the whole question.
      const text = (question.payload as { text?: unknown } | null)?.text;
      const said = typeof text === "string" ? text : JSON.stringify(question.payload);
      const flat = said.replace(/\s+/g, " ").trim();
      const asks = flat.length > 200 ? `${flat.slice(0, 199)}…` : flat;
      console.log(`  asks: ${asks}\n  answer it with: iris chat ${agent.name}`);
    }
  }
  return 0;
}

/** Create an agent that works in `workspace`, or in the current directory. */
export function create(
  iris: Iris,
  name?: string,
  mission?: string,
  workspace?: string,
  profile?: string,
  tools?: string,
): number {
  if (name === undefined || mission === undefined) {
    throw new Error('a new agent needs a name and a mission: iris new <name> "<mission>"');
  }
  const dir = resolve(workspace ?? ".");
  if (statSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error(`not a directory: ${dir}`);
  }
  const may = profile === undefined ? undefined : profileOf(iris, profile);
  const ids = tools?.trim() === "none" ? [] : tools?.split(",").map(id => id.trim());
  const agent = iris.createAgent({ name, mission, workspace: dir, profile: may, toolAssignments: ids });
  console.log(`Created ${agent.name}. It works in ${agent.workspace} with the ${agent.profile} profile.`);
  console.log(`Talk to it: iris chat ${agent.name}`);
  return 0;
}

/** Show how much an agent may do, or change it. The change counts from its next wake. */
export function allow(iris: Iris, agent: Agent, profile?: string): number {
  const now = profile === undefined ? agent : iris.setProfile(agent.id, profileOf(iris, profile));
  console.log(`${now.name} has the ${now.profile} profile in ${now.workspace}`);
  return 0;
}

/** Show, or change, the folder an agent works in. Its files stay where they are. */
export function folder(iris: Iris, agent: Agent, typed?: string): number {
  if (typed === undefined) {
    const there = statSync(agent.workspace, { throwIfNoEntry: false })?.isDirectory() === true;
    const how = `give it another with iris folder ${agent.name} FOLDER`;
    const note = there ? "" : `. That folder is not there: ${how}`;
    console.log(`${agent.name} works in ${agent.workspace}${note}`);
    return 0;
  }
  // The same check as a new agent's: the folder is there already, and Iris makes none.
  const dir = resolve(typed);
  if (statSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error(`not a directory: ${dir}`);
  }
  const now = iris.setWorkspace(agent.id, dir);
  console.log(`${now.name} works in ${now.workspace} from its next message. Nothing was moved.`);
  return 0;
}

/** Show, or set, how long an agent's conversations may grow before they are summed up. */
export function context(iris: Iris, agent: Agent, typed?: string): number {
  const { least, most } = iris.contextOf(agent);
  const count = (tokens: number): string => tokens.toLocaleString("en-US");
  const range = `between ${count(least)} and ${count(most)} tokens`;
  if (typed !== undefined) {
    // 80000, 80,000 or 80k.
    const plain = typed.trim().replace(/[,._ ]/g, "").replace(/k$/i, "000");
    const tokens = /^\d+$/.test(plain) ? Number(plain) : Number.NaN;
    if (!(tokens >= least && tokens <= most)) {
      throw new Error(`a context is a number ${range}: "${typed}" is not`);
    }
    iris.setContext(agent.id, tokens);
  }
  const now = iris.agent(agent.id) ?? agent;
  console.log(`${now.name} sums a conversation up once it passes ${count(now.context)} tokens.`);
  console.log(`It can be set ${range}: lower costs less at each message, higher keeps more word for word.`);
  return 0;
}

/** Show an agent's model and the ones it can be given, or give it one. It counts from its next run. */
export async function model(iris: Iris, agent: Agent, typed?: string, filters: Flags = {}): Promise<number> {
  const startup = iris.models()[0]!;
  const providers = iris.extensions();
  if (filters.provider && !providers.some(p => p.name === filters.provider && (p.models.length || p.catalog))
      && !startup.name.startsWith(filters.provider + "/")) throw new Error("Unknown model provider: " + filters.provider);
  for (const provider of providers) {
    if (filters.provider && provider.name !== filters.provider) continue;
    if (!provider.catalog || provider.problem || (typed && !typed.startsWith(provider.name + "/"))) continue;
    try {
      await iris.refreshModels(provider.name);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      console.error(`Could not update ${provider.name} catalog: ${why}`);
    }
  }
  if (filters.provider || filters.free || filters.search || filters.all) {
    const matches = modelCatalog(iris, { ...filters, includeUnavailable: filters.all });
    for (const m of matches) console.log(m.name + "  " + [aboutOf(m), m.unavailable].filter(Boolean).join(" · "));
    if (!matches.length) console.log("No matching models.");
    return 0;
  }
  const offered = iris.models();
  const names = offered.map((each) => each.name);
  let now = agent;
  if (typed !== undefined) {
    const name = typed.trim();
    const at = names.indexOf(name);
    if (at < 0) throw new Error(`"${name}" is not a model there is. There are: ${names.join(", ")}`);
    // The first is the default. Store an override only for another model.
    now = iris.setModel(agent.id, at === 0 ? null : name);
  }
  const held = now.model === null ? 0 : names.indexOf(now.model);
  const gone = held < 0 ? ", which is not there now" : "";
  const next = typed === undefined ? "" : " It counts from its next run.";
  console.log(`${now.name} works with ${now.model ?? names[0]}${gone}.${next}`);
  const { most } = iris.contextOf(now);
  if (now.context > most) {
    console.log(`With it, a conversation is summed up past ${most.toLocaleString("en-US")} tokens.`);
  }
  const width = Math.max(...names.map((each) => each.length)) + 2;
  for (const [index, each] of offered.entries()) {
    console.log(`${index === held ? "›" : " "} ${each.name.padEnd(width)}${aboutOf(each)}`.trimEnd());
  }
  const more = "More come from a provider you sign in to: iris extensions, then iris login <extension>";
  console.log(offered.length > 1 ? `Give it another: iris model ${now.name} <model>` : more);
  return 0;
}

/** What the agent is shown of its memory when a conversation starts, and the folder that holds it. */
export function remembered(iris: Iris, agent: Agent): number {
  console.log(`${iris.memory.folder(agent)}\n\n${iris.memory.recall(agent)}`);
  return 0;
}

/** Add one rule to the named agent's own rules. */
export function instruct(iris: Iris, name?: string, rule?: string): number {
  if (!name?.trim() || !rule?.trim()) throw new Error('Usage: iris instruct <agent> "<rule>"');
  const agent = find(iris, name);
  iris.memory.instruct(agent, rule);
  console.log(`Added to the rules of ${agent.name}: ${iris.memory.rulesFile(agent)}`);
  return 0;
}

/** Delete an agent for good. There is no way back, so it asks first unless told not to. */
export async function remove(iris: Iris, agent: Agent, sure: boolean): Promise<number> {
  if (!sure && process.stdin.isTTY !== true) {
    throw new Error(`deleting ${agent.name} cannot be undone: add --yes to do it`);
  }
  if (!sure) {
    const what = `Delete ${agent.name}, its conversations and what it remembers, for good?`;
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const ask = `${what} Its workspace is not touched. [y/N] `;
    const answer = await new Promise<string>((answered) => rl.question(ask, answered));
    rl.close();
    if (answer.trim().toLowerCase() !== "y") {
      console.log("Nothing was deleted.");
      return 0;
    }
  }
  iris.deleteAgent(agent);
  console.log(`Deleted ${agent.name}.`);
  return 0;
}

/** Set a timer for an agent from words such as "in 2h" or "every day at 9:00". */
export function setTimer(iris: Iris, agent: Agent, when?: string, text?: string, flags: Flags = {}): number {
  if (when === undefined || text === undefined) {
    throw new Error('a timer needs a time and a task: iris timer <name> "<when>" "<what to do>"');
  }
  const { title } = flags;
  console.log(`Set ${timerLine(iris.timers.set({ agent, when, text, title, by: "person", sessionId: flags.session,
    source: flags.source, request: flags.request, until: flags.until, replaces: flags.replaces }))}`);
  warnWhenDown(iris);
  return 0;
}

/** List the timers of an agent that wait, or cancel the one named. */
export function timers(iris: Iris, agent: Agent, cancel?: string, status?: string, session?: string): number {
  if (status !== undefined) {
    if (cancel !== undefined) throw new Error("Choose --status or --cancel.");
    const timer = iris.timers.status(agent, status);
    if (!timer) throw new Error(`${agent.name} has no timer "${status}"`);
    console.log(timerLine(timer));
    return 0;
  }
  if (cancel !== undefined) {
    if (!iris.timers.cancel(agent, cancel)) {
      throw new Error(`${agent.name} has no timer "${cancel}"`);
    }
    console.log(`Cancelled ${cancel}.`);
    return 0;
  }
  const listed = iris.timers.list(agent, session).filter(timer => !session || timer.sessionId === session);
  if (listed.length === 0) {
    console.log(`${agent.name} has no timers. Set one: iris timer ${agent.name} "<when>" "<what to do>"`);
    return 0;
  }
  for (const timer of listed) {
    console.log(timerLine(timer));
  }
  if (listed.some(t => !t.monitor?.closed)) {
    console.log(`Cancel one with: iris timers ${agent.name} --cancel <id>`);
    warnWhenDown(iris);
  }
  return 0;
}

/** The extensions: what each brings, what it was given and still needs, and what it has to say. */
export function extensions(iris: Iris, folder: string): number {
  // The sources of models have a list of their own: iris models.
  const all = iris.extensions().filter((each) => !each.source);
  const agents = iris.agents().map((agent) => agent.name);
  for (const each of all) {
    const brings = [each.channel ? "a channel" : "", ...each.tools.map((tool) => `the tool ${tool}`), modelSummary(each)];
    const what = brings.filter((part) => part !== "").join(", ") || "nothing";
    console.log(`${each.name}  ${each.problem ?? what}`);
    if (each.about !== "") {
      console.log(`  ${each.about}`);
    }
    for (const setting of each.settings) {
      const nobody = setting.kind === "agent" && setting.value !== null && !agents.includes(setting.value);
      const has = !setting.set ? `not set: iris set ${each.name} ${setting.name}` : (setting.value ?? "set");
      console.log(`  ${setting.name}  ${has}${nobody ? " (no agent has this name)" : ""}`);
    }
    if (each.login !== null) {
      const who = each.signed ?? `nobody is signed in. iris login ${each.name}`;
      console.log(`  sign in  ${each.login}: ${who}`);
    }
    for (const offered of each.catalog ? [] : each.models) {
      console.log(`  model  ${offered.name}  ${aboutOf(offered)}`.trimEnd());
    }
    for (const line of each.note?.split("\n") ?? []) {
      console.log(`  ${line}`);
    }
  }
  const own = `a script for Bun it names, or a program named ${iris.host.programs.join(" or ")}`;
  console.log(`\nYour own go in ${folder}: a folder each, with an extension.json and ${own}.`);
  if (all.some((each) => each.channel && each.problem === null) && !iris.awake()) {
    console.log("Iris is down, so no channel is listening. It comes up when you open it: iris");
  }
  return 0;
}

/**
 * Give an extension a setting. A value that is left out is asked for, and a secret is asked for
 * without being shown: it must not be on a command line.
 */
export async function setting(
  iris: Iris,
  extension?: string,
  name?: string,
  given?: string,
): Promise<number> {
  const all = iris.extensions();
  const named = all.find((each) => each.name === extension);
  if (extension === undefined || name === undefined || named === undefined) {
    const names = all.map((each) => each.name).join(", ") || "none";
    throw new Error(`iris set <extension> <NAME> [<value>]. The extensions are: ${names}`);
  }
  const asked = named.settings.find((each) => each.name === name);
  if (asked === undefined) {
    // Refused before anything is asked for: a slip in a name must not take a secret with it.
    const has = named.settings.map((each) => each.name).join(", ") || "none";
    throw new Error(`${extension} has no setting named "${name}". It has: ${has}`);
  }
  const ask = asked.kind === "secret" ? hidden : shown;
  let value = (given ?? (await ask(`${name} for ${extension}: `))).trim();
  if (asked.kind === "agent" && !(asked.optional && value === "")) {
    value = find(iris, value).name;
  }
  iris.setExtension(extension, name, value);
  console.log(`Kept ${name} for ${extension}. It reaches its program, and nothing else.`);
  const after = iris.extensions().find((each) => each.name === extension);
  console.log(after?.problem == null ? "It has all it needs: iris extensions" : `Now ${after.problem}.`);
  return 0;
}

// A timer that nothing will fire is worse than none: say so while it can still be put right.
function warnWhenDown(iris: Iris): void {
  if (!iris.awake()) {
    console.log("Iris is not up, so no timer fires. Keep it up with: iris up");
  }
}

// The profile a person named, or a complaint that lists the ones there are.
function profileOf(iris: Iris, named: string): Profile {
  const profile = iris.profiles.find((each) => each === named);
  if (profile === undefined) {
    throw new Error(`"${named}" is not a profile. There are: ${iris.profiles.join(", ")}`);
  }
  return profile;
}

function modelSummary(extension: Installed): string {
  if (extension.catalog) return "model catalog";
  const count = extension.models.length;
  if (count === 0) return "";
  return count === 1 ? "a model" : `${count} models`;
}

// A model in a few words: what it is, and how much it reads at once when that is known.
function aboutOf(model: Offered): string {
  const reads = model.window === undefined ? "" : `${model.window.toLocaleString("en-US")} tokens at once`;
  return [model.free ? "Free" : "", model.tools === false ? "Text only" : "", model.about, reads].filter((part) => part !== "").join(" · ");
}
