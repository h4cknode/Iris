/**
 * What reached the agents that nobody wrote in a chat and no timer set off: what a program says
 * happened, and the letters between agents. A device sees how much came from each source on a day, and
 * what the agent did of it. It is read from the log, and knows no source by name.
 */
import type { Iris } from "../../src/runtime/iris.ts";
import type { Event, Message, ModelReply, Run, TurnState } from "../../src/runtime/types.ts";
import { messagesOf, textOf } from "./messages.ts";
import type { Arrival, Arrivals, ArrivalWhole, Source } from "./protocol.ts";
import { tellingOf, wholeOf } from "./telling.ts";
import type { Telling } from "./telling.ts";

// The types of an incoming event that are shown nowhere else on the device.
const TYPES = ["news", "agent"] as const;
// How many a page shows, and how much of the words of each.
const PAGE = 50;
const LINE = 240;

type Wanted = { agent: string; from: string; letters: boolean; start: string; end: string };

/** The sources something came from, on each of the days that begin at `days`. The last is their end. */
export function sourcesOn(iris: Iris, days: readonly string[]): Source[][] {
  const starts = days.map((day) => Date.parse(day));
  const found = days.slice(1).map(() => new Map<string, Source>());
  for (const event of arrived(iris, days[0]!)) {
    const day = found[starts.findLastIndex((start) => start <= Date.parse(event.at))];
    if (!day) continue;
    const letters = event.type === "agent";
    const from = fromOf(event);
    const key = [event.agentId, event.type, from].join("/");
    const first = { agent: event.agentId, from, letters, name: nameOf(from, letters), count: 0, failed: 0 };
    const source = day.get(key) ?? { ...first, last: event.at };
    const failed = source.failed + (event.state === "failed" ? 1 : 0);
    day.set(key, { ...source, count: source.count + 1, failed, last: event.at });
  }
  return found.map((day) => [...day.values()].sort((one, other) => other.last.localeCompare(one.last)));
}

/** When something that arrived since `first` was given up on, and by whom. */
export function failedSince(iris: Iris, first: string): { agent: string; at: string }[] {
  return arrived(iris, first, "failed").map(({ agentId: agent, at }) => ({ agent, at }));
}

/** What came from one source between two moments, the newest first, and how each went. */
export function arrivalsOf(iris: Iris, { agent, from, letters, start, end }: Wanted): Arrivals {
  const type = letters ? "agent" : "news";
  const [first, last] = [start, end].map((at) => new Date(at).toISOString()) as [string, string];
  const all = iris.events({ agentId: agent, kind: "in", type, since: first })
    .filter((event) => event.at < last && fromOf(event) === from).reverse();
  const tellings = tellingOf(all.map(textOf));
  const arrivals = all.slice(0, PAGE).map((event, n) => arrivalOf(iris, event, tellings[n]!));
  return { arrivals, more: all.length > PAGE };
}

/** One of them, whole, with all the agent said of it and the tools it used. `at` is when it came. */
export function arrivalWhole(iris: Iris, agent: string, id: string, at: string): ArrivalWhole {
  const since = new Date(at).toISOString();
  // It is among the first since then: only others of the same moment can stand before it.
  const event = TYPES.flatMap((type) => iris.events({ agentId: agent, kind: "in", type, since, limit: 50 }))
    .find((each) => each.id === id);
  if (!event) throw new Error("This is not in the log any more.");
  const { run, state, error, note } = wentOf(iris, event);
  const events = run ? iris.events({ agentId: agent, runId: run.id }) : [];
  const said = events.filter(({ kind }) => kind === "out").map(textOf).filter((text) => text.trim() !== "");
  // The chat reads the same steps: a tool has the same name and the same line in both.
  const steps = messagesOf(events, { byPerson: () => true, busy: new Set(), waiting: new Set(), flight: null });
  const used = steps.flatMap(({ parts }) => parts.flatMap((part) => part.kind === "tool" ? [part] : []));
  return { at: event.at, state, error, said, note, came: wholeOf(textOf(event)), used };
}

function arrived(iris: Iris, since: string, state?: Event["state"]): Event[] {
  const asked = { kind: "in", since: new Date(since).toISOString(), state: state ?? undefined } as const;
  return iris.agents().flatMap(({ id: agentId }) =>
    TYPES.flatMap((type) => iris.events({ ...asked, agentId, type })));
}

type Went = { run: Run | null; state: TurnState; error?: string; said?: string; note?: string };
// How it went in the run that took it up: what the agent told its person, and what it wrote to nobody
// when it was done, which is where it says why it kept quiet.
function wentOf(iris: Iris, event: Event): Went {
  const run = event.runId === null ? null : iris.run(event.runId);
  const over = run?.outcome === "stopped" ? "stopped" : "done";
  const states = { pending: "waiting", claimed: "running", failed: "failed", done: over } as const;
  const state: TurnState = states[event.state ?? "done"];
  if (run === null) return { run, state };
  const of = { agentId: event.agentId, runId: run.id, last: 1 };
  const [told] = iris.events({ ...of, kind: "out" });
  const [reply] = iris.events({ ...of, kind: "step", type: "model" });
  const said = ((told?.payload as Message | undefined)?.text ?? "").trim();
  const { stop, text = "" } = (reply?.payload ?? {}) as Partial<ModelReply>;
  const note = stop === "tools" || text.trim() === said ? "" : text.trim();
  const error = state === "failed" || state === "waiting" ? run.error : null;
  return { run, state, error: error || undefined, said: said || undefined, note: note || undefined };
}

// What came and how it went, short enough for a row.
function arrivalOf(iris: Iris, event: Event, { words, facts }: Telling): Arrival {
  const { state, error, said, note } = wentOf(iris, event);
  const line = (text?: string): string | undefined => text && short(text);
  return {
    id: event.id, at: event.at, text: short(words), facts, state,
    error: line(error), said: line(said), note: line(note),
  };
}

const fromOf = ({ payload }: Event): string => String((payload as { from?: unknown } | null)?.from ?? "");
const short = (words: string): string => words.replace(/\s+/g, " ").trim().slice(0, LINE);

// A program's name in words. One an agent made begins with `my_`, which says nothing to a person.
function nameOf(from: string, letters: boolean): string {
  if (letters) return `Letters from ${from}`;
  const words = from.replace(/^my_/, "").replace(/[_-]+/g, " ").trim();
  return words === "" ? "A program" : words[0]!.toUpperCase() + words.slice(1);
}
