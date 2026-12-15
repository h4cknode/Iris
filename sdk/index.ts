/** Public Bun SDK. Iris owns execution, storage, profiles and provider credentials. */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { agentSettings, checkSession, modelCatalog, sessionIds, validateStartup } from "../apps/configuration.ts";
import type { AgentSettings, ModelFilter } from "../apps/configuration.ts";
import { down, light } from "../apps/keeper.ts";
import { anthropic, macSettings, openIris, startupDefaults } from "../src/runtime/iris.ts";
import type { Iris } from "../src/runtime/iris.ts";
import type { Agent, AgentDraft, Offered, StartupModel } from "../src/runtime/types.ts";
import { clientLifetime } from "./lifetime.ts";
import { IrisSession } from "./session.ts";
import type { SessionOptions } from "./session.ts";

export { DEFAULT_TOOL_ASSIGNMENTS, againWords, anthropic, plain, timerLine } from "../src/runtime/iris.ts";
export type { Iris, Kept, Shown, Terminal, Thread } from "../src/runtime/iris.ts";
export type { AgentSettings, ModelFilter } from "../apps/configuration.ts";
export type { IrisSession, SessionOptions, Turn } from "./session.ts";
export type {
  Agent, AgentDraft, AgentLetter, Card, CardChart, CardField, CardFigure, CardOption, CardPicture, CardStep,
  Chosen, Event, EventQuery, Installed, Message, Model, ModelReply, ModelRequest,
  Monitor, Offered, PersonalTool, Profile, Question, Run, RunOutcome, Setting, StartupModel, Talk, Timer,
  RequestOptions, TimerAsked, ToolAccess, ToolAssignmentChanges, ToolCall, ToolChoice, ToolSpec,
} from "../src/runtime/types.ts";

type RuntimeOptions = Parameters<typeof openIris>[0];
/** By default a client opens the same home and native provider as the CLI. */
export type IrisOptions = Partial<RuntimeOptions>;

/** The complete runtime interface plus named sessions, catalog filters and keeper lifecycle. */
export type IrisClient = Omit<Iris, "createAgent"> & {
  readonly home: string;
  createAgent(draft: Omit<AgentDraft, "workspace"> & { workspace?: string }): Agent;
  settings(agent: string): AgentSettings;
  listModels(filter?: ModelFilter): Offered[];
  listSessions(agent: string): string[];
  createSession(agent: string, options?: SessionOptions): IrisSession;
  resumeSession(agent: string, id: string, options?: SessionOptions): IrisSession;
  continueSession(agent: string, options?: SessionOptions): IrisSession;
  startBackground(): Promise<boolean>;
  stopBackground(): Promise<boolean>;
  status(): { awake: boolean; resting: boolean; keeper: ReturnType<Iris["keeper"]>; minder: ReturnType<Iris["minder"]> };
  nativeDefaults(): Required<StartupModel>;
};

/** Open or initialize a local Iris home. Network calls begin only when requested. */
export function createIris(options: IrisOptions = {}): IrisClient {
  const home = resolve(options.home ?? (process.env.IRIS_HOME || join(homedir(), ".iris")));
  const fallback = process.env.IRIS_MODEL || undefined;
  const iris = openIris({ ...options, home, model: options.model ?? (saved => anthropic({ model: fallback, ...saved })) });
  try {
    iris.firstAgent();
  } catch (error) {
    iris.close();
    throw error;
  }
  const lifetime = clientLifetime(iris);
  function named(name: string): Agent {
    lifetime.check();
    const agent = iris.agent(name);
    if (!agent) throw new Error("Unknown Iris agent: " + name);
    return agent;
  }
  function session(agent: Agent, id: string, opts: SessionOptions = {}): IrisSession {
    const channel = lifetime.terminal(agent, {
      sessionId: id, seen: opts.afterSeq, show: opts.onEvent ?? (() => {}), onSuggestion: opts.onSuggestion,
    });
    return new IrisSession(iris, agent, id, channel, lifetime.signal);
  }
  return {
    ...iris, home, terminal: lifetime.terminal, close: lifetime.close,
    createAgent(draft) {
      const workspace = resolve(draft.workspace ?? ".");
      if (!statSync(workspace, { throwIfNoEntry: false })?.isDirectory()) {
        throw new Error("Workspace is not a directory: " + workspace);
      }
      if (draft.profile !== undefined && !iris.profiles.includes(draft.profile)) throw new Error("Unknown profile.");
      return iris.createAgent({ ...draft, workspace });
    },
    settings: name => agentSettings(iris, named(name)),
    setProfile(agentId, profile) {
      if (!iris.profiles.includes(profile)) throw new Error("Unknown profile: " + profile);
      return iris.setProfile(agentId, profile);
    },
    setContext(agentId, tokens) {
      const { least, most } = iris.contextOf(named(agentId));
      if (!Number.isInteger(tokens) || tokens < least || tokens > most) {
        throw new Error("Context must be a whole number between " + least + " and " + most + ".");
      }
      return iris.setContext(agentId, tokens);
    },
    listModels: (filter = {}) => modelCatalog(iris, filter),
    setModel(agentId, name) {
      const models = iris.models();
      if (name !== null && !models.some(m => m.name === name)) throw new Error("Unavailable model: " + name);
      return iris.setModel(agentId, name === models[0]?.name ? null : name);
    },
    configureStartup(changes, reset) {
      validateStartup(changes);
      return iris.configureStartup(changes, reset);
    },
    nativeDefaults: () => startupDefaults({ model: fallback, ...iris.startup() }),
    setExtension(name, key, value) {
      const setting = iris.extensions().find(e => e.name === name)?.settings.find(s => s.name === key);
      const trimmed = value.trim();
      if (setting?.kind === "agent" && trimmed) value = named(trimmed).name;
      iris.setExtension(name, key, value);
    },
    refreshModels: (name, signal) => lifetime.follow(() => iris.refreshModels(name, signal)),
    login: (name, talk, signal) => lifetime.follow(() => iris.login(name, talk, signal)),
    logout: name => lifetime.follow(() => iris.logout(name)),
    listSessions: name => sessionIds(iris, named(name)),
    createSession: (name, opts) => session(named(name), crypto.randomUUID(), opts),
    resumeSession(name, id, opts) {
      const agent = named(name);
      return session(agent, checkSession(iris, agent, id), opts);
    },
    continueSession(name, opts) {
      const agent = named(name);
      const id = iris.runs(agent.id, 1).at(-1)?.sessionId ?? crypto.randomUUID();
      return session(agent, id, opts);
    },
    status: () => ({ awake: iris.awake(), resting: iris.resting(), keeper: iris.keeper(), minder: iris.minder() }),
    up: opts => lifetime.follow(() => {
      if (iris.minder()) throw new Error("This home has a minder. Use startBackground() to wake its keeper.");
      iris.rest(false);
      return iris.up({ ...opts, stamp: opts.stamp ?? "sdk:embedded" });
    }),
    startBackground: () => lifetime.follow(() => {
      if (!iris.awake() && (options.model || options.host || options.shipped !== undefined)) {
        throw new Error("A detached keeper cannot inherit injected options. Use up() in the owning application.");
      }
      return light(iris, home);
    }),
    stopBackground: () => lifetime.follow(() => {
      iris.rest(true);
      return down(iris);
    }),
  };
}

/** Menu-bar app settings use the installed Iris.app or an explicitly selected build. */
export const macos = {
  login(value?: "on" | "off", bundle = process.env.IRIS_APP): string {
    return macSettings(value === undefined ? ["login"] : ["login", value], bundle);
  },
  permissions(request?: "accessibility" | "screen" | "system-events" | "chrome", bundle = process.env.IRIS_APP): string {
    return macSettings(request === undefined ? ["permissions"] : ["permissions", request], bundle);
  },
};
