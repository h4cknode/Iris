/**
 * What the timers did and will do, for a person to look at: the turns to come are worked out from
 * each timer's schedule, and how the past ones went is read from the log. It changes nothing.
 */
import type {
  Agent, Event, Log, Message, Recurrence, Skipped, Timer, TimerSaid, TimerTurn,
} from "../types.ts";
import { rhythmIn, rhythmOf, titleOf } from "./title.ts";
import { againWords, nextOf } from "./when.ts";

// More turns of a timer than this that went alike on one day are said once: one that fires every ten
// minutes would hide all the others.
const MANY = 3;
const SKIPPED = "timer_skipped";

/** What every turn says of its timer. */
type About = Pick<TimerTurn, "agentId" | "timer" | "text" | "title" | "rhythm">;
/** The timers there are, by their id. */
type Known = ReadonlyMap<string, Timer>;

/** The turns of every agent's timers on each of the days that begin at `days`. The last is their end. */
export function agendaOf(log: Log, days: readonly Date[], now: Date): TimerTurn[][] {
  const starts = days.map((day) => day.getTime());
  const [first, end] = [days[0]!, days.at(-1)!];
  const found = days.slice(1).map(() => new Map<string, TimerTurn[]>());
  const add = (turn: TimerTurn): void => {
    const at = Date.parse(turn.at);
    const day = starts.findLastIndex((start) => start <= at);
    const kept = found[day];
    if (!kept) return;
    const key = [turn.timer, turn.state, turn.skipped].join("/");
    const alike = kept.get(key);
    if (!alike) kept.set(key, [turn]);
    else if (alike.length <= MANY) alike.push(turn);
    // Past that only how many there were, and the last of them, are of use.
    else alike[MANY] = { ...turn, times: alike[MANY]!.times + 1 };
  };
  const timers = log.timers();
  const known: Known = new Map(timers.map((timer) => [timer.id, timer]));
  for (const agent of log.agents()) {
    // A turn is recorded when it is due or later, so what was recorded before the first day is not of it.
    const asked = { agentId: agent.id, since: first.toISOString() };
    for (const event of log.events({ ...asked, kind: "in", type: "timer" })) add(turnOf(log, known, event));
    for (const event of log.events({ ...asked, kind: "out", type: "message" })) {
      told(known, event).forEach(add);
    }
    for (const event of log.events({ ...asked, kind: "step", type: SKIPPED })) {
      const gap = event.payload as Skipped;
      const turn = skippedTurn(known, agent.id, gap);
      for (const at of turnsIn(gap, first, end)) add({ ...turn, at });
    }
  }
  for (const timer of timers) {
    if (timer.id.startsWith("job:")) continue;
    for (const turn of ahead(timer, first, end, now)) add(turn);
  }
  return found.map((kept) => [...kept.values()].flatMap(together)
    .sort((one, other) => one.at.localeCompare(other.at)));
}

/** The last `most` turns of one timer that came already, the newest first. */
export function historyOf(log: Log, agent: Agent, id: string, most: number, now: Date): TimerTurn[] {
  const of = (event: Event): boolean => (event.payload as { timer?: string }).timer === id;
  const asked = { agentId: agent.id, words: [id] };
  const timer = log.timer(id);
  const known: Known = new Map(timer?.agentId === agent.id ? [[id, timer]] : []);
  const woken = log.events({ ...asked, kind: "in", type: "timer" }).filter(of).slice(-most);
  const turns = woken.map((event): TimerTurn => {
    const ran = event.runId === null ? null : { agentId: agent.id, runId: event.runId };
    const last = ran && log.events({ ...ran, kind: "out", last: 1 })[0];
    return { ...turnOf(log, known, event), said: (last?.payload as Message | undefined)?.text };
  });
  for (const event of log.events({ ...asked, kind: "out", type: "message" })) {
    const mine = told(known, event).filter(({ timer }) => timer === id);
    turns.push(...mine.map((turn) => ({ ...turn, said: turn.text })));
  }
  const gaps = log.events({ ...asked, kind: "step", type: SKIPPED }).filter(of)
    .map((event) => event.payload as Skipped);
  for (const held of known.values()) gaps.push(...heldNow(held, now));
  for (const gap of gaps) {
    const all = [...turnsIn(gap, new Date(gap.from), new Date(Date.parse(gap.to) + 1))];
    if (all.length === 0) continue;
    const to = all.length === 1 ? undefined : all.at(-1);
    turns.push({ ...skippedTurn(known, agent.id, gap), at: all[0]!, to, times: all.length });
  }
  return turns.sort((one, other) => other.at.localeCompare(one.at)).slice(0, most);
}

/** How a timer that comes round again is called, and when it does. A monitor keeps what was agreed. */
export function roundOf(log: Log, agent: Agent, id: string): { title: string; again: string } | null {
  const timer = log.timer(id);
  if (timer?.agentId !== agent.id || !timer.again || timer.monitor) return null;
  return { title: titleOf(timer), again: againWords(timer.again) };
}

// The turns of a timer still to come, and those it lets pass while its person holds it.
function* ahead(timer: Timer, first: Date, end: Date, now: Date): Generator<TimerTurn> {
  const { again, pausedAt, monitor } = timer;
  // Its deadline passed: it is about to be closed.
  if (monitor && monitor.until <= now.toISOString()) return;
  for (const gap of heldNow(timer, now)) {
    for (const at of turnsIn(gap, first, end)) {
      yield { ...aboutOf(timer), at, times: 1, state: "skipped", skipped: "paused" };
    }
  }
  const due = new Date(timer.dueAt);
  const late = due <= now;
  const turn = { ...aboutOf(timer), times: 1 };
  // Due, and not fired yet: the hearth is about to. It fires once, however many turns it missed.
  if (late && !pausedAt) yield { ...turn, at: timer.dueAt, state: "waiting" };
  if (late && !again) return;
  const from = late ? nextOf(again!, due, now).toISOString() : timer.dueAt;
  const to = monitor && monitor.until < end.toISOString() ? monitor.until : end.toISOString();
  for (const at of turnsIn({ from, to, again }, first, end)) {
    // The end of a monitor is when it closes, not a turn of it.
    if (at !== monitor?.until) yield { ...turn, at, state: pausedAt ? "paused" : "next" };
  }
}

// What a timer its person holds has let pass so far. It is recorded once the timer goes on.
function heldNow({ id, text, title, dueAt, again, pausedAt }: Timer, now: Date): Skipped[] {
  const to = now.toISOString();
  return pausedAt && dueAt <= to ? [{ timer: id, text, title, from: dueAt, to, again, why: "paused" }] : [];
}

// The moments of a schedule from `from` to `to`, both of them in, that fall in a period.
function* turnsIn(
  { from, to, again }: { from: string; to: string; again: Recurrence | null }, first: Date, end: Date,
): Generator<string> {
  let at = new Date(from);
  if (at < first && again) at = nextOf(again, at, new Date(first.getTime() - 1));
  const last = new Date(to);
  while (at >= first && at < end && at <= last) {
    yield at.toISOString();
    if (!again) return;
    at = nextOf(again, at, at);
  }
}

const aboutOf = ({ agentId, id, text, title, again }: Timer): About =>
  ({ agentId, timer: id, text, title: titleOf({ title, text }), rhythm: rhythmOf(again) });
// A turn that passed is called as its timer is now, while there is one: it may have been renamed since.
const called = (known: Known, told: About): About => {
  const timer = known.get(told.timer);
  return timer ? { ...aboutOf(timer), text: told.text } : told;
};

function skippedTurn(known: Known, agentId: string, gap: Skipped): Omit<TimerTurn, "at"> {
  const { timer, text, again, why } = gap;
  const about = called(known, { agentId, timer, text, title: titleOf(gap), rhythm: rhythmOf(again) });
  return { ...about, times: 1, state: "skipped", skipped: why };
}

// One turn that came, from what was recorded of it.
function went(known: Known, agentId: string, turn: TimerSaid): Omit<TimerTurn, "state"> {
  const { timer, text, due, again } = turn;
  const about = called(known, { agentId, timer, text, title: titleOf(turn), rhythm: rhythmIn(again) });
  return { ...about, at: due, times: 1 };
}

// The turns of the timers that told the person their words in this message, and woke nobody.
function told(known: Known, { agentId, payload }: Event): TimerTurn[] {
  const { timers = [] } = (payload ?? {}) as Message;
  return timers.map((turn) => ({ ...went(known, agentId, turn), state: "done" }));
}

// How a turn that woke its agent went, from its event and the run that took it up.
function turnOf(log: Log, known: Known, event: Event): TimerTurn {
  const run = event.runId === null ? null : log.run(event.runId);
  const turn = went(known, event.agentId, event.payload as TimerSaid);
  const error = run?.error ?? undefined;
  if (event.state === "failed") return { ...turn, state: "failed", error };
  if (event.state === "pending") return { ...turn, state: "waiting", error };
  if (event.state === "claimed") return { ...turn, state: "running" };
  // Settled with no run: its monitor ended while it waited.
  if (run === null) return { ...turn, state: "skipped" };
  return { ...turn, state: run.outcome === "stopped" ? "stopped" : "done" };
}

// Turns that went alike on a day: each by itself while they are few.
function together(turns: TimerTurn[]): TimerTurn[] {
  if (turns.length <= MANY) return turns;
  const last = turns.at(-1)!;
  return [{ ...last, at: turns[0]!.at, to: last.at, times: MANY + last.times }];
}
