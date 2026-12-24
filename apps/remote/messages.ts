/**
 * How the log of a conversation reads on a device: what the person wrote, and for each run of the
 * agent one message with what it said and the tools it used, in order. Pure.
 */
import type {
  AgentLetter, Assent, Assignment, Event, Failed, Message, ModelReply, Notice, Question, ToolCall, ToolResult,
} from "../../src/runtime/types.ts";
import type { ChatMessage, ChatPart, HeldCall, LetterMode, Picked } from "./protocol.ts";
import { sentIn } from "./sent.ts";

/** What is known of the conversation besides its events. */
export type Around = {
  /**
   * Whether a message of the person or a letter of another agent woke this run. Of the others only
   * what the agent says is shown.
   */
  byPerson(runId: string): boolean;
  /** The agents at work now: new work handed to one of them is in its hands. */
  busy: ReadonlySet<string>;
  /** The questions that still wait for their answer. */
  waiting: ReadonlySet<string>;
  /** What the person wrote and no run has taken up yet. */
  queued?: ReadonlySet<string>;
  /** The run at work on the conversation now, and what it has written of its next words. */
  flight: { runId: string; typing: string } | null;
};

// The tools an agent speaks with: what they say is in the log as a message of its own.
const SPEAKING = new Set(["send", "ask"]);
// What an agent wrote to another, as the log keeps it beside the run that wrote it.
const WROTE = new Set(["assignment", "agent_sent", "agent_wait", "reported"]);
// Where the one thing worth showing of a call is, first found first.
const TELLING = ["command", "path", "query", "words", "pattern", "url", "name", "text", "agent", "to"];

/** The messages the events make, in order. */
export function messagesOf(events: readonly Event[], around: Around): ChatMessage[] {
  const messages: ChatMessage[] = [];
  const ofRun = new Map<string, ChatMessage>();
  const tools = new Map<string, Extract<ChatPart, { kind: "tool" }>>();
  // The runs that gave their whole answer already: what they write after it reaches nobody.
  const answered = new Set<string>();
  const { chosen, decided } = answersOf(events);
  // The other agent of each job, and how the jobs handed out here ended.
  const peers = new Map<string, string>();
  const ended = new Map<string, "done" | "blocked">();
  const handed: { part: Extract<ChatPart, { kind: "letter" }>; to: string }[] = [];
  const letter = (event: Event, part: Omit<Extract<ChatPart, { kind: "letter" }>, "kind" | "id">): void => {
    const whole = { kind: "letter" as const, id: event.id, ...part };
    messages.push({ id: event.id, seq: event.seq, at: event.at, from: "agent", parts: [whole] });
    if (part.mode === "request" && part.way === "to") handed.push({ part: whole, to: "" });
  };

  function runMessage(runId: string, seq: number, at: string): ChatMessage {
    const there = ofRun.get(runId);
    if (there) return there;
    const message: ChatMessage = { id: runId, seq, at, from: "agent", parts: [] };
    ofRun.set(runId, message);
    messages.push(message);
    return message;
  }
  function use(message: ChatMessage, calls: readonly ToolCall[]): void {
    for (const call of calls) {
      const key = `${message.id}/${call.id}`;
      if (SPEAKING.has(call.name) || tools.has(key)) continue;
      const about = aboutOf(call.input);
      const part = { kind: "tool" as const, id: key, name: call.name, about, state: "working" as const };
      tools.set(key, part);
      message.parts.push(part);
    }
  }

  for (const event of events) {
    if (event.kind === "in" && event.type === "agent") {
      const { task, from, mode, text, did } = event.payload as AgentLetter;
      if (mode === "check") continue;
      peers.set(task, from);
      if (mode === "result" || mode === "blocked") ended.set(task, mode === "result" ? "done" : "blocked");
      letter(event, { task, who: from, way: "from", mode, text, did });
      continue;
    }
    if (event.kind === "step" && WROTE.has(event.type)) {
      if (event.type === "assignment") {
        const { to, name, text } = event.payload as Assignment;
        peers.set(event.id, name);
        letter(event, { task: event.id, who: name, way: "to", mode: "request", text });
        handed.at(-1)!.to = to;
        continue;
      }
      const { task, mode, text } = event.payload as { task: string; mode: LetterMode; text: string };
      // An end the worker wrote itself is in the log a second time, as the report it became.
      const twice = event.type !== "reported" && (mode === "result" || mode === "blocked");
      if (!twice) letter(event, { task, who: peers.get(task) ?? "", way: "to", mode, text });
      continue;
    }
    if (event.kind === "in") {
      if (event.type !== "message") continue;
      const { text, files } = sentIn(textOf(event));
      const parts: ChatPart[] = text === "" && files.length > 0 ? [] : [{ kind: "text", text }];
      const { id, seq } = event;
      files.forEach(({ name, picture }, at) => parts.push({ kind: "file", id, seq, at, name, picture }));
      const queued = around.queued?.has(id) ? { queued: true as const } : {};
      messages.push({ id, seq, at: event.at, from: "person", parts, ...queued });
      continue;
    }
    if (event.type === "notice") {
      const { over, aside } = event.payload as Notice;
      const { id, seq, at } = event;
      messages.push({ id, seq, at, from: "agent", parts: [{ kind: "text", text: textOf(event) }],
        notice: over ? "again" : aside ? "aside" : "stopped" });
      continue;
    }
    if (event.kind === "out" && (event.payload as Message | null)?.timers) {
      const { id, seq, at } = event;
      const parts: ChatPart[] = [{ kind: "text", text: textOf(event) }];
      messages.push({ id, seq, at, from: "agent", parts, timer: true });
      continue;
    }
    if (event.runId === null) continue;
    if (event.kind === "out") {
      const message = runMessage(event.runId, event.seq, event.at);
      const { text, card, final, calls, prepared, why } = event.payload as Message & Question;
      if (final) answered.add(event.runId);
      const { id } = event;
      const waits = event.type !== "question" || around.waiting.has(id);
      if (calls !== undefined) {
        const purpose = prepared ? text : purposeOf(calls) ?? why;
        // What waits for a yes has not run: the request names it, and it is a tool used only after.
        // What the agent wrote of it is said there too, and not twice.
        const held = new Set(calls.map((call) => `${message.id}/${call.id}`));
        message.parts = message.parts.filter((part) => part.kind === "tool" ? !held.has(part.id)
          : part.kind !== "text" || !part.aside || part.text !== purpose);
        message.parts.push({
          kind: "request", id, text: purpose, calls: calls.map(heldOf), open: waits, answer: decided.get(id),
        });
      } else if (card !== undefined) {
        const asks = card.options !== undefined || card.fields?.some((field) => field.editable) === true;
        const done = chosen.get(id);
        const words = textOf(event);
        message.parts.push({ kind: "card", id, card, words, open: asks && waits && !done, chosen: done });
      } else if (textOf(event).trim() !== "") {
        message.parts.push({ kind: "text", text: textOf(event).trim() });
      }
      continue;
    }
    if (!around.byPerson(event.runId)) continue;
    // Made at the run's first step, so that it stands before what the person writes meanwhile.
    const message = runMessage(event.runId, event.seq, event.at);
    if (event.type === "model") {
      const reply = event.payload as ModelReply;
      // The last reply of a run is in the log a second time, as the message it became.
      if (reply.stop !== "tools") continue;
      const note = reply.text.trim();
      if (note !== "") message.parts.push({ kind: "text", text: note, aside: true });
      use(message, reply.calls);
    } else if (event.type === "approved") {
      use(message, (event.payload as Question).calls ?? []);
    } else if (event.type === "tool_result") {
      const result = event.payload as ToolResult;
      const part = tools.get(`${event.runId}/${result.callId}`);
      if (part) part.state = result.isError ? "failed" : "done";
    } else if (event.type === "stopped") {
      message.ended = { how: "stopped" };
    } else if (event.type === "failed") {
      const { told, error, again, yours } = (event.payload ?? {}) as Partial<Failed>;
      if (told !== true) message.ended = { how: "failed", why: error && plainly(error), again, yours };
    }
  }

  for (const { part, to } of handed) {
    part.state = ended.get(part.task) ?? (around.busy.has(to) ? "working" : "queued");
  }
  const { flight } = around;
  if (flight && around.byPerson(flight.runId)) {
    const last = events.at(-1);
    const message = runMessage(flight.runId, last?.seq ?? 0, last?.at ?? new Date().toISOString());
    message.running = true;
    const says = flight.typing.trim() !== "" && !answered.has(flight.runId);
    if (says) {
      message.writing = true;
      message.parts.push({ kind: "text", text: flight.typing, aside: true });
    }
  }
  // A tool of a run that is over is at work no more: it waited for a yes, or its run was cut.
  for (const message of messages) {
    if (message.running) continue;
    for (const part of message.parts) {
      if (part.kind === "tool" && part.state === "working") part.state = "done";
    }
  }
  return messages.filter((message) => message.parts.length > 0 || message.running || message.ended);
}

// What the person chose on each card, and which requests they said yes or no to.
function answersOf(events: readonly Event[]) {
  const chosen = new Map<string, Picked>();
  const decided = new Map<string, "yes" | "no">();
  for (const event of events) {
    if (event.kind === "step" && event.type === "assent") {
      const { request, yes, unsure } = event.payload as Assent;
      // Words that may have been for something else were neither: the agent asks again.
      if (!unsure) decided.set(request, yes ? "yes" : "no");
    } else if (event.kind === "in" && event.type === "message") {
      const said = event.payload as Message | null;
      if (said?.chosen) {
        const { card, options, fields } = said.chosen;
        chosen.set(card, { options, fields });
      }
      if (said?.approves !== undefined && event.replyTo !== null) {
        decided.set(event.replyTo, said.approves ? "yes" : "no");
      }
    }
  }
  return { chosen, decided };
}

// What the agent said a command does, when it was told to say it before running it.
function purposeOf(calls: readonly ToolCall[]): string | undefined {
  const told = calls.flatMap((call) => {
    const { preview } = (call.input ?? {}) as { preview?: unknown };
    const said = call.name === "shell" && typeof preview === "string" ? preview.trim() : "";
    return said === "" ? [] : [said];
  });
  return told.length === 0 ? undefined : told.join("\n\n");
}

// The whole of a call: the person may look at exactly what their yes runs.
function heldOf({ name, input }: ToolCall): HeldCall {
  const given = Object.entries((input ?? {}) as Record<string, unknown>)
    .filter(([key]) => name !== "shell" || key !== "preview");
  const only = given.length === 1 ? given[0]! : undefined;
  const said = (value: unknown): string => typeof value === "string" ? value : JSON.stringify(value);
  const detail = only ? said(only[1]) : given.map(([key, value]) => `${key}: ${said(value)}`).join("\n");
  return { name, detail };
}

// Why a run failed, as a person reads it: without the name of its model's program, which every failure of
// one begins with, and the number the service gives the reason. The log keeps both.
const plainly = (error: string): string => error.replace(/^[a-z][\w-]*: /, "").replace(/^\d{3}: /, "");

/** The words of a message, in either direction. */
export function textOf(event: Event): string {
  const text = (event.payload as Message | null)?.text;
  return typeof text === "string" ? text : "";
}

// One short line that says what a call is about: a command, a file, the words looked for.
function aboutOf(input: unknown): string {
  if (typeof input !== "object" || input === null) return "";
  const given = input as Record<string, unknown>;
  const key = TELLING.find((name) => typeof given[name] === "string" && given[name] !== "");
  return key === undefined ? "" : String(given[key]).replace(/\s+/g, " ").trim().slice(0, 160);
}
