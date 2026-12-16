/**
 * What the log says about an agent's conversations: the earlier ones that /resume offers, and one
 * of them event by event, the way `iris log` prints it. Pure.
 */
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent, Event, ModelReply, Run, Summary, Timer, ToolResult } from "../../../src/runtime/types.ts";
import type { Choice, Option } from "./keys.ts";
import { PIN } from "./palette.ts";
import { pinsOf, setTitle, titleOf, titlesOf, togglePin } from "./session_names.ts";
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
  // Pinned first, the newest pin at the top; then those that wait for an answer; then the newest.
  const order = (): Set<string> => {
    const pins = pinsOf(iris, agent.id);
    const rank = (id: string): number => (pins.includes(id) ? pins.indexOf(id) : Infinity);
    const asked = (id: string): number => Number(pending.has(id));
    sessions.sort((a, b) => rank(a.sessionId) - rank(b.sessionId) ||
      asked(b.sessionId) - asked(a.sessionId) || b.at.localeCompare(a.at));
    return new Set(pins);
  };
  const optionsOf = (): Option[] => {
    const pinned = order();
    const titles = titlesOf(iris, agent.id);
    return sessions.map((s) => sessionOption(s, {
      pinned: pinned.has(s.sessionId), title: titles[s.sessionId], question: pending.get(s.sessionId),
    }));
  };
  return {
    title: "Reopen a conversation", searchable: true, options: optionsOf(),
    note: sessions.length ? "tab pin or unpin · ctrl-r rename" : undefined,
    pick(index) {
      const target = sessions[index];
      if (target) open(target.sessionId);
    },
    tab(index) {
      const target = sessions[index];
      if (target) quietly(() => togglePin(iris, agent.id, target.sessionId));
      const options = optionsOf();
      return { options, at: target ? sessions.indexOf(target) : 0 };
    },
    rename: {
      start: (index) => titleOf(iris, agent.id, sessions[index]?.sessionId ?? "") ?? "",
      save(index, text) {
        const target = sessions[index];
        if (target) quietly(() => setTitle(iris, agent.id, target.sessionId, text));
        return { options: optionsOf(), at: index };
      },
    },
  };
}

// A conversation deleted from elsewhere while the list is open takes no mark. The list is read
// again either way, and shows what holds.
function quietly(mark: () => void): void {
  try {
    mark();
  } catch {
    // Nothing to say in a list: the row stays as it was.
  }
}

/** What the list knows of a conversation: its pin, its title, what it asks. */
export type Named = { pinned: boolean; title?: string; question?: string };

/**
 * The row of a conversation in the list: when it began, with the pin before it, then its title or
 * its first line, and what it waits to have answered. A renamed one is still found by its first
 * line, and a pinned one by the word.
 */
export function sessionOption(session: Conversation, named: Named): Option {
  const shown = named.title ?? session.first;
  const detail = named.question === undefined ? shown : `? ${shown} · ${named.question}`;
  const terms = [named.pinned ? "pinned" : "", named.title === undefined ? "" : session.first];
  return {
    label: `${named.pinned ? PIN : " "} ${dated(session.at)}`,
    detail: terminalText(detail).replace(/\s+/g, " "),
    terms: terms.join(" ").trim(),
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
