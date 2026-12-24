/**
 * A conversation as the chat screen shows it: the items that are finished, which go into the
 * terminal's own scrollback, and the reply still being typed. It is built from the pieces the
 * terminal channel shows and, when a conversation is reopened, from its events in the log. Pure:
 * the chat screen keeps the result in its state and only draws it.
 *
 * Over 300 lines: what is shown live and what is rebuilt from the log must be laid out alike,
 * so both are kept in this one file.
 */
import type { Agent, AgentLetter, Event, Failed, ModelReply, Notice } from "../../../src/runtime/types.ts";
import type { Question, Summary, ToolResult } from "../../../src/runtime/types.ts";
import { failureWords } from "../../../src/runtime/iris.ts";
import type { Shown } from "../../../src/runtime/iris.ts";
import { fenceAfter, isTableRow, laidOut } from "./markdown.ts";
import { clip, counted, shortPath, tilde } from "./status.ts";
import { terminalText } from "./tool_activity.ts";
import { toolLine } from "./tool_line.ts";

// The most rows of a table kept back while it is typed.
const TABLE_ROWS = 20;

/** How a note reads: quiet (dim) for what happened to a run, plain for long text, failed in red. */
export type Tone = "quiet" | "plain" | "failed";

// The calls that are the agent speaking: what they say is shown when it is said, not as a tool.
const SPEAKING = new Set(["send", "ask"]);

/**
 * One finished thing in a conversation. An agent's text is Markdown; `fence` is the code fence open
 * where it begins, when it is a later part of a reply, and `aside` marks what it wrote for itself
 * while nobody waited for a reply. `asked` is a question of the agent's that this conversation
 * answers; with `yes` it asks for the person's yes to what its text names, which is shown as it
 * is. What `arrived` came from somewhere else.
 */
export type Item =
  | { kind: "header"; name: string; detail: string }
  | { kind: "person"; text: string }
  | { kind: "agent"; text: string; fence?: string; aside?: true }
  | { kind: "asked"; text: string; yes?: true }
  | { kind: "tool"; line: string }
  | { kind: "arrived"; from: string; text: string }
  | { kind: "note"; text: string; tone: Tone };

/** An item on screen: the key it keeps, and whether a blank line comes before it. */
export type Entry = Item & { id: number; gap: boolean };

/**
 * What is finished, and the reply being typed. `replying` is true once part of it is finished,
 * `fence` is the code fence its finished part left open, and `aside` is true while what is typed
 * is the agent's own note. `thinking` is true while it is what the model thinks before it answers.
 */
export type Transcript = {
  entries: Entry[];
  typing: string;
  replying: boolean;
  fence: string | null;
  aside: boolean;
  thinking: boolean;
};
const EMPTY = { typing: "", replying: false, fence: null, aside: false, thinking: false };

/** A transcript that starts with these items and has nothing being typed. */
export function transcriptOf(items: readonly Item[]): Transcript {
  return added({ ...EMPTY, entries: [] }, items);
}

/**
 * The line a conversation opens with, within `columns`: the agent, its profile, its model when it
 * has one of its own, and its workspace. The workspace is cut first, then the model.
 */
export function headerOf(agent: Agent, home: string, columns: number): Item {
  const room = columns - agent.name.length - agent.profile.length - 6;
  const model = agent.model === null ? "" : `${clip(agent.model, Math.max(12, room - 16))} · `;
  const workspace = shortPath(tilde(agent.workspace, home), room - model.length);
  return { kind: "header", name: agent.name, detail: `${agent.profile} · ${model}${workspace}` };
}

/**
 * The transcript with these items finished after the others. `joined` is for a further part of the
 * reply already begun: it follows the part before it with no blank line.
 */
export function added(transcript: Transcript, items: readonly Item[], joined = false): Transcript {
  const entries = [...transcript.entries];
  for (const item of items) {
    entries.push({ ...item, id: entries.length, gap: !joined && spaced(entries.at(-1), item) });
  }
  return { ...transcript, entries };
}

/** True when a blank line comes between `before` and `item`, which follows it. */
export function spaced(before: Item | undefined, item: Item): boolean {
  // A blank line sets off the header, what the person or anyone else said, long text and a
  // failure. The agent's tools stay together, and each thing it says stands apart: from its
  // tools and what was noted of them, and from what it said before.
  const apart = (one: Item): boolean =>
    one.kind === "person" ||
    one.kind === "arrived" ||
    one.kind === "asked" ||
    (one.kind === "note" && one.tone !== "quiet");
  const said = item.kind === "agent" && ["tool", "note", "agent"].includes(before?.kind ?? "");
  return before !== undefined && (apart(item) || apart(before) || before.kind === "header" || said);
}

/** The transcript after one piece the terminal channel showed. */
export function shown(transcript: Transcript, piece: Shown): Transcript {
  switch (piece.kind) {
    case "typing": {
      // Where it starts to write, what it thought is finished and stays above, dim like a note.
      const before = transcript.thinking ? finished(transcript) : transcript;
      return typing({ ...before, aside: piece.aside === true }, piece.text);
    }
    case "thinking":
      return typing({ ...(transcript.thinking ? transcript : finished(transcript)),
        aside: true, thinking: true }, piece.text);
    case "typed":
      return finished(transcript);
    case "tool_failed":
      return added(finished(transcript), [toolFailure(piece.output)]);
    case "tool":
      return added(finished(transcript), tools([piece]));
    case "message":
      return added(finished(transcript), [{ kind: "agent", text: piece.text }]);
    case "question":
      return added(finished(transcript), [question(piece.text, piece.here, piece.yes === true)]);
    case "summed":
      return added(finished(transcript), [summed(piece.tokens)]);
    case "unsummed":
      return added(finished(transcript), [unsummed(piece.reason)]);
    case "paused":
      return added(finished(transcript), [paused()]);
    case "stopped":
      return added(finished(transcript), [stopped(piece.work === true)]);
    case "arrived":
      // A line that comes in while the screen watches was typed somewhere else.
      return added(finished(transcript), [arrived(piece.type, piece.text, "another terminal")]);
    case "again":
      // Said where part of the reply is on the screen: it begins anew below. Otherwise the line
      // under the conversation says it, for as long as it lasts.
      return added(finished(transcript), piece.broke ? [brokeOff(piece.reason)] : []);
    case "failed":
      return added(finished(transcript), [failure(piece.reason, piece.again, piece.yours)]);
    case "notice":
      return added(finished(transcript), [notice(piece.text, piece.over === true)]);
  }
}

/**
 * The items of a conversation rebuilt from its events, as they were shown while it happened. What a
 * run outside `answering` writes is the agent's own note: nobody waited for a reply.
 */
export function itemsOf(events: readonly Event[], answering?: ReadonlySet<string>, spoken = ""): Item[] {
  // What the agent's last reply said. The message that follows repeats it, and is not shown twice.
  return events.flatMap((event) => {
    if (event.type === "notice") {
      return [notice(textOf(event.payload), (event.payload as Notice).over !== undefined)];
    }
    if (event.kind === "out" && event.type !== "question") {
      const text = textOf(event.payload);
      const rest = (spoken !== "" && text.startsWith(spoken) ? text.slice(spoken.length) : text).trim();
      spoken = "";
      return rest === "" ? [] : [{ kind: "agent", text: rest }];
    }
    if (event.kind === "step" && event.type === "model") {
      const reply = event.payload as ModelReply;
      spoken = reply.stop === "tools" ? "" : reply.text;
    }
    return itemsOfEvent(event, event.runId !== null && answering?.has(event.runId) !== true);
  });
}


/** A note in a conversation: something the interface says, not the agent. */
export function note(text: string, tone: Tone): Item {
  return { kind: "note", text, tone };
}

/** How the content of an event reads to a person. */
export function textOf(payload: unknown): string {
  if (typeof payload === "string") {
    return payload;
  }
  if (typeof payload === "object" && payload !== null && "text" in payload) {
    return typeof payload.text === "string" ? payload.text : JSON.stringify(payload);
  }
  return JSON.stringify(payload) ?? "";
}

// Lines of the reply that are complete become finished items as they arrive, so the part redrawn
// while the model writes stays about one line, however long the reply grows. Blank lines at the
// end of what is finished are kept back: they belong before whatever comes next.
function typing(transcript: Transcript, text: string): Transcript {
  const all = transcript.typing + text;
  const lines = all.slice(0, Math.max(0, all.lastIndexOf("\n"))).replace(/\n+$/, "");
  // A diagram must reach scrollback whole. Its closing fence can arrive in a later token.
  const layout = laidOut(lines, transcript.fence, true);
  const table = layout.fence === null ? tableAtEnd(lines) : 0;
  const kept = layout.pendingDiagramAt ?? Math.max(0, lines.length - table);
  const head = lines.slice(0, kept).replace(/\n+$/, "");
  if (head.trim() === "") {
    return { ...transcript, typing: all };
  }
  const rest = all.slice(head.length + 1);
  const first = transcript.replying ? head : head.replace(/^\s*\n/, "");
  const fence = fenceAfter(first, transcript.fence);
  const done = added(transcript, [part(first, transcript.fence, transcript.aside)], transcript.replying);
  return { ...done, typing: rest, replying: true, fence };
}

function finished(transcript: Transcript): Transcript {
  const text = transcript.replying ? transcript.typing.trimEnd() : transcript.typing.trim();
  const done = { ...transcript, ...EMPTY };
  const last = part(text, transcript.fence, transcript.aside);
  return text.trim() === "" ? done : added(done, [last], transcript.replying);
}

// How much of the end of `lines` is a table that may go on, outside a code block. It is kept back
// with the line being typed until it ends, so that it is laid out whole and its columns line up.
// A table too long for the part that is drawn again is let go as it is.
function tableAtEnd(lines: string): number {
  const rows = lines.split("\n").reverse();
  const count = rows.findIndex((row) => !isTableRow(row));
  const table = rows.slice(0, count < 0 ? rows.length : count);
  return table.length > TABLE_ROWS ? 0 : table.reduce((sum, row) => sum + row.length + 1, 0);
}

// A part of what the agent wrote: the fence it begins inside of, if any, and whether it is an aside.
function part(text: string, fence: string | null, aside: boolean): Item {
  return { kind: "agent", text, ...(fence === null ? {} : { fence }), ...(aside ? { aside: true } : {}) };
}

// Everything but a message out, which `itemsOf` sets against the reply it may repeat. Whether or
// not anyone has seen what the agent said: the terminal is told the past was shown.
function itemsOfEvent(event: Event, aside: boolean): Item[] {
  if (event.kind === "in") {
    if (event.type === "agent" && event.sessionId !== (event.payload as AgentLetter).task) return [];
    return [arrived(event.type, textOf(event.payload), null)];
  }
  if (event.kind === "out") {
    const asks = (event.payload as Question | null)?.calls !== undefined;
    return [question(textOf(event.payload).trim(), true, asks)];
  }
  if (event.type === "gave_way") {
    return [paused()];
  }
  if (event.type === "stopped") {
    return [stopped((event.payload as { work?: true } | null)?.work === true)];
  }
  if (event.type === "summary") {
    return [summed((event.payload as Summary).tokens)];
  }
  if (event.type === "summary_failed") {
    return [unsummed((event.payload as { error?: string } | null)?.error ?? "no reason was recorded")];
  }
  if (event.type === "failed") {
    const { told, error = "no reason was recorded", again, yours } = (event.payload ?? {}) as Partial<Failed>;
    return told ? [] : [failure(error, again, yours)];
  }
  if (event.type === "tool_result") {
    const result = event.payload as ToolResult;
    return result.isError ? [toolFailure(result.output)] : [];
  }
  if (event.type === "approved") {
    // The calls the person said yes to, shown again where they ran.
    return tools((event.payload as Question).calls ?? []);
  }
  if (event.type !== "model") {
    return [];
  }
  // What the model wrote was typed live, whether or not it was also delivered as a message.
  const reply = event.payload as ModelReply;
  const wrote = reply.text.trim();
  return wrote === "" ? tools(reply.calls) : [part(wrote, null, aside), ...tools(reply.calls)];
}

function toolFailure(output: string): Item {
  const reason = terminalText(output).trim().split("\n")[0] || "No detail recorded.";
  return note("Tool failed · " + clip(reason, 80) + " · Ctrl-O for details", "failed");
}

// A message is a person's line: from this screen, or from `elsewhere` when that is known. Anything
// else, a timer say, is noted as what it is.
function arrived(type: string, text: string, elsewhere: string | null): Item {
  if (type !== "message") {
    return { kind: "arrived", from: type, text };
  }
  return elsewhere === null ? { kind: "person", text } : { kind: "arrived", from: elsewhere, text };
}

// The agent left its work to hear the person. Said, so that nobody has to ask it to go on.
const paused = (): Item => note("work paused to answer you: it goes on afterwards", "quiet");
const stopped = (work: boolean): Item =>
  note(work ? "stopped, with the work that was paused" : "stopped", "quiet");

// Where a conversation was summed up. What is above it on the screen the agent no longer has
// before it word for word: it has the summary, and can look the rest up.
function summed(tokens: number): Item {
  const grown = `this conversation had grown to ${counted(tokens)} tokens`;
  return note(`${grown}: the agent summed it up, and goes on from its summary`, "quiet");
}

// A summary that was due and could not be had. Said, quietly: the person lost nothing, and the
// conversation goes on whole until the next reply, when it is tried again.
function unsummed(reason: string): Item {
  return note(`this conversation is long, and could not be summed up: ${reason}`, "quiet");
}

function brokeOff(reason: string): Item {
  return note(`that reply broke off, and is asked for again: ${reason}`, "quiet");
}

function failure(reason: string, again?: string, yours?: true): Item {
  return note(failureWords(reason, again, yours).join("\n"), "failed");
}

// What Iris itself tells the person: it is set apart from what the agent says.
const notice = (text: string, over: boolean): Item => note(text, over ? "plain" : "failed");

// A question that this conversation answers, or one asked in another, noted as what it is.
function question(text: string, here: boolean, yes: boolean): Item {
  if (!here) {
    return { kind: "arrived", from: "asked in another conversation", text };
  }
  return yes ? { kind: "asked", text, yes } : { kind: "asked", text };
}

function tools(calls: readonly { name: string; input: unknown }[]): Item[] {
  const shown = calls.filter((call) => !SPEAKING.has(call.name));
  return shown.map((call) => ({ kind: "tool", line: toolLine(call.name, call.input) }));
}
