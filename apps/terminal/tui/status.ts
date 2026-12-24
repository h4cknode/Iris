/**
 * What the screens say about an agent at a given moment, worked out from its runs and its queues:
 * how it is on the Agents screen, and what it is doing under a conversation. Pure, so that an
 * example can call it with a fixed clock.
 */
import type { Event, Failed, ModelReply, Run, ToolResult } from "../../../src/runtime/types.ts";
import { BRANCH } from "./palette.ts";
import type { Mood, Tone } from "./palette.ts";
import { toolLine } from "./tool_line.ts";

/** How an agent is, as its row on the Agents screen says it: a mood for its mark, and a few words. */
export type State = { mood: Mood; text: string };

/**
 * What the line under a conversation says while the agent has it in hand, and since when. `runId`
 * is the run at work on it; null while its line waits, and then `elsewhere` says that the agent is
 * busy with another conversation.
 */
export type Work = { since: number; doing: string; runId: string | null; elsewhere: boolean };

/** A span of time the way a person reads it at a glance: 12s, 2m, 1h, 3d. */
export function span(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/** How long before `now` the moment `iso` was: "2m ago". */
export function ago(iso: string, now: number): string {
  return `${span(now - Date.parse(iso))} ago`;
}

/**
 * How an agent is now, in at most `width` characters. `last` is its newest run, `steps` the newest
 * steps of that run, `waiting` how many of its incoming events are pending, `now` the time to
 * measure from, and `asks` what it waits to have answered. A failure is said before what waits:
 * what failed is what waits, to be tried again.
 */
export function stateOf(
  last: Run | undefined,
  steps: readonly Event[],
  waiting: number,
  now: number,
  width: number,
  asks?: string,
): State {
  if (last !== undefined && alive(last, now)) {
    // What it is doing is cut before the time is: a long command must not hide how long it has run.
    const working = span(now - Date.parse(last.startedAt));
    const doing = clip(activityOf(last, steps), width - working.length - 3);
    return { mood: "working", text: `${doing} · ${working}` };
  }
  if (last?.outcome === "error") {
    const why = last.error ?? "no reason was recorded";
    const failed = steps.findLast((step) => step.type === "failed")?.payload as Failed | undefined;
    const again = failed?.again;
    if (failed?.yours) {
      return { mood: "failed", text: clip(`needs you: ${why}`, width) };
    }
    if (again !== undefined) {
      // Nothing is asked of the person: it waits for its model, and goes on by itself.
      const left = Date.parse(again) - now;
      const when = left > 0 ? `in ${span(left)}` : "now";
      return { mood: "waiting", text: clip(`tries again ${when}: ${why}`, width) };
    }
    const when = ago(last.endedAt ?? last.leaseUntil, now);
    return { mood: "failed", text: clip(`failed ${when}: ${why}`, width) };
  }
  if (waiting > 0) {
    return { mood: "waiting", text: "waiting to start" };
  }
  if (asks !== undefined) {
    return { mood: "asks", text: clip(`asks: ${asks}`, width) };
  }
  if (last === undefined) {
    return { mood: "new", text: "new" };
  }
  // A run whose lease ran out before it ended died with its process: the next wake closes it.
  const when = ago(last.endedAt ?? last.leaseUntil, now);
  switch (last.outcome) {
    case "stopped":
      return { mood: "idle", text: `stopped ${when}` };
    case "interrupted":
    case null:
      return { mood: "idle", text: `interrupted ${when}` };
    case "silent":
      return { mood: "idle", text: `worked ${when}` };
    case "question":
      return { mood: "idle", text: `asked ${when}` };
    default:
      return { mood: "idle", text: `answered ${when}` };
  }
}

/** What a run in flight is doing, as the log tells: stopping, writing, running a tool, or thinking. */
export function activityOf(run: Run, steps: readonly Event[]): string {
  if (run.stopAsked) {
    return "stopping";
  }
  if (run.typing !== "") {
    return "writing";
  }
  const newest = steps.at(-1);
  if (newest?.type === "summing") {
    // The answer is out already: this is the agent putting a long conversation in a few words.
    return "summing up the conversation";
  }
  if (newest?.type === "again") {
    return `asking the model again: ${(newest.payload as Failed).error}`;
  }
  // The newest reply that asked for tools, or the calls the person has just said yes to, and the
  // first of them that has no result yet.
  const at = steps.findLastIndex((step) => step.type === "model" || step.type === "approved");
  const results = steps.slice(at + 1).filter((step) => step.type === "tool_result");
  const done = new Set(results.map((step) => (step.payload as ToolResult).callId));
  const calls = at < 0 ? [] : (steps[at]?.payload as ModelReply).calls;
  const call = calls.find((each) => !done.has(each.id));
  return call === undefined ? "thinking" : toolLine(call.name, call.input);
}

/**
 * The work on one conversation now. `last` is the agent's newest run and `steps` its newest steps.
 * The time is the run's own. A line that waits for its turn counts from when `was` began to wait.
 * When nothing has changed it is `was` itself, so that the screen has nothing to draw again.
 */
export function workOf(
  was: Work | null,
  last: Run | undefined,
  steps: readonly Event[],
  sessionId: string,
  now: number,
): Work {
  const busy = last !== undefined && alive(last, now);
  let work: Work;
  if (busy && last.sessionId === sessionId) {
    const doing = activityOf(last, steps);
    work = { since: Date.parse(last.startedAt), doing, runId: last.id, elsewhere: false };
  } else {
    const since = was !== null && was.runId === null ? was.since : now;
    const doing = busy ? "waiting: busy in another conversation" : "waking";
    work = { since, doing, runId: null, elsewhere: busy };
  }
  const same = was !== null && was.since === work.since && was.doing === work.doing;
  return same && was.runId === work.runId ? was : work;
}

/** What waits for an agent, in a few quiet words: "1 queued · 2 unread · 3 timers", or nothing. */
export function waitsOf(queued: number, unread: number, timers: number): string {
  const counted: [number, string][] = [[queued, "queued"], [unread, "unread"], [timers, "timer"]];
  const said = counted.filter(([count]) => count > 0);
  const plural = (count: number, what: string): string => (what === "timer" && count > 1 ? "s" : "");
  return said.map(([count, what]) => `${count} ${what}${plural(count, what)}`).join(" · ");
}

/** A number of tokens as a person reads it: 80,000. */
export function counted(tokens: number): string {
  return tokens.toLocaleString("en-US");
}

/** How long a conversation was when the model last read it, from that reply's step. */
export function lengthOf(step: Event | undefined): number {
  const usage = (step?.payload as ModelReply | undefined)?.usage;
  return usage === undefined ? 0 : usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}

/** How wide the columns of the Agents screen are. The workspace, last, takes what is left. */
export type Widths = { name: number; profile: number; state: number; waits: number; place: number };

/** The texts of one row of the Agents screen whose widths the columns fit. */
export type Columns = { name: string; waits: string; profile?: string };

/**
 * The widths that fit the longest name and waits of these rows in `columns`, what a row has after
 * its marks; each column is wide enough for the word over it. The state changes every second, so
 * its width comes from the screen and not from the states: the columns hold still. It leaves 12
 * for the workspace while it can, and takes that room before it goes below 28. On a narrow screen
 * a row is never wider than `columns`: what waits gives its column up before the state has less
 * than 14, and then the state takes what is left.
 */
export function widthsOf(rows: readonly Columns[], columns: number): Widths {
  const longest = (texts: string[]): number => Math.max(0, ...texts.map((text) => text.length));
  const profile = Math.min(columns, Math.max("PROFILE".length, longest(rows.map(row => row.profile ?? ""))) + 1);
  const name = Math.min(Math.max(0, columns - profile),
    Math.min(16, Math.max(5, longest(rows.map((row) => row.name)))) + 2);
  const waiting = longest(rows.map((row) => row.waits));
  const wanted = waiting === 0 ? 0 : Math.min(24, Math.max(5, waiting)) + 2;
  const left = columns - name - profile;
  const waits = left - wanted < 14 ? 0 : wanted;
  const room = left - waits;
  const state = Math.max(0, Math.min(room, Math.max(28, Math.min(44, room - 12))));
  return { name, profile, state, waits, place: room - state };
}

/** A path with the home directory written as ~, the way a person reads it. */
export function tilde(path: string, home: string): string {
  if (home === "" || home === "/") {
    return path;
  }
  if (path === home) {
    return "~";
  }
  // Whichever way the system writes a path: with / or, on Windows, with \.
  const rest = path.slice(home.length);
  return path.startsWith(home) && /^[\\/]/.test(rest) ? `~${rest}` : path;
}

/**
 * A path of at most `max` characters, cut in the middle where it must: its first part, then as
 * many of its last parts as fit. "~/Development/projects/iris" in 16 is "~/…/iris".
 */
export function shortPath(path: string, max: number): string {
  if (path.length <= max) {
    return path;
  }
  // A path of Windows is written with \ between its parts, and is cut the same way.
  const mark = path.includes("/") ? "/" : "\\";
  const parts = path.split(mark);
  const head = `${parts[0] ?? ""}${mark}…`;
  let tail = "";
  for (const part of parts.slice(1).reverse()) {
    if (head.length + part.length + tail.length + 1 > max) {
      break;
    }
    tail = `${mark}${part}${tail}`;
  }
  return tail === "" ? `…${path.slice(path.length - Math.max(0, max - 1))}` : head + tail;
}

/** Text on one line of at most `max` characters, cut with an ellipsis when it is longer. */
export function clip(text: string, max: number): string {
  // A tab is one character here and several on screen: every run of white space becomes one space.
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

// A run that has not ended and whose lease is still alive. One whose lease ran out died.
function alive(run: Run, now: number): boolean {
  return run.endedAt === null && Date.parse(run.leaseUntil) > now;
}

/**
 * How full a conversation is: its length as a share of the length at which it is summed up.
 * `read` is the step of its newest reply, `summed` that of its newest summary, `limit` that length
 * in tokens. Null before a first reply, and from a summary until the next reply says how long the
 * conversation is now.
 */
export function fullOf(read: Event | undefined, summed: Event | undefined, limit: number): number | null {
  const tokens = lengthOf(read);
  if (read === undefined || tokens <= 0 || limit <= 0) {
    return null;
  }
  return summed !== undefined && summed.seq > read.seq ? null : tokens / limit;
}

/** One fact at the right of a status row: dim when it only informs, toned when it warns. */
export type Fact = { text: string; dim?: boolean; tone?: Tone };

/** What the facts under a conversation are worked out from. */
export type Seen = { branch: string | null; full: number | null; up: boolean };

// A conversation this full is summed up soon, and this full at one of its next replies.
const NEAR = 0.7;
const DUE = 0.9;

/**
 * The facts under a conversation, in the order they are read: the branch of the folder, how full
 * the conversation is, and that Iris is down, which is said only then. A narrow screen keeps the
 * last ones. Colour is for what calls for an eye: the rest is plain or dim.
 */
export function factsOf(now: Seen, columns: number): Fact[] {
  const facts: Fact[] = [];
  if (now.branch !== null && columns >= 70) {
    facts.push({ text: `${BRANCH} ${clip(now.branch, 28)}` });
  }
  if (now.full !== null && columns >= 58) {
    const text = `${Math.round(now.full * 100)}% ctx`;
    const tone = now.full > DUE ? "wrong" : now.full > NEAR ? "warning" : undefined;
    facts.push(tone === undefined ? { text, dim: true } : { text, tone });
  }
  if (!now.up) {
    facts.push({ text: columns < 58 ? "down" : "Iris is down", tone: "warning" });
  }
  return facts;
}
