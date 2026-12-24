import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { messagesOf } from "../apps/remote/messages.ts";
import { createContext } from "../src/runtime/context/index.ts";
import { drain } from "../src/runtime/cycle.ts";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { openLog } from "../src/runtime/log/index.ts";
import { createOutbox } from "../src/runtime/outbox/index.ts";
import { createTimers } from "../src/runtime/timers/index.ts";
import type { Message, Timer, Turn } from "../src/runtime/types.ts";

// Words an agent leaves for an hour are told then by the timer itself: no run, no model, nothing to forget.
const homes: string[] = [];
afterEach(() => {
  setSystemTime();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

const at = (day: number, hour: number, minute = 0): Date => new Date(2026, 0, day, hour, minute);
const night = at(6, 2);

function home() {
  const folder = mkdtempSync(join(tmpdir(), "iris-says-"));
  homes.push(folder);
  setSystemTime(night);
  // Opened anew each time, as after a restart: what waits is in the log.
  const open = () => {
    const log = openLog(join(folder, "iris.db"));
    const inbox = createInbox(log);
    return { log, inbox, timers: createTimers(log, inbox, () => ["chat"]) };
  };
  const { log, inbox, timers } = open();
  const agent = log.createAgent({ name: "one", mission: "Work", workspace: "/", toolAssignments: [] });
  const wrote = (text: string, sessionId = "s", via?: string) =>
    inbox.add({ agentId: agent.id, type: "message", sessionId, payload: { text, ...(via && { via }) } });
  const leave = (when: string, text: string, given: Partial<Parameters<typeof timers.set>[0]> = {}): Timer =>
    timers.set({ agent, when, text, says: {}, by: "agent", sessionId: "s", ...given });
  const fire = (now: Date): Timer[] => {
    setSystemTime(now);
    return open().timers.fire(now);
  };
  const told = () => log.events({ agentId: agent.id, kind: "out", type: "message" })
    .map(({ payload, sessionId, runId, state }) => {
      const { text, via = "terminal", unasked } = payload as Message;
      return { text, via, unasked, sessionId, runId, state };
    });
  return { log, inbox, timers, agent, wrote, leave, fire, told };
}

test("what is noticed at night is told in the morning, together, with no run and nobody woken", () => {
  const { log, agent, wrote, leave, fire, told } = home();
  wrote("Keep an eye on the house.", "s", "chat");
  wrote("And on the shop.", "other");
  leave("at 8:30", "The boiler lost pressure at 2.", { title: "Boiler" });
  leave("at 8:30", "The parcel arrives today.");
  leave("at 8:30", "The shop is out of milk.", { sessionId: "other" });
  expect(fire(at(6, 8, 29))).toEqual([]);
  expect(fire(at(6, 8, 30))).toHaveLength(3);
  expect(fire(at(6, 8, 31))).toEqual([]);
  const each = { runId: null, state: "pending", unasked: true } as const;
  expect(told()).toEqual([
    { ...each, via: "chat", sessionId: "s",
      text: "The boiler lost pressure at 2.\n\nThe parcel arrives today." },
    { ...each, text: "The shop is out of milk.", via: "terminal", sessionId: "other" },
  ]);
  expect(log.events({ agentId: agent.id, kind: "in", type: "timer" })).toEqual([]);
  expect(log.timers()).toEqual([]);
  // It counts among what the agent wrote without being asked.
  expect(createOutbox(log).unasked(agent.id).by).toEqual({ chat: 1, terminal: 1 });
});

test("it goes where the agent named, and to the terminal when that way is gone", () => {
  const { leave, fire, told, wrote } = home();
  wrote("Tell me on the chat.");
  leave("at 7:00", "Take the keys.", { says: { via: "chat" } });
  leave("at 7:05", "Take the bag.", { says: { via: "gone" } });
  leave("at 7:10", "Take the dog.");
  for (const minute of [0, 5, 10]) fire(at(6, 7, minute));
  expect(told().map(({ via }) => via)).toEqual(["chat", "terminal", "terminal"]);
});

test("changed by its agent, it goes the way the change names, or where they last wrote", async () => {
  const { agent, timers, leave, wrote, fire, told } = home();
  wrote("Tell me on the chat.", "s", "chat");
  const { id } = leave("every day at 7:00", "Take the keys.", { says: { via: "terminal" } });
  const [set] = timers.tools(agent, undefined, ["chat"]);
  const change = (given: object) => set!.run(
    { replaces: id, when: "every day at 7:00", title: "Keys", ...given }, "/", new AbortController().signal);
  fire(at(6, 7));
  await change({ say: "Take the keys and the bag." });
  fire(at(7, 7));
  await change({ say: "Take the bag.", via: "terminal" });
  fire(at(8, 7));
  expect(told().map(({ text, via }) => [text, via])).toEqual([
    ["Take the keys.", "terminal"], ["Take the keys and the bag.", "chat"], ["Take the bag.", "terminal"],
  ]);
});

test("told late, it says what moment it was for, the last one that came", () => {
  const { agent, timers, leave, fire, told } = home();
  leave("at 9:00", "The call is in ten minutes.");
  const { id } = leave("every weekday at 17:30", "Write down your hours.", { sessionId: "work" });
  fire(at(9, 12));
  expect(told().map(({ text }) => text)).toEqual([
    "The call is in ten minutes.\n(This was for Tue 6 Jan, 09:00.)",
    "Write down your hours.\n(This was for Thu 8 Jan, 17:30.)",
  ]);
  // The two before it passed in silence, and the calendar says so.
  expect(timers.history(agent, id, 9)).toMatchObject([
    { at: at(8, 17, 30).toISOString(), state: "done" },
    { at: at(6, 17, 30).toISOString(), to: at(7, 17, 30).toISOString(), times: 2, state: "skipped" },
  ]);
  fire(at(9, 17, 30));
  expect(told().at(-1)?.text).toBe("Write down your hours.");
});

test("the same rhythm given again with other words does not put off the turn on its way", async () => {
  const { agent, timers, leave, fire, told } = home();
  const { id } = leave("every 2h", "Drink some water.");
  setSystemTime(at(6, 3, 30));
  const [set] = timers.tools(agent, undefined, []);
  const given = { replaces: id, when: "every 2h", say: "Drink a glass of water.", title: "Water" };
  await set!.run(given, "/", new AbortController().signal);
  fire(at(6, 4));
  expect(told().map(({ text }) => text)).toEqual(["Drink a glass of water."]);
  // Another rhythm begins from now.
  await set!.run({ ...given, when: "every 3h" }, "/", new AbortController().signal);
  expect(timers.waiting(agent)[0]?.dueAt).toBe(at(6, 7).toISOString());
});

test("an agent waits a minute at least, and so does what repeats, whoever sets it", () => {
  const { leave } = home();
  expect(() => leave("in 30s", "Now.")).toThrow("the shortest wait is one minute");
  expect(leave("in 1m", "Soon.").dueAt).toBe(at(6, 2, 1).toISOString());
  expect(leave("in 30s", "Now.", { by: "person" }).again).toBeNull();
  expect(() => leave("every 30s", "Now.", { by: "person" })).toThrow("the shortest wait is one minute");
});

test("words that were cancelled or are held are not told", () => {
  const { agent, timers, leave, fire, told } = home();
  timers.cancel(agent, leave("at 9:00", "It rains.").id);
  timers.hold(agent, leave("every day at 9:00", "Water the plants.").id, true);
  fire(at(6, 9));
  expect(told()).toEqual([]);
  const [held] = timers.waiting(agent);
  timers.runNow(agent, held!.id);
  expect(told()).toMatchObject([{ text: "Water the plants." }]);
});

test("the calendar and the app show what was told, and the agent hears of it when next woken", async () => {
  const { log, inbox, agent, timers, leave, fire, wrote } = home();
  const { id } = leave("at 9:00", "The meeting moved to noon.", { title: "Meeting" });
  leave("at 9:00", "Bring the contract.");
  fire(at(6, 9));
  const [day] = timers.agenda([at(6, 0), at(7, 0)]);
  expect(day).toMatchObject([
    { timer: id, title: "Meeting", state: "done", text: "The meeting moved to noon." },
    { title: "Bring the contract", state: "done" },
  ]);
  expect(timers.history(agent, id, 5)).toMatchObject([{ said: "The meeting moved to noon.", state: "done" }]);

  wrote("Which room?");
  let turns: readonly Turn[] = [];
  await drain(agent.id, { log, inbox, async loop(input) {
    ({ turns } = createContext().build({ agent, events: input.history() }));
  } });
  expect(turns).toHaveLength(1);
  expect((turns[0] as { text: string }).text).toMatch(
    /A timer told them this here, in the words you had left.*noon\.\n\nBring the contract\.\].*room\?$/s);
  const events = log.events({ agentId: agent.id, sessionId: "s" });
  const none = new Set<string>();
  const around = { byPerson: () => true, busy: none, waiting: none, flight: null };
  expect(messagesOf(events, around)[0]).toMatchObject({ from: "agent", timer: true });
});

test("an agent leaves words with its timer tool, and is told what it may give", async () => {
  const { log, agent, timers } = home();
  const events = [{ type: "message", id: "m" }] as never;
  const input = { run: { sessionId: "s" }, events } as never;
  const tool = (ways: string[]) => timers.tools(agent, input, ways).find(({ name }) => name === "set_timer")!;
  const { signal } = new AbortController();
  const set = (given: Record<string, unknown>, ways = ["chat"]) =>
    tool(ways).run({ when: "at 9:00", title: "Dentist", ...given }, "/", signal);
  expect(await set({ say: "Dentist at ten.", via: "chat" }))
    .toMatch(/^Set: the person is told this in 7 hours\. Its id/);
  expect(log.timers()).toMatchObject([{ text: "Dentist at ten.", says: { via: "chat" }, sessionId: "s" }]);
  for (const wrong of [{}, { say: "One.", about: "Two." }, { about: "Look.", via: "chat" },
    { say: "One.", via: "pigeon" }, { say: "One.", source: "x", until: "friday" }, { say: " " }]) {
    expect(set(wrong)).rejects.toThrow();
  }
  expect(Object.keys(tool([]).input.properties)).not.toContain("via");
  expect(await timers.tools(agent, input).find(({ name }) => name === "timers")!.run({}, "/", signal))
    .toMatch(/once, set by the agent, told to the person as it is: Dentist\. Dentist at ten\.$/);
});
