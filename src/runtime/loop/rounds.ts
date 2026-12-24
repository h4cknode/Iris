/**
 * What an agent cannot see by itself of the things that wake it again and again. One is that what its
 * person is answering came from a timer that repeats: what they agree on in the conversation does not reach
 * that timer. The other is that the same thing has woken it many times in a row and nobody was told
 * anything. The loop records either as a step, so that it reads the same later.
 */
import type { Event, Message, News, Round, RunInput, Timers, TimerSaid, Unheard } from "../types.ts";

/** The timer behind what the person was last told, when it comes round again. Said once for each time. */
export function comesRound(input: RunInput, timers?: Pick<Timers, "round">): Round | null {
  const wrote = input.events.find((event) => event.type === "message");
  if (wrote === undefined || timers === undefined) return null;
  const history = input.history();
  const said = history.findLast((event) =>
    event.seq < wrote.seq && event.kind === "out" && event.type !== "notice");
  const known = stepsOf(history, "comes_round") as Round[];
  if (said === undefined || known.some((step) => step.said === said.id)) return null;
  const runs = runsOf(history);
  const woken = history.filter((event) =>
    event.kind === "in" && event.type === "timer" && runs(event).some((run) => run === said.runId));
  const turns = (said.payload as Message | null)?.timers ?? woken.map((event) => event.payload as TimerSaid);
  const [found] = turns.flatMap(({ timer }) => {
    const round = timers.round(input.agent, timer);
    return round === null ? [] : [{ ...round, timer, said: said.id }];
  });
  return found ?? null;
}

// After how many wakes for nothing the agent is told of them, and how often from then on.
const TOLD_AT = [10, 30];
const TOLD_EVERY = 100;

/** How often in a row what woke this run did so and nobody was told anything, when that is worth saying. */
export function wentUnheard(input: RunInput): Unheard | null {
  const woke = input.events.at(-1);
  const by = woke && sourceOf(woke);
  if (!by || woke.monitorId || input.events.some((event) => sourceOf(event) === null)) return null;
  const history = input.history();
  const runsWith = (is: (event: Event) => boolean): Set<string | null> =>
    new Set(history.filter(is).map((event) => event.runId));
  const spoke = runsWith((event) => event.kind === "out" && event.type !== "notice");
  // One that failed did not choose to say nothing.
  const failed = runsWith((event) => event.kind === "step" && event.type === "failed");
  const silent = new Set<string>();
  const runs = runsOf(history);
  let since = woke.at;
  for (const past of history.toReversed()) {
    if (past.seq >= woke.seq || past.kind !== "in" || sourceOf(past) !== by) continue;
    const took = runs(past);
    const last = took.at(-1);
    if (took.some((run) => spoke.has(run))) break;
    if (last === undefined || failed.has(last) || last === input.run.id) continue;
    silent.add(last);
    since = past.at;
  }
  const times = silent.size;
  const due = TOLD_AT.includes(times) || (times > 0 && times % TOLD_EVERY === 0);
  const known = stepsOf(history, "went_unheard") as Unheard[];
  const told = known.some((step) => step.since === since && step.times === times);
  return due && !told ? { times, since, by: woke.type as Unheard["by"] } : null;
}

// The runs that took an event up, the last one last. The event names only that one, and work that gave way
// to the person is taken up by more: what each run says woke it is asked first.
function runsOf(history: readonly Event[]): (event: Event) => string[] {
  const took = new Map<string, string[]>();
  for (const { kind, type, runId, payload } of history) {
    if (kind !== "step" || type !== "woke" || runId === null) continue;
    for (const id of (payload as { events: string[] }).events) took.set(id, [...took.get(id) ?? [], runId]);
  }
  return ({ id, runId }) => took.get(id) ?? (runId === null ? [] : [runId]);
}

// What an event that nobody wrote comes from: a timer, or the program that brings the news.
function sourceOf(event: Event): string | null {
  if (event.type === "timer") return `timer ${(event.payload as TimerSaid).timer}`;
  return event.type === "news" ? `news ${(event.payload as News).from}` : null;
}

const stepsOf = (history: readonly Event[], type: string): unknown[] =>
  history.filter((event) => event.kind === "step" && event.type === type).map((event) => event.payload);
