/**
 * The inbox: incoming events that wait to be worked on. It holds no state of its own; it is a view
 * over the "in" events of the log and the rules for grouping them into batches.
 */
import type { AgentLetter, Batch, Event, IncomingEvent, Inbox, Log, Run } from "../types.ts";
import { failedOf } from "./again.ts";
import { assigned, deliveredIn, finishWork, report } from "./letters.ts";
import { verifyScope } from "./scope.ts";
export { scopedNews, runScope } from "./scope.ts";
import { recordMail } from "./mail.ts";
export { agentTools, mailSpecs, unavailable } from "./agents.ts";
export { proposes } from "./mail.ts";
export { assigned, privateSession } from "./letters.ts";
export { reviewAvailable } from "./reviews.ts";

/** Record the person's yes to a send the agent proposed, as the run that took their reply up read it. */
export function agreed(log: Log, reply: Event, question: Event): void {
  if (question.sessionId !== null && reply.sessionId === question.sessionId) {
    recordMail(log, reply, question.sessionId, question);
  }
}

/** How many failures an input can incur before it is set aside. */
export const MAX_ATTEMPTS = 3;

/** Build the inbox over `log`. */
export function createInbox(log: Log): Inbox {
  // The thread an event continues: its own session, else the session of the event it answers.
  // What continues nothing and is not the person speaking joins the agent's general conversation:
  // a timer set in none, or news nobody addressed. Only the person opens a conversation.
  type Addressed = { agentId: string; type: string; sessionId?: string | null; replyTo?: string | null };
  const targetOf = (event: Addressed): string | null => {
    if (event.sessionId != null) {
      return event.sessionId;
    }
    const answered = event.replyTo == null ? null : log.event(event.replyTo);
    // Sessions belong to one agent: a reply to another agent's event cannot continue its thread.
    if (answered !== null && answered.agentId === event.agentId && answered.sessionId !== null) {
      return answered.sessionId;
    }
    return personal(event) ? null : log.general(event.agentId);
  };

  return {
    add(input: IncomingEvent): Event {
      return log.tx(() => {
        const agent = log.agent(input.agentId);
        if (agent?.isolation) verifyScope(agent, input);
        const answer = input.replyTo && log.event(input.replyTo);
        const monitorId = input.monitorId ?? (answer && answer.agentId === input.agentId &&
          (input.payload as { approves?: boolean } | null)?.approves ? answer.monitorId : undefined);
        if (input.id) {
          const prior = log.event(input.id);
          if (prior?.agentId === input.agentId) return prior;
        }
        const event = log.append({
          id: input.id,
          monitorId,
          agentId: input.agentId,
          sessionId: targetOf(input),
          kind: "in",
          type: input.type,
          payload: input.payload,
          replyTo: input.replyTo ?? null,
        });
        if (event.monitorId && !log.activeMonitor(event.monitorId)) {
          if (event.state === "pending") log.mark([event.id], { state: "done" });
          return log.event(event.id)!;
        }
        // Only the person can answer. A named reply belongs to that question alone.
        const target = targetOf(event);
        if (target !== null) recordMail(log, event, target);
        if (target !== null && personal(event)) {
          // Whether a channel has taken them to the person or not.
          const where = { agentId: event.agentId, sessionId: target, kind: "out" } as const;
          const said = (["pending", "claimed"] as const).flatMap((state) => log.events({ ...where, state }));
          const asked = said.filter((each) => each.type === "question" && each.seq < event.seq &&
            (event.replyTo === null || event.replyTo === each.id));
          log.mark(idsOf(asked), { state: "done" });
        }
        return event;
      });
    },

    next(agentId: string): Batch | null {
      let oldest = log.nextInput(agentId);
      while (oldest?.monitorId && !log.activeMonitor(oldest.monitorId)) {
        log.mark([oldest.id], { state: "done" });
        oldest = log.nextInput(agentId);
      }
      if (oldest === null) {
        return null;
      }
      const target = targetOf(oldest);
      // Tried before, it may be the poison: alone, it cannot fail its neighbours again.
      const where = { agentId, kind: "in", state: "pending" } as const;
      let events = [oldest];
      const { runId } = oldest;
      const gave = runId !== null && gaveWay(log, oldest);
      if (gave) {
        // What one run had in hand when it gave way is taken up again together.
        events = log.events({ ...where, runId });
      } else if (oldest.attempts === 0 && !oldest.monitorId && !log.agent(agentId)?.isolation) {
        if (oldest.type === "agent" && target !== null) {
          // One reply can address several results only when they came through the same channel.
          const via = (oldest.payload as AgentLetter).via;
          const letters = log.events({ ...where, type: "agent", sessionId: target, limit: 32 });
          // New work is taken up alone: the answer of that run is the report of that one job.
          const fresh = (e: Event): boolean => (e.payload as AgentLetter).mode === "request";
          const alone = (e: Event, at: number): boolean => at > 0 && (fresh(e) || fresh(letters[0]!));
          const nextChannel = letters.findIndex((e, at) =>
            e.monitorId || (e.payload as AgentLetter).via !== via || alone(e, at));
          events = nextChannel < 0 ? letters : letters.slice(0, nextChannel);
        } else {
          const fromPerson = personal(oldest);
          // Only what no run had in hand: work that gave way to these goes on by itself afterwards.
          events = log.events(where).filter(event => event.attempts === 0 && !event.monitorId &&
            event.type !== "agent" && personal(event) === fromPerson && targetOf(event) === target);
        }
      }
      if (target === null) {
        // What the person says that continues nothing is new work, and shares one fresh thread.
        // So does anything else, while the agent has no general conversation to join.
        return { sessionId: crypto.randomUUID(), newSession: true, events };
      }
      // A channel may name a thread before anything happened in it. The first event of a thread
      // tells: one that still waits untried means no run has worked there yet.
      const first = log.events({ agentId, sessionId: target, limit: 1 })[0];
      const untouched = first === undefined || (first.state === "pending" && first.attempts === 0);
      const batch = { sessionId: target, newSession: untouched, events };
      return gave ? { ...batch, resumes: true } : batch;
    },

    claim(batch: Batch, run: Run): void {
      for (const event of batch.events) {
        // Older homes can already have a direct message waiting when upgraded.
        if ((event.type === "message" || event.type === "timer") && !log.event("mail:" + event.id)) {
          recordMail(log, event, run.sessionId);
        }
      }
      log.mark(idsOf(batch.events), {
        state: "claimed",
        runId: run.id,
        sessionId: batch.sessionId,
        countAttempt: true,
      });
    },

    done(events: readonly Event[]): void {
      log.mark(idsOf(events), { state: "done" });
    },

    finishWork(run, stopped) {
      log.tx(() => finishWork(log, this.add, run, stopped));
    },

    withdraw(agentId, sessionId) {
      const jobs = log.assignments(agentId, "received");
      for (const job of jobs) {
        if (sessionId === undefined || sessionId === deliveredIn(log, job).sessionId) {
          report(log, this.add, job, "blocked", "Worker removed.");
        }
      }
    },

    release(events, reason = "The worker could not finish after repeated interruptions.") {
      log.tx(() => {
        for (const event of events) {
          const failed = log.releaseInput(event, reason === null ? null : MAX_ATTEMPTS);
          const run = failed && log.run(failed);
          const task = run && assigned(log, run);
          if (task && reason !== null) report(log, this.add, task, "blocked", reason);
        }
      });
    },

    paused({ agentId, sessionId }) {
      const waiting = log.events({ agentId, sessionId, kind: "in", state: "pending" });
      return waiting.filter((event) => gaveWay(log, event));
    },

    failed(run, events, error, later) {
      const failed = failedOf(log, run, events[0], { error, later }, Date.now());
      this.release(events, failed.again === undefined ? error : null);
      return failed;
    },
  };
}

// True when the last run that had this in hand stopped to hear the person, and is to go on with it.
function gaveWay(log: Log, { agentId, runId }: Event): boolean {
  if (runId === null) return false;
  return log.events({ agentId, runId, kind: "step", type: "gave_way", limit: 1 }).length > 0;
}

function idsOf(events: readonly Event[]): string[] {
  return events.map((event) => event.id);
}

function personal(event: { type: string }): boolean {
  return event.type === "message" || event.type === "answer";
}
