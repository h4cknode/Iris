/**
 * What an interface is given by the terminal channel: the terminal itself, and the pieces it is
 * shown about a conversation. Types only: terminal.ts is the behaviour.
 */
import type { Agent, Event, Inbox, Log, Model, Outbox, RequestOptions, Run, Waker } from "../types.ts";
import type { Tapped } from "./card.ts";

/** One thing to show a person about a conversation. */
export type Shown =
  /**
   * A piece of what the agent writes, as the model writes it. Pieces follow one another. `aside`
   * is true when no message of a person woke the run: it is the agent's own note of its work,
   * which nobody is sent.
   */
  | { kind: "typing"; text: string; aside?: boolean }
  /**
   * A piece of what the model thinks before it answers, for a model whose provider shows it.
   * Pieces follow one another and end where it starts to write, or with `typed`. It is shown
   * while it comes and kept nowhere: nobody is sent it, and the log does not hold it.
   */
  | { kind: "thinking"; text: string }
  /** What was being typed, or thought, is complete. */
  | { kind: "typed" }
  /** A tool the agent asked for. */
  | { kind: "tool"; name: string; input: unknown }
  | { kind: "tool_failed"; output: string }
  /** Something the agent said that was not typed live: sent with a tool, or said while nobody watched. */
  | { kind: "message"; text: string }
  /**
   * Something the agent asked, and waits to have answered. `here` is false when it asked in
   * another conversation: what is typed in this one does not answer it. `yes` is true when it
   * asks for the person's yes to calls that wait for it: the text names them, and only a yes
   * lets them run.
   */
  | { kind: "question"; id: string; sessionId: string | null; text: string; here: boolean; yes?: boolean; explicit?: true }
  /** Something that reached the agent from elsewhere: a line typed at another terminal, a timer. */
  | { kind: "arrived"; type: string; text: string }
  /**
   * The conversation had grown to `tokens` and was summed up: from here the agent goes on from its
   * summary. Nothing was taken out of the log.
   */
  | { kind: "summed"; tokens: number }
  /** A summary was due and could not be had, and why. The conversation goes on whole. */
  | { kind: "unsummed"; reason: string }
  /** The agent paused its work to answer the person, who wrote meanwhile. It goes on with it afterwards. */
  | { kind: "paused" }
  /** A person stopped the run, and with `work` also the work it had paused to answer them. */
  | { kind: "stopped"; work?: true }
  /** The model is asked for its reply anew, and why. `broke` is true when part of it was shown. */
  | { kind: "again"; reason: string; broke: boolean }
  /**
   * A run failed, and why. What was sent is kept and tried again at the next wake. With `again` the
   * trouble passes by itself: the agent is tried again at that moment, and as often as it takes. With
   * `yours` it passes when the person has put it right.
   */
  | { kind: "failed"; reason: string; again?: string; yours?: true }
  /** Iris itself, and no agent, says that agents cannot work, or with `over` that they can again. */
  | { kind: "notice"; text: string; over?: true };

/** What a terminal is given: one agent, one thread, the two queues, and the log to follow. */
export type TerminalParts = {
  agent: Agent;
  /** The thread every typed line belongs to. A new id starts a new conversation. */
  sessionId: string;
  inbox: Inbox;
  outbox: Outbox;
  /** Where the terminal follows the work, and leaves a person's request to stop. */
  log: Pick<Log, "events" | "event" | "append" | "nextInput" | "openRun" | "run" | "wokenBy" | "askStop"
    | "tx">;
  draftConnectors: () => string[];
  /** Have the agent woken: here, or by whoever keeps the agents awake. */
  wake: Waker;
  /**
   * The last event of the thread the interface has shown by itself, for one that shows its past.
   * The terminal shows what comes after. Left out, nothing was shown: the terminal starts at the
   * end of what the log holds, and what the agent said to nobody there is shown as having waited.
   */
  seen?: number;
  /** The person writes in the Iris app, on another device: each message says so, and the agent is told. */
  remote?: true;
  predictionModel?: () => Model;
  onSuggestion?: (text: string | null) => void;
  /** Where each piece goes. `plain(write)` prints them as text. */
  show: (piece: Shown) => void;
};

/** One conversation with one agent, as an interface sees it. */
export type Terminal = {
  /** Show what waited for a terminal, and follow until the agent is quiet. Call it on opening. */
  open(): Promise<Run[]>;
  /**
   * Send one line and follow the conversation until the agent is quiet again: it answered, or its
   * run failed or was stopped. An empty line sends nothing and still has the agent woken, which is
   * how a person says "try again". Returns the runs that worked on the conversation meanwhile.
   */
  send(line: string, approves?: boolean, options?: RequestOptions): Promise<Run[]>;
  /** Queue a message durably and return its receipt. The keeper processes it independently. */
  post(line: string, options?: RequestOptions): Event;
  /** Answer one still-pending question in this thread, optionally recording an explicit tool decision. */
  answer(id: string, text: string, decision?: boolean): Promise<Run[]>;
  /**
   * What the person chose on a card the agent showed in this thread: a question that still waits,
   * or a message nobody has chosen on yet.
   */
  choose(id: string, tapped: Tapped): Promise<Run[]>;
  /** Send an offered follow-up only if its originating reply is still current. */
  sendSuggestion(text: string): Promise<Run[]> | null;
  /**
   * `open`, then `send` for each line until they end. Returns the runs that happened meanwhile. An
   * agent that sums up by itself is not waited for: it gives way to the first line.
   */
  chat(lines: Iterable<string> | AsyncIterable<string>): Promise<Run[]>;
  /**
   * Show what is new in the log, now. True while the agent has this conversation in hand: a run
   * is on it, or something sent to it waits its turn. An interface that stays open calls it a few
   * times a second.
   */
  watch(): boolean;
  /**
   * Ask for the run in flight on this conversation to stop. False when there is none: the agent
   * is idle, or at work on another conversation, which is not this terminal's to stop.
   */
  stop(): boolean;
  /** Show what the agent said in its other conversations and nobody has seen yet. */
  flush(): void;
  /**
   * The interface is going away. Nothing more is shown to it: what the agent says from now on
   * waits for the next terminal. The work itself goes on.
   */
  close(): void;
};
