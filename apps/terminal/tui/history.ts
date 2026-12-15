/**
 * What the log says about an agent's conversations: the earlier ones that /resume offers, and one
 * of them event by event, the way `iris log` prints it. Pure.
 */
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent, Event, ModelReply, Run, Summary, Timer, ToolResult } from "../../../src/runtime/types.ts";
import type { Choice } from "./keys.ts";
import { clip, counted } from "./status.ts";
import { terminalText } from "./tool_activity.ts";
import { textOf } from "./transcript.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** An earlier conversation: its thread, when it began and the first line in it. */
export type Conversation = { sessionId: string; at: string; first: string };

/**
 * The conversations that incoming events belong to, newest first, leaving out `current`.
 * `inputs` are an agent's incoming events in log order.
 */
export function conversations(inputs: readonly Event[], current?: string): Conversation[] {
  const found = new Map<string, Conversation>();
  for (const event of inputs) {
    const sessionId = event.sessionId;
    if (sessionId === null || sessionId === current || found.has(sessionId)) {
      continue;
    }
    found.set(sessionId, { sessionId, at: event.at, first: clip(textOf(event.payload), 200) });
  }
  return [...found.values()].reverse();
}

/** Timers can be the first thing saved in a conversation, before it has any events. */
export function sessionChoice(iris: Iris, agent: Agent, open: (id: string) => void, current?: string): Choice {
  const sessions = conversations(iris.events({ agentId: agent.id, kind: "in" }), current);
  const known = new Set(sessions.map(s => s.sessionId));
  for (const t of iris.timers.waiting(agent)) {
    if (t.sessionId && t.sessionId !== current && !known.has(t.sessionId)) {
      sessions.push({ sessionId: t.sessionId, first: t.text, at: t.createdAt });
      known.add(t.sessionId);
    }
  }
  const pending = new Map(iris.asked(agent.id).map(q => [q.sessionId, textOf(q.payload)]));
  sessions.sort((a, b) => Number(pending.has(b.sessionId)) - Number(pending.has(a.sessionId)) ||
    b.at.localeCompare(a.at));
  const options = sessions.map(s => {
    const question = pending.get(s.sessionId);
    const detail = question === undefined ? s.first : `? ${s.first} · ${question}`;
    return { label: dated(s.at), detail: terminalText(detail).replace(/\s+/g, " ") };
  });
  return {
    title: "Reopen a conversation", searchable: true, options,
    pick(index) {
      const target = sessions[index];
      if (target) open(target.sessionId);
    },
  };
}

export function timerDestination(iris: Iris, timer: Timer): { sessionId: string | null; label: string } {
  const sessionId = timer.sessionId ?? iris.general(timer.agentId);
  const first = sessionId && iris.events({ agentId: timer.agentId, sessionId, kind: "in", limit: 1 })[0];
  const title = first && textOf(first.payload);
  let label = "Agent general";
  if (timer.sessionId) label = title || timer.text;
  else if (title) label += " · " + title;
  return { sessionId, label: terminalText(label).replace(/\s+/g, " ").trim() };
}

/** A moment as a list shows it: "15 Nov 22:12", in the computer's time zone. */
export function dated(iso: string): string {
  const at = new Date(iso);
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  return `${at.getDate()} ${MONTHS[at.getMonth()]} ${time}`;
}

/**
 * One conversation event by event, then how each of its runs ended: one line each, at most
 * `width` characters. `runs` may hold the agent's other runs too; only this thread's are listed.
 */
export function logLines(
  sessionId: string,
  events: readonly Event[],
  runs: readonly Run[],
  width: number,
): string[] {
  const lines = events.map((event) => {
    const tries = event.attempts > 1 ? ` ×${event.attempts}` : "";
    const state = event.state === null ? "" : ` ${event.state}${tries}`;
    const head = `#${event.seq} ${clock(event.at)} ${event.kind} ${event.type}${state} · `;
    return head + clip(detail(event), Math.max(10, width - head.length));
  });
  for (const run of runs.filter((each) => each.sessionId === sessionId)) {
    const failure = run.error === null ? "" : `: ${run.error}`;
    lines.push(clip(`run ${clock(run.startedAt)} ${run.outcome ?? "still open"}${failure}`, width));
  }
  return lines;
}

// What matters about one event, on one line.
function detail(event: Event): string {
  if (event.kind === "step" && event.type === "model") {
    const reply = event.payload as ModelReply;
    const { input, output, cacheRead, cacheWrite } = reply.usage;
    const calls = reply.calls.map((call) => call.name).join(", ");
    const tokens = `in ${input}, out ${output}, cache read ${cacheRead}, cache write ${cacheWrite}`;
    return `${reply.model} ${reply.stop}${calls === "" ? "" : ` → ${calls}`} · ${tokens}`;
  }
  if (event.kind === "step" && event.type === "tool_result") {
    const result = event.payload as ToolResult;
    return `${result.isError ? "failed" : "ok"} ${result.output}`;
  }
  if (event.kind === "step" && event.type === "summary") {
    const summary = event.payload as Summary;
    return `at ${counted(summary.tokens)} tokens · ${summary.text}`;
  }
  return textOf(event.payload);
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB");
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
