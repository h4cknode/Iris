import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { drain, wake } from "../src/runtime/cycle.ts";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { openLog } from "../src/runtime/log/index.ts";
import type { Event, RunInput } from "../src/runtime/types.ts";
import { newHome, tidy } from "./playing.ts";

// What the log and the inbox make of work that gave way to the person: who can interrupt it, how it
// is taken up again after a process died, and that no interruption counts as a failure.
afterEach(tidy);

// A log and an inbox with one agent, whose runs do what they are told and ask no model.
function bare() {
  const log = openLog(join(newHome(), "iris.db"));
  const inbox = createInbox(log);
  const agent = log.createAgent({ name: "one", mission: "Work", workspace: "/", toolAssignments: [] });
  const add = (type: string, more: object = {}): Event =>
    inbox.add({ agentId: agent.id, type, sessionId: "s", payload: { text: type }, ...more });
  return { log, inbox, agent, add };
}

test("only what the person writes makes a run give way, and a bounded check is let finish", async () => {
  for (const [work, comes, gives] of [
    ["message", "message", true],
    ["news", "message", true],
    ["message", "timer", false],
    ["message", "news", false],
    ["watch", "message", false],
  ] as const) {
    const { log, inbox, agent, add } = bare();
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const monitor = { request: "r", source: "a page", until, zone: "UTC" };
    const about = { agentId: agent.id, sessionId: "s", text: "Watch it.", dueAt: until, again: null };
    if (work === "watch") add("timer", { monitorId: log.addTimer({ ...about, by: "agent", monitor }).id });
    else add(work);
    let gave: boolean | undefined;
    await wake(agent.id, { log, inbox, loop: async (input) => {
      add(comes);
      gave = input.giveWay();
    } });
    expect([work, comes, gave]).toEqual([work, comes, gives]);
    log.close();
  }
});

test("work that gives way spends no try, however often", async () => {
  const { log, inbox, agent, add } = bare();
  const work = add("news");
  const loop = (fails: boolean) => async (input: RunInput): Promise<void> => {
    if (input.events[0]!.id !== work.id) return;
    if (fails) throw new Error("no");
    add("message");
    input.giveWay();
  };
  for (let n = 0; n < 8; n += 1) await wake(agent.id, { log, inbox, loop: loop(false) });
  await wake(agent.id, { log, inbox, loop: loop(true) });
  expect(log.event(work.id)).toMatchObject({ state: "pending", attempts: 5 });
  log.close();
});

test("a process that dies as it answers leaves both, and the next one takes each up once", async () => {
  const { log, inbox, agent, add } = bare();
  const heard: string[] = [];
  const work = add("news");
  let wrote: Event | undefined;
  await wake(agent.id, { log, inbox, loop: async (input) => {
    wrote = add("message");
    input.giveWay();
  } });
  // The run that answers is begun and never ended, as a process killed there leaves it.
  const batch = inbox.next(agent.id)!;
  inbox.claim(batch, log.startRun({ agentId: agent.id, sessionId: "s", leaseMs: -1 }));
  expect(batch.events.map(({ id }) => id)).toEqual([wrote!.id]);
  await drain(agent.id, { log, inbox, loop: async (input) => {
    heard.push(...input.events.map(({ id }) => `${id === work.id ? "work" : "wrote"} ${input.resumes}`));
  } });
  expect(heard).toEqual(["wrote false", "work true"]);
  expect([work, wrote!].map(({ id }) => log.event(id)?.state)).toEqual(["done", "done"]);
  log.close();
});
