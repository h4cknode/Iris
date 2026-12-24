/**
 * From rows of the log to operations: one thing an agent received, did or said, as a person would
 * name it. A tool call and its result are one operation; a reply of the model that only asks for
 * tools is not shown by itself, and what it cost is put on the first tool it asked for.
 *
 * Nothing here knows the database or the page: rows come in, operations come out.
 */
import type { WatchRow, WatchState } from "../../src/runtime/log/watch.ts";

/** How much of a long text travels with an operation. The whole is read on request. */
export const CLIP = 4000;

/** What an operation is. The page gives each kind its own look. */
export type OperationKind =
  | "message_in" | "message_out" | "question" | "mail_in" | "timer" | "news"
  | "shell" | "tool" | "said" | "failure" | "summary" | "stop" | "pause" | "notice";

/** One operation, with only what the log holds about it. */
export type Operation = {
  id: string;
  seq: number;
  agent: string;
  /** The run it belongs to, or "" for an event no run has taken up yet. */
  run: string;
  session: string | null;
  /** When it was recorded, in milliseconds. */
  t: number;
  kind: OperationKind;
  /** Its words: a message, a command, a tool's name, an error. Cut at `CLIP`. */
  text: string;
  /** The full length of `text` when it was cut, else 0. */
  more: number;
  input?: Record<string, unknown>;
  /** A tool's result, cut at `CLIP`; absent while the result is not in the log. */
  output?: string;
  outputMore?: number;
  error?: boolean;
  /** When the result was recorded: with `t`, how long the call took. */
  ended?: number;
  /** Tokens of the model reply behind it: new input, output, input read again from the cache. */
  tokens?: [number, number, number];
  model?: string;
  via?: string;
  from?: string;
  again?: string;
  unasked?: boolean;
  /** For an incoming event: pending, claimed, done or failed. For a question: done once it is answered. */
  state?: string;
  /** For what the model wrote: whether the same words then left as a message. */
  sent?: boolean;
  /** For an incoming event: every run it woke, a retry included. The first is where it is shown. */
  woke?: string[];
  /** For a stop: whether the work paused to answer the person was stopped too. */
  paused?: boolean;
};

/** Where an operation's whole text is in the log: the row of the call and the row of its result. */
export type Source = { seq: number; call?: string; result?: number };

/** Turns rows into operations as they arrive, and remembers what a later row may change. */
export type Folder = {
  /** Take rows in log order. Returns every operation that is new or changed, each once. */
  feed(rows: readonly WatchRow[]): Operation[];
  /** Take the current states of incoming events and questions. Returns the operations that changed. */
  states(list: readonly WatchState[]): Operation[];
  source(id: string): Source | undefined;
};

type Json = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number => (typeof value === "number" ? value : 0);

function parse(payload: string): Json {
  try {
    const value: unknown = JSON.parse(payload);
    return typeof value === "object" && value !== null ? (value as Json) : {};
  } catch {
    // A payload that is not JSON is shown as an operation with no words, never dropped.
    return {};
  }
}

function clip(whole: string): { text: string; more: number } {
  return whole.length > CLIP ? { text: whole.slice(0, CLIP), more: whole.length } : { text: whole, more: 0 };
}

const INCOMING: Record<string, OperationKind> = { message: "message_in", timer: "timer", agent: "mail_in" };

/** A folder for one log. `nameOf` gives an agent's name from its id. */
export function folder(nameOf: (agentId: string) => string): Folder {
  const byEvent = new Map<string, Operation>();
  const bySeq = new Map<number, Operation>();
  const byCall = new Map<string, Operation>();
  const said = new Map<string, Operation[]>();
  const sources = new Map<string, Source>();

  function make(row: WatchRow, kind: OperationKind, words: string, id = String(row.seq)): Operation {
    const cut = clip(words);
    const op: Operation = {
      id, seq: row.seq, agent: nameOf(row.agent_id), run: row.run_id ?? "", session: row.session_id,
      t: Date.parse(row.at), kind, text: cut.text, more: cut.more,
    };
    sources.set(id, { seq: row.seq });
    return op;
  }

  function incoming(row: WatchRow, p: Json): Operation {
    const op = make(row, INCOMING[row.type] ?? "news", text(p.text));
    op.state = row.state ?? undefined;
    if (text(p.via) !== "") op.via = text(p.via);
    // A program's news names its source; any other kind of event is named by its type.
    const from = text(p.from) || (op.kind === "news" && row.type !== "news" ? row.type : "");
    if (from !== "") op.from = from;
    if (text(p.again) !== "") op.again = text(p.again);
    byEvent.set(row.id, op);
    bySeq.set(row.seq, op);
    return op;
  }

  function outgoing(row: WatchRow, p: Json, changed: Set<Operation>): Operation {
    const kind = row.type === "question" || row.type === "notice" ? row.type : "message_out";
    const op = make(row, kind, text(p.text));
    if (op.kind === "question") {
      op.state = row.state ?? undefined;
      bySeq.set(row.seq, op);
    }
    if (text(p.via) !== "") op.via = text(p.via);
    if (p.unasked === true) op.unasked = true;
    for (const note of said.get(op.run) ?? []) {
      if (note.sent || note.text !== op.text) continue;
      // The same words left as a message: the note is not shown twice, and its cost stays on it.
      note.sent = true;
      changed.add(note);
    }
    return op;
  }

  function model(row: WatchRow, p: Json): Operation[] {
    const usage = (typeof p.usage === "object" && p.usage !== null ? p.usage : {}) as Json;
    const tokens: [number, number, number] = [
      count(usage.input),
      count(usage.output),
      count(usage.cacheRead),
    ];
    const calls = Array.isArray(p.calls) ? (p.calls as Json[]) : [];
    const made: Operation[] = [];
    if (text(p.text) !== "") {
      const note = make(row, "said", text(p.text));
      note.tokens = tokens;
      note.model = text(p.model);
      said.set(note.run, [...(said.get(note.run) ?? []), note]);
      made.push(note);
    }
    calls.forEach((call, at) => {
      const name = text(call.name);
      const input = (typeof call.input === "object" && call.input !== null ? call.input : {}) as Json;
      const shell = name === "shell" && typeof input.command === "string";
      const op = make(
        row,
        shell ? "shell" : "tool",
        shell ? text(input.command).trim() : name,
        `${row.seq}.${at}`,
      );
      op.input = input;
      sources.set(op.id, { seq: row.seq, call: text(call.id) });
      // The reply is paid once: its cost goes on what it wrote, else on the first tool it asked for.
      if (made.length === 0) {
        op.tokens = tokens;
        op.model = text(p.model);
      }
      byCall.set(text(call.id), op);
      made.push(op);
    });
    if (made.length === 0) {
      // A reply with neither words nor tools still cost something: it is kept as an empty note.
      const empty = make(row, "said", "");
      empty.tokens = tokens;
      empty.sent = true;
      made.push(empty);
    }
    return made;
  }

  function result(row: WatchRow, p: Json): Operation | undefined {
    const op = byCall.get(text(p.callId));
    if (op === undefined) return undefined;
    const cut = clip(text(p.output));
    op.output = cut.text;
    op.outputMore = cut.more;
    op.error = p.isError === true;
    op.ended = Date.parse(row.at);
    const source = sources.get(op.id);
    if (source !== undefined) source.result = row.seq;
    return op;
  }

  function woke(row: WatchRow, p: Json, changed: Set<Operation>): void {
    const run = row.run_id ?? "";
    for (const id of Array.isArray(p.events) ? p.events : []) {
      const op = byEvent.get(text(id));
      if (op === undefined || run === "") continue;
      // Its row names the last run that took it up, which is not where its work began.
      if (op.woke === undefined) op.run = run;
      op.woke = [...new Set([...(op.woke ?? []), run])];
      changed.add(op);
    }
  }

  function step(row: WatchRow, p: Json, changed: Set<Operation>): void {
    if (row.type === "model") for (const op of model(row, p)) changed.add(op);
    else if (row.type === "tool_result") {
      const op = result(row, p);
      if (op !== undefined) changed.add(op);
    } else if (row.type === "woke") woke(row, p, changed);
    else if (row.type === "failed") changed.add(make(row, "failure", text(p.error)));
    else if (row.type === "stopped") {
      const op = make(row, "stop", "");
      if (p.work === true) op.paused = true;
      changed.add(op);
    } else if (row.type === "gave_way") changed.add(make(row, "pause", ""));
    else if (row.type === "summary") changed.add(make(row, "summary", text(p.text)));
    // Every other step is bookkeeping of the loop: it says nothing a person watches for.
  }

  return {
    feed(rows) {
      const changed = new Set<Operation>();
      for (const row of rows) {
        const p = parse(row.payload);
        if (row.kind === "in") changed.add(incoming(row, p));
        else if (row.kind === "out") changed.add(outgoing(row, p, changed));
        else step(row, p, changed);
      }
      return [...changed];
    },
    states(list) {
      const changed: Operation[] = [];
      for (const { seq, state } of list) {
        const op = bySeq.get(seq);
        if (op === undefined || op.state === (state ?? undefined)) continue;
        op.state = state ?? undefined;
        changed.push(op);
      }
      return changed;
    },
    source: (id) => sources.get(id),
  };
}
