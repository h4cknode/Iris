/**
 * The hearth: what keeps the agents awake. On each pass it fires the timers that are due, then
 * wakes every agent that has something to do. `iris up` is this, kept going until it is told to
 * stop. Like cycle.ts it receives what it needs as arguments and knows only their contracts.
 *
 * Nothing here needs a lock. A timer fired twice records one event, and an agent at work stays
 * with whoever holds it: two hearths, or a hearth and a terminal, do not trip over each other.
 */
import type { Agent, Failed, Log, Outside, Run, Timers, WakeResult, Waker } from "./types.ts";

/** How often the hearth looks for something to do, when nobody else writes to the log. */
export const PASS_EVERY_MS = 1_000;

// How often, between passes, it asks the log whether another process wrote to it.
const LOOK_EVERY_MS = 100;

/** How long an agent is left alone after a run of its failed, when the run named no moment itself. */
export const RETRY_AFTER_MS = 60_000;

// The reason given to runs in flight when the hearth goes down. The cycle then gives their work
// back to the inbox instead of settling it. It is the cycle's LEAVING, spelled here because this
// file imports only the contract.
const LEAVING = "leaving";

/**
 * What the hearth works with, and a place to say what happens, one line at a time. `outside` are
 * the channels that live outside Iris's code: they are heard, and handed what is for them, only
 * while a hearth is up. `quiet` names the conversation an agent left alone is to sum up.
 */
export type Hearth = {
  log: Log;
  timers: Timers;
  wake: Waker;
  tell?: (line: string) => void;
  outside?: Outside;
  quiet?: (agent: Agent, now: Date) => string | null;
};

/**
 * One pass: fire what is due, then start a wake for every agent with something to do that is not
 * in `busy` already. Agents work side by side. Returns the wakes it started; each takes its agent
 * out of `busy` when it ends.
 */
export function pass(
  hearth: Hearth,
  busy: Set<string>,
  signal: AbortSignal,
  now: Date = new Date(),
): Promise<void>[] {
  const { log, timers, tell } = hearth;
  for (const timer of timers.fire(now)) {
    tell?.(`${log.agent(timer.agentId)?.name ?? timer.agentId}: timer ${timer.id} went off: ${timer.text}`);
  }
  const started: Promise<void>[] = [];
  for (const agent of log.agents()) {
    if (busy.has(agent.id) || !(hasWork(log, agent, now) || leftAlone(hearth, agent, now))) {
      continue;
    }
    busy.add(agent.id);
    const wake = hearth.wake(agent.id, { signal }).then(
      (results) => results.forEach((result) => report(hearth, agent, result)),
      (error: unknown) => tell?.(`${agent.name}: could not be woken: ${messageOf(error)}`),
    );
    started.push(wake.finally(() => busy.delete(agent.id)));
  }
  return started;
}

/**
 * Keep passing until `signal` aborts. Runs in flight are then interrupted, not lost: their work
 * goes back to the inbox, and the next time the hearth is lit it is taken up again.
 *
 * Between passes it watches the log. Another process that writes there, an interface whose person
 * sent a line or asked for something, gets a pass at once and has nothing to tell the hearth.
 */
export async function keep(
  hearth: Hearth,
  options: { signal: AbortSignal; everyMs?: number },
): Promise<void> {
  const busy = new Set<string>();
  const flights = new Set<Promise<void>>();
  const leaving = new AbortController();
  const everyMs = options.everyMs ?? PASS_EVERY_MS;
  const said = (what: string) => (error: unknown) => hearth.tell?.(`${what}: ${messageOf(error)}`);
  const heard = hearth.outside?.listen(options.signal, hearth.tell);
  const listening = heard?.catch(said("a channel stopped listening"));
  while (!options.signal.aborted) {
    // Asked before the pass, so that what is written while it runs brings the next one.
    hearth.log.changed();
    for (const flight of pass(hearth, busy, leaving.signal)) {
      flights.add(flight);
      void flight.finally(() => flights.delete(flight));
    }
    // What an agent said for a channel outside is handed over, without holding the pass.
    void hearth.outside?.deliver(hearth.tell).catch(said("a delivery failed"));
    // And a channel that can show it is told that an agent is at work on what was written there.
    hearth.outside?.working();
    const due = Date.now() + everyMs;
    do {
      await sleep(Math.min(LOOK_EVERY_MS, everyMs), options.signal);
    } while (Date.now() < due && !options.signal.aborted && !hearth.log.changed());
  }
  leaving.abort(LEAVING);
  await Promise.allSettled([...flights, listening]);
}

// True when waking the agent now would do something: an event waits, or a run of its died.
function hasWork(log: Log, agent: Agent, now: Date): boolean {
  const last = log.runs(agent.id, 1).at(-1);
  if (last !== undefined && last.endedAt === null) {
    // Open: either someone is at work on it, or its process died and it wants closing.
    return Date.parse(last.leaseUntil) <= now.getTime();
  }
  const next = log.nextInput(agent.id);
  if (next === null) return false;
  const failed = last !== undefined && last.outcome === "error" && !last.againAsked;
  // A fresh assignment or report can proceed after another job exhausted its retries.
  const freshMail = next.type === "agent" && next.attempts === 0;
  if (failed && !freshMail && now.getTime() < restsUntil(log, last)) {
    // Tried a moment ago and failed: whatever was wrong is given time to pass, unless a person
    // is asking for this agent now.
    return false;
  }
  return true;
}

// True when nothing waits, and a long conversation was left: it is summed up before it goes cold.
function leftAlone({ log, quiet }: Hearth, agent: Agent, now: Date): boolean {
  return (quiet?.(agent, now) ?? null) !== null && log.nextInput(agent.id) === null;
}

// Until when an agent whose last run failed is left alone. A trouble that passes by itself has its
// moment named in the log. A person who wrote since that run began, wherever they wrote from, is
// asking now, and is not left to wait for it.
function restsUntil(log: Log, last: Run): number {
  const soon = Date.parse(last.endedAt ?? "") + RETRY_AFTER_MS;
  const [step] = log.events({ agentId: last.agentId, runId: last.id, kind: "step", type: "failed", last: 1 });
  const again = (step?.payload as Failed | undefined)?.again;
  if (again === undefined) return soon;
  const written = { agentId: last.agentId, kind: "in", type: "message", state: "pending", last: 1 } as const;
  const [wrote] = log.events(written);
  return wrote !== undefined && wrote.at > last.startedAt ? soon : Date.parse(again);
}

function report(hearth: Hearth, agent: Agent, result: WakeResult): void {
  if (result.status !== "ran") {
    return;
  }
  const { outcome, error } = result.run;
  hearth.tell?.(`${agent.name}: ${outcome ?? "ran"}${error === null ? "" : `: ${error}`}`);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Wait, unless the signal aborts first.
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
