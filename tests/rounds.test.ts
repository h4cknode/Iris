import { afterEach, expect, test } from "bun:test";
import { comesRound } from "../src/runtime/loop/rounds.ts";
import type { Event, RunInput, Timer } from "../src/runtime/types.ts";
import { at, call, tidy } from "./playing.ts";
import type { Played } from "./playing.ts";

// What wakes an agent again and again: what it cannot see of it by itself is told to it.
afterEach(tidy);

const TOOLS = { toolAssignments: ["send", "set_timer", "timers"] };
type One = ReturnType<typeof at>;

const daily = ({ iris, agent }: One, text: string, title?: string): Timer =>
  iris.timers.set({ agent, by: "person", when: "every day at 9:00", text, title, sessionId: "s" });
// The timer goes off, and its agent works.
const goesOff = async (one: One, timer: Timer): Promise<void> => {
  one.iris.timers.runNow(one.agent, timer.id);
  await one.chat.send("");
};

test("whoever answers a daily brief is answering a timer, and the agent hears that it repeats", async () => {
  const one = at([
    { text: "Hello." },
    call("send", { text: "Five things from the news." }),
    { text: "" },
    call("timers", {}),
    { text: "No sport from now on." },
    { text: "You are welcome." },
  ], TOOLS);
  await one.chat.send("Hello.");
  const brief = daily(one, "Read the news and send the five that matter.", "Morning news");
  await goesOff(one, brief);
  await one.chat.send("No more sport, please.");
  const read = one.last(3);
  expect(read).toContain("No more sport, please.");
  expect(read).toContain(`your timer “Morning news” (${brief.id}), which comes round again every day`);
  // It says so once: what they write next answers the agent, not the timer.
  await one.chat.send("Thanks.");
  expect(one.events({ type: "comes_round" })).toHaveLength(1);
});

test("a timer whose work was cut and taken up again is still the one behind what it told them", () => {
  const event = (seq: number, kind: string, type: string, runId: string | null, payload: object): Event =>
    ({ id: `e${seq}`, seq, kind, type, runId, payload }) as unknown as Event;
  // The first run told them and never came to its end. The timer names the last one that took it up.
  const history = [
    event(1, "in", "timer", "second", { timer: "brief", text: "Read the news." }),
    event(2, "step", "woke", "first", { events: ["e1"] }),
    event(3, "out", "message", "first", { text: "Five things from the news." }),
    event(4, "step", "woke", "second", { events: ["e1"] }),
  ];
  const events = [event(5, "in", "message", "third", { text: "No more sport, please." })];
  const round = { title: "Morning news", again: "every day at 09:00" };
  const input = { agent: {}, events, history: () => history } as unknown as RunInput;
  expect(comesRound(input, { round: () => round } as never)).toMatchObject({ timer: "brief", said: "e3" });
});

test("words left with a timer change where they are", async () => {
  let id = "";
  const one = at([
    call("set_timer", { when: "every day at 9:00", say: "Take two pills.", title: "Pills" }),
    { text: "Set." },
    () => call("set_timer", { replaces: id, when: "every day at 8:00", say: "One pill.", title: "Pill" }),
    { text: "Changed." },
  ], TOOLS);
  await one.chat.send("Remind me of my two pills at 9.");
  id = one.iris.timers.waiting(one.agent)[0]!.id;
  await one.chat.send("One pill from now on, at 8.");
  expect(one.iris.timers.waiting(one.agent)).toMatchObject([
    { id, text: "One pill.", title: "Pill", again: { at: "08:00" }, says: {} },
  ]);
});

test("a timer is changed whole and keeps its id", async () => {
  let id = "";
  const change = (input: object): Played => () => call("set_timer", { replaces: id, ...input });
  const one = at([
    change({ when: "every weekday at 8:00", about: "Read the news, without sport.", title: "News" }),
    change({ when: "every day at 9:00", say: "Take the pills.", title: "Pills" }),
    { text: "Changed." },
  ], TOOLS);
  const brief = daily(one, "Read the news.", "Morning news");
  id = brief.id;
  await one.chat.send("On weekdays at 8, and no sport.");
  expect(one.iris.timers.waiting(one.agent)).toMatchObject([
    { id, title: "News", text: "Read the news, without sport.", again: expect.anything() },
  ]);
  const results = one.events({ type: "tool_result" }).map(({ payload }) => payload as { output: string });
  expect(results[0]!.output).toContain(`Changed: ${id}`);
  expect(results[1]!.output).toContain("two kinds");
});

test("a timer that woke its agent for nothing ten times is said to have, once", async () => {
  const silent: Played[] = Array.from({ length: 13 }, () => ({ text: "Nothing new." }));
  const one = at([{ text: "Hello." }, ...silent], TOOLS);
  await one.chat.send("Hello.");
  const watch = daily(one, "Look whether the parcel moved.");
  for (let round = 0; round < 10; round += 1) await goesOff(one, watch);
  expect(one.events({ type: "went_unheard" })).toEqual([]);
  await goesOff(one, watch);
  expect(one.events({ type: "went_unheard" })).toMatchObject([{ payload: { times: 10, by: "timer" } }]);
  expect(one.last(11)).toContain("The last 10 times this woke you, since ");
  await goesOff(one, watch);
  expect(one.events({ type: "went_unheard" })).toHaveLength(1);
});

test("one round that told the person something begins the count anew", async () => {
  const silent = (times: number): Played[] => Array.from({ length: times }, () => ({ text: "Nothing new." }));
  const one = at([
    { text: "Hello." }, ...silent(6), call("send", { text: "It moved." }), { text: "" }, ...silent(6),
  ], TOOLS);
  await one.chat.send("Hello.");
  const watch = daily(one, "Look whether the parcel moved.");
  for (let round = 0; round < 13; round += 1) await goesOff(one, watch);
  expect(one.events({ type: "went_unheard" })).toEqual([]);
});

test("a round that told the person something and then gave way to them was not for nothing", async () => {
  const silent = (times: number): Played[] => Array.from({ length: times }, () => ({ text: "Nothing new." }));
  const one = at([
    { text: "Hello." }, ...silent(9),
    call("send", { text: "It moved." }),
    () => {
      void one.chat.send("Where is it?");
      return call("timers", {});
    },
    { text: "At the depot." },
    // The work it goes back to has nothing to add: that is the run the timer names from now on.
    { text: "" }, ...silent(1),
  ], TOOLS);
  await one.chat.send("Hello.");
  const watch = daily(one, "Look whether the parcel moved.");
  for (let round = 0; round < 10; round += 1) await goesOff(one, watch);
  await one.chat.send("");
  expect(one.events({ type: "resumed" })).toHaveLength(1);
  await goesOff(one, watch);
  expect(one.events({ type: "went_unheard" })).toEqual([]);
});
