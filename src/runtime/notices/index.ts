/**
 * The notices: what Iris itself tells the person when no agent can. An agent whose model does not
 * answer has no voice: a sign-in that ran out, a plan at its limit and a service that is down all end its
 * runs before it can say a word. So the program says it, once for all the agents the same trouble stops,
 * and says when they work again. It also says when something they were given is set aside for good.
 *
 * Only a run speaks, and this is one of the two exceptions: these words are the program's own, and
 * nothing an agent wants to say ever goes this way.
 *
 * It keeps nothing. What was told is read from the log, inside the write that ends the run, so that a
 * restart forgets nothing and two processes never tell the same thing twice.
 */
import type { Agent, AgentLetter, Event, Failed, Log, Message } from "../types.ts";
import type { Notice, Notices, Run, Stop } from "../types.ts";
import { alike, comesRound, isWhole, near, untilOf, workedSince } from "./same.ts";
import { asideWords, backWords, stillWords, stopWords, waitingWords, whyOf } from "./words.ts";
import type { Who } from "./words.ts";

const MINUTE = 60_000;
// A trouble that passes by itself is told once it is this long, and sooner to who wrote and waits.
const LONG_MS = 30 * MINUTE;
const WAITED_MS = 2 * MINUTE;
// What comes round and is set aside for the same reason each time is said once a day, and not at every turn.
// A little less than a day, so that what comes once a day is said each time.
const REPEATED_MS = 20 * 60 * MINUTE;
// How far back the log is read: runs of one agent, and what the person was told.
const RUNS = 120;
const NOTICES = 200;

/** What the notices work with, besides the log. */
export type NoticeParts = {
  log: Log;
  /** The whole name of the model an agent works with: who brings it, and which it is. */
  modelOf(agent: Agent): string;
  /** The channels that can take something to the person now. */
  channels(): readonly string[];
  /** What a timer is called. */
  titleOf(timer: { text: string; title?: string }): string;
};

// Where a notice goes: a conversation, and the channel that takes it to the person, if one does.
type Place = { agentId: string; sessionId: string; via?: string };
type Told = { id: string; seq: number; at: string; notice: Notice };
type Open = Told & { stop: Stop };

/** Build the notices over the log. */
export function createNotices({ log, modelOf, channels, titleOf }: NoticeParts): Notices {
  const sourceOf = (agent: Agent): string => modelOf(agent).split("/")[0]!;
  const told = (): Told[] => log.notices(NOTICES)
    .map(({ id, seq, at, payload }) => ({ id, seq, at, notice: payload as Notice }));
  const tell = ({ agentId, sessionId, via }: Place, notice: Notice): void => {
    const payload: Notice = via === undefined ? notice : { ...notice, via };
    log.append({ agentId, sessionId, kind: "out", type: "notice", payload });
  };

  // Why the work of a run that failed is only to wait, or null when it did not fail so.
  const waitOf = (run: Run | undefined): Failed | null => {
    if (run?.outcome !== "error") return null;
    const where = { agentId: run.agentId, runId: run.id } as const;
    const [step] = log.events({ ...where, kind: "step", type: "failed", last: 1 });
    const failed = step?.payload as Failed | undefined;
    return failed?.again === undefined ? null : failed;
  };
  const lastRun = (agent: Agent): Run | undefined => log.runs(agent.id, 1).at(-1);
  const replied = ({ id: runId, agentId }: Run): boolean =>
    log.events({ agentId, runId, kind: "step", type: "model", limit: 1 }).length > 0;
  // Why an agent cannot go on with what waits for it, as its last run left it. One that is tried again at
  // this moment is no better for that, until its model has answered.
  const failing = (agent: Agent): Failed | null => {
    const [before, last] = log.runs(agent.id, 2).slice(-2);
    const now = last ?? before;
    if (now?.outcome === null) return last === undefined || replied(now) ? null : waitOf(before);
    return log.nextInput(agent.id) === null ? null : waitOf(now);
  };
  // Since when its runs fail as in `its`: from the end of the first of those in a row, up to `run`. The hours
  // it had worked before that are no part of the trouble, nor is what came before the person was told that
  // it works again, or before they had put right what was theirs.
  const beganAt = (run: Run, its: Failed, all: readonly Told[]): string => {
    const over = all.findLast(({ notice }) => notice.over?.some((id) =>
      all.some((each) => each.id === id && each.notice.stop?.agents.includes(run.agentId))))?.at ?? "";
    let from = run.endedAt ?? new Date().toISOString();
    for (const each of log.runs(run.agentId, RUNS).reverse()) {
      if (each.id === run.id || each.outcome === "interrupted") continue;
      const why = each.startedAt < over ? null : waitOf(each);
      if (why === null || why.yours !== its.yours) break;
      from = each.endedAt ?? from;
    }
    return from;
  };

  // Whether a stop is of what an agent works with now: another model may be asked still.
  const reaches = (stop: Stop, agent: Agent): boolean =>
    stop.from === sourceOf(agent) && (isWhole(stop) || stop.models.includes(modelOf(agent)));
  // A notice says of an agent that it cannot work, for the reason it fails now. The words of one trouble
  // change from one try to the next, and a person who was told of it is not told again: what is theirs to
  // put right may have other words once they did something about it (`acted`), and is then another thing.
  const says = (stop: Stop, agent: Agent, failed: Failed, acted = false): boolean =>
    reaches(stop, agent) && stop.yours === failed.yours &&
      (alike(stop.why, failed.error) || (stop.agents.includes(agent.id) && !(failed.yours && acted)));
  const opened = (all: readonly Told[]): Open[] => {
    const over = new Set(all.flatMap(({ notice }) => notice.over ?? []));
    return all.flatMap((each) => {
      const { stop } = each.notice;
      return stop && !over.has(each.id) ? [{ ...each, stop }] : [];
    });
  };

  const viaOf = (event: Event | undefined): string | undefined => {
    const via = (event?.payload as Message | null | undefined)?.via;
    return via !== undefined && channels().includes(via) ? via : undefined;
  };
  // Where the person last wrote, to any of their agents: that is where they look. The conversations of
  // an agent that serves others are not theirs. Before they wrote at all, it is where the work is.
  const lookedAt = (run: Run, events: readonly Event[]): Place | null => {
    const theirs = log.agents().filter((agent) => !agent.isolation);
    const last = theirs.flatMap(({ id }) => ["message", "answer"]
      .flatMap((type) => log.events({ agentId: id, kind: "in", type, last: 3 })))
      .filter((event) => event.sessionId !== null)
      .sort((one, other) => one.seq - other.seq).at(-1);
    if (last !== undefined) return { agentId: last.agentId, sessionId: last.sessionId!, via: viaOf(last) };
    const own = theirs.some(({ id }) => id === run.agentId) && events.every(({ type }) => type !== "agent");
    return own ? { agentId: run.agentId, sessionId: run.sessionId } : null;
  };

  const waiting = (agents: readonly Agent[]): Event[] =>
    agents.flatMap(({ id }) => log.events({ agentId: id, kind: "in", state: "pending" }));
  const named = (ids: readonly string[]): { agents: Agent[]; who: Who } => {
    const all = log.agents();
    const agents = all.filter(({ id }) => ids.includes(id));
    return { agents, who: { names: agents.map(({ name }) => name), all: agents.length === all.length } };
  };

  // An agent cannot work, and its work waits. The person hears of it when it is theirs to put right,
  // when it will be long or when it has been, and once for whoever the same trouble stops.
  const stoppedBy = (agent: Agent, run: Run, events: readonly Event[], failed: Failed): boolean => {
    const now = Date.now();
    const all = told();
    const [from, model] = [sourceOf(agent), modelOf(agent)];
    const kin = log.agents().filter((each) => sourceOf(each) === from && each.id !== agent.id);
    const whole = isWhole({ why: failed.error, yours: failed.yours, models: [model] });
    const like = (each: Agent): boolean => whole || modelOf(each) === model;
    // Who fails now for the same reason: with the same model, or told the same by another one.
    const others = kin.filter((each) => {
      const its = failing(each);
      return its !== null && its.yours === failed.yours &&
        (like(each) || (alike(its.error, failed.error) && near(untilOf(its), untilOf(failed))));
    });
    const since = [run, ...others.flatMap((each) => lastRun(each) ?? [])]
      .map((each) => beganAt(each, failed, all)).reduce((one, other) => (one < other ? one : other));
    // Whoever has not tried since would fare no better.
    const hit = kin.filter((each) =>
      others.includes(each) || (like(each) && !workedSince(lastRun(each), since)));
    const until = untilOf(failed);
    const lasts = until === undefined ? 0 : Date.parse(until) - now;
    const stop: Stop = {
      why: failed.error, since, from, models: [...new Set([model, ...others.map(modelOf)])],
      agents: [agent, ...hit].map(({ id }) => id),
      ...(lasts > WAITED_MS && { again: until }), ...(failed.yours && { yours: failed.yours }),
    };

    const written = waiting([agent]).filter(({ type }) => type === "message" || type === "answer");
    const goesOn = others.length > 0 || since < run.startedAt;
    const acted = log.runs(agent.id, 2).find((each) => each.id !== run.id)?.mended;
    // One trouble may reach another model of its service later: whoever was told of the first knows of it.
    const open = goesOn ? opened(all).findLast(({ stop: its }) =>
      [agent, ...others].some((each) => says(its, each, failed, acted))) : undefined;
    // What was said of when they go on no longer holds, or was not known then: that is worth saying.
    const known = open?.stop.again;
    const moved = known === undefined || Date.parse(until!) - Date.parse(known) > LONG_MS;
    const later = lasts > LONG_MS && moved;
    if (open !== undefined && !later) {
      // Told already. Who wrote since, where nothing shows how the run went, is not left to wonder.
      const wrote = written.findLast((event) => event.seq > open.seq && viaOf(event) !== undefined);
      if (!wrote?.sessionId) return false;
      const place = { agentId: agent.id, sessionId: wrote.sessionId, via: viaOf(wrote) };
      tell(place, { text: stillWords(agent.name, stop), stop: open.stop });
      return false;
    }
    const long = Math.max(lasts, now - Date.parse(since)) >= (written.length > 0 ? WAITED_MS : LONG_MS);
    const place = stop.yours || long ? lookedAt(run, events) : null;
    if (place === null) return false;
    const { agents, who } = named(stop.agents);
    tell(place, { text: stopWords(who, stop, waitingWords(waiting(agents))), stop });
    return place.sessionId === run.sessionId && place.agentId === run.agentId && place.via === undefined;
  };

  // Something was tried for the last time. What the person wrote is said to be set aside where they
  // wrote it. Anything else is said where that agent is talked to, and not at each turn of a timer.
  // Work given to it needs none: whoever gave it is told that it came back undone. What comes back to the
  // one that gave it has nobody else to tell.
  const setAside = (agent: Agent, run: Run, events: readonly Event[], { error: why }: Failed): boolean => {
    const event = events.find((each) => log.event(each.id)?.state === "failed");
    if (event === undefined || agent.isolation) return false;
    if (event.type === "agent" && (event.payload as AgentLetter).job) return false;
    const here = { agentId: agent.id, sessionId: run.sessionId };
    const theirs = event.type === "message" || event.type === "answer";
    // The next turn of the same timer, and the next thing the same program brings, are as good as told.
    const source = comesRound(event);
    const since = new Date(Date.now() - REPEATED_MS).toISOString();
    const said = source !== null && log.events({ agentId: agent.id, kind: "out", type: "notice", since })
      .some(({ payload }) => {
        const { aside } = payload as Notice;
        const before = aside?.why === why ? log.event(aside.event) : null;
        return before !== null && comesRound(before) === source;
      });
    if (said) return false;
    const wrote = theirs ? event : log.events({ ...here, kind: "in", type: "message", last: 1 })[0];
    const via = viaOf(wrote);
    const title = event.type === "timer" ? titleOf(event.payload as { text: string; title?: string }) : "";
    const text = asideWords(agent.name, event, whyOf({ why, from: sourceOf(agent) }), title);
    tell({ ...here, via }, { text, aside: { why, event: event.id } });
    return via === undefined;
  };

  return {
    failed(run, events, failed) {
      const agent = log.agent(run.agentId);
      if (agent === null) return false;
      if (failed.again !== undefined) return stoppedBy(agent, run, events, failed);
      return setAside(agent, run, events, failed);
    },

    worked(run) {
      const agent = log.agent(run.agentId);
      // A run that never asked its model says nothing of it.
      if (agent === null || !replied(run)) return;
      const [from, model] = [sourceOf(agent), modelOf(agent)];
      const everyone = log.agents();
      const left = everyone.flatMap((each) => {
        const failed = each.id === agent.id || sourceOf(each) !== from ? null : failing(each);
        return failed === null ? [] : [{ agent: each, failed }];
      });
      const over = opened(told()).filter(({ at, stop }) => {
        // Asked before the person was told, its model says nothing of what came after.
        if (run.startedAt <= at) return false;
        // A sign-in, or a plan past its hour, is over for all of them at once. A service that is down now
        // and then answers one and not the next: that is over when it answers the last of them.
        if (stop.from === from && stop.models.includes(model)) {
          return stop.yours || stop.again || !left.some((each) => says(stop, each.agent, each.failed));
        }
        // It works with something else now. That is the end of it when nobody is left with what stopped.
        const stopped = ({ id }: Agent): boolean => stop.agents.includes(id);
        return stopped(agent) && !everyone.some((each) => stopped(each) && reaches(stop, each));
      });
      // The end of a trouble has whoever it stopped tried at once. Where another agent just goes on working,
      // one that fails each time is left to its rest.
      const before = log.runs(agent.id, 2).find((each) => each.id !== run.id);
      for (const { agent: each, failed } of over.length > 0 || waitOf(before) !== null ? left : []) {
        // The same model answers, or the same service is up again. One that named its own time for
        // another model, or that waits for the person, is not hurried.
        const same = modelOf(each) === model;
        if (same || (!failed.yours && untilOf(failed) === undefined)) log.askAgain(each.id);
      }
      const place = over.length === 0 ? null : lookedAt(run, []);
      if (place === null) return;
      const { agents, who } = named(over.flatMap(({ stop }) => stop.agents));
      const lasted = Date.now() - Date.parse(over.at(-1)!.stop.since);
      const text = backWords(who, lasted, waitingWords(waiting(agents)));
      tell(place, { text, over: over.map(({ id }) => id) });
    },

    stopped(agent) {
      const all = told();
      const last = lastRun(agent);
      const failed = failing(agent);
      if (failed !== null && last !== undefined) {
        const { error, yours } = failed;
        const [from, until] = [sourceOf(agent), untilOf(failed)];
        // Since the moment the person was told, when they were: an interface shows the two together.
        const since = opened(all).findLast(({ stop }) => says(stop, agent, failed))?.stop.since;
        return { why: whyOf({ why: error, from }), since: since ?? beganAt(last, failed, all), from,
          models: [modelOf(agent)], agents: [agent.id],
          ...(until && { again: until }), ...(yours && { yours }) };
      }
      // It has not tried itself, and would fare no better than those who did.
      const open = opened(all)
        .findLast(({ stop }) => stop.agents.includes(agent.id) && reaches(stop, agent));
      if (open === undefined || workedSince(last, open.stop.since)) return null;
      const still = named(open.stop.agents).agents.some((each) => {
        const why = failing(each);
        return why !== null && says(open.stop, each, why);
      });
      return still ? { ...open.stop, why: whyOf(open.stop) } : null;
    },
  };
}
