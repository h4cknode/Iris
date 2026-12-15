/**
 * The timers: wake-ups that wait for their moment. There are two kinds. A follow-up fires once; a
 * schedule fires again and again. An agent sets either for itself, by the rules its person sets
 * them by: it is always on, and what it needs to go on with the work is its to set. Its person
 * sees every timer and can cancel any, and so can the agent.
 *
 * A timer returns to the conversation it was set in, once or again and again: what was said when
 * it was asked for is there. One set in no conversation joins the agent's general one.
 *
 * A timer never starts a run. When it is due it puts an event in its agent's inbox, and the agent
 * wakes for it as it would for a message. The event's id comes from the timer and its due time, so
 * firing the same timer twice records one event: anyone may fire, as often as they like.
 *
 * A person can hold a timer. The turns that pass meanwhile, like those that came while Iris was not
 * up, wake nobody and are not made up for: the log says that they were skipped (`timer_skipped`).
 */
import type {
  Agent, AgentLetter, Assignment, Inbox, Log, Skipped, SkipReason, Timer, TimerAsked, Timers,
} from "../types.ts";
import { agendaOf, historyOf } from "./agenda.ts";
import { monitoring } from "./monitor.ts";
import { titleGiven } from "./title.ts";
import { MAX_TEXT, timerTools } from "./tools.ts";
import { againWords, nextOf, whenOf } from "./when.ts";

export { againWords, spanWords, whenOf } from "./when.ts";
export { titleOf } from "./title.ts";
export { timerLine } from "./tools.ts";

/** The shortest wait an agent may set, and the shortest span a schedule may repeat at. */
export const MIN_WAIT_MS = 60_000;

/** Build the timers over the log that keeps them and the inbox they fire into. */
export function createTimers(log: Log, inbox: Inbox): Timers {
  // Closing an expired monitor needs no keeper. Even the first terminal sees the settled state.
  const opened = new Date();
  for (const timer of log.timers({ dueBy: opened.toISOString() })) {
    if (timer.monitor && timer.monitor.until <= opened.toISOString()) log.activeMonitor(timer.id, opened);
  }
  const set = (asked: TimerAsked): Timer => {
    const text = taskText(asked.text);
    const title = titleGiven(asked.title);
    return log.tx(() => {
      const now = new Date();
      const bounded = monitoring(log, asked);
      if (asked.replaces && !bounded) throw new Error("A new monitoring term needs a bounded request.");
      if (bounded && log.timer(bounded.id)) {
        const active = log.activeMonitor(bounded.id, now);
        if (active) return active;
        throw new Error("This request has already closed. A new monitor needs a new request.");
      }
      const { due, again } = schedule(asked.when, now, asked.by);
      if (bounded) {
        if (!again) throw new Error("Choose a recurring cadence to follow the item until its deadline.");
        if (due.toISOString() >= bounded.monitor.until) {
          throw new Error("The first check must be before the monitoring deadline.");
        }
        const existing = log.timers({ agentId: asked.agent.id }).find(t =>
          t.sessionId === asked.sessionId && t.monitor?.source === bounded.monitor.source &&
          t.monitor.until > now.toISOString());
        if (existing?.id !== asked.replaces) {
          throw new Error(existing ? `Already monitored. To change its term use replaces ${existing.id}.`
            : "Choose the active monitor for this source in this conversation.");
        }
        if (existing) {
          bounded.monitor.last = existing.monitor?.last;
          log.updateMonitor(existing.id, { closed: "cancelled" }, now);
        }
      }
      if (asked.task !== undefined) {
        const job = log.event(asked.task);
        const owned = job?.agentId === asked.agent.id && job.sessionId === asked.sessionId;
        if (job?.type !== "assignment" || !owned) {
          throw new Error("Choose an assignment from this conversation.");
        }
        if (again !== null) throw new Error("A check for an assignment fires once.");
        if (log.event("final:" + job.id)) throw new Error("The specialist has already returned.");
        if (job.monitorId) {
          const parent = log.activeMonitor(job.monitorId, now)?.monitor;
          if (!parent || due.toISOString() >= parent.until) throw new Error("Outside the monitoring period.");
        }
      }
      return log.addTimer({ id: asked.task, agentId: asked.agent.id, text, title, dueAt: due.toISOString(), again,
        sessionId: asked.sessionId ?? null, by: asked.by, ...bounded });
    });
  };

  // Put one turn of an ordinary timer in its agent's inbox.
  const wakeFor = (timer: Timer, due: string, asked?: true): void => {
    const m = timer.monitor;
    inbox.add({
      id: `timer:${timer.id}:${due}`,
      agentId: timer.agentId,
      monitorId: m ? timer.id : undefined,
      type: "timer",
      // One that repeats says so: whoever is woken by it knows it will come round again.
      payload: { text: timer.text, title: timer.title, timer: timer.id, due, asked,
        ...(repeats(timer) ?? {}), ...(m && { source: m.source, until: m.until, via: m.via }) },
      sessionId: timer.sessionId ?? undefined,
    });
  };

  // Keep in the log that the turns from `from` to `now` passed and woke nobody. It belongs to no
  // conversation: the agent was not there.
  const skip = (timer: Timer, from: string, now: Date, why: SkipReason): void => {
    const { id, text, title, again, agentId } = timer;
    const payload: Skipped = { timer: id, text, title, from, to: now.toISOString(), again, why };
    log.append({ id: `skipped:${id}:${from}`, agentId, kind: "step", type: "timer_skipped", payload });
  };
  // What a held timer let pass, said before its schedule moves or goes.
  const skipHeld = (timer: Timer, now: Date): void => {
    if (timer.pausedAt && timer.dueAt <= now.toISOString()) skip(timer, timer.dueAt, now, "paused");
  };

  // Move a timer past `now`: to its next turn, or away when it has none.
  const moveOn = (timer: Timer, now: Date): void => {
    const next = timer.again && nextOf(timer.again, new Date(timer.dueAt), now).toISOString();
    const until = timer.monitor?.until;
    if (until) log.moveTimer(timer.id, next && next < until ? next : until);
    else if (next) log.moveTimer(timer.id, next);
    else log.removeTimer(timer.id);
  };

  // The timer a person acts on. A check on a job is the job's own, and ends with it.
  const ownTimer = (agent: Agent, id: string): Timer => {
    const timer = log.timer(id);
    if (timer?.agentId !== agent.id || (timer.monitor && !log.activeMonitor(id))) {
      throw new Error("This timer is gone.");
    }
    if (id.startsWith("job:")) throw new Error("This check belongs to an open job, and goes with it.");
    return timer;
  };

  const fireOne = (occurrence: Timer, now: Date): boolean => {
    return log.tx(() => {
      // A different keeper may have moved or retired this occurrence since the sweep read it.
      const timer = log.timer(occurrence.id);
      if (!timer || timer.dueAt !== occurrence.dueAt) return false;
      if (timer.monitor && !log.activeMonitor(timer.id, now)) return false;
      if (timer.pausedAt) return false;
      if (timer.id.startsWith("job:")) {
        // Another process may already have completed the work, cancelled or rearmed its timer.
        if (!log.removeTimer(timer.id, timer.dueAt)) return false;
        const job = log.event(timer.id);
        const owner = log.agent(timer.agentId);
        if (job?.type !== "assignment" || !job.sessionId || !owner || log.event("final:" + job.id)) {
          return false;
        }
        const { via } = job.payload as Assignment;
        const payload: AgentLetter = { task: job.id, from: owner.name, fromId: owner.id,
          mode: "check", text: timer.text, via };
        if (job.monitorId && !log.activeMonitor(job.monitorId, now)) return false;
        inbox.add({ id: "check:" + job.id + ":" + timer.dueAt, agentId: owner.id, monitorId: job.monitorId,
          sessionId: job.sessionId, type: "agent", payload });
        return true;
      }
      const pending = timer.monitor && log.events({ agentId: timer.agentId, monitorId: timer.id, kind: "in",
        type: "timer", state: "pending", limit: 1 }).length > 0;
      if (pending) skip(timer, timer.dueAt, now, "busy");
      else {
        wakeFor(timer, timer.dueAt);
        // It fires once for all the turns it missed: the others are said to be skipped.
        const due = new Date(timer.dueAt);
        const second = timer.again && nextOf(timer.again, due, due);
        if (second && second <= now) skip(timer, second.toISOString(), now, "asleep");
      }
      moveOn(timer, now);
      return !pending;
    });
  };

  const cancel = (agent: Agent, id: string): boolean => {
    return log.tx(() => {
      const timer = log.timer(id);
      if (timer?.agentId !== agent.id) return false;
      if (!timer.monitor?.closed) skipHeld(timer, new Date());
      return timer.monitor ? log.updateMonitor(id, { closed: "cancelled" }) : log.removeTimer(id);
    });
  };

  return {
    set,
    cancel,
    edit(agent, original, change) {
      return log.tx(() => {
        const current = log.timer(original.id);
        if (!current || current.agentId !== agent.id || current.createdAt !== original.createdAt ||
            current.text !== original.text || current.dueAt !== original.dueAt ||
            JSON.stringify(current.again) !== JSON.stringify(original.again)) {
          throw new Error("This timer changed or fired. Reopen it to edit the current schedule.");
        }
        const text = taskText(change.text);
        const title = change.title === undefined ? current.title : titleGiven(change.title);
        const now = new Date();
        const m = current.monitor;
        if (m && (m.closed || now.toISOString() >= m.until)) throw new Error("This monitor has ended.");
        const { due, again } = change.when === undefined
          ? { due: new Date(current.dueAt), again: current.again } : schedule(change.when, now, "person");
        const job = current.id.startsWith("job:") ? log.event(current.id) : null;
        if ((m || job) && text !== current.text) throw new Error("This check keeps its agreed task.");
        if (m && (!again || (change.when !== undefined && due.toISOString() >= m.until))) {
          throw new Error("Choose a recurring check before the agreed deadline.");
        }
        if (job && (again || log.event("final:" + job.id))) throw new Error("Choose one check for an open job.");
        if (job?.monitorId) {
          const parent = log.activeMonitor(job.monitorId, now)?.monitor;
          if (!parent || due.toISOString() >= parent.until) throw new Error("Outside the monitoring period.");
        }
        if (change.when !== undefined) skipHeld(current, now);
        const patch = { text, title, dueAt: due.toISOString(), again };
        log.editTimer(current.id, patch);
        return { ...current, ...patch };
      });
    },

    waiting(agent: Agent): Timer[] {
      return log.timers({ agentId: agent.id }).filter(t => !t.monitor || log.activeMonitor(t.id));
    },
    list(agent, sessionId) {
      return [...this.waiting(agent), ...log.closedMonitors(agent.id, sessionId)];
    },
    status(agent, id) {
      const timer = log.timer(id);
      if (timer?.agentId !== agent.id) return null;
      return timer.monitor ? log.activeMonitor(id) ?? log.timer(id) : timer;
    },

    hold(agent, id, on) {
      log.tx(() => {
        const timer = ownTimer(agent, id);
        if (on === (timer.pausedAt !== undefined)) return;
        const now = new Date();
        if (on) return log.holdTimer(id, now.toISOString());
        if (timer.dueAt <= now.toISOString()) {
          if (!timer.again) throw new Error("Its time passed while it was paused. Set a new time, or run it now.");
          skipHeld(timer, now);
          moveOn(timer, now);
        }
        log.holdTimer(id, null);
      });
    },

    runNow(agent, id) {
      log.tx(() => {
        const timer = ownTimer(agent, id);
        // Asked twice, after a lost line say, it runs once.
        const open = (["pending", "claimed"] as const).flatMap(state =>
          log.events({ agentId: agent.id, kind: "in", type: "timer", state }));
        if (open.some(event => (event.payload as { timer?: string }).timer === id)) {
          throw new Error("It is already at work, or about to start.");
        }
        wakeFor(timer, new Date().toISOString(), true);
        if (!timer.again) log.removeTimer(id);
      });
    },

    agenda: (days) => agendaOf(log, days, new Date()),
    history: (agent, id, last) => historyOf(log, agent, id, last, new Date()),

    fire(now: Date = new Date()): Timer[] {
      const at = now.toISOString();
      // A held one is left alone, until the deadline of a monitor closes it.
      const due = log.timers({ dueBy: at })
        .filter(timer => !timer.pausedAt || (timer.monitor !== undefined && timer.monitor.until <= at));
      return due.filter(timer => fireOne(timer, now));
    },

    tools(agent, input) { return timerTools(log, this, agent, input); },
  };
}

// What the event of a timer that repeats carries more: how it comes round again, in words.
function repeats(timer: Timer): { again: string } | null {
  return timer.again === null ? null : { again: againWords(timer.again) };
}


function taskText(value: string): string {
  const text = value.trim();
  if (!text || text.length > MAX_TEXT) throw new Error(`Say what to do when it fires, in at most ${MAX_TEXT} characters.`);
  return text;
}

function schedule(when: string, now: Date, by: Timer["by"]) {
  const parsed = whenOf(when, now);
  const span = parsed.again && "everyMs" in parsed.again ? parsed.again.everyMs : null;
  if ((span !== null && span < MIN_WAIT_MS) || (by === "agent" && +parsed.due - +now < MIN_WAIT_MS)) {
    throw new Error("That is too soon: the shortest wait is one minute.");
  }
  return parsed;
}
