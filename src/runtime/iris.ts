import { resultReader, roomIn, shownInPart } from "./tools/result-preview.ts";
/**
 * Iris, assembled. This is the one file that knows every block: it opens the log, builds the
 * blocks over it and hands an interface the two things it may use. One is a channel to talk
 * through. The other is a few questions about what exists and what happened.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { ASSISTANT } from "./assistant.ts";
import { createOutside, createTerminal } from "./channels/index.ts";
import type { Shown, Terminal } from "./channels/index.ts";
import { createContext, SYSTEM_TEXT } from "./context/index.ts";
import { sampleQuota } from "./codex-monitor.ts";
import { drain } from "./cycle.ts";
import { createExtensions, namedIn, shippedDefault } from "./extensions/index.ts";
import { keep } from "./hearth.ts";
import { host } from "./host.ts";
import { agentTools, assigned, createInbox, leaveIn, mailSpecs } from "./inbox/index.ts";
import { scopedNews, runScope, privateSession, reviewAvailable, unavailable } from "./inbox/index.ts";
import { openLog } from "./log/index.ts";
import { contextFor, createLoop, leftLong, limitOf } from "./loop/index.ts";
import { createMemory } from "./memory/index.ts";
import { createNotices } from "./notices/index.ts";
import { createOutbox } from "./outbox/index.ts";
import { PROFILES, accessFor, createPermissions } from "./permissions/index.ts";
import { placeAt } from "./place.ts";
import type { Holder, Minder } from "./place.ts";
import { createTimers, titleOf } from "./timers/index.ts";
import {
  createTools, DEFAULT_TOOL_ASSIGNMENTS, editedAssignments, isAssigned, toolChoices, validateToolIds, workspaceTools,
} from "./tools/index.ts";
import type { Event, SessionScope, ToolScope, AgentDraft, StartupModel, ToolAssignmentChanges, ToolChoice } from "./types.ts";
import type { Agent, Assignment, Extensions, Host, Log, Memory, Message, Model, Offered } from "./types.ts";
import type { Loop, Outbox, Profile, RunInput, Timers, Tool, ToolAccess, ToolSpec, Waker } from "./types.ts";
import type { Notices, Passing } from "./types.ts";

// What an interface needs of the terminal channel, so that it never has to import a block.
export { macSettings } from "./host.ts";
export { MAX_SESSION_TITLE } from "./log/sessions.ts";
export { failureWords, plain } from "./channels/index.ts";
export type { Shown, Terminal } from "./channels/index.ts";
export { againWords, timerLine, titleOf } from "./timers/index.ts";
export { DEFAULT_TOOL_ASSIGNMENTS } from "./tools/index.ts";

type Asked =
  | "agent"
  | "agents"
  | "general"
  | "common"
  | "sessions"
  | "nameSession"
  | "pinSession"
  | "sessionMarks"
  | "startup"
  | "configureStartup"
  | "setProfile"
  | "setContext"
  | "setModel"
  | "setWorkspace"
  | "events"
  | "notices"
  | "run"
  | "runs"
  | "wokenBy"
  | "close";

/** How to keep the agents awake: until when, where to say what happens, and a mark of the code. */
export type Kept = { signal: AbortSignal; tell?: (line: string) => void; everyMs?: number; stamp?: string };

/** The thread a terminal is opened on, and where its pieces go. */
export type Thread = {
  sessionId: string; show: (piece: Shown) => void; seen?: number; remote?: true;
  onSuggestion?: (text: string | null) => void;
};

/** What an interface holds: the agents, what happened to them, and a channel to talk through. */
export type Iris = Pick<Log, Asked> & {
  createAgent(input: AgentDraft): Agent;
  toolChoices(): ToolChoice[];
  replaceToolAssignments(agentId: string, ids: readonly string[]): Agent;
  /** Apply only the person's tool edits, including when another terminal has edited other tools. */
  updateToolAssignments(agentId: string, changes: ToolAssignmentChanges): Agent;
  /** Every profile an agent can have, from the least it may do to the most. */
  profiles: readonly Profile[];
  /**
   * How long a conversation of this agent may grow, in tokens, before it is summed up: the least
   * and the most a person may set with the model it works with.
   */
  contextOf(agent: Agent): { least: number; most: number };
  /**
   * The models an agent can be given: the one Iris was started with, first, then the ones the
   * extensions bring that can be used now.
   */
  models(): Offered[];
  /** Fetch current model listings from a provider that publishes a catalog. */
  refreshModels: Extensions["refreshModels"];
  /** Sign the person in to an extension that asks for it, through whatever the interface shows. */
  login: Extensions["login"];
  /** The machine Iris runs on: an interface asks it to open the page of a sign-in. */
  host: Host;
  /** The folder this Iris keeps its data in. */
  home: string;
  /** The agent's memories, and what its person tells it alone: identity, rules and system text. */
  memory: Pick<Memory, "folder" | "recall" | "rulesFile" | "conventionsFile" | "instruct" | "identity" |
    "saveIdentity" | "instructionFile" | "saveInstructionFile">;
  /** Wake-ups: set one from words such as "in 2h", see what waits and how the past ones went, cancel one. */
  timers: Pick<Timers, "set" | "edit" | "waiting" | "cancel" | "status" | "list" | "hold" | "runNow" | "agenda"
    | "history">;
  /**
   * Questions still waiting for the person's reply in their conversation, oldest first.
   */
  asked: Outbox["asked"];
  /** Why an agent cannot work now, since when, and until when if it is known. Null when it can. */
  stopped: Notices["stopped"];
  /** A picture an agent showed on a card, a part at a time. */
  picture: Outbox["picture"];
  /**
   * What Iris can do that is not in its code, tools and channels to reach the person: what each
   * brings, what it still needs, and what it has to say.
   */
  extensions: Extensions["installed"];
  /** Give an extension one of its settings. It reaches its program, and nothing else. */
  setExtension: Extensions["set"];
  unsetExtension: Extensions["unset"];
  /** Ring a device of the person's whose app is closed, through the extension that can. */
  ring: Extensions["ring"];
  logout: Extensions["logout"];
  /** What this home asks of its models, with the whole name of the one an agent with none works with. */
  defaults(): StartupModel;
  /** The tools an agent made for itself, as a person reads them: what each does, and its folder. */
  made: Extensions["made"];
  personal: Extensions["personal"];
  dropPersonal: Extensions["dropPersonal"];
  /** Definitions and profile access in an ordinary conversation, with no executable handlers. */
  catalog(agent: Agent): (ToolSpec & { source: string; access: ToolAccess })[];
  /**
   * Keep the agents awake until `signal` aborts: fire the timers that are due and wake whoever
   * has something to do. `tell` is given a line for each thing that happens. Throws when another
   * process is doing it already.
   */
  up(options: Kept): Promise<void>;
  /** True while some process keeps the agents awake. Without one, no timer fires. */
  awake(): boolean;
  /** Who keeps the agents awake: its process, and the mark of the code it runs. Null when nobody. */
  keeper(): Holder | null;
  /**
   * The process that kept the agents awake and stopped saying so, if it is still there. It is
   * stuck, or its number has passed to another program: whoever acts on it must tell which.
   */
  abandoned(): number | null;
  /**
   * Ask whoever keeps the agents awake to leave: it interrupts its runs, gives their work back
   * and ends by itself, within a moment.
   */
  dismiss(): void;
  /**
   * Who lights the keeper again when it leaves, when a program does: one that what the machine
   * lets the agents do was granted to. Where there is one, nobody else starts the keeper.
   */
  minder(): Minder | null;
  /** Mind the keeper as this process, under `name`, until `leave`. */
  mind(name: string): { leave(): void };
  /** True while the person wants the agents left asleep: a minder then lights nothing. */
  resting(): boolean;
  /** Say that the agents are to be left asleep, or that they may be woken again. */
  rest(on: boolean): void;
  /**
   * Tell an agent that something happened: news from a program named `from`, not a line from the
   * person. It waits in the inbox like anything else, and nobody waits for a reply.
   */
  notify(agent: Agent, news: { from: string; text: string }): void;
  /** Durable, idempotent notification addressed by the host, separate from general channels. */
  notifyScoped(agent: Agent, news: { from: string; text: string; scope: SessionScope }): Event;
  /**
   * The assistant every home is given once, so that nobody meets an empty screen: made by the first
   * call in a home that never had it, one with agents of its own too. Null from then on, also after
   * its person deleted it. Where its name is taken it is numbered, and it works with the model of
   * the newest agent the home had.
   */
  firstAgent(): Agent | null;
  /** Remove an agent for good: what the log holds about it and what it kept. Its workspace stays. */
  deleteAgent(agent: Agent): void;
  /** Remove one conversation of an agent for good. What the agent kept in its memory stays. */
  deleteConversation(agent: Agent, sessionId: string): void;
  /**
   * Open the terminal channel on one thread of one agent. `show` is given each piece to show.
   * `seen` is the last event the interface has shown of the thread by itself, when it shows its past.
   */
  terminal(agent: Agent, thread: Thread): Terminal;
};

/**
 * Assemble Iris over the data kept in `home`, which is created when it is missing. `shipped` is
 * the folder of the extensions Iris comes with, and `models` the one of its models: the ones beside
 * its code, when left out. `host` is the machine programs are started on: this one, when left out.
 * `model` is for whoever holds a model of their own in code, an example or an app: left out, an
 * agent with no model of its own works with the one the home names (`startup`), then the one
 * `fallback` names, then the one the models' folder calls its default.
 */
export function openIris(options: {
  home: string; model?: Model | ((settings: StartupModel) => Model); fallback?: string;
  shipped?: string; models?: string; host?: Host;
  /** Optional local restrictions for isolated runs. Never expands assigned capabilities. */
  scopedPolicy?: (scope: Readonly<ToolScope>) => {
    toolNames(): readonly string[];
    beforeModel?(): void;
  };
}): Iris {
  const machine = options.host ?? host;
  // Conversations are private: the folder is the owner's alone.
  mkdirSync(options.home, { recursive: true, mode: 0o700 });
  const log = openLog(join(options.home, "iris.db"));
  const inbox = createInbox(log);
  const outbox = createOutbox(log);
  const permissions = createPermissions();
  const memory = createMemory({ home: options.home, log, system: SYSTEM_TEXT });
  const timers = createTimers(log, inbox, () => extensions.channels());
  const shipped = options.shipped ?? join(import.meta.dir, "..", "..", "extensions");
  const sources = options.models ?? join(import.meta.dir, "..", "..", "models");
  const asked = (): { effort?: string; maxTokens?: number } => {
    const { effort, maxTokens } = log.startup();
    return { ...(effort && { effort }), ...(maxTokens && { maxTokens }) };
  };
  const extensions = createExtensions({ home: options.home, shipped, models: sources, asked, host: machine });

  // Whoever keeps the agents awake holds this place, so that others can tell.
  const place = placeAt(join(options.home, "up.pid"));

  // Reuse the provider client until a CLI process changes its stored options.
  let previous: { key: string; model: Model } | undefined;
  function startupModel(): Model {
    if (options.model === undefined) return defaultModel();
    if (typeof options.model !== "function") return options.model;
    const settings = log.startup();
    const key = JSON.stringify(settings);
    if (previous?.key !== key) previous = { key, model: options.model(settings) };
    return previous.model;
  }

  // The model of an agent that was given none: the one this home names, or the one the models'
  // folder calls its default. A name with no source before it is of the default's own source.
  function defaultName(): string | null {
    const shipped = shippedDefault(sources);
    return namedIn(log.startup().model ?? options.fallback ?? shipped, shipped);
  }
  function defaultModel(): Model {
    const name = defaultName();
    const none = "No model is set for this home. See which there are with: iris models";
    if (name === null) return { name: "none", reply: () => Promise.reject(yours(none)) };
    const found = extensions.models().find((model) => model.name === name);
    const window = log.startup().window;
    if (found !== undefined) return window === undefined ? found : { ...found, window };
    return { name, reply: () => Promise.reject(missing(name)) };
  }
  // What only the person can put right: the work waits for them, and they are told.
  function yours(why: string): Error & Passing {
    return Object.assign(new Error(why), { later: 0, yours: true } as const);
  }
  // Why a model that was named is not there, and what to do about it. It reads the same for every agent
  // the same thing stops, so that their person hears of it once.
  function missing(name: string): Error & Passing {
    const from = extensions.installed().find((each) => name.startsWith(`${each.name}/`));
    const how = "Put that right (iris models), or choose another.";
    if (from?.problem) return yours(`The models of ${from.name} cannot be used: ${from.problem}. ${how}`);
    const why = from === undefined ? "nothing here brings it" : "it is not among the models there are now";
    return yours(`The model ${name} is not there: ${why}. ${how}`);
  }

  // The model an agent works with: its own, when a person gave it one, or the one Iris was
  // started with. One that is not there now still answers, by failing with what to do: the run
  // then fails where the person sees it, instead of the agent never waking.
  const modelOf = (agent: Agent): Model => {
    const startup = startupModel();
    const name = agent.model;
    if (name === null || name === startup.name) {
      return startup;
    }
    const gone = (): Promise<never> => Promise.reject(missing(name));
    return extensions.models().find((model) => model.name === name) ?? { name, reply: gone };
  };

  function draftConnectors(agent: Agent): string[] {
    const assigned = extensions.tools().filter(tool => isAssigned(agent.toolAssignments, tool));
    const drafts = new Set(assigned.filter(tool => tool.draftAction === "draft")
      .map(tool => tool.assignment.split("/")[1]!));
    return [...new Set(assigned.filter(tool => tool.draftAction === "submit" &&
      tool.input.required.includes("recipient") && tool.input.required.includes("content"))
      .map(tool => tool.assignment.split("/")[1]!).filter(name => drafts.has(name)))];
  }

  const outside = createOutside({
    draftConnectors,
    extensions, inbox, outbox, log,
    suggestionModel: (channel, agent) => extensions.suggests(channel) ? modelOf(agent) : undefined,
  });

  const recall = (agent: Agent): string =>
    [memory.instructions(agent, agent.workspace), memory.recall(agent)].filter(Boolean).join("\n\n");

  function choices(): ToolChoice[] {
    return toolChoices(machine.shell, extensions.tools());
  }
  function availableToolIds(): string[] {
    return choices().map(choice => choice.id);
  }
  function scopedIds(): string[] {
    return ["memory", "send", ...extensions.tools("scoped-catalog").map(t => t.assignment)];
  }
  function createAgent(input: AgentDraft): Agent {
    return log.tx(() => {
      if (input.isolation !== undefined && input.isolation !== "session") throw Error("Unknown isolation mode");
      const ids = [...new Set(input.toolAssignments ?? (input.isolation ? [] : DEFAULT_TOOL_ASSIGNMENTS))];
      if (input.isolation) validateToolIds(ids, scopedIds());
      else if (input.toolAssignments !== undefined) validateToolIds(ids, availableToolIds());
      const agent = log.createAgent({ ...input, toolAssignments: ids });
      memory.begin(agent);
      return agent;
    });
  }

  function groups<T extends ToolSpec>(agent: Agent, channels: string[], mail: T[], input?: RunInput, privateJob = false) {
    return {
      Memory: memory.tools(agent, input),
      Timers: privateJob ? [] : timers.tools(agent, input, channels),
      Channels: privateJob ? [] : outbox.tools(channels),
      Agents: mail,
      Extensions: privateJob && agent.profile === "ask" ? [] : extensions.tools(),
    };
  }

  // Isolated agents have no ambient filesystem, channel routing, timers, delegation or personal tools.
  function isolatedTools(agent: Agent, input?: RunInput, scope?: ToolScope) {
    const local = outbox.tools([]).filter(t => t.name === "send").map(t => ({
      ...t, input: { ...t.input, properties: {
        text: t.input.properties.text!, final: t.input.properties.final!,
      } },
    }));
    return {
      Memory: memory.tools(agent, input).filter(t => t.assignment === "memory"),
      Channels: local,
      Extensions: extensions.tools(scope ?? "scoped-catalog"),
    };
  }

  // The agent and session come from the claimed run, including after a restart.
  const loop: Loop = async (input) => {
    const agent = input.agent;
    if (agent.isolation) {
      const scope = runScope(input);
      const groups = isolatedTools(agent, input, scope);
      const allowed = new Set(["memory", "send", ...groups.Extensions.map(t => t.assignment)]);
      const within = createTools({
        root: agent.workspace, host: machine, extra: Object.values(groups).flat(),
        assignments: (agent.toolAssignments ?? []).filter(id => allowed.has(id)),
      });
      const policy = options.scopedPolicy?.(Object.freeze({ ...scope }));
      const guarded = permissions.guard(agent, within, false);
      const base = modelOf(agent);
      const model: Model = policy?.beforeModel ? {
        ...base, async reply(request) {
          policy.beforeModel!();
          return base.reply(request);
        },
      } : base;
      return createLoop({
        model, tools: !policy ? guarded : {
          specs() {
            const names = new Set(policy.toolNames());
            return guarded.specs().filter(spec => names.has(spec.name));
          },
          async execute(call, signal, approved) {
            if (!policy.toolNames().includes(call.name)) {
              return { callId: call.id, isError: true, output: "Unavailable in this phase" };
            }
            return guarded.execute(call, signal, approved);
          },
        },
        context: createContext(memory.identity(agent), memory.system(agent)),
        instructions: memory.instructions(agent, agent.workspace),
        memory: { recall: () => memory.recall(agent, scope.sessionId), said: () => [] },
      })(input);
    }
    const boundary = log.events({ agentId: agent.id, sessionId: input.run.sessionId,
      kind: "step", type: "draft_scope", limit: 1 })[0];
    const draftConnector = (boundary?.payload as { connector: string } | undefined)?.connector;
    const privateJob = privateSession(log, input.run);
    // A job is worked in the one conversation its worker has, with all that agent has there. Only a
    // job in a session of its own is held to less: nobody is there to be written to.
    const task = assigned(log, input.run);
    const problem = privateJob || task ? unavailable(log, input, permissions.canDelegate) : null;
    const spoken = input.events.some((event) => event.type === "message" || event.type === "answer");
    if (problem !== null) {
      inbox.finishWork(input.run, problem);
      // What the person wrote beside it is still owed an answer.
      if (privateJob || !spoken) return;
    }
    const job = privateJob ? task?.payload as Assignment | undefined : undefined;
    const review = job?.review;
    // Built at each wake: the tools work in the agent's own workspace and memory, within the
    // profile it has now.
    const channels = extensions.channels();
    const mail = agentTools(log, inbox, input, { ...permissions, ...notices, asked: outbox.asked });
    const extra = Object.values(groups(agent, channels, mail, input, privateJob)).flat();
    const thinks = modelOf(agent);
    // A long result its model has no room for is shown in part, and what is left of it read with a
    // tool. That one is offered until the conversation is summed up, which may happen in a run.
    const room = (): number => roomIn(input.history(), contextFor(thinks).most);
    const reader = resultReader(() => input.history(), room);
    const reads = !privateJob && !draftConnector && isAssigned(agent.toolAssignments, reader);
    const rest = (): Tool[] => (reads && shownInPart(input.history()) ? [reader] : []);
    // The tools it made are read again at every step: one made during a run is there at the next.
    // A check made now returns to this conversation. Not to a private job: that one ends.
    const own = (): Tool[] => extensions.own(agent, privateJob ? undefined : input.run.sessionId);
    const live = (): Tool[] => [...rest(), ...own()];
    const within = review ? createTools({
      root: review.root, host: machine, assignments: agent.toolAssignments,
      review: {
        available: () => reviewAvailable(review),
        read: (path) => { input.emit({ kind: "step", type: "review_read", payload: { path } }); },
      },
    }) : createTools({ root: agent.workspace, host: machine, extra, live, assignments: agent.toolAssignments,
      // Only legacy buttons promised a read-only turn. Keep that promise for queued events.
      informational: input.events.length > 0 &&
        input.events.every(e => e.type === "message" && (e.payload as Message).suggested === true),
      fullAccess: agent.profile === "full-access", draftConnector, room: reads ? room : undefined,
      sees: thinks.sees === true });
    const tools = permissions.guard(agent, within, !!draftConnector);
    const context = createContext(memory.identity(agent), memory.system(agent));
    const sample = !privateJob && !draftConnector ? sampleQuota(options.home, input, tools, log) : undefined;
    const conversation = createLoop({
      draftConnector,
      instructions: memory.instructions(agent, review?.root ?? agent.workspace),
      model: thinks, tools, context, suggests: extensions.suggests, memory: review ? undefined : memory,
      outbox, channels, timers, privateJob,
      rings: extensions.installed().some(({ rings, problem }) => rings !== undefined && problem === null),
      job: task !== null && problem === null,
      proposal: leaveIn(log, input, permissions),
    })(input);
    await Promise.all([conversation, sample]);
  };
  const quiet = (agent: Agent, now: Date): string | null =>
    leftLong(log, agent, () => limitOf(agent, modelOf(agent)), now);
  // The name of an agent's model, without looking whether it is there: what is not is what is told.
  const started = (): string => (options.model === undefined ? defaultName() : startupModel().name) ?? "none";
  const notices = createNotices({
    log, titleOf, channels: extensions.channels, modelOf: (agent) => agent.model ?? started(),
  });
  const blocks = { log, inbox, loop, quiet, notices };
  const work: Waker = (id, given = {}) => drain(id, blocks, { signal: given.signal });
  // The person put something right, a sign-in, a key, a model: whoever failed is tried at once.
  const mended = (): void => log.agents().forEach(({ id }) => log.askAgain(id, true));

  // Have an agent woken. One place sets agents to work: when another process keeps them awake the
  // work is that one's, and it notices by itself what was just written to the log. All it needs
  // telling is that a person is asking now, so that an agent which just failed is not left to wait.
  const wake: Waker = async (agentId, given = {}) => {
    log.askAgain(agentId);
    const keeper = place.holder();
    return keeper === null || keeper.pid === process.pid ? work(agentId, given) : [];
  };

  return {
    createAgent,
    toolChoices: choices,
    replaceToolAssignments(agentId, ids) {
      return log.tx(() => {
        const agent = log.agent(agentId);
        if (!agent || agent.id !== agentId) throw new Error("This agent was deleted.");
        const unique = [...new Set(ids)];
        const available = agent.isolation ? scopedIds() : availableToolIds();
        validateToolIds(unique.filter(id => !agent.toolAssignments?.includes(id)), available);
        return log.setToolAssignments(agentId, unique);
      });
    },
    updateToolAssignments(agentId, changes) {
      return log.tx(() => {
        const current = log.agent(agentId);
        if (!current || current.id !== agentId) throw new Error("This agent was deleted.");
        if (!changes.add.length && !changes.remove.length) return current;
        const available = current.isolation ? scopedIds() : availableToolIds();
        const ids = editedAssignments(current.toolAssignments, available, changes);
        return log.setToolAssignments(agentId, ids);
      });
    },
    agent: log.agent,
    agents: log.agents,
    general: log.general,
    common: (agentId) => log.common(agentId),
    sessions: log.sessions,
    nameSession: log.nameSession,
    pinSession: log.pinSession,
    sessionMarks: log.sessionMarks,
    setProfile: log.setProfile,
    setContext: log.setContext,
    setModel(agentId, name) {
      const agent = log.setModel(agentId, name);
      log.askAgain(agentId, true);
      return agent;
    },
    setWorkspace: log.setWorkspace,
    startup: log.startup,
    configureStartup(...given) {
      const model = log.configureStartup(...given);
      mended();
      return model;
    },
    defaults: () => {
      const model = defaultName();
      return { ...log.startup(), ...(model !== null && { model }) };
    },
    profiles: PROFILES,
    contextOf: (agent) => contextFor(modelOf(agent)),
    models: () => {
      const { name, window } = startupModel();
      const brought = extensions.installed().flatMap((each) => (each.problem === null ? each.models : []));
      return [{ name, about: "the one Iris was started with", window }, ...brought.filter(m => !m.unavailable)];
    },
    refreshModels: extensions.refreshModels,
    async login(name, talk, signal) {
      await extensions.login(name, talk, signal);
      mended();
    },
    host: machine,
    home: options.home,
    memory: { folder: memory.folder, rulesFile: memory.rulesFile, conventionsFile: memory.conventionsFile,
      instruct: memory.instruct, identity: memory.identity, saveIdentity: memory.saveIdentity,
      instructionFile: memory.instructionFile, saveInstructionFile: memory.saveInstructionFile, recall },
    timers,
    asked: outbox.asked,
    stopped: notices.stopped,
    picture: outbox.picture,
    extensions: extensions.installed,
    setExtension: (name, key, value) => log.tx(() => {
      extensions.set(name, key, value);
      mended();
    }),
    unsetExtension: (name, key) => log.tx(() => extensions.unset(name, key)),
    ring: extensions.ring,
    logout: extensions.logout,
    made: extensions.made,
    personal: extensions.personal,
    dropPersonal(agent, tool) {
      const owner = log.agent(agent.id);
      if (!owner) throw new Error("This agent was deleted.");
      extensions.dropPersonal(owner, tool);
    },
    catalog(agent) {
      const sources = agent.isolation ? isolatedTools(agent) : { Workspace: workspaceTools(machine, modelOf(agent).sees === true),
        ...groups(agent, extensions.channels(), Object.values(mailSpecs)), Personal: extensions.own(agent) };
      return Object.entries(sources).flatMap(([source, tools]) => tools
        .filter(tool => isAssigned(agent.toolAssignments, tool))
        .map(({ name, description, needs, input }) => ({
          name, description, needs, input, source, access: accessFor(agent.profile, needs),
        })));
    },
    awake: () => place.holder() !== null,
    keeper: place.holder,
    abandoned: place.abandoned,
    dismiss: place.dismiss,
    minder: place.minder,
    mind: place.mind,
    resting: place.resting,
    rest: place.rest,
    async up(given) {
      const held = place.take(given.stamp ?? "");
      try {
        // Until the caller says so, or until another process has taken the place over.
        const signal = AbortSignal.any([given.signal, held.lost]);
        const hearth = { log, timers, wake: work, tell: given.tell, outside, quiet };
        await keep(hearth, { everyMs: given.everyMs, signal });
      } finally {
        held.leave();
      }
    },
    notify: (agent, news) => {
      if (log.agent(agent.id)?.isolation) throw Error("Use notifyScoped for an isolated agent");
      outside.news(news.from, { agent: agent.id, text: news.text });
    },
    notifyScoped(agent, news) {
      const stored = log.agent(agent.id);
      if (!stored || stored.id !== agent.id) throw Error("Unknown agent");
      return inbox.add(scopedNews(stored, news));
    },
    firstAgent() {
      // In one write: two commands that open a home at the same moment make one assistant, and one
      // that could not be made is tried again at the next start.
      return log.tx(() => {
        if (!log.once("assistant")) {
          return null;
        }
        const others = log.agents();
        // A name its person has given to an agent stays theirs: the assistant is numbered instead.
        let name = ASSISTANT.name;
        for (let n = 2; others.some((agent) => agent.name === name); n += 1) {
          name = `${ASSISTANT.name}-${n}`;
        }
        // A folder of its own inside the home, so that a home is whole wherever it is put.
        const workspace = join(options.home, "workspaces", name);
        mkdirSync(workspace, { recursive: true });
        const made = createAgent({ ...ASSISTANT, name, workspace });
        // In a home that had agents it works with the model of the newest: the one its person set
        // up, where the one Iris was started with may never have been.
        const model = others.at(-1)?.model ?? null;
        return model === null ? made : log.setModel(made.id, model);
      });
    },
    deleteAgent(agent) {
      // The log first: it refuses while the agent is at work, and then nothing has been lost.
      log.tx(() => {
        inbox.withdraw(agent.id);
        log.deleteAgent(agent.id);
      });
      memory.erase(agent);
    },
    deleteConversation(agent, sessionId) {
      log.tx(() => {
        inbox.withdraw(agent.id, sessionId);
        log.deleteSession(agent.id, sessionId);
      });
    },
    events: log.events,
    notices: log.notices,
    run: log.run,
    runs: log.runs,
    wokenBy: log.wokenBy,
    close: log.close,
    terminal(agent, thread) {
      return createTerminal({ agent, inbox, outbox, log, wake, ...thread,
        draftConnectors: () => draftConnectors(log.agent(agent.id) ?? agent),
        predictionModel: () => modelOf(log.agent(agent.id) ?? agent) });
    },
  };
}
