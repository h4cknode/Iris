/**
 * What a device and the computer say to each other, one JSON message at a time over a WebSocket on
 * the local network or a private VPN. Types only: an app imports this file too, so
 * that the two ends cannot come to mean different things. It is over 300 lines because it is the one
 * file an app takes: all the two ends say is here.
 */
import type {
  Card, CardChart, CardField, CardFigure, CardOption, CardPicture, CardStep, CardTone, Monitor, Offered,
  PersonalTool, Profile, Recurrence, SkipReason, Timer, TimerTurn, ToolAccess, ToolChoice, TurnState,
} from "../../src/runtime/types.ts";
export type {
  Card, CardChart, CardField, CardFigure, CardOption, CardPicture, CardStep, CardTone, Monitor, Offered,
  PersonalTool, Profile, Recurrence, SkipReason, Timer, TimerTurn, ToolAccess, ToolChoice, TurnState,
};

/** What the device says. Only `hello` is heard until the computer has let the device in. */
export type Ask =
  /** Who is speaking. `key` is what an earlier approval gave it: without one a person is asked. */
  | { type: "hello"; device: string; key?: string }
  /** Show this agent's conversation, its last `last` messages, and follow it. */
  | { type: "open"; agent: string; last: number }
  | { type: "close" }
  /** `id` is the device's own: the same message sent twice, after a lost connection, is one. */
  | { type: "send"; agent: string; id: string; text: string; files?: SentFile[] }
  /** The person tapped yes or no under a request. */
  | { type: "decide"; agent: string; question: string; yes: boolean }
  /** What the person chose on a card: the values of its options, and its fields by their label. */
  | { type: "choose"; agent: string; card: string; options: string[]; fields: Record<string, string> }
  | { type: "stop"; agent: string }
  /** Have an agent whose run failed tried again now. */
  | { type: "retry"; agent: string }
  /** The person looks at the agents' settings, or changes them. Answered once, under the same `id`. */
  | { type: "config"; id: string; what: keyof Config; given: unknown }
  /** The app was put away: nobody is looking, until something else than a `ping` or a `config` is said. */
  | { type: "away" }
  /** The person disconnected this device: its key is to open nothing any more. */
  | { type: "leave" }
  | { type: "ping" };

/** What the computer says. */
export type Tell =
  /**
   * Which Iris answers, before anything is asked of it. Away from home another machine may have the
   * address, and a device says its key to none but its own.
   */
  | { type: "here"; id: string }
  /** The person is being asked, at the computer, whether this device may come in. */
  | { type: "waiting"; computer: string }
  /**
   * The device is in. `key` comes once, with the approval, and opens the next connections. `also` is
   * every address the computer answers at now, so that it is found again from another network.
   */
  | { type: "welcome"; computer: string; id: string; also: string[]; key?: string }
  /** `id` tells the Iris that does not want this device from another that took its address. */
  | { type: "refused"; why: string; id: string }
  | { type: "agents"; agents: AgentRow[] }
  /** The whole of what is shown of a conversation. `earlier` says that the log holds more before it. */
  | { type: "chat"; agent: string; messages: ChatMessage[]; earlier: boolean; working: boolean }
  /** Messages that are new or changed since. */
  | { type: "change"; agent: string; messages: ChatMessage[]; working: boolean }
  /** The message the device calls `id` is in the log, and is `message` there. */
  | { type: "taken"; id: string; message: string }
  /** Something asked could not be done. `id` is the message it was about, when it was one. */
  | { type: "trouble"; why: string; id?: string }
  /** The answer to a `config`: what was asked for, or why it could not be done. */
  | { type: "config"; id: string; got: unknown }
  | { type: "config"; id: string; why: string }
  | { type: "pong" };

/** One agent in the list. */
export type AgentRow = {
  id: string;
  name: string;
  about: string;
  /** The last thing said in its conversation. */
  last: { text: string; at: string; seq: number; mine: boolean } | null;
  /** At work on this conversation, or on another one. */
  busy: "here" | "elsewhere" | null;
  /** It waits for an answer here. */
  asks: boolean;
  /** What it waits for, oldest first, as it stands in the conversation. */
  waits?: Waiting[];
  /** The agent whose job it holds and has not answered yet. */
  job: string | null;
  /** It cannot work now, and what it is given waits. */
  stopped?: Stopped;
};
/**
 * Why an agent cannot work, and since when. `again` is when its service said it goes on, and with
 * `yours` it goes on when the person has put it right.
 */
export type Stopped = { why: string; since: string; again?: string; yours?: true };

/** Something an agent asks and has no answer to yet. `message` is what asks it, in the conversation. */
export type Waiting = {
  message: string; seq: number; at: string; part: Extract<ChatPart, { kind: "text" | "card" | "request" }>;
};

/** One message of a conversation: what the person wrote, or all one run of the agent did and said. */
export type ChatMessage = {
  id: string;
  /** Where it stands in the log. The messages of a conversation go in this order. */
  seq: number;
  at: string;
  from: "person" | "agent";
  parts: ChatPart[];
  /** The person wrote it, and no run has taken it up yet. */
  queued?: true;
  /** The run is still at work on it. */
  running?: boolean;
  /** It is writing words now, the last of `parts`, and not thinking or using a tool. */
  writing?: boolean;
  /**
   * The run did not end by itself. `again` is when the agent is tried again without anyone asking:
   * its model does not answer now, and what was sent waits. With `yours` it waits for the person.
   */
  ended?: { how: "stopped" | "failed"; why?: string; again?: string; yours?: true };
  /**
   * Iris itself says it, and not the agent: that agents are `stopped`, that something was set `aside`
   * after its last try, or that they work `again`.
   */
  notice?: "stopped" | "aside" | "again";
  /** A timer told it at its time, in words the agent had left with it: no run was at work. */
  timer?: true;
};

export type ChatPart =
  /** An `aside` was said to nobody: a note between two tools, or words that are still being written. */
  | { kind: "text"; text: string; aside?: true }
  /**
   * Something to look at, and to answer while it is `open`. `words` is all of it in words, and `chosen`
   * what the person did on it.
   */
  | { kind: "card"; id: string; card: Card; words: string; open: boolean; chosen?: Picked }
  /**
   * Calls that run only with the person's yes. `text` says what they are for, when the agent did. One that
   * is no longer open and has no `answer` ended with words that may have been for something else.
   */
  | { kind: "request"; id: string; text?: string; calls: HeldCall[]; open: boolean; answer?: "yes" | "no" }
  | { kind: "tool"; id: string; name: string; about: string; state: "working" | "done" | "failed" }
  /** A file the person sent from the device, the one at place `at` of their message `id`. */
  | { kind: "file"; id: string; seq: number; at: number; name: string; picture: boolean }
  /**
   * What another agent wrote to this one, or this one to another, about the job `task`. `who` is the
   * other agent, empty when the log shown does not name it. `state` is where new work stands.
   */
  | {
    kind: "letter"; id: string; task: string; who: string; way: "from" | "to"; mode: LetterMode;
    text: string; did?: string; state?: JobState;
  };

/** A file the device sent ahead of its message, with `keep`: the device's own id for it, and its name. */
export type SentFile = { id: string; name: string };

/** What a letter between agents is: new work, word on it, or how it ended. */
export type LetterMode = "request" | "update" | "question" | "result" | "blocked";
/** Where a job stands: waiting for its worker, in its hands, answered, or given back undone. */
export type JobState = "queued" | "working" | "done" | "blocked";
/** One job, with every letter written about it in order. `did` is what the worker's log holds of it. */
export type Thread = {
  task: string; from: string; to: string; state: JobState;
  letters: { id: string; at: string; from: string; mode: LetterMode; text: string; did?: string }[];
};

/** What the person did on a card. */
export type Picked = { options: string[]; fields?: Record<string, string> };

/** One call that waits for a yes, whole: what runs is this and nothing else. */
export type HeldCall = { name: string; detail: string };

/** `changed` says that the file is not as it was when the agent showed it. */
export type PicturePart = { type: string; data: string; next: number | null; changed: boolean };

/**
 * What a person can see and change of the agents from a device: for each, what is sent with it and
 * what comes back. A change applies from the agent's next run.
 */
export type Config = {
  settings: { given: { agent: string }; got: Settings };
  profile: { given: { agent: string; profile: Profile }; got: Settings };
  /** Only the tools the person changed, so that an edit made elsewhere survives. */
  tools: { given: { agent: string; add: string[]; remove: string[] }; got: Settings };
  model: { given: { agent: string; name: string }; got: Settings };
  context: { given: { agent: string; tokens: number }; got: Settings };
  /** Work in another folder of the computer, there already, from the next message. Nothing is moved. */
  folder: { given: { agent: string; path: string }; got: Settings };
  /** The models of one provider, read afresh where it publishes a catalog. */
  models: { given: { provider: string }; got: { models: Offered[]; stale?: string } };
  file: { given: { agent: string; file: FileName }; got: { text: string } };
  /** `original` is the text that was edited: a file that changed meanwhile is not written over. */
  save: { given: { agent: string; file: FileName; original: string; text: string }; got: null };
  timers: { given: { agent: string }; got: TimerList };
  /**
   * A new timer, or a change to the occurrence of `edits` the person was looking at. A `title` left out
   * stays as it was, and an empty one is taken from the text again.
   */
  timer: { given: { agent: string; text: string; title?: string; when?: When; edits?: Timer }; got: null };
  cancel: { given: { agent: string; timer: string }; got: null };
  /**
   * What the timers of every agent did and will do. `days` are the moments the device's days begin at,
   * as ISO, then the end of the last: the device may be in another time zone.
   */
  agenda: { given: { days: string[] }; got: { days: Day[] } };
  /** Which of those days stand out, and for which agent. A day with only its usual turns does not. */
  month: { given: { days: string[] }; got: { days: Standout[] } };
  activity: { given: { agent: string; timer: string }; got: Activity };
  /** What came to an agent from one source between two moments, the newest first. */
  arrivals: {
    given: { agent: string; from: string; letters: boolean; start: string; end: string }; got: Arrivals;
  };
  /** All that two agents wrote about one job. */
  job: { given: { task: string }; got: Thread };
  /** One of them, whole. `at` is when it came. */
  arrival: { given: { agent: string; id: string; at: string }; got: ArrivalWhole };
  /**
   * A part of a picture on a card, the one at place `at` there, from the byte `from` on. `data` is base64:
   * the parts follow one another, until there is no `next`.
   */
  picture: { given: { agent: string; card: string; at: number; from: number }; got: PicturePart };
  /**
   * A part of a file the person is sending, from the byte `from` on, as base64. The parts come in order,
   * and `last` says the file is whole: a `send` then names it. `next` is where the following part starts.
   */
  keep: {
    given: { agent: string; file: SentFile; from: number; data: string; last: boolean };
    got: { next: number };
  };
  /** A part of a picture the person sent: the file at place `at` of their message `message`, at `seq`. */
  sent: {
    given: { agent: string; message: string; seq: number; at: number; from: number }; got: PicturePart;
  };
  /** Pause a timer, or let it go on. */
  hold: { given: { agent: string; timer: string; on: boolean }; got: null };
  /** Run what a timer says now, beside its schedule. */
  run: { given: { agent: string; timer: string }; got: null };
  catalog: { given: { agent: string }; got: { tools: CatalogTool[]; personal: PersonalTool[] } };
  /** Remove a tool the agent made for itself, with its folder. */
  discard: { given: { agent: string; tool: string }; got: null };
  /** What a new agent can be given. */
  offers: { given: Record<string, never>; got: Offers };
  /** The folders in a folder of the computer. An empty path is its person's own. */
  folders: { given: { path: string }; got: { path: string; parent: string | null; folders: string[] } };
  /** With no `workspace` the agent is given a folder of its own, in Iris's home. */
  create: { given: NewAgent; got: { agent: string } };
  remove: { given: { agent: string }; got: null };
  /**
   * How this device is rung while its app is closed: only what is given changes. `address` is where
   * `service` finds the app `app` on it, and an empty one ends it. With `test` it is rung now.
   */
  bell: { given: BellAsked; got: BellState };
};

/** `words` sends what an agent wrote with it. The messages of the agents in `quiet` do not ring. */
export type BellAsked = {
  service?: "apple"; address?: string; app?: string; words?: boolean; quiet?: string[]; test?: boolean;
};
/** `why` says what is still missing for it, or what went wrong the last time. */
export type BellState = { on: boolean; words: boolean; quiet: string[]; why?: string };

/** The texts an agent works by: three of its own, and the conventions of the folder it works in. */
export type FileName = "identity" | "rules" | "system" | "workspace";

/** An agent's settings, with what each can be changed to. */
export type Settings = {
  name: string;
  mission: string;
  workspace: string;
  profile: Profile;
  tools: { choices: ToolChoice[]; chosen: string[] };
  model: Models & { name: string };
  /** In tokens. `stops` are the sizes it can be set to. */
  context: { now: number; stops: number[] };
};
/**
 * The models to choose from: the one Iris starts with, the others its agents work with, those of the
 * newest agent first, and who brings more.
 */
export type Models = { startup: string; used: string[]; providers: Provider[] };
/** Who brings models. `problem` is why none of them can be used now. */
export type Provider = { name: string; problem: string | null };

/** One turn of a timer, by its title: what the agent is told is long, and is in its `Activity`. */
export type Turn = Omit<TimerTurn, "text">;
/** The turns of every agent on the day that begins at `start`, and what reached them by itself. */
export type Day = { start: string; turns: Turn[]; arrived: Source[] };
/**
 * What came to an agent on a day from a program, or from another agent as `letters`: how many, how many
 * were given up on, and when the last came. `name` is what a person reads for `from`.
 */
export type Source = {
  agent: string; from: string; letters: boolean; name: string; count: number; failed: number; last: string;
};
/**
 * One thing that arrived and how it went: what the agent told its person of it, if anything, and the
 * `note` it wrote to nobody when it was done. `facts` says that the text is only facts, such as a count.
 */
export type Arrival = {
  id: string; at: string; text: string; facts: boolean; state: TurnState;
  error?: string; said?: string; note?: string;
};
/** The same with nothing cut: what `came` in lines, all the agent said, and the tools it used. */
export type ArrivalWhole = {
  at: string; state: TurnState; error?: string; said: string[]; note?: string; came: string;
  used: { id: string; name: string; about: string; state: "working" | "done" | "failed" }[];
};
/** `more` says that there were others before these. */
export type Arrivals = { arrivals: Arrival[]; more: boolean };
/**
 * A day with something still to come that an agent does once or on some days only, or where a turn or
 * something that arrived `failed`.
 */
export type Standout = { start: string; agent: string; failed: boolean };

/**
 * `offset` is how many minutes the computer's clock is ahead of UTC: schedules follow that clock,
 * and the device may be elsewhere.
 */
export type TimerList = { timers: Titled[]; zone: string; offset: number };
/** A timer with what it is called, given or taken from its text. */
export type Titled = Timer & { title: string };
/**
 * One timer looked at from the calendar. `timer` is null when it fired for the last time or was deleted:
 * what it did is still there. `more` says that the log holds turns before these.
 */
export type Activity = {
  title: string; text: string; timer: Titled | null;
  history: Turn[]; more: boolean; zone: string; offset: number;
};
/** A schedule in the words Iris reads, or one exact moment as ISO. */
export type When = { words: string } | { moment: string };

/** `workspaces` are the folders other agents work in. */
export type Offers = { choices: ToolChoice[]; chosen: string[]; workspaces: string[]; model: Models };
export type NewAgent = {
  name: string; mission: string; model: string; workspace: string; profile: Profile; tools: string[];
};
/** A tool as an agent has it: where it comes from and what its profile lets it do. */
export type CatalogTool = { name: string; about: string; source: string; access: ToolAccess };
