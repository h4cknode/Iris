/**
 * What the command line shows of an agent's log: its last conversation event by event, or what
 * was said from a moment on, each message whole. The second is how a person reads a day of a
 * conversation that never ends, as the one in the Iris app, without the steps in between.
 */
import { logLines } from "../tui/history.ts";
import type { Agent, AgentLetter, Event } from "../../../src/runtime/types.ts";
import type { Iris } from "../../../src/runtime/iris.ts";

const UNIT: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The agent's last conversation: every event in order, then how each of its runs ended. */
export function history(iris: Iris, agent: Agent, session?: string, ids = false): number {
  const sessionId = session ?? iris.runs(agent.id, 1).at(-1)?.sessionId;
  if (sessionId === undefined) {
    if (!ids) console.log(`${agent.name} has not run yet.`);
    return 0;
  }
  const events = iris.events({ agentId: agent.id, sessionId });
  if (ids) {
    for (const event of events) console.log(JSON.stringify({ id: event.id, kind: event.kind, type: event.type,
      sessionId, at: event.at, seq: event.seq }));
    return 0;
  }
  // As wide as the terminal; through a pipe, wide enough to keep what matters.
  const width = process.stdout.columns ?? 160;
  console.log(logLines(sessionId, events, iris.runs(agent.id), width).join("\n"));
  return 0;
}

/**
 * What was said to the agent and by it from `since` on, across its conversations: each message
 * whole, oldest first. Steps, timers and news are left out: the plain log has them.
 */
export function said(iris: Iris, agent: Agent, since: string, sessionId?: string): number {
  const from = momentOf(since);
  const events = iris.events({ agentId: agent.id, sessionId, since: from.toISOString() });
  const lines = saidLines(agent.name, events);
  const nothing = `Nothing was said to ${agent.name} or by it since ${stamp(from.toISOString())}.`;
  console.log(lines.length === 0 ? nothing : lines.join("\n\n"));
  return 0;
}

/** Each message among `events` under a line that says when and who: the person, an agent, `name`. */
export function saidLines(name: string, events: readonly Event[]): string[] {
  return events.flatMap((event) => {
    const who = whoOf(name, event);
    return who === null ? [] : [`#${event.seq} ${stamp(event.at)} · ${who}\n${wordsOf(event.payload)}`];
  });
}

// Who is speaking in an event, or null for one in which nobody speaks.
function whoOf(name: string, event: Event): string | null {
  const via = (event.payload as { via?: unknown } | null)?.via;
  const on = typeof via === "string" ? `, on ${via}` : "";
  if (event.type === "notice") {
    return `Iris itself${on}`;
  }
  if (event.kind === "out") {
    return `${name}${event.type === "question" ? " asks" : ""}${on}`;
  }
  if (event.kind === "in" && event.type === "message") {
    return `the person${on}`;
  }
  if (event.kind === "in" && event.type === "agent") {
    const letter = event.payload as AgentLetter;
    return `${letter.from}, to ${name} (${letter.mode})`;
  }
  return null;
}

// What an event says. One that carries no text is shown as it is stored.
function wordsOf(payload: unknown): string {
  const text = (payload as { text?: unknown } | null)?.text;
  return typeof text === "string" ? text : JSON.stringify(payload);
}

// A moment as a person names it: so long ago, today, yesterday, or a date with or without a time.
function momentOf(since: string): Date {
  const typed = since.trim().toLowerCase();
  const ago = /^(\d+)\s*([mhd])$/.exec(typed);
  if (ago !== null) {
    return new Date(Date.now() - Number(ago[1]) * (UNIT[ago[2] ?? ""] ?? 0));
  }
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  if (typed === "today") {
    return midnight;
  }
  if (typed === "yesterday") {
    midnight.setDate(midnight.getDate() - 1);
    return midnight;
  }
  const dated = /^(\d{4})-(\d{2})-(\d{2})(?:[ t](\d{1,2}):(\d{2}))?$/.exec(typed);
  const [year, month, day, hour, minute] = (dated ?? []).slice(1).map((part) => Number(part ?? 0));
  const at = new Date(year ?? NaN, (month ?? NaN) - 1, day ?? NaN, hour ?? 0, minute ?? 0);
  // A date that does not exist, the 31st of a short month, rolls over instead of failing.
  if (dated === null || Number.isNaN(at.getTime()) || at.getDate() !== day) {
    const how = "90m, 2h, 3d, today, yesterday, or a date such as 2026-11-19 or 2026-11-19 14:00";
    throw new Error(`"${since}" is not a moment I can read. Give ${how}.`);
  }
  return at;
}

// A moment as a line shows it: "19 Nov 10:35", on the computer's clock.
function stamp(iso: string): string {
  const at = new Date(iso);
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${at.getDate()} ${MONTHS[at.getMonth()]} ${two(at.getHours())}:${two(at.getMinutes())}`;
}
