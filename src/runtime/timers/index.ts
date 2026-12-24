/**
 * The timers: wake-ups that wait for their moment. There are two kinds. A follow-up fires once; a
 * schedule fires again and again. An agent sets either for itself, by the rules its person sets
 * them by: it is always on, and what it needs to go on with the work is its to set. Its person
 * sees every timer and can cancel any, and so can the agent.
 *
 * A timer returns to the conversation it was set in, once or again and again: what was said when
 * it was asked for is there. One set in no conversation joins the agent's general one.
 *
 * A timer never starts a run. When it is due it puts an event in its agent's inbox. The event's id comes
 * from the timer and its due time, so firing the same timer twice records one event: anyone may fire, as
 * often as they like. One that was left words for the person wakes nobody, and tells them (`say.ts`).
 *
 * A person can hold a timer. The turns that pass meanwhile, like those that came while Iris was not
 * up, wake nobody and are not made up for: the log says that they were skipped (`timer_skipped`).
 */
import type {
  Agent, AgentLetter, Assignment, Inbox, Log, Skipped, SkipReason, Timer, TimerAsked, Timers,
} from "../types.ts";
import { agendaOf, historyOf, roundOf } from "./agenda.ts";
import { changeGiven, schedule, wordsGiven } from "./given.ts";
import { monitoring } from "./monitor.ts";
import { titleGiven } from "./title.ts";
import { timerTools } from "./tools.ts";
import { tell } from "./say.ts";
import { againWords, lastOf, nextOf } from "./when.ts";

export { againWords, spanWords, whenOf } from "./when.ts";
export { titleOf } from "./title.ts";
export { timerLine } from "./tools.ts";

/** Build the timers over the log and the inbox. `channels` can take the words of one to the person now. */
export function createTimers(log: Log, inbox: Inbox, channels: () => readonly string[] = () => []): Timers {
  // Closing an expired monitor needs no keeper. Even the first terminal sees the settled state.
  const opened = new Date();
  for (const timer of log.timers({ dueBy: opened.toISOString() })) {
    if (timer.monitor && timer.monitor.until <= opened.toISOString()) log.activeMonitor(timer.id, opened);
  }
  const set = (asked: TimerAsked): Timer => {
    const { says } = asked;
    const text = wordsGiven(asked.text, says);
    const title = titleGiven(asked.title);
    if (says && (asked.task ?? asked.until ?? asked.source ?? asked.replaces) !== undefined) {
      throw new Error("Words for the person go with a time alone. For a check give about, what to do.");
    }
    return log.tx(() => {
      const [now, bounded] = [new Date(), monitoring(log, asked)];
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
        sessionId: asked.sessionId ?? null, by: asked.by, says, ...bounded });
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
        ...(timer.again && { again: againWords(timer.again) }),
        ...(m && { source: m.source, until: m.until, via: m.via }) },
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
  // A timer fires once for all the turns it missed: the others are said to be skipped.
  const skipSlept = (timer: Timer, now: Date): void => {
    const due = new Date(timer.dueAt);
    const second = timer.again && nextOf(timer.again, due, due);
    if (second && second <= now) skip(timer, second.toISOString(), now, "asleep");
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

  // The timer a person acts on. A check on a job ends with the job.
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
        skipSlept(timer, now);
      }
      moveOn(timer, now);
      return !pending;
    });
  };

  // Tell the person the words that are due, those of one conversation together.
  const sayDue = (due: readonly Timer[], now: Date): Timer[] => due.length === 0 ? [] : log.tx(() => {
    // Told by another keeper, changed or held since the sweep read them.
    const still = due.flatMap(({ id, dueAt }) => {
      const timer = log.timer(id);
      return timer?.dueAt === dueAt && !timer.pausedAt ? [timer] : [];
    });
    // Words are told once for all the turns that were missed, and for the last of them: "the shop closes in
    // ten minutes" is said of today, not of the day Iris went to sleep.
    const last = still.map((timer) => {
      const due = timer.again ? lastOf(timer.again, new Date(timer.dueAt), now) : new Date(timer.dueAt);
      return { ...timer, dueAt: due.toISOString() };
    });
    tell(log, last, channels(), now);
    still.forEach((timer, at) => {
      const { dueAt } = last[at]!;
      if (dueAt > timer.dueAt) skip(timer, timer.dueAt, new Date(Date.parse(dueAt) - 1), "asleep");
      moveOn(timer, now);
    });
    return still;
  });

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
        const now = new Date();
        const patch = changeGiven(log, current, change, now);
        if (change.when !== undefined) skipHeld(current, now);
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
        if (timer.says) {
          const now = new Date();
          tell(log, [{ ...timer, dueAt: now.toISOString() }], channels(), now);
          if (!timer.again) log.removeTimer(id);
          return;
        }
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

    round: (agent, id) => roundOf(log, agent, id),
    agenda: (days) => agendaOf(log, days, new Date()),
    history: (agent, id, last) => historyOf(log, agent, id, last, new Date()),

    fire(now: Date = new Date()): Timer[] {
      const at = now.toISOString();
      // A held one is left alone, until the deadline of a monitor closes it.
      const due = log.timers({ dueBy: at })
        .filter(timer => !timer.pausedAt || (timer.monitor !== undefined && timer.monitor.until <= at));
      const said = sayDue(due.filter(timer => timer.says), now);
      return [...said, ...due.filter(timer => !timer.says && fireOne(timer, now))];
    },

    tools(agent, input, ways) { return timerTools(log, this, agent, input, ways); },
  };
}
