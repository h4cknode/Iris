/**
 * The agents' settings, for a device: what the full screen shows and changes of an agent, through
 * the same calls of Iris. Nothing here holds a rule of its own but the shape of what was sent: what
 * a name, a tool, a model or a schedule may be is for Iris to say.
 */
import { mkdirSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_TOOL_ASSIGNMENTS } from "../../src/runtime/iris.ts";
import type { Iris } from "../../src/runtime/iris.ts";
import type { Agent, Profile, Timer } from "../../src/runtime/types.ts";
import { contextStops } from "../configuration.ts";
import { checked } from "../new_agent.ts";
import { arrivalsOf, arrivalWhole } from "./arrivals.ts";
import { threadOf } from "./jobs.ts";
import { activityOf, agendaOf, clockHere, standouts, titled } from "./calendar.ts";
import type { Config, FileName, Models, Settings } from "./protocol.ts";
import { textOf as messageText } from "./messages.ts";
import { keep, shown } from "./received.ts";

// How long a provider has to say which models it has.
const CATALOG_MS = 45_000;
const FILES: readonly FileName[] = ["identity", "rules", "system", "workspace"];
// What an agent made on a device starts with beside every new agent's tools: files to work on, cards to
// show there, a way to come back at a time, and one to notice that something happened. Reaching other
// agents, or what an extension opens, is for its person to give.
const ALSO: readonly string[] = ["Files", "Messages", "Tasks and timers", "Its own tools"];
const WRONG = {
  name: "A name can have only letters, digits, - and _, with no spaces.",
  mission: "Write what this agent is for.",
  workspace: "This folder is not on the computer.",
  profile: "This profile does not exist.",
};

type Given = Record<string, unknown>;
type Got<What extends keyof Config> = Config[What]["got"];
type Does = { [What in keyof Config]: (given: Given) => Got<What> | Promise<Got<What>> };

/** Answer one request about the settings, or throw with the reason why not. */
export async function configure(iris: Iris, what: string, given: unknown): Promise<unknown> {
  const does = doing(iris);
  if (!Object.hasOwn(does, what)) throw new Error("This request is not known here.");
  if (typeof given !== "object" || given === null) throw new Error("A request says what it is about.");
  return does[what as keyof Config](given as Given);
}

function doing(iris: Iris): Does {
  const agentOf = (given: Given): Agent => {
    const agent = iris.agents().find((each) => each.id === given.agent);
    if (!agent) throw new Error("This agent is gone.");
    return agent;
  };
  const profileOf = (given: Given): Profile => {
    const profile = iris.profiles.find((each) => each === given.profile);
    if (!profile) throw new Error(WRONG.profile);
    return profile;
  };
  const modelsNow = (): Models => {
    const offered = iris.models().map((each) => each.name);
    const startup = offered[0]!;
    const used = iris.agents().map((agent) => agent.model ?? startup).reverse();
    return {
      startup, used: [...new Set(used)].filter((name) => name !== startup && offered.includes(name)),
      providers: iris.extensions().filter((each) => each.catalog || each.models.length > 0)
        .map(({ name, problem }) => ({ name, problem })),
    };
  };
  // What an agent's model is set to: none of its own for the one Iris starts with.
  const modelOf = (given: Given, named: "name" | "model"): string | null => {
    const name = textOf(given, named);
    const offered = iris.models();
    if (!offered.some((each) => each.name === name)) {
      throw new Error(`The model ${name} cannot be used now.`);
    }
    return name === offered[0]?.name ? null : name;
  };
  const settingsOf = (given: Given): Settings => {
    const agent = agentOf(given);
    const choices = iris.toolChoices();
    const chosen = [...agent.toolAssignments ?? choices.map((choice) => choice.id)];
    // One it has that nobody brings now can still be taken away.
    for (const id of chosen) {
      if (!choices.some((choice) => choice.id === id)) {
        choices.push({ id, label: id, about: "", group: id.split("/")[1] ?? "Not offered now" });
      }
    }
    const models = modelsNow();
    const range = iris.contextOf(agent);
    return {
      name: agent.name, mission: agent.mission, workspace: agent.workspace, profile: agent.profile,
      tools: { choices, chosen },
      model: { ...models, name: agent.model ?? models.startup },
      context: { now: Math.min(range.most, agent.context), stops: contextStops(range, agent.context) },
    };
  };

  return {
    settings: settingsOf,
    profile(given) {
      iris.setProfile(agentOf(given).id, profileOf(given));
      return settingsOf(given);
    },
    tools(given) {
      const changes = { add: textsOf(given, "add"), remove: textsOf(given, "remove") };
      iris.updateToolAssignments(agentOf(given).id, changes);
      return settingsOf(given);
    },
    model(given) {
      iris.setModel(agentOf(given).id, modelOf(given, "name"));
      return settingsOf(given);
    },
    context(given) {
      const agent = agentOf(given);
      const { least, most } = iris.contextOf(agent);
      const tokens = Number(given.tokens);
      if (!Number.isInteger(tokens) || tokens < least || tokens > most) {
        throw new Error(`With this model the context goes from ${least} to ${most} tokens.`);
      }
      iris.setContext(agent.id, tokens);
      return settingsOf(given);
    },
    async models(given) {
      const find = () => iris.extensions().find((each) => each.name === given.provider);
      const provider = find();
      if (!provider) throw new Error("This provider is gone.");
      if (provider.problem !== null) throw new Error(provider.problem);
      if (!provider.catalog) return { models: provider.models };
      try {
        await iris.refreshModels(provider.name, AbortSignal.timeout(CATALOG_MS));
        return { models: find()?.models ?? [] };
      } catch (error) {
        // The last list it published still serves, and the person is told how old it is.
        if (provider.models.length === 0) throw error;
        return { models: provider.models, stale: (error as Error).message };
      }
    },
    file(given) {
      const agent = agentOf(given);
      const file = fileOf(given);
      const { memory } = iris;
      return { text: file === "identity" ? memory.identity(agent) : memory.instructionFile(agent, file) };
    },
    save(given) {
      const agent = agentOf(given);
      const file = fileOf(given);
      const [original, text] = [textOf(given, "original"), textOf(given, "text")];
      if (file === "identity") iris.memory.saveIdentity(agent, original, text);
      else iris.memory.saveInstructionFile(agent, file, original, text);
      return null;
    },
    timers: (given) => ({ timers: iris.timers.list(agentOf(given)).map(titled), ...clockHere() }),
    timer(given) {
      const agent = agentOf(given);
      const text = textOf(given, "text");
      const title = given.title === undefined ? undefined : textOf(given, "title");
      const when = given.when === undefined ? undefined : wordsOf(given.when as Given);
      // The timer as the device showed it: Iris refuses when it fired or changed since.
      if (given.edits) iris.timers.edit(agent, given.edits as Timer, { when, text, title });
      else iris.timers.set({ agent, text, title, when: when ?? "", by: "person" });
      return null;
    },
    cancel(given) {
      const done = iris.timers.cancel(agentOf(given), textOf(given, "timer"));
      if (!done) throw new Error("This timer is gone.");
      return null;
    },
    agenda: (given) => agendaOf(iris, textsOf(given, "days")),
    month: (given) => standouts(iris, textsOf(given, "days")),
    activity: (given) => activityOf(iris, agentOf(given), textOf(given, "timer")),
    arrivals(given) {
      const { id: agent } = agentOf(given);
      const [start, end] = [textOf(given, "start"), textOf(given, "end")];
      if (![start, end].every((at) => Date.parse(at))) throw new Error("A period needs two moments.");
      const letters = given.letters === true;
      return arrivalsOf(iris, { agent, from: textOf(given, "from"), letters, start, end });
    },
    picture(given) {
      const { at, from } = given as { at?: unknown; from?: unknown };
      if (typeof at !== "number" || typeof from !== "number") throw new Error("A picture needs its place.");
      const { type, size, bytes, changed } = iris.picture(agentOf(given), textOf(given, "card"), at, from);
      const end = from + bytes.length;
      return { type, data: Buffer.from(bytes).toString("base64"), next: end < size ? end : null, changed };
    },
    keep(given) {
      const { file, from, data, last } = given as Partial<Config["keep"]["given"]>;
      const named = typeof file?.id === "string" && typeof file.name === "string";
      if (!named || typeof from !== "number" || typeof data !== "string") {
        throw new Error("A part of a file needs its file, its place and its bytes.");
      }
      const sent = { id: file.id, name: file.name };
      return keep(agentOf(given), { file: sent, from, data, last: last === true });
    },
    sent(given) {
      const { seq, at, from } = given as { seq?: unknown; at?: unknown; from?: unknown };
      if (typeof seq !== "number" || typeof at !== "number" || typeof from !== "number") {
        throw new Error("A picture needs its place.");
      }
      const agent = agentOf(given);
      const event = iris.events({ agentId: agent.id, kind: "in", afterSeq: seq - 1, limit: 1 })[0];
      if (event?.id !== textOf(given, "message")) throw new Error("This message is not in the log.");
      return shown(agent, messageText(event), at, from);
    },
    job(given) {
      return threadOf(iris, textOf(given, "task"));
    },
    arrival(given) {
      const at = textOf(given, "at");
      if (!Date.parse(at)) throw new Error("A moment is needed.");
      return arrivalWhole(iris, agentOf(given).id, textOf(given, "id"), at);
    },
    hold(given) {
      if (typeof given.on !== "boolean") throw new Error("A request needs on, as yes or no.");
      iris.timers.hold(agentOf(given), textOf(given, "timer"), given.on);
      return null;
    },
    run(given) {
      iris.timers.runNow(agentOf(given), textOf(given, "timer"));
      return null;
    },
    catalog(given) {
      const agent = agentOf(given);
      const tools = iris.catalog(agent).map(({ name, description: about, source, access }) =>
        ({ name, about, source, access }));
      return { tools, personal: iris.personal(agent) };
    },
    discard(given) {
      const agent = agentOf(given);
      const tool = iris.personal(agent).find((each) => each.name === given.tool);
      if (!tool) throw new Error("This tool is gone.");
      iris.dropPersonal(agent, tool);
      return null;
    },
    offers() {
      const choices = iris.toolChoices();
      const always: readonly string[] = DEFAULT_TOOL_ASSIGNMENTS;
      const chosen = choices.filter(({ id, group }) => always.includes(id) || ALSO.includes(group))
        .map(({ id }) => id);
      const workspaces = [...new Set(iris.agents().map((agent) => agent.workspace))];
      return { choices, chosen, workspaces, model: modelsNow() };
    },
    folders: (given) => foldersIn(textOf(given, "path")),
    create(given) {
      const name = textOf(given, "name").trim();
      const asked = textOf(given, "workspace").trim();
      // A folder of its own is made only for a draft that holds: until then home stands for it.
      const mission = textOf(given, "mission");
      const draft = { name, mission, workspace: asked || "~", profile: profileOf(given) };
      const result = checked(draft, homedir(), homedir());
      if (!result.ok) throw new Error(WRONG[result.field]);
      if (iris.agents().some((each) => each.name === name)) {
        throw new Error(`There is already an agent named ${name}.`);
      }
      const toolAssignments = textsOf(given, "tools");
      const model = modelOf(given, "model");
      const workspace = asked === "" ? join(iris.home, "workspaces", name) : result.agent.workspace;
      if (asked === "") mkdirSync(workspace, { recursive: true });
      const { id } = iris.createAgent({ ...result.agent, workspace, toolAssignments });
      if (model !== null) iris.setModel(id, model);
      return { agent: id };
    },
    remove(given) {
      iris.deleteAgent(agentOf(given));
      return null;
    },
  };
}

// The folders a person would choose from: the hidden ones are not shown.
function foldersIn(asked: string): Config["folders"]["got"] {
  const path = resolve(homedir(), asked);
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

// A moment picked on a device, as this computer's clock calls it.
function wordsOf(when: Given): string {
  if (when.words !== undefined) return textOf(when, "words");
  const moment = new Date(textOf(when, "moment"));
  if (Number.isNaN(moment.getTime())) throw new Error("This moment is not a date.");
  const pad = (part: number): string => String(part).padStart(2, "0");
  const day = [moment.getFullYear(), pad(moment.getMonth() + 1), pad(moment.getDate())].join("-");
  return `at ${day} ${pad(moment.getHours())}:${pad(moment.getMinutes())}`;
}

function textOf(given: Given, name: string): string {
  const value = given[name];
  if (typeof value !== "string") throw new Error(`A request needs ${name}, as text.`);
  return value;
}
function textsOf(given: Given, name: string): string[] {
  const values = given[name];
  if (!Array.isArray(values) || !values.every((value) => typeof value === "string")) {
    throw new Error(`A request needs ${name}, as a list of names.`);
  }
  return values;
}
function fileOf(given: Given): FileName {
  const file = FILES.find((each) => each === given.file);
  if (!file) throw new Error("This is not a text an agent works by.");
  return file;
}
