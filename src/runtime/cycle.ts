/**
 * The cycle: wake → run → sleep. It receives the blocks as arguments and knows only their contracts.
 *
 * Every decision two processes could race on (is the agent free, which events, start the run) is
 * made inside one log transaction. The rest is in the log too, so a killed process loses nothing:
 * the next wake finds the run's lease expired, closes it and gives its events back to the inbox.
 */
import { createHash } from "node:crypto";
import type { Agent, Batch, Emitted, Event, Inbox, Log, Loop, ModelReply, Notices } from "./types.ts";
import type { Passing, Run, RunOutcome, Summary, Trouble, WakeResult } from "./types.ts";

/** How long a run holds its agent without a renewal. A live run renews it three times per lease. */
export const DEFAULT_LEASE_MS = 30_000;

// Why something was set aside that no run lived to say it failed, as a person reads it.
const CUT_OFF = "Iris was cut off in the middle of it each time.";

// How often a run turns to the log, where one process leaves word for another.
const LOOK_EVERY_MS = 120;

/**
 * The blocks one wake works with. `quiet` names the conversation an agent with nothing to do is to
 * sum up, when it was left alone with a long one. `notices` tell the person when no agent can.
 */
export type Blocks = {
  log: Log; inbox: Inbox; loop: Loop;
  quiet?: (agent: Agent, now: Date) => string | null;
  notices?: Notices;
};

/**
 * The lease length of the run, and a signal to end it early. Aborted by a person, the run ends as
 * "stopped" and what woke it is not tried again. Aborted with the reason LEAVING, by a process that
 * is shutting down, it ends as "interrupted" and what woke it goes back to the inbox.
 */
export type WakeOptions = { leaseMs?: number; signal?: AbortSignal };

/** The reason a process gives when it aborts its runs because it is shutting down. */
export const LEAVING = "leaving";

type Started = { status: "started"; run: Run; batch: Batch; events: Event[] };
// How a run ended that did not end by itself. One that `gave` way to the person goes on later.
type Broken = "failed" | "stopped" | "left" | "gave";

/** Wake the agent for at most one run. A failing loop ends the run as "error"; it is not rethrown. */
export async function wake(
  agentId: string,
  blocks: Blocks,
  options: WakeOptions = {},
): Promise<WakeResult> {
  const { log } = blocks;
  const agent = log.agent(agentId);
  if (agent === null) {
    throw new Error(`unknown agent: ${agentId}`);
  }
  // A stop given before the wake has no run to stop. Starting one would settle its events unworked.
  options.signal?.throwIfAborted();
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const start = log.tx(() => begin(agent, blocks, leaseMs));
  if (start.status !== "started") {
    return start;
  }
  const { failure, asked, gave } = await work(agent, start, blocks, options.signal, leaseMs);
  const aborted = options.signal?.aborted === true;
  const left = aborted && options.signal?.reason === LEAVING;
  let how: Broken = "failed";
  if (left) how = "left";
  else if (asked || aborted) how = "stopped";
  else if (gave) how = "gave";
  log.tx(() => finish(blocks, start.run, start.events, failure, how));
  return { status: "ran", run: log.run(start.run.id) ?? start.run };
}

/**
 * Wake the agent until it sleeps again: nothing is pending, another run holds it, or a run failed
 * or was stopped. A failed run is not tried again at once: its events wait for the next wake, so
 * one bad moment cannot spend all of their attempts.
 */
export async function drain(
  agentId: string,
  blocks: Blocks,
  options: WakeOptions = {},
): Promise<WakeResult[]> {
  const results: WakeResult[] = [];
  for (;;) {
    const result = await wake(agentId, blocks, options);
    results.push(result);
    // A stop that arrived just as a run finished still means stop.
    if (result.status !== "ran" || options.signal?.aborted === true) {
      return results;
    }
    // Failed, stopped or interrupted: nothing more is tried at once.
    const outcome = result.run.outcome;
    if (outcome === "error" || outcome === "stopped" || outcome === "interrupted") {
      return results;
    }
  }
}

// Runs inside one transaction: take over a dead run, pick a batch, start a run and claim the batch.
function begin(agent: Agent, blocks: Blocks, leaseMs: number): WakeResult | Started {
  const { log, inbox } = blocks;
  const open = log.openRun(agent.id);
  if (open !== null && Date.parse(open.leaseUntil) > Date.now()) {
    return { status: "busy" };
  }
  if (open !== null) {
    // Its process died or stalled past the lease: close the run and give back what it had claimed.
    log.endRun(open.id, "interrupted");
    const claimed = log.events({ agentId: agent.id, runId: open.id, kind: "in", state: "claimed" });
    inbox.release(claimed);
    // What cuts its process off every time is set aside in the end, and nobody else would say so.
    blocks.notices?.failed(open, claimed, { error: CUT_OFF });
  }
  const batch = inbox.next(agent.id) ?? leftAlone(agent, blocks);
  if (batch === null) {
    return { status: "idle" };
  }
  const run = log.startRun({ agentId: agent.id, sessionId: batch.sessionId, leaseMs });
  inbox.claim(batch, run);
  // Read again after the claim, so the loop sees the current state and attempt count.
  const events = log.events({ agentId: agent.id, runId: run.id, kind: "in", state: "claimed" });
  // The run says what woke it. An event joins the conversation where a run first took it up,
  // and that is not always where it arrived: one can come in while an earlier run is at work.
  const woke = { events: events.map((event) => event.id) };
  const where = { agentId: agent.id, sessionId: run.sessionId, runId: run.id };
  log.append({ ...where, kind: "step", type: "woke", payload: woke });
  return { status: "started", run, batch, events };
}

// Nothing waits, but the agent was left alone with a long conversation: a run with nothing to answer.
function leftAlone(agent: Agent, blocks: Blocks): Batch | null {
  const sessionId = blocks.quiet?.(agent, new Date()) ?? null;
  return sessionId === null ? null : { sessionId, newSession: false, events: [] };
}

// Runs the loop while a heartbeat keeps the lease alive. Returns why it failed, or null, and
// whether the run was asked to stop through the log, or gave way to the person.
async function work(
  agent: Agent,
  start: Started,
  blocks: Blocks,
  signal: AbortSignal | undefined,
  leaseMs: number,
): Promise<{ failure: Trouble | null; asked: boolean; gave: boolean }> {
  const { log, loop } = blocks;
  const { run } = start;
  // The loop's own signal: it stops when the caller asks, and when another wake has taken the agent.
  const stop = new AbortController();
  const monitorId = start.events[0]?.monitorId;
  const check = (): void => {
    if (monitorId && !log.activeMonitor(monitorId)) stop.abort(new Error("Monitoring has ended."));
    stop.signal.throwIfAborted();
  };
  const forward = (): void => stop.abort(signal?.reason);
  signal?.addEventListener("abort", forward, { once: true });
  if (signal?.aborted === true) {
    forward();
  }
  const renew = (): void => {
    try {
      if (!log.renewRun(run.id, leaseMs)) {
        stop.abort(new Error(`run ${run.id} lost its lease to another wake`));
      }
    } catch {
      // A throw from a timer would kill the process. A missed renewal is safe: the next one may
      // succeed, and if the lease runs out the run is fenced off by `isOpen` instead.
    }
  };
  const heartbeat = setInterval(renew, Math.max(50, Math.floor(leaseMs / 3)));
  // The heartbeat alone must not keep a process alive that has nothing else to do.
  heartbeat.unref();
  // A few times a second the run turns to the log. It leaves there what its model has written so
  // far, for whoever is watching, and finds there a person's request to stop. Both work from any
  // process, because neither needs the run in hand.
  let asked = false;
  let gave = false;
  let written = "";
  let kept = "";
  let thought = "";
  let keptThought = "";
  const look = (): void => {
    try {
      if (monitorId) check();
      if (written !== kept) {
        log.typing(run.id, written);
        kept = written;
      }
      if (thought !== keptThought) {
        log.thinking(run.id, thought);
        keptThought = thought;
      }
      if (!asked && log.run(run.id)?.stopAsked === true) {
        asked = true;
        stop.abort(new Error("stopped by the person"));
      }
      // A run with nothing to answer gives way to whoever writes meanwhile.
      if (start.events.length === 0 && log.nextInput(run.agentId) !== null) stop.abort(LEAVING);
    } catch {
      // As with the heartbeat: a look that failed is made again in a moment.
    }
  };
  const looking = setInterval(look, LOOK_EVERY_MS);
  looking.unref();
  // The conversation is read once and then only added to: a long one costs a run its length once,
  // not at every step, which matters when many agents share one process. One that was summed up
  // is read from its last summary on: what is behind it the model no longer sees.
  const here = { agentId: run.agentId, sessionId: run.sessionId };
  const [summed] = log.events({ ...here, kind: "step", type: "summary", last: 1 });
  const from = (summed?.payload as Summary | undefined)?.after;
  let known: Event[] = [];
  const history = (): Event[] => {
    const query = { ...here, afterSeq: known.at(-1)?.seq ?? from };
    const fresh = log.events(query);
    known = fresh.length === 0 ? known : [...known, ...fresh];
    return known;
  };
  try {
    check();
    await loop({
      agent,
      run,
      atomic: log.tx,
      check,
      events: start.events,
      newSession: start.batch.newSession,
      resumes: start.batch.resumes === true,
      interrupts: start.batch.resumes !== true && blocks.inbox.paused(run).length > 0,
      giveWay: () => {
        // A stop asked for a moment ago comes before whatever they wrote after it.
        look();
        check();
        // A bounded check is short, and one customer's session waits for no other's.
        if (monitorId || agent.isolation) return false;
        const next = log.nextInput(run.agentId);
        const wrote = next?.type === "message" || next?.type === "answer";
        if (!wrote || next.attempts > 0) return false;
        // Recorded where the work stands, so that the next run of it knows it was not finished.
        emit(log, run, start.events[0], { kind: "step", type: "gave_way", payload: null }, check);
        gave = true;
        return true;
      },
      history,
      emit: (event) => {
        const stored = emit(log, run, start.events[0], event, check);
        if (event.kind === "step") {
          // The log emptied what was being typed as it recorded the step.
          written = "";
          kept = "";
          thought = "";
          keptThought = "";
        }
        return stored;
      },
      typing: (text) => {
        // The first words go to the log at once, so that a watcher sees a reply begin.
        const begun = written === "";
        written = text;
        if (begun) {
          look();
        }
      },
      thinking: (text) => {
        const begun = thought === "";
        thought = text;
        if (begun) {
          look();
        }
      },
      signal: stop.signal,
    });
    return { failure: null, asked, gave };
  } catch (error) {
    // Broken off with nothing to answer, it leaves the conversation as it was: nothing failed.
    if (start.events.length === 0 && stop.signal.aborted) return { failure: null, asked, gave };
    const { later, yours } = (error ?? {}) as Partial<Passing>;
    const failure = { error: error instanceof Error ? error.message : String(error), later, yours };
    return { failure, asked, gave };
  } finally {
    clearInterval(heartbeat);
    clearInterval(looking);
    signal?.removeEventListener("abort", forward);
  }
}

function emit(log: Log, run: Run, first: Event | undefined, event: Emitted, check: () => void): Event {
  return log.tx(() => {
    // A run that outlived its lease may have been closed by another wake, which now owns the agent.
    if (!isOpen(log, run.id)) {
      throw new Error(`run ${run.id} has ended, so it can no longer emit`);
    }
    const monitorId = first?.monitorId ?? event.monitorId;
    let id = event.id;
    if (first?.monitorId) {
      if (event.type !== "tool_result") check();
      if (event.kind === "out" && !id) {
        const notice = JSON.stringify([first.id, event.type, event.payload]);
        id = "notice:" + createHash("sha256").update(notice).digest("hex");
      }
      const reply = event.type === "model" ? event.payload as ModelReply : null;
      if (reply?.stop === "done" && reply.text.trim() &&
          log.timer(first.monitorId)?.agentId === run.agentId) {
        log.updateMonitor(first.monitorId, { result: reply.text.trim() });
      }
    }
    return log.append({ ...event, id, monitorId, agentId: run.agentId,
      sessionId: run.sessionId, runId: run.id });
  });
}

// Runs inside one transaction: settle the run's events and close it.
function finish(
  blocks: Blocks,
  run: Run,
  events: readonly Event[],
  failure: Trouble | null,
  how: Broken,
): void {
  const { log, inbox } = blocks;
  if (!isOpen(log, run.id)) {
    // Another wake closed this run as interrupted and already gave its events back.
    return;
  }
  const monitorId = events[0]?.monitorId;
  const closed = monitorId !== undefined && !log.activeMonitor(monitorId);
  if (how === "gave" && failure === null) {
    // The person is heard first. What woke this run waits in the inbox, to go on from here.
    inbox.release(events, null);
    log.endRun(run.id, outcomeOf(log.events({ agentId: run.agentId, runId: run.id, kind: "out" })));
    blocks.notices?.worked(run);
  } else if (failure === null || closed) {
    inbox.done(events);
    if (!closed && events.length > 0) inbox.finishWork(run);
    log.endRun(run.id, outcomeOf(log.events({ agentId: run.agentId, runId: run.id, kind: "out" })));
    if (failure === null) blocks.notices?.worked(run);
  } else if (how === "left") {
    // The process is shutting down: the work is not lost, the next start takes it up again.
    inbox.release(events, null);
    log.endRun(run.id, "interrupted");
  } else if (how === "stopped") {
    // Stopped on purpose: the person saw what woke the run, so it is not tried again. The stop is
    // recorded in the conversation too, so that the agent later knows it was told to leave this.
    // Work of this conversation that had given way to the person is stopped with it.
    const waiting = inbox.paused(run);
    inbox.done([...events, ...waiting]);
    inbox.finishWork(run, "The work was stopped.");
    const where = { agentId: run.agentId, sessionId: run.sessionId, runId: run.id };
    const payload = waiting.length > 0 ? { work: true } : null;
    log.append({ ...where, kind: "step", type: "stopped", payload });
    log.endRun(run.id, "stopped");
  } else {
    // The failure is part of the conversation too: whoever follows it sees why nothing came. Told by
    // a notice right there, it is not said again.
    const failed = inbox.failed(run, events, failure);
    const told = blocks.notices?.failed(run, events, failed) === true;
    const where = { agentId: run.agentId, sessionId: run.sessionId, runId: run.id };
    log.append({ ...where, kind: "step", type: "failed", payload: told ? { ...failed, told } : failed });
    log.endRun(run.id, "error", failure.error);
  }
}

function outcomeOf(outs: readonly Event[]): RunOutcome {
  if (outs.some((event) => event.type === "question")) {
    return "question";
  }
  return outs.length > 0 ? "message" : "silent";
}

function isOpen(log: Log, runId: string): boolean {
  const run = log.run(runId);
  return run !== null && run.endedAt === null;
}
