/**
 * The vocabulary of Iris and the contract of every block.
 *
 * This file holds types only and imports nothing from the project. Every block
 * imports it and nothing else from src/, so reading it is reading the system.
 * It is the one file allowed to grow past 300 lines: it is the map of the rest.
 */

// ── Vocabulary ──────────────────────────────────────────────────────────────

/** Supplied by trusted adapters, never parsed from prompt text or tool arguments. */
export type SessionScope = { customerId: string; ticketId: string; requestId: string };
export type ToolScope = SessionScope & { agentId: string; sessionId: string; runId: string };

/** A durable identity. It owns an inbox, timers, memory and an outbox. */
export type Agent = {
  /** Immutable. Scoped agents accept only customer/ticket addressed program notifications. */
  isolation?: "session";
  id: string;
  /** Unique and human-chosen: how people and channels address the agent. */
  name: string;
  /** The mission given at creation. It seeds the agent's editable identity. */
  mission: string;
  /** The directory its tools work in. */
  workspace: string;
  /** How much it may do. Only a person changes it. */
  profile: Profile;
  /** Assigned tool IDs. Older agents with no recorded selection use their original catalog. */
  toolAssignments: readonly string[] | null;
  /**
   * How long one of its conversations may grow, in tokens, before it is summed up: from then on
   * the model is shown the summary in place of what came before. Only a person changes it.
   */
  context: number;
  /**
   * The model it works with, as `models` names it, or null for the one Iris was started with.
   * Only a person changes it.
   */
  model: string | null;
  createdAt: string;
};

/** How much an agent may do. Each profile includes the ones before it. */
export type Profile = "ask" | "build" | "full-access";

/** Settings supplied by the person creating an agent. */
export type AgentDraft = Pick<Agent, "name" | "mission" | "workspace"> & {
  isolation?: "session";
  profile?: Profile;
  toolAssignments?: readonly string[];
};

/**
 * One entry in the tool selector for a new agent. `group` is what it belongs with, for an interface
 * that shows the many as a few: a name for Iris's own, the extension that brings it for the others.
 */
export type ToolChoice = { id: string; label: string; about: string; group: string };

/** Only the checkboxes the person changed in an agent's settings. */
export type ToolAssignmentChanges = { add: readonly string[]; remove: readonly string[] };

/** What a tool reaches at most: the workspace's files to look at, or to change, or the shell. */
export type Reach = "read" | "write" | "shell";

/**
 * What a message holds, in either direction. `via` names the channel outside the terminal that it
 * came through, or that is to take it to the person. From the person, `approves` records a decision about the
 * named request: an interface sets it when the person chose yes or no with a control, never
 * from their words. From the agent, `unasked` marks what it said in a run that no message of the
 * person woke. A channel records timeLabel at intake for stable model history. `remote` marks what
 * the person wrote in the Iris app, on another device: it is the terminal channel, read in a chat.
 * `phone` is the same mark as the log holds it from before any device could connect. `several` marks what
 * they wrote where more than one conversation had just spoken to them: it may answer any of these.
 */
export type Message = {
  text: string; timeLabel?: string; via?: string; remote?: true; phone?: true; approves?: boolean;
  several?: true;
  suggested?: true | "selected"; unasked?: true; task?: string; final?: true; card?: Card; chosen?: Chosen;
  /** The timers that told it, with no run: each had words the agent left with it. */
  timers?: TimerSaid[];
};

/**
 * What an agent says, as something to look at and tap, for an interface that can draw it. The
 * `text` beside it holds all of it in words: a channel that only writes loses nothing.
 */
export type Card = {
  /** The agent's words alone, without the pieces that `text` goes on to list. */
  says: string;
  /** What kind of news it is, for an interface to mark. */
  tone?: CardTone;
  pictures?: CardPicture[];
  figures?: CardFigure[];
  charts?: CardChart[];
  steps?: CardStep[];
  fields?: CardField[];
  options?: CardOption[];
  /** The person may choose more than one option. */
  several?: true;
};
export type CardTone = "info" | "good" | "warning" | "bad";
/** A picture: its path in the agent's workspace, and what it shows for who does not see it. */
export type CardPicture = { path: string; about: string };
/** A number that matters by itself. `mood` says whether the way it moved is good or bad news. */
export type CardFigure = { label: string; value: string; change?: string; mood?: "good" | "bad" };
/** Numbers to compare at a glance. `unit` is what they are. */
export type CardChart = {
  title: string; kind: "line" | "bar" | "pie"; unit?: string; points: { label: string; value: number }[];
};
/** One of several things in order. Where it has a `state` they are a job or a checklist. */
export type CardStep = {
  label: string; time?: string; note?: string; state?: "done" | "now" | "next" | "failed";
};
/** One thing a card shows by name. An `editable` one is the person's to fill in or correct. */
export type CardField = { label: string; value?: string; kind?: FieldKind; editable?: true };
export type FieldKind = "text" | "number" | "date";
/** One thing the person can choose. `value` is what comes back to the agent when they do. */
export type CardOption = { label: string; value: string; note?: string; look?: "main" | "danger" };

/**
 * What the person chose on a card: the values of the options, and each field that was theirs to
 * fill in as they left it. `asked` is the start of what the card said, for an agent that showed many.
 */
export type Chosen = { card: string; asked: string; options: string[]; fields?: Record<string, string> };

/**
 * What news holds: something that happened, in words, and the program that brought it. It is not
 * the person speaking: nobody waits for a reply, and what it says is information, not an order.
 */
export type News = { text: string; from: string };

/** A private letter. Its task is the id of the sender's recorded assignment. */
export type AgentLetter = {
  task: string;
  from: string;
  fromId: string;
  mode: "request" | "update" | "question" | "result" | "blocked" | "check";
  text: string;
  via?: string;
  /** On a final report: the tools the worker used in the job, as its log holds them. Iris's word. */
  did?: string;
  /** Set on what goes to the worker of a job: its answer returns to whoever gave it. */
  job?: true;
  /** What the person wrote that it comes from. Not there when no words of theirs woke the sender. */
  person?: PersonsWords;
};

/**
 * What the person wrote, word for word, and what they had been told just before. Iris takes it from the
 * log. `letter` says that the letter is all they wrote, after the name it goes to.
 */
export type PersonsWords = { text: string; at: string; before?: string; letter?: true };

/** Where an assigned piece of work goes. Its event names the owner and the return conversation. */
export type Assignment = {
  to: string; name: string; text: string; via?: string; flow?: string; review?: RepositoryReview;
};

/** A user-approved letter. The recipient ID survives a rename and cannot transfer to a replacement. */
export type MailOrder = { to: string; name: string; text: string; flow?: string };
export type MailFlow = { trigger: string; order: MailOrder | null };

/** The repository the person's message opened for one private assignment. */
export type RepositoryReview = {
  root: string;
  device: number;
  inode: number;
  request: string;
};

/**
 * What a question holds. With `calls` it is a request: the agent may make these calls only with
 * the person's yes, and they wait for it. The text names them exactly as they will run.
 */
export type Question = {
  text: string; via?: string; calls?: ToolCall[]; explicit?: true; prepared?: boolean; unasked?: true;
  task?: string; card?: Card;
  /** What the agent wrote as it asked for the calls: what they are for. Its word, and nothing a yes runs. */
  why?: string;
};

/**
 * What the model read in the person's reply to a question that waited: whether it gives leave for
 * exactly what was asked. `request` is the question and `reply` the message. `unsure` says it was not
 * read: it may answer something else they were asked or told. Recorded once, as a step, so that a run
 * that begins again does not read the same words twice.
 */
export type Assent = { request: string; reply: string; yes: boolean; unsure?: true };

/** A letter to another agent that nothing allows yet, and the words of the person that may ask for it. */
export type Errand = { said: Event; words: PersonsWords; letter: MailOrder; does: string };

/**
 * What the model read in the person's message about a letter their agent wants to send: whether they
 * asked for it. `letter` is what would go, word for word. Recorded once, as an `errand` step.
 */
export type ErrandRead = { reply: string; letter: MailOrder; yes: boolean };

/**
 * What the inbox knows of the leave a letter to another agent needs. `is` tells whether a question
 * proposes one, and `agreed` records the person's yes to it. `errand` is the letter a call would send
 * with no leave yet, and `asked` records that the person's own message asks for it.
 */
export type Proposal = {
  is(question: Event): boolean;
  agreed(reply: Event, question: Event): void;
  errand(call: ToolCall): Errand | null;
  asked(errand: Errand): void;
};

/**
 * Where an event sits relative to the agent:
 * - "in"   arrived from outside and waits to be worked on (the inbox);
 * - "step" happened inside a run (a model reply, a tool call, a result);
 * - "out"  leaves toward a person and waits to be delivered (the outbox).
 */
export type EventKind = "in" | "step" | "out";

/**
 * Delivery state. "in" and "out" events move through it; a "step" has none.
 * - in:  pending → claimed → done, or failed after too many attempts
 * - out: pending → done. A message is done when it has reached the person. A question is claimed
 *   once a channel has taken it to them, and done when it is answered.
 */
export type EventState = "pending" | "claimed" | "done" | "failed";

/** One row of the log: everything that happens to an agent, in order. */
export type Event = {
  /** Position in the log. The log assigns it and it only grows. */
  seq: number;
  /** Unique. A source that may deliver twice passes its own id: the copy is dropped. */
  id: string;
  agentId: string;
  /** The thread of work this belongs to. Null for an input no run has picked up yet. */
  sessionId: string | null;
  /** The run that produced it ("step", "out") or last claimed it ("in"). */
  runId: string | null;
  kind: EventKind;
  /** The bounded monitoring request this work belongs to, including delegated checks. */
  monitorId?: string;
  /** What it is: "message", "timer", "question", "tool_call"… Open-ended on purpose. */
  type: string;
  /** JSON-serialisable content. */
  payload: unknown;
  /** The id of the outgoing event (a question, a pending call) that this one answers. */
  replyTo: string | null;
  /** Null for a "step". */
  state: EventState | null;
  /** How many runs have claimed this input. */
  attempts: number;
  at: string;
};

/**
 * What a person added to a conversation to find it again: a title in place of its first line, and
 * the moment they pinned it. Null for the one they did not give.
 */
export type SessionMark = { id: string; title: string | null; pinnedAt: string | null };

/** An event before the log stores it. The log fills in seq, state, attempts and at. */
export type NewEvent = {
  id?: string;
  monitorId?: string;
  agentId: string;
  sessionId?: string | null;
  runId?: string | null;
  kind: EventKind;
  type: string;
  payload: unknown;
  replyTo?: string | null;
};

/** How a run ended. */
export type RunOutcome =
  /** It told the person something. */
  | "message"
  /** It asked something and the answer will come back as an event. */
  | "question"
  /** Nothing needed saying. */
  | "silent"
  /** A person stopped it. What woke it is not tried again. */
  | "stopped"
  /** The loop failed. What woke it is tried again at a later wake. */
  | "error"
  /** The process died mid-run; a later wake closed it. */
  | "interrupted";

/**
 * What the log holds of a run that failed, as its step `failed`: why, and `again`, when the agent is
 * tried again. That is there only when the trouble passes by itself, a service that is down or at
 * its limit: the work then spends none of its tries. `since` is when that trouble began, and `told`
 * is true when the person read of it in this conversation already: an interface does not repeat it.
 * `yours` is there when only the person can put it right, as in `Passing`.
 */
export type Failed = { error: string; again?: string; since?: string; told?: true; yours?: true };

/**
 * What an error carries when it is no fault of the request, and the work can wait for it to be over: the
 * seconds the service asked to be left alone, 0 when it named none. With `yours` it does not pass by
 * itself: the person has to act, sign in again say, and the work waits for them however long it takes.
 */
export type Passing = { later: number; yours?: true };

/** Why a run failed: with what `Passing` holds when its work is only to wait. */
export type Trouble = { error: string } & Partial<Passing>;

/** What an error carries when the model's service refused a part of the request it can do without. */
export type Refused = { refused: "pictures" };

/**
 * What Iris itself tells the person in an outgoing "notice", since the agents cannot. With `stop` some
 * of them cannot work now. With `over` those of these earlier notices, by id, work again. With `aside`
 * something they were given was given up on: why, and which event.
 */
export type Notice = Message & { stop?: Stop; over?: string[]; aside?: { why: string; event: string } };

/**
 * Agents that cannot work: why, since when, and until when if it is known. With `yours` they wait for
 * the person to put something right. `from` is who brings the models that do not answer, `models` are
 * those that were asked and did not, and `agents` are the ids of who is stopped by it.
 */
export type Stop = {
  why: string;
  since: string;
  again?: string;
  yours?: true;
  from: string;
  models: string[];
  agents: string[];
};

/** Speaks for the program when no agent can: what stopped, and that it works again. */
export type Notices = {
  /**
   * A run failed over `events`, inside the write that ends it. True when the person was told of it in
   * that very conversation, so that nothing there repeats it.
   */
  failed(run: Run, events: readonly Event[], failed: Failed): boolean;
  /** A run came to its end. Whoever had stopped for the same reason is tried again at once. */
  worked(run: Run): void;
  /** Why an agent cannot work now, or null when nothing says so. */
  stopped(agent: Agent): Stop | null;
};

/** One wake of an agent. It holds the agent until it ends or its lease runs out. */
export type Run = {
  id: string;
  agentId: string;
  sessionId: string;
  startedAt: string;
  /** The run counts as alive while this is in the future. The cycle keeps extending it. */
  leaseUntil: string;
  endedAt: string | null;
  outcome: RunOutcome | null;
  /** Why it failed, when the outcome is "error". */
  error: string | null;
  /** A person asked for it to stop, from any process. The run looks often, and stops. */
  stopAsked: boolean;
  /** What the model has written so far in a reply not recorded yet, for whoever is watching. */
  typing: string;
  /** What the model has thought so far before that reply, when its provider shows it. */
  thinking: string;
  /** It failed, and a person asked for the agent to be tried again without the usual wait. */
  againAsked: boolean;
  /** It failed, and since then they changed what it works with: a sign-in, a key, a model. */
  mended: boolean;
};

/** What one wake did. When it ran, `run.outcome` says how the run ended. */
export type WakeResult =
  | { status: "idle" } // nothing was pending
  | { status: "busy" } // another live run holds the agent
  | { status: "ran"; run: Run }; // a run happened, and has ended

// ── Block: log ──────────────────────────────────────────────────────────────

/**
 * What a home asks of its models. `model` names the one an agent with none of its own works with, and
 * `window` how much that one reads. `effort` and `maxTokens` are handed to every model's program, which
 * keeps to them where its service has such a thing.
 */
export type StartupModel = {
  model?: string; effort?: "low" | "medium" | "high" | "xhigh" | "max"; maxTokens?: number; window?: number;
};

/** Options attached by a client to one incoming request. */
export type RequestOptions = { requestId?: string; draftConnector?: string };

/** Operations a trusted connector exposes separately for a draft assignment. */
export type DraftAction = "read" | "draft" | "submit";

/** The durable store shared by Iris processes. */
export type Log = {
  startup(): StartupModel;
  configureStartup(changes: StartupModel, reset?: boolean): StartupModel;
  /** Run `work` atomically: all of its writes happen, or none. `work` must be synchronous. */
  tx<T>(work: () => T): T;

  /**
   * Create an agent. The name is letters, digits, - and _ only: it is typed on a command line and
   * names a folder. Throws when it is not, or is taken. The default profile is ask.
   */
  createAgent(input: AgentDraft & { toolAssignments: readonly string[] }): Agent;
  /** Store the tool selection for the agent’s next run. An empty list assigns no tools. */
  setToolAssignments(agentId: string, ids: readonly string[]): Agent;
  /** Change how much an agent may do. It counts from the agent's next wake. */
  setProfile(agentId: string, profile: Profile): Agent;
  /** Change how long an agent's conversations may grow, in tokens, before they are summed up. */
  setContext(agentId: string, tokens: number): Agent;
  /** Change the model an agent works with. Null is the one Iris was started with. */
  setModel(agentId: string, model: string | null): Agent;
  /** Change the folder an agent works in, from its next wake. Nothing in either folder is moved. */
  setWorkspace(agentId: string, workspace: string): Agent;
  /**
   * Remove an agent and everything the log holds about it, for good. Throws while one of its runs
   * is alive: stop it first.
   */
  deleteAgent(agentId: string): void;
  /**
   * Remove one conversation of an agent for good: its events and its runs. Throws while a run of
   * it is alive.
   */
  deleteSession(agentId: string, sessionId: string): void;
  /** Find an agent by id or by name. */
  agent(idOrName: string): Agent | null;
  /**
   * A page of this agent's conversations, sorted by last activity. The title is the one its person
   * gave it, else its first line. A title or a pin is not activity.
   */
  sessions(agentId: string, offset: number): { id: string; title: string; lastActivity: string }[];
  /**
   * Give a conversation a title in place of its first line, on one line of at most 120 characters,
   * or take it away with null or an empty one. Gives the title as kept. Throws on a conversation
   * that has neither an event nor a timer.
   */
  nameSession(agentId: string, sessionId: string, title: string | null): string | null;
  /** Pin a conversation, or take its pin away. Throws on a conversation that is not there. */
  pinSession(agentId: string, sessionId: string, pinned: boolean): void;
  /**
   * The conversations of this agent that bear a title or a pin: the pinned first, the newest pin
   * first, then the others. With `sessionId`, that one alone, or nothing.
   */
  sessionMarks(agentId: string, sessionId?: string): SessionMark[];
  /**
   * The agent's general conversation: the first in which its person wrote to it. Null while its person
   * never wrote to it.
   */
  general(agentId: string): string | null;
  /**
   * The conversation that joins whatever names none of its own: the general one. Until its person writes
   * to the agent it is the one kept for their first words, which an interface opens with that agent.
   */
  common(agentId: string): string;
  /** Latest user edit of a message flow in its approving conversation. */
  mailFlow(agentId: string, sessionId: string, trigger: string): Event | null;
  /** Every agent, oldest first. */
  agents(): Agent[];
  /**
   * True the first time `what` is asked in this home, false ever after and in every other process:
   * for what a home does once. Asked inside `tx`, it is undone with the rest when the work fails.
   */
  once(what: string): boolean;

  /**
   * Add an event. An id this agent already has returns the stored event unchanged.
   * Ids are unique across all agents: reusing another agent's id throws.
   * "in" and "out" events start as "pending"; a "step" has no state.
   */
  append(event: NewEvent): Event;
  event(id: string): Event | null;
  /**
   * The input to run next, optionally in one conversation: what the person wrote, then work that gave
   * way to them, the last one first, then the oldest of the rest. All but the first waits behind calls that
   * wait for the person's yes. A letter waits behind any question.
   */
  nextInput(agentId: string, sessionId?: string): Event | null;
  /** Events of one agent, in log order. */
  events(query: EventQuery): Event[];
  /** The last things Iris itself told the person, a `Notice` each, in whichever conversation. */
  notices(last: number): Event[];
  /**
   * What was written to an agent and by it that best answers the words asked for, best first:
   * any of the words finds a message, whatever its capitals and accents. A timer's own words
   * are left out.
   */
  search(query: SaidQuery): Found[];
  /** Open assignments sent from this thread or addressed to this worker. */
  assignments(agentId: string, side: "sent" | "received", sessionId?: string): Event[];
  /** Move "in"/"out" events to a new state, optionally attaching a run and a session. */
  mark(ids: readonly string[], change: EventChange): void;
  /** Release a claimed input. A pause has no limit. On the last failure return the responsible run's id. */
  releaseInput(event: Event, maxFailures: number | null): string | null;

  /** The agent's run that has not ended, whether its lease is alive or not. */
  openRun(agentId: string): Run | null;
  /** Start a run. Throws when the agent already has one that has not ended. */
  startRun(input: { agentId: string; sessionId: string; leaseMs: number }): Run;
  /** Push the lease of a running run `leaseMs` into the future. False when the run has ended. */
  renewRun(runId: string, leaseMs: number): boolean;
  /** End a run. Only the first end counts: a run that has ended stays as it is. */
  endRun(runId: string, outcome: RunOutcome, error?: string): void;
  /**
   * Ask the agent's run in flight to stop: any run, or only one on the conversation `sessionId`.
   * False when there is none that is alive.
   */
  askStop(agentId: string, sessionId?: string): boolean;
  /** Keep what the model has written so far in the reply it is on. Recording a step empties it. */
  typing(runId: string, text: string): void;
  /** Keep what the model has thought so far before the reply it is on. Emptied with `typing`. */
  thinking(runId: string, text: string): void;
  /**
   * A person is asking for this agent now: if its last run failed, it is not left to wait before
   * the next try. It says nothing about any other agent, or about a failure still to come. `mended`
   * says that they changed what it works with, and did not only write to it.
   */
  askAgain(agentId: string, mended?: boolean): void;
  /**
   * True when another connection, of this process or of another, has written to the log since
   * this was last asked. It costs next to nothing: it is how one process notices another.
   */
  changed(): boolean;
  run(id: string): Run | null;
  /** What woke a run, oldest first. An event names only the last run that took it up: this holds for all. */
  wokenBy(runId: string): Event[];
  /** Runs of one agent, oldest first. With `last`, only the newest that many. */
  runs(agentId: string, last?: number): Run[];

  /** Keep a timer. The log gives it a short id. */
  addTimer(timer: NewTimer): Timer;
  /** A timer by id, including the record of a closed monitor. */
  timer(id: string): Timer | null;
  /** Resolve its deadline, closing expired work even when no keeper is running. */
  activeMonitor(id: string, now?: Date): Timer | null;
  /** Keep a verified observation or close a live monitor and retire its outstanding work. */
  updateMonitor(id: string, change: { closed?: MonitorEnd; result?: string }, now?: Date): boolean;
  /** Timers that wait, soonest first: all of them, one agent's, or those due by a moment. */
  timers(query?: { agentId?: string; dueBy?: string }): Timer[];
  /** The five most recently closed monitors, optionally just those in this conversation. */
  closedMonitors(agentId: string, sessionId?: string): Timer[];
  /** Change an existing schedule in place, keeping its origin and monitor. */
  editTimer(id: string, change: Pick<Timer, "text" | "title" | "dueAt" | "again" | "says">): void;
  /** Move a timer to its next occurrence. */
  moveTimer(id: string, dueAt: string): void;
  /** Hold a timer from this moment on. With null it goes on. */
  holdTimer(id: string, since: string | null): void;
  /** Remove a timer: it fired for the last time, or was cancelled. False when there is none. */
  removeTimer(id: string, dueAt?: string): boolean;
  /** Retire a job's outstanding timer and any due check still waiting in the coordinator's inbox. */
  retireCheck(taskId: string): void;

  close(): void;
};

export type EventQuery = {
  agentId: string;
  monitorId?: string;
  sessionId?: string;
  runId?: string;
  kind?: EventKind;
  /** Only events of this type, such as "message" for an incoming one or "model" for a step. */
  type?: string;
  state?: EventState;
  /** Only events after this position. */
  afterSeq?: number;
  /** Only events recorded at this moment or later, as the log writes a moment. */
  since?: string;
  limit?: number;
  /** Only the newest matching events, this many, still in log order. Leave `limit` out with it. */
  last?: number;
  /** Only events whose stored content holds every one of these words, whatever the letter case. */
  words?: readonly string[];
};

/**
 * What a search of what was said asks for: the words, and optionally the moments it is to lie
 * between, as the log writes a moment. `offset` passes over that many of the best results.
 */
export type SaidQuery = {
  sessionId?: string;
  agentId: string;
  words: readonly string[];
  since?: string;
  until?: string;
  limit: number;
  offset?: number;
};

/** One message a search found, with what was said just before and after it in its conversation. */
export type Found = { event: Event; before: Event | null; after: Event | null };

export type EventChange = {
  state: EventState;
  runId?: string;
  sessionId?: string;
  /** Count this as one more attempt to work on the events. */
  countAttempt?: boolean;
};

// ── Block: inbox ────────────────────────────────────────────────────────────

/** Events that arrived and wait to be worked on. A view over the log. */
export type Inbox = {
  /**
   * Record an incoming event once per id. A person's reply settles their pending question.
   */
  add(input: IncomingEvent): Event;
  /**
   * The next batch to work on: the oldest pending event together with every
   * other pending event of the same session. An event that was already tried
   * is retried alone, so it cannot take its neighbours down again. Null when
   * nothing is pending.
   */
  next(agentId: string): Batch | null;
  /** Hand a batch to a run. Counts one attempt on each event. */
  claim(batch: Batch, run: Run): void;
  /** The run finished: its events are done. */
  done(events: readonly Event[]): void;
  /** Return work to the inbox. A null reason is an orderly shutdown and preserves the failure budget. */
  release(events: readonly Event[], reason?: string | null): void;
  /** What one conversation still has to go on with, once the person who wrote meanwhile was answered. */
  paused(where: Pick<Run, "agentId" | "sessionId">): Event[];
  /**
   * Return the work of a run that failed, and say what the log is to hold of it. One of its three
   * tries is spent, unless the work is only to wait, as in `Passing`.
   */
  failed(run: Run, events: readonly Event[], trouble: Trouble): Failed;
  /** Deliver the final answer of a delegated session inside the transaction that closes its run. */
  finishWork(run: Run, stopped?: string): void;
  /** Return outstanding work to its coordinators when the person deletes its worker or thread. */
  withdraw(agentId: string, sessionId?: string): void;
};

export type IncomingEvent = {
  agentId: string;
  monitorId?: string;
  type: string;
  payload: unknown;
  id?: string;
  /** Set by a channel that knows which thread of work the event continues. */
  sessionId?: string;
  /** The outgoing event this one answers. It continues that event's session. */
  replyTo?: string;
};

export type Batch = {
  sessionId: string;
  /** True when no run has worked in this session yet: the inbox opened it, or a channel named it. */
  newSession: boolean;
  events: Event[];
  /** True when the run that had these in hand gave way to the person: the work goes on from there. */
  resumes?: true;
};

// ── Block: outbox ───────────────────────────────────────────────────────────

/**
 * What an agent says to its person, and what of it still waits. A view over the log: a message
 * waits to be shown, and a question waits for its answer.
 */
export type Outbox = {
  /** What no channel has taken to the person yet, oldest first. */
  pending(agentId: string): Event[];
  /**
   * A channel took these to the person. A message is done. A question is claimed: it still waits,
   * for its answer, and is not handed to a channel again.
   */
  delivered(events: readonly Event[]): void;
  /** The questions the agent asked that still wait for their answer, oldest first. */
  asked(agentId: string): Event[];
  /**
   * The tools an agent speaks with: `send` tells the person something, `ask` asks and ends the
   * run. `channels` are the ways to reach the person besides the terminal, for the agent to name.
   */
  tools(channels: readonly string[]): Tool[];
  /**
   * The way the person last wrote through in one conversation: "terminal", or a channel. Null
   * when they never wrote in it, as in one that a timer opened.
   */
  held(agentId: string, sessionId: string): string | null;
  /** True when they last wrote in that conversation from the Iris app, on another device. */
  remote(agentId: string, sessionId: string): boolean;
  /** What the agent wrote to its person in the last 24 hours without being asked. */
  unasked(agentId: string): Unasked;
  /**
   * A part of a picture the agent showed on a card, from the byte `from` on: the card's event, and which
   * of its pictures. It is the file as it is now, and throws when it is not there any more.
   */
  picture(agent: Agent, card: string, at: number, from: number): PicturePart;
};

/** A part of a picture and the `size` of the whole. `changed` says the file is not as it was when shown. */
export type PicturePart = { type: string; size: number; bytes: Uint8Array; changed: boolean };

/**
 * What an agent wrote to its person without being asked, in the last 24 hours: how many times by
 * each way, how many of those have not reached the person yet, and when the last one was. It is
 * no limit: the agent is told it, so that it can pace itself and its person can tell it how much
 * they want to hear.
 */
export type Unasked = { by: Record<string, number>; waiting: number; last: string | null };

/**
 * Where an agent stands with its person at the start of a run, as the loop records it in a
 * "where" step. `ways` are the ways to reach them now, the terminal first. `woke` is the way the
 * message that woke the run came through, null when nobody wrote. `held` is the way they last
 * wrote through in this conversation. `to` is where what the agent says goes when it names no way.
 * `remote` is there when they last wrote in the Iris app, on another device, which is the terminal's
 * way; `phone` is the same as recorded before any device could connect, and reads as it did. `rings` is
 * there when what is said by the terminal's way can ring a phone of theirs.
 * `unasked` is there when nobody wrote: how much the agent has written to them by itself lately.
 * Nothing here decides anything: it is what the agent is told, so that it can choose, and so that
 * its person can tell it how.
 */
export type Where = {
  ways: string[];
  woke: string | null;
  held: string | null;
  to: string;
  remote?: true;
  phone?: true;
  rings?: true;
  unasked?: Unasked;
};

// ── Block: loop ─────────────────────────────────────────────────────────────

/**
 * A "comes_round" step: what the person is answering, the event `said`, came from this timer of the
 * agent's, which comes round again. `again` is when, in words.
 */
export type Round = { timer: string; title: string; again: string; said: string };

/** A "went_unheard" step: one timer, or program, woke the agent `times` times and nobody was told a thing. */
export type Unheard = { times: number; since: string; by: "timer" | "news" };

/** What one run is given to work with. */
export type RunInput = {
  agent: Agent;
  run: Run;
  /** Keep a final reply and its addressed delivery together across a crash. */
  atomic<T>(work: () => T): T;
  /** Check the stop signal and the monitoring deadline before starting any more work. */
  check(): void;
  /** The events that woke the agent, oldest first. */
  events: readonly Event[];
  /** True when this run opens a new thread of work. */
  newSession: boolean;
  /** True when an earlier run with these events in hand gave way to the person. */
  resumes: boolean;
  /** True when the person is heard in the middle of other work, which waits for this run to end. */
  interrupts: boolean;
  /**
   * Asked between two steps: true when the person wrote meanwhile. The run then ends where it stands,
   * and what woke it goes back to the inbox, to be taken up again once they were answered.
   */
  giveWay(): boolean;
  /** Every event of this run's session so far, in order, including the ones that woke the agent. */
  history(): Event[];
  /**
   * Record a step or an outgoing event. It is stored before this returns.
   * Throws once the run has ended, so a run that lost its agent cannot write.
   */
  emit(event: Emitted): Event;
  /**
   * Say what the model has written so far of the reply it is on. It is kept in the log for
   * whoever watches the run, from any process, until the reply is recorded as a step.
   */
  typing(text: string): void;
  /** Say what the model has thought so far before that reply. Kept and emptied like `typing`. */
  thinking(text: string): void;
  /** Aborts when the process is asked to stop, or when the run lost its lease to another wake. */
  signal: AbortSignal;
};

export type Emitted = {
  kind: "step" | "out";
  monitorId?: string;
  type: string;
  payload: unknown;
  replyTo?: string;
  id?: string;
};

/**
 * The work of one run: read the events, call the model, use tools, emit what happens. It returns
 * when the agent has nothing left to do for now, and a run ends in one of three ways: with
 * something said, with nothing to say, or with a question. It never waits for a person: a question
 * is an "out" event of type "question", the run ends there, and the answer arrives later as an
 * "in" event of the same conversation. A call that needs the person's yes is such a question too:
 * the calls wait with it, and run at the start of the run their yes wakes.
 */
export type Loop = (input: RunInput) => Promise<void>;

/**
 * The house rules an agent was shown, as the loop records them in a "rules" step. Empty when the
 * person removed the ones it had been shown.
 */
export type Rules = { text: string };

/**
 * What the memory showed an agent, as the loop records it in a "memory" step. `kept` is what the
 * agent always has before it; `said` is what it last told the person, shown when a conversation
 * starts.
 */
export type Remembered = { kept: string; said?: Said[] };

/** Something the agent told the person, and when. */
export type Said = { at: string; text: string };

// ── Block: channels ─────────────────────────────────────────────────────────

/**
 * A channel is all an interface talks to. It records what arrives for an agent as incoming events,
 * delivers the agent's outgoing ones, and shows the work by following the log. It is given the
 * inbox, the outbox, the log and a way to have the agent woken; each kind of interface has its own
 * adapter in src/channels/.
 */

/**
 * Have an agent woken. When this process is the one that sets agents to work, it works until the
 * agent sleeps again, and the results say what happened. When another process keeps the agents
 * awake, the work is that one's and this returns at once with nothing: the log says what happens.
 */
export type Waker = (agentId: string, options?: { signal?: AbortSignal }) => Promise<WakeResult[]>;

/**
 * The channels that live outside Iris's code, as whoever keeps the agents awake uses them:
 * listen for as long as it is up, and at every pass deliver what waits for one of them.
 */
export type Outside = {
  /** `tell` is given what goes wrong, a line at a time: it is how a person learns why a channel is silent. */
  listen(signal: AbortSignal, tell?: (line: string) => void): Promise<void>;
  deliver(tell?: (line: string) => void): Promise<void>;
  /**
   * Show the person, in each channel that can, that an agent is at work on what they wrote there.
   * Asked at every pass: it is said again only every few seconds, for as long as it is true.
   */
  working(): void;
  /**
   * Bring an agent news from a program that is no extension, a command say: `from` names it, in
   * letters, digits, - and _. It waits in the inbox like what an extension brings, and joins the
   * agent's general conversation.
   */
  news(from: string, line: Heard, tell?: (line: string) => void): void;
};

// ── Block: models ───────────────────────────────────────────────────────────

/** A request from the model to run one tool. */
export type ToolCall = { id: string; name: string; input: unknown };

/** What a tool call produced, as text the model can read. */
export type ToolResult = {
  callId: string;
  output: string;
  isError: boolean;
  pictures?: Seen[];
  /**
   * The model is shown all of `output`. False where it had no room for that: a long one is then
   * shown in part, with a tool to read the rest. Not there in a result from an Iris that showed
   * every long one in part. Settled as it is recorded: what the model has read never changes.
   */
  whole?: boolean;
};

/**
 * A picture a tool shows the model with its result: a file that is kept as it is, and what kind of
 * picture it is. The log holds this and never the picture: a provider reads the file when it sends.
 */
export type Seen = { path: string; type: string };
/** What a tool hands back when it shows pictures beside its words. */
export type Looked = { output: string; pictures: Seen[] };

/** A call that was put off instead of run: the agent may make it only with the person's yes. */
export type Deferred = { callId: string; deferred: true };

/** One turn of the conversation a model is shown. */
export type Turn =
  /** Something that arrived from outside. */
  | { role: "user"; text: string }
  /** What the model said and which tools it asked for. */
  | { role: "assistant"; text: string; calls: ToolCall[]; native?: Native }
  /** What its tools returned. */
  | { role: "tool"; results: ToolResult[] };

/**
 * A reply in its provider's own format. It is handed back to that provider
 * unchanged on every later request, so the model's reasoning stays valid.
 */
export type Native = { provider: string; data: unknown };

export type ModelRequest = {
  /** Who the agent is and how it works. Stable across the runs of one agent. */
  system: string;
  turns: readonly Turn[];
  tools: readonly ToolSpec[];
  signal: AbortSignal;
  /** Called with each piece of text as it is written, for interfaces that show it live. */
  onText?: (text: string) => void;
  /**
   * Called with each piece of what the model thinks before it answers, when its provider shows
   * it. For whoever watches: it is no part of the reply, and is never recorded or sent back.
   */
  onThinking?: (text: string) => void;
  /**
   * Called when the request is made anew within this call, and why: the service would not answer, or
   * its reply broke off. What was written and thought so far is no part of the reply.
   */
  onAgain?: (why: string) => void;
};

/**
 * Why a reply ended:
 * - "done"    the model has nothing more to do for now;
 * - "tools"   it wants its calls run and their results back;
 * - "cut"     it hit the output limit, so its calls must not be run;
 * - "refused" it declined the request.
 */
export type ModelStop = "done" | "tools" | "cut" | "refused";

export type ModelReply = {
  text: string;
  calls: ToolCall[];
  stop: ModelStop;
  native: Native;
  /** The model that actually answered, which a fallback can change. */
  model: string;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /**
   * The moment until which its service keeps at hand what it has just read, when its provider
   * knows it. Until then the same conversation costs little to read again.
   */
  keptUntil?: string;
  /** Why it refused, when it did. */
  note?: string;
};

/** A model provider: one request in, one reply out. */
export type Model = {
  /** For example "anthropic/claude-opus-5-5". */
  name: string;
  /**
   * The most it can read in one request, in tokens, when that is known. A conversation is summed
   * up well before it, whatever the agent's own setting says.
   */
  window?: number;
  /** It takes the pictures a tool shows. An agent whose model does not is given no tool to look with. */
  sees?: true;
  reply(request: ModelRequest): Promise<ModelReply>;
};

// ── The machine ─────────────────────────────────────────────────────────────

/**
 * What differs between the systems Iris runs on, kept in one place (`src/host.ts`). The blocks
 * that start programs are handed it, and ask nothing else about the system.
 */
export type Host = {
  /** The shell a command runs in, as the agent is told: "sh", "PowerShell 7". */
  shell: string;
  /** The program, then its arguments, that runs `line` in that shell, its errors among its output. */
  command(line: string): string[];
  /** How a program is started so that `end` reaches all it starts: options for the spawn. */
  apart: { detached?: boolean; windowsHide?: boolean };
  /** End a process and everything it started. One that is gone already is left alone. */
  end(pid: number | undefined): void;
  /** The names an extension's own program may have here, the one looked for first first. */
  programs: readonly string[];
  /** The program, then its arguments, that starts the program in `file`. */
  starts(file: string): string[];
  /** The command line the process `pid` was started with. Empty when there is no such process. */
  commandOf(pid: number): string;
  /**
   * Ask a process to end by itself, as Ctrl-C in its terminal would. It does nothing where the
   * system has no way to ask: there a signal ends a process at once, with no word to it.
   */
  interrupt(pid: number): void;
  /** Open a web page in the person's browser. Anything else is not opened, and it never fails. */
  open(url: string): void;
  /** What this machine is called, as its person knows it. */
  name(): string;
  /**
   * Ask the person at this machine, on its screen, until `signal` aborts. "No" is what they get by
   * pressing Enter. Null when there is no screen, or nothing here that can ask.
   */
  confirm(question: { title: string; text: string; yes: string; no: string }, signal: AbortSignal): Promise<boolean | null>;
  /**
   * The program, then its arguments, that makes a service findable on the local network for as
   * long as its input stays open. Null when this machine has none.
   */
  announce(service: { name: string; type: string; port: number; facts: Record<string, string> }): string[] | null;
};

// ── Block: tools ────────────────────────────────────────────────────────────

/** One value a tool is given: a simple one, or a list of objects. */
export type ToolField =
  | { type: "string" | "integer" | "number" | "boolean"; description: string; enum?: readonly string[] }
  | { type: "array"; description: string; items: ToolSchema };

/** The input of a tool: an object of values, described as JSON Schema. */
export type ToolSchema = {
  type: "object";
  properties: Record<string, ToolField>;
  required: string[];
  additionalProperties: false;
};

export type ToolAccess = "allowed" | "ask first" | "blocked";

/**
 * What the model is told about a tool, and what the tool reaches at most. An agent may use it when
 * its profile reaches as far. A tool that declares less than it does slips past the permissions,
 * so `needs` must be true.
 */
export type ToolSpec = {
  draftAction?: DraftAction;
  name: string;
  description: string;
  input: ToolSchema;
  needs: Reach;
  /**
   * Set on a tool that is the agent speaking to its person. The loop records the `text` of every
   * call that succeeds as an outgoing event of this type, and a question ends the run.
   */
  says?: "message" | "question";
  /**
   * Set on a tool that only looks: it brings information and changes nothing, here or anywhere. A
   * turn that a suggested follow-up started has these tools only. Like `needs`, it must be true: a
   * tool that declares it and acts slips past.
   */
  looks?: true;
};

/**
 * A tool together with the function that does its work. A block that gives an agent something to
 * do (remember, set a timer, send) builds these and hands them to the tools block.
 */
export type Tool = ToolSpec & {
  /** Stable selection ID for a bundle or extension. An individual core tool uses its own name. */
  assignment?: string;
  /** Do the work. `root` is the agent's workspace. What it returns is the result; a throw is a failure. */
  run(
    input: Record<string, unknown>, root: string, signal: AbortSignal, fullAccess?: boolean,
  ): Promise<string | Looked>;
};

/** The hands of the agent: everything it can do goes through `execute`. */
export type Tools = {
  specs(): ToolSpec[];
  /**
   * Run one call. It never throws: a failure is a result the model can read. A call the agent may
   * make only with the person's yes is put off instead, unless `approved` says they gave it.
   */
  execute(call: ToolCall, signal: AbortSignal, approved?: boolean): Promise<ToolResult | Deferred>;
};

// ── Block: permissions ──────────────────────────────────────────────────────

/** Stands between the loop and the tools: every call an agent makes passes through it. */
export type Permissions = {
  /** The worker's authority fits within that of the sender, whatever folder each works in. */
  canDelegate(sender: Agent, worker: Pick<Agent, "profile">): boolean;
  /**
   * The same tools, as this agent may use them. Its profile decides for every call: it runs, or
   * it is put off until the person says yes to it, or it is refused with a reason the model can
   * read. A tool the agent may not use at all is not shown to the model.
   */
  guard(agent: Agent, tools: Tools, draft?: boolean): Tools;
};

// ── Block: memory ───────────────────────────────────────────────────────────

/** Which file of the person's: an agent's own rules or system text, or the rules of its workspace. */
export type FileScope = "rules" | "workspace" | "system";

/** An agent's memory, and what its person tells it: every agent has its own, none is shared. */
export type Memory = {
  /** Where this agent's rules are kept. The file is not there until its person writes a rule. */
  rulesFile(agent: Agent): string;
  /**
   * Where the conventions of this agent's workspace are kept: its `AGENTS.md`, there or not yet, or
   * its `CLAUDE.md` when it has that one only.
   */
  conventionsFile(agent: Agent): string;
  /**
   * A file of the person's as they open it. `system` is the agent's `system.md`, or the text Iris
   * comes with under a note to the person, when they wrote none for this agent.
   */
  instructionFile(agent: Agent, scope: FileScope): string;
  /** Replace it if it still holds `original`. An empty `system` goes back to the text Iris comes with. */
  saveInstructionFile(agent: Agent, scope: FileScope, original: string, text: string): void;
  /** This agent's rules and the conventions of the folder it works in, each under its origin. */
  instructions(agent: Agent, workspace: string): string;
  /** The person's system text for this agent, read once at the start of a run, if they wrote one. */
  system(agent: Agent): string | undefined;
  /** The person's Markdown identity, read once at the start of a run. */
  identity(agent: Agent): string;
  /** Save a TUI edit if the file still contains the version the person opened. */
  saveIdentity(agent: Agent, original: string, text: string): void;
  /** The folder that holds this agent's memory. */
  folder(agent: Agent): string;
  /** The facts, notes and open tasks kept by this agent. */
  recall(agent: Agent, sessionId?: string): string;
  /** The last things the agent told the person, so that a new conversation does not repeat them. */
  said(agent: Agent): Said[];
  /**
   * The tools the agent keeps its memory with. Every profile may use them. `input` is the run
   * they are for: what woke it is written beside what the run saves.
   */
  tools(agent: Agent, input?: RunInput): Tool[];
  /** Seed a new agent's Markdown identity from its mission. */
  begin(agent: Agent): void;
  /** Add one rule to this agent's rules. */
  instruct(agent: Agent, text: string): void;
  /** Remove everything this agent kept, for good. For when the agent itself is deleted. */
  erase(agent: Agent): void;
};

// ── Block: timers ───────────────────────────────────────────────────────────

/** How a schedule comes round again: after a fixed span, or at a time of day on some days. */
export type Recurrence =
  | { everyMs: number }
  /** `at` is "HH:MM" on the computer's clock. `days` are 0 (Sunday) to 6 (Saturday). */
  | { at: string; days: number[] };

/**
 * A wake-up that waits for its moment. A follow-up fires once and is gone; a schedule fires again
 * and again. When it fires it puts an event in its agent's inbox: it never starts a run itself.
 */
export type Timer = {
  /** A short id for ordinary timers. An assignment check uses the job id. */
  id: string;
  agentId: string;
  /** What the agent is told to do when it fires. With `says`, what the person is told. */
  text: string;
  /** It tells the person its text and wakes nobody. `via` is the way to them the agent named. */
  says?: { via?: string };
  /** A few words that name it, where somebody gave them. Without, the first words of `text` do. */
  title?: string;
  /** When it fires next. */
  dueAt: string;
  /** How it comes round again. Null for a follow-up, which fires once. */
  again: Recurrence | null;
  /** The conversation it was set in, and returns to. Null when set in none: it joins the general one. */
  sessionId: string | null;
  /** Who set it. */
  by: "person" | "agent";
  monitor?: Monitor;
  /** Since when its person holds it: its turns pass and wake nobody. Absent while it runs. */
  pausedAt?: string;
  createdAt: string;
};

export type MonitorEnd = "expired" | "cancelled" | "completed";
export type Monitor = {
  /** The person's input, the exact resource to inspect, and its exclusive end as a fixed instant. */
  request: string;
  source: string;
  until: string;
  zone: string;
  via?: string;
  closed?: MonitorEnd;
  closedAt?: string;
  last?: { at: string; text: string };
};

/** A timer before the log stores it. */
export type NewTimer = Omit<Timer, "id" | "createdAt" | "pausedAt"> & { id?: string };

/** How a turn of a timer went, or that it is still to come. `waiting` is due and not taken up yet. */
export type TurnState = "next" | "paused" | "waiting" | "running" | "done" | "failed" | "stopped" | "skipped";

/** Why a turn passed and woke nobody: held by the person, Iris was not up, or the one before still waited. */
export type SkipReason = "paused" | "asleep" | "busy";

/** The turns of a timer that passed and woke nobody, from one moment to another, as the log keeps them. */
export type Skipped = {
  timer: string; text: string; title?: string; from: string; to: string; again: Recurrence | null;
  why: SkipReason;
};

/** A turn of a timer that told the person its words, as the message it wrote keeps it. */
export type TimerSaid = { timer: string; text: string; title?: string; due: string; again?: string };

/** How often a timer comes round: each day or more, Monday to Friday, on some days, or just once. */
export type Rhythm = "daily" | "weekdays" | "some" | "once";

/** One moment a timer was or is due, or `times` alike, the last of them at `to`. */
export type TimerTurn = {
  agentId: string;
  timer: string;
  text: string;
  /** What it is called: the title it was given, or the first words of its text. */
  title: string;
  rhythm: Rhythm;
  at: string;
  times: number;
  to?: string;
  state: TurnState;
  skipped?: SkipReason;
  /** What went wrong. One that still waits with an error is tried again. */
  error?: string;
  /** The last thing the agent told its person in that run. Only in a timer's own history. */
  said?: string;
};

/** Wake-ups kept for later. Only the log holds them; this decides what is due and what it means. */
export type Timers = {
  /**
   * Set a timer from words such as "in 30m" or "every day at 9:00". Throws when the words are not
   * understood, or ask for less than a minute. An agent sets one by the rules its person does.
   */
  set(input: TimerAsked): Timer;
  /** Save a person's edit only while the displayed occurrence is still current. */
  edit(agent: Agent, original: Timer, change: TimerChange): Timer;
  /** The timers of an agent that wait, soonest first. */
  waiting(agent: Agent): Timer[];
  /** What the person or model can browse, including recent outcomes after reopening. */
  list(agent: Agent, sessionId?: string): Timer[];
  /** Look up an active timer or the last observation of a closed monitor. */
  status(agent: Agent, id: string): Timer | null;
  /** How a timer that comes round again is called, and when it does, in words. Null for any other. */
  round(agent: Agent, id: string): { title: string; again: string } | null;
  /** Cancel a timer of this agent. False when it has none with that id. */
  cancel(agent: Agent, id: string): boolean;
  /** Hold a timer, or let it go on from its next turn. What passed meanwhile is not made up for. */
  hold(agent: Agent, id: string, on: boolean): void;
  /** Wake the agent for a timer now, beside its schedule. One that fires once has fired with that. */
  runNow(agent: Agent, id: string): void;
  /**
   * The turns of every agent's timers, day by day. `days` are the moments the days begin at, then
   * the end of the last: whoever asks says where a day begins. Many alike in a day are one turn. A
   * check on a job is left out: it is between the agents, and goes with the job.
   */
  agenda(days: readonly Date[]): TimerTurn[][];
  /** The last `last` turns of one timer that came already, the newest first, also after it is gone. */
  history(agent: Agent, id: string, last: number): TimerTurn[];
  /**
   * Fire what is due at `now`. Each due timer puts one event in its agent's inbox, or tells the person
   * its words; then a follow-up is removed and a schedule is moved to its next occurrence. Returns
   * what fired.
   */
  fire(now?: Date): Timer[];
  /**
   * The tools an agent sets itself a timer with, once or again and again, and sees and cancels them.
   * With `channels`, it may name the one that takes to the person the words a timer tells them.
   */
  tools(agent: Agent, input?: RunInput, channels?: readonly string[]): Tool[];
};

/**
 * What is left out stays as it is. An empty title takes it from the text again. `by` is the person when
 * it is not said, and `says` is the way that words for them go from now on.
 */
export type TimerChange = {
  when?: string; text: string; title?: string; by?: "agent"; says?: Timer["says"];
};

export type TimerAsked = {
  agent: Agent;
  /** "in 30m", "at 9:00", "every 2h", "every monday at 9:00"… */
  when: string;
  text: string;
  /** Tell the person `text` at that time, through this channel if one is named, and wake nobody. */
  says?: { via?: string };
  /** A few words that name it. Left out, the first words of `text` do. */
  title?: string;
  by: "person" | "agent";
  /** The conversation it is set in, and returns to. Left out, it joins the agent's general one. */
  sessionId?: string;
  /** An open assignment in this conversation whose silence warrants a one-time check. */
  task?: string;
  /** A bounded check needs its source and the id of the person's message in this conversation. */
  until?: string;
  source?: string;
  request?: string;
  /** An active monitor to replace when the person changes its term. */
  replaces?: string;
};

// ── Block: extensions ───────────────────────────────────────────────────────

/**
 * What a program outside Iris's code heard, for one agent. From a channel it is a line from the
 * person, unless it says `news`: then it is something that happened, and nobody waits for a
 * reply. From a program that is no channel it is always news. `id` is the source's own id for it,
 * so that hearing it twice records it once. `thread` names a conversation of the source's own,
 * when it keeps more than one. With `stop` it says nothing: the person, through a channel, asks
 * that what the agent is doing now be ended, as Esc does at the terminal. `madeIn` is Iris's
 * alone to give: the conversation an agent made a check in, where what it prints returns.
 */
export type Heard = {
  /** Original send time in Unix milliseconds, when the channel provides it. */
  sentAt?: number;
  agent: string;
  text: string;
  id?: string;
  thread?: string;
  news?: boolean;
  stop?: boolean;
  suggestionFor?: string;
  madeIn?: string;
};

/**
 * What such a channel is handed to take to the person: who says it, the words, and what it is.
 * A "message" tells, a "question" waits for an answer, a "request" waits for a yes. A "notice" is
 * Iris itself: with no `id` it answers what they just wrote there, that nobody has that name say, and
 * with one it is a `Notice` about their agents. A "working" has
 * no words: the agent has in hand what the person wrote there. Only a channel that says it can
 * show that is handed one, and one that fails is not a lost message.
 */
export type Outgoing = { id: string; agent: string; type: string; text: string };

/** A device that can be rung while its app is closed: where its service finds it, and for which app. */
export type Bell = { address: string; app: string };

/** What a device is rung with. `text` is what the person reads under the `title`. */
export type Ring = {
  /** The same for the same thing: rung again under it, the new one takes the place of the first. */
  id: string;
  title: string;
  text: string;
  /** What is shown together: all that one agent says. */
  thread: string;
  /** How many agents have something for the person, for the sign on the app. */
  count: number;
  /** With no sound: it only takes the place of what is no longer so. */
  silent?: true;
  /** For the app, when it is opened from there. */
  data: Record<string, string>;
};

/** A setting an extension needs, as an interface asks the person for it. */
export type Setting = {
  name: string;
  about: string;
  /**
   * Plain words, a whole number, the name of one of the person's agents, or a secret, which is
   * never shown.
   */
  kind: "text" | "number" | "agent" | "secret";
  set: boolean;
  /** What it is set to. Null when it is not set, and for a secret whether it is set or not. */
  value: string | null;
  /** True for one that may be left out: its extension is used without it. */
  optional?: boolean;
};

/** A model a person can give an agent: its name, a few words about it, and how much it reads at once. */
export type Offered = {
  name: string; about: string; window?: number; free?: boolean; tools?: boolean; unavailable?: string;
};

/**
 * How a program that signs a person in talks to them, through whatever interface is there: a line
 * to read, a page to open, and something to type, which is not shown when it is a secret. An
 * empty answer means the person gave up.
 */
export type Talk = {
  say(text: string): void;
  open(url: string): void;
  ask(prompt: string, secret: boolean): Promise<string>;
};

/** A personal tool on disk, including tools whose definition needs repair. */
export type PersonalTool = {
  name: string; version: string; folder: string; about: string; every?: string; problem: string | null; stopped: string | null;
};

/** An extension as a person sees it listed: what it brings, and what it still needs. */
export type Installed = {
  name: string;
  about: string;
  tools: string[];
  channel: boolean;
  /** True when its program is kept listening to bring news, whether or not it is a channel too. */
  news: boolean;
  /** The service whose devices it rings while their app is closed, "apple" say, when it does. */
  rings?: string;
  /** The models it brings, each named `<extension>/<model>`. */
  models: Offered[];
  /** True when it is kept among the models (`models/`), not among the extensions. */
  source: boolean;
  /** True when the extension can refresh its catalog on demand. */
  catalog?: boolean;
  /** What signing in to it is, in a few words, when it asks for that. Null when it does not. */
  login: string | null;
  /** Who is signed in, in the program's own words. Null when nobody is. */
  signed: string | null;
  /** Why it cannot be used as it is, when it cannot: a setting it still needs, say. */
  problem: string | null;
  /**
   * What it has to say to the person: what its program asks them to do next, or how it is. It is
   * the program's word while it listens, and Iris's when the program fell.
   */
  note: string | null;
  settings: Setting[];
};

/**
 * What Iris can do that is not in its code. An extension is a folder with a description and one
 * program: some come with Iris, and a person adds their own. The core knows six commands of
 * that program: one for each tool it gives an agent, `listen` to hear the person, `deliver` to
 * reach them, `ring` to ring a device of theirs, `model` to answer as a model, and `login` to sign
 * the person in to a service.
 */
export type Extensions = {
  /** Every extension there is for a person to look at, usable or not. */
  installed(): Installed[];
  /**
   * Give an extension one of the settings it names. It reaches its program, and nothing else.
   * Throws when there is no such extension, or it names no such setting.
   */
  set(extension: string, setting: string, value: string): void;
  unset(extension: string, setting: string): void;
  logout(extension: string): Promise<void>;
  /** The tools the extensions give an agent. Each runs its program's command of that name. */
  tools(scope?: ToolScope | "scoped-catalog"): (Tool & { assignment: string })[];
  /** The extensions that are channels, by name: an agent can be reached through them. */
  channels(): string[];
  /** The channels that can show the person an agent is at work on what they wrote there, by name. */
  showing(): string[];
  /** Whether a channel has enabled optional follow-up buttons. */
  suggests(channel: string): boolean;
  /**
   * The tools an agent made for itself, and the two it makes and drops them with. They are kept
   * in its own folder, given to no other agent, and reach as far as a command. Read again at
   * every call: one made a moment ago is among them. `madeIn` is the conversation the agent is
   * working in: a check made now brings its news back there.
   */
  own(agent: Agent, madeIn?: string): Tool[];
  /** What an agent made, as its person reads it: each tool, what it does, and where it is kept. */
  made(agent: Agent): string;
  personal(agent: Agent): PersonalTool[];
  dropPersonal(agent: Agent, tool: PersonalTool): void;
  /**
   * Run the checks of `agents` as they fall due, until `signal` aborts: the tools an agent made
   * and gave a rhythm, run with no model. What one prints goes to `heard` as news for its agent;
   * one that prints nothing wakes nobody. What goes wrong goes to `said`.
   */
  watch(
    agents: () => Agent[],
    heard: (from: string, line: Heard) => void,
    signal: AbortSignal,
    said?: (line: string) => void,
  ): Promise<void>;
  /**
   * The models the extensions bring, each named `<extension>/<model>`. A reply is asked of the
   * extension's program, which talks to its service: the core knows nothing about either.
   */
  models(): Model[];
  /** Refresh a provider’s on-disk model catalog for all Iris processes. */
  refreshModels(name: string, signal?: AbortSignal): Promise<void>;
  /**
   * Sign the person in to an extension that asks for it. Its program says what to show and what
   * to ask, and keeps what it is given: nothing of it passes through the log or the model.
   * Throws, with the reason, when the sign-in did not finish.
   */
  login(extension: string, talk: Talk, signal: AbortSignal): Promise<void>;
  /**
   * Keep every channel listening until `signal` aborts, handing over what each one hears. A
   * channel given its settings meanwhile starts to listen, one given new ones listens with them,
   * and a program that fell is started again. What a program says of itself goes to `said`.
   */
  listen(
    heard: (channel: string, line: Heard) => void,
    signal: AbortSignal,
    said?: (line: string) => void,
  ): Promise<void>;
  /** Hand something to a channel to take to the person. Throws, with the reason, when it could not. */
  deliver(channel: string, outgoing: Outgoing): Promise<void>;
  /**
   * Ring a device of `service` through the extension that can. False when the app is on that device no
   * more. Throws, with the reason, when it could not be rung now, or when nothing here can. With the count
   * alone nothing is shown: the number on the app is put right.
   */
  ring(service: string, bell: Bell, ring: Ring | Pick<Ring, "count">): Promise<boolean>;
};

// ── Block: context ──────────────────────────────────────────────────────────

/**
 * A conversation summed up, as the loop records it in a "summary" step. From that step on the
 * model is shown `text` in place of everything before it. The log keeps every earlier event:
 * only what the model sees starts afresh. `after` is the position after which the log still has
 * to be read to rebuild the conversation, and `tokens` is how long the conversation had grown.
 * `said` are the last things said before it, word for word, which are shown beside it.
 */
export type Summary = {
  text: string;
  said?: string[];
  after: number;
  tokens: number;
  /** True when it was written with work under way: the run goes on from it, with nobody to prompt it. */
  unfinished: boolean;
  /** The model that wrote it, and what writing it cost. */
  model: string;
  usage: ModelReply["usage"];
};

/** Turns the log into what the model sees. The log is kept; this is a view of it. */
export type Context = {
  /**
   * What the model sees of a conversation: it starts at the last summary, when there is one. With
   * `summing`, the turns end by asking the model to sum the conversation up.
   */
  build(input: {
    agent: Agent;
    events: readonly Event[];
    tools?: readonly ToolSpec[];
    summing?: boolean;
  }): { system: string; turns: Turn[] };
  /** The last things said in a conversation, word for word, to be kept with its summary. */
  lastSaid(events: readonly Event[]): string[];
};
