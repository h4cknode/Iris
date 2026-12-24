/** A home whose models fail as a check says, on a clock of its own: what the checks of the notices share. */
import { setSystemTime } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drain } from "../src/runtime/cycle.ts";
import { pass } from "../src/runtime/hearth.ts";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { scopedNews } from "../src/runtime/inbox/scope.ts";
import { openLog } from "../src/runtime/log/index.ts";
import { createNotices } from "../src/runtime/notices/index.ts";
import { createTimers, titleOf } from "../src/runtime/timers/index.ts";
import type { Agent, AgentLetter, Notice, Passing, RunInput } from "../src/runtime/types.ts";

const homes: string[] = [];
/** Set the clock right and remove what a check left. For `afterEach`. */
export const tidyHomes = (): void => {
  setSystemTime();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
};

export const START = Date.parse("2026-01-05T08:00:00Z");
export const MINUTE = 60_000;
export const PLAN = "plan/large";
export const wrong = (text: string, how: Partial<Passing> = {}): Error => Object.assign(new Error(text), how);
/**
 * As a program of a model fails: its name comes first, then the number its service gives the reason, and
 * neither is a word for the person.
 */
export const signIn = (): Error => wrong("plan: 401: The sign-in ran out.", { later: 0, yours: true });

// What a model does with a request of this agent. `takes` lets that many minutes go by first, and `false`
// is a run that asks its model nothing, as that of a timer that only speaks.
type Ask = (agent: string, minute: number, run: { model: string; takes(minutes: number): void }) =>
  void | false | Promise<void | false>;
/** A model that fails so until this minute. */
export const before = (end: number, why: () => Error): Ask => (_, minute) => {
  if (minute < end) throw why();
};

export const never = before(Infinity, () => wrong("The request is too large."));

/**
 * A home with these agents, each with its model, and a clock of our own. `ask` is what their models do, and
 * `serving` names the agents that others write to, and not the person.
 */
export function home(agents: Record<string, string>, ask: Ask, serving: string[] = []) {
  const folder = mkdtempSync(join(tmpdir(), "iris-notices-"));
  homes.push(folder);
  const log = openLog(join(folder, "iris.db"));
  const inbox = createInbox(log);
  const timers = createTimers(log, inbox);
  let at = START;
  setSystemTime(at);
  const all = Object.entries(agents).map(([name, model]): Agent => {
    const draft = { name, mission: "Work", workspace: "/", toolAssignments: [] };
    const agent = log.createAgent({ ...draft, ...(serving.includes(name) && { isolation: "session" }) });
    return log.setModel(agent.id, model);
  });
  const agentOf = (name: string): Agent => all.find((agent) => agent.name === name)!;
  const takes = (minutes: number): void => {
    at += minutes * MINUTE;
    setSystemTime(at);
  };
  const loop = async ({ agent, emit }: RunInput): Promise<void> => {
    const asked = await ask(agent.name, Math.floor((at - START) / MINUTE), { model: agent.model!, takes });
    const reply = { text: "Done.", calls: [], stop: "done" };
    if (asked !== false) emit({ kind: "step", type: "model", payload: reply });
    emit({ kind: "out", type: "message", payload: { text: "Done." } });
  };
  const parts = { log, titleOf, channels: () => ["chat"], modelOf: (agent: Agent) => agent.model! };
  // Built anew at every wake, as after a restart: what it knows is in the log.
  const wake = (id: string) => drain(id, { log, inbox, loop, notices: createNotices(parts) });
  return {
    log,
    stopped: (name: string) => createNotices(parts).stopped(agentOf(name)),
    write(name: string, text: string, via?: string) {
      const payload = via === undefined ? { text } : { text, via };
      return inbox.add({ agentId: agentOf(name).id, type: "message", sessionId: "s", payload });
    },
    timer(name: string, text: string, again?: string) {
      const payload = { text, due: new Date(at).toISOString(), timer: text, ...(again && { again }) };
      return inbox.add({ agentId: agentOf(name).id, type: "timer", sessionId: "s", payload });
    },
    news(name: string, from: string, text: string) {
      return inbox.add({ agentId: agentOf(name).id, type: "news", sessionId: "s", payload: { from, text } });
    },
    customer(name: string, text: string) {
      const scope = { customerId: "c", ticketId: "t", requestId: text };
      return inbox.add(scopedNews(agentOf(name), { from: "shop", text, scope }));
    },
    // The person acts: they give an agent another model, or sign in again.
    give(name: string, model: string) {
      log.setModel(agentOf(name).id, model);
      log.askAgain(agentOf(name).id, true);
    },
    mend: () => all.forEach(({ id }) => log.askAgain(id, true)),
    runs: (name: string) => log.runs(agentOf(name).id, 200).length,
    letter(name: string, given: Partial<AgentLetter>) {
      const payload = { task: "job:1", from: "dev", fromId: "d", mode: "result", ...given };
      return inbox.add({ agentId: agentOf(name).id, type: "agent", sessionId: "s", payload });
    },
    async until(minute: number, step = MINUTE / 2): Promise<void> {
      const { signal } = new AbortController();
      for (; at <= START + minute * MINUTE; at += step) {
        setSystemTime(at);
        await Promise.all(pass({ log, timers, wake }, new Set(), signal, new Date(at)));
      }
    },
    // What Iris said to the person, with the minute it was said at and the channel that takes it.
    told() {
      const said = all.flatMap(({ id }) => log.events({ agentId: id, kind: "out", type: "notice" }));
      return said.sort((one, other) => one.seq - other.seq).map((event) => {
        const { text, via } = event.payload as Notice;
        const minute = Math.floor((Date.parse(event.at) - START) / MINUTE);
        return { minute, text, via, run: event.runId };
      });
    },
  };
}
