/**
 * The calendar of a device: what the timers of every agent did and will do, as Iris tells it, cut to
 * what a device shows.
 */
import { titleOf } from "../../src/runtime/iris.ts";
import type { Iris } from "../../src/runtime/iris.ts";
import type { Agent, Timer, TimerTurn, TurnState } from "../../src/runtime/types.ts";
import { failedSince, sourcesOn } from "./arrivals.ts";
import type { Activity, Config, Standout, TimerList, Titled, Turn } from "./protocol.ts";

// Three months, the one on the screen and those beside it, and the end of the last day.
const MOST_DAYS = 94;
// How many turns of a timer its page shows, and how much of a text a line of it needs.
const HISTORY = 30;
const LINE = 240;

/** What there is on each of the days that begin at `days`. */
export function agendaOf(iris: Iris, days: string[]): Config["agenda"]["got"] {
  const agenda = iris.timers.agenda(momentsOf(days));
  const arrived = sourcesOn(iris, days);
  return { days: agenda.map((turns, n) => ({
    start: days[n]!, turns: turns.map(shortened), arrived: arrived[n]!,
  })) };
}

const AHEAD: readonly TurnState[] = ["next", "waiting", "running"];
/**
 * The days that stand out, for each agent: where something failed, and where something is still to come
 * that is not there every day. Marked for all that went well, every day that passed would look alike.
 */
export function standouts(iris: Iris, days: string[]): Config["month"]["got"] {
  const moments = momentsOf(days);
  const lost = failedSince(iris, days[0]!);
  return { days: iris.timers.agenda(moments).flatMap((turns, n) => {
    const found = new Map<string, Standout>();
    const [start, end] = [moments[n]!.toISOString(), moments[n + 1]!.toISOString()];
    for (const { agent, at } of lost) {
      if (at >= start && at < end) found.set(agent, { start: days[n]!, agent, failed: true });
    }
    for (const { agentId: agent, state, rhythm } of turns) {
      const failed = state === "failed";
      const apart = (rhythm === "once" || rhythm === "some") && AHEAD.includes(state);
      if (!failed && !apart) continue;
      found.set(agent, { start: days[n]!, agent, failed: failed || found.get(agent)?.failed === true });
    }
    return [...found.values()];
  }) };
}

/** One timer, also after it fired for the last time: what it did is in the log. */
export function activityOf(iris: Iris, agent: Agent, id: string): Activity {
  const timer = iris.timers.status(agent, id);
  const turns = iris.timers.history(agent, id, HISTORY + 1);
  const told = timer ?? turns[0];
  if (!told) throw new Error("This activity is gone.");
  return {
    title: titleOf(told), text: told.text, timer: timer && titled(timer),
    history: turns.slice(0, HISTORY).map(shortened), more: turns.length > HISTORY, ...clockHere(),
  };
}

/** A timer with its title, also when nobody gave it one. */
export const titled = (timer: Timer): Titled => ({ ...timer, title: titleOf(timer) });

/** The clock the schedules follow: this computer's. */
export function clockHere(): Pick<TimerList, "zone" | "offset"> {
  const { timeZone: zone } = Intl.DateTimeFormat().resolvedOptions();
  return { zone, offset: -new Date().getTimezoneOffset() };
}

function momentsOf(days: string[]): Date[] {
  const moments = days.map((day) => new Date(day));
  const wrong = moments.some((day, n) => !(day.getTime() > (moments[n - 1]?.getTime() ?? -Infinity)));
  if (wrong || days.length < 2 || days.length > MOST_DAYS) {
    throw new Error("The days of a calendar are moments in order.");
  }
  return moments;
}

function shortened({ text: _, ...turn }: TimerTurn): Turn {
  const short = (words?: string): string | undefined => words?.replace(/\s+/g, " ").trim().slice(0, LINE);
  return { ...turn, error: short(turn.error), said: short(turn.said) };
}
