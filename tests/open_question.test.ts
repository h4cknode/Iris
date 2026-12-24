import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { openLog } from "../src/runtime/log/index.ts";
import type { Event, Question } from "../src/runtime/types.ts";
import { at, call, newHome, step, tidy } from "./playing.ts";

// A question left open holds up nothing but what depends on it. Calls that wait for a yes still hold
// all the rest, and with more than one question open no yes in words is taken for leave.
afterEach(tidy);

type One = ReturnType<typeof at>;

// A timer of a conversation goes off, and whoever keeps the agent awake looks at what waits.
async function goesOff(one: One, text: string, sessionId = "s"): Promise<void> {
  const { agent, iris } = one;
  const timer = iris.timers.set({ agent, text, when: "in 1h", by: "person", sessionId });
  iris.timers.runNow(agent, timer.id);
  await one.chat.send("");
}

const questions = (one: One): Event[] => one.events({ kind: "out", type: "question" });
const open = (one: One): string[] => questions(one).filter(({ state }) => state !== "done")
  .map(({ payload }) => (payload as Question).text.split("\n")[0]!);
const read = (one: One): unknown[] => one.events({ type: "assent" }).map(({ payload }) => payload);

// What a timer's agent has to say it sends. The words its run then ends with reach nobody.
const DENTIST = "The dentist is at nine.";
const reminds = [call("send", { text: DENTIST, final: true }), { text: "Reminded." }];
const FOLDER = "Use the new folder?";
const ask = call("ask", { text: FOLDER });
const TOOLS = { toolAssignments: ["shell", "ask", "send"] };
const YES = { calls: [{ id: "yes", name: "decide", input: { leave: true } }] };

test("a timer is worked on while a question waits, and the question stays open", async () => {
  const one = at([ask, ...reminds, { text: "The new one, then." }], TOOLS);
  await one.chat.send("Sort the photos.");
  await goesOff(one, "Remind them of the dentist.");
  expect(one.said()).toEqual([FOLDER, DENTIST]);
  expect(open(one)).toEqual([FOLDER]);
  await one.chat.send("The new one.");
  expect(one.said().at(-1)).toBe("The new one, then.");
  expect(open(one)).toEqual([]);
});

test("a call that waits for a yes holds the timers of its conversation, and runs once", async () => {
  const turns = [step(1), { text: "Watered." }, YES, { text: "Published." }, ...reminds];
  const one = at(turns, { ...TOOLS, profile: "build" });
  await one.chat.send("Publish the site.");
  await goesOff(one, "Remind them of the dentist.");
  expect([one.requests.length, one.waiting(), one.steps()]).toEqual([1, 1, ""]);
  await goesOff(one, "Water the plants.", "t");
  expect([one.requests.length, one.waiting(), one.steps()]).toEqual([2, 1, ""]);
  await one.chat.send("Go ahead.");
  expect(one.steps()).toBe("1");
  expect(one.said().slice(1)).toEqual(["Published.", DENTIST]);
});

test("with two questions open, a yes in words runs nothing", async () => {
  const one = at([ask, step(1), { text: "Which of the two?" }], { ...TOOLS, profile: "build" });
  await one.chat.send("Sort the photos.");
  await goesOff(one, "Clean up.");
  expect(open(one)).toHaveLength(2);
  await one.chat.send("Yes.");
  expect(read(one)).toMatchObject([{ yes: false }]);
  expect([one.steps(), one.said().at(-1)]).toEqual(["", "Which of the two?"]);
});

test("a yes after a reminder is no yes to what was asked before it, and the agent is told why", async () => {
  const one = at([step(1), { text: "Did you mean the photos?" }], { ...TOOLS, profile: "build" });
  await one.chat.send("Sort the photos.");
  // Told with no run: the calls that wait hold every other timer of the conversation.
  const { agent, iris } = one;
  const says = { agent, text: DENTIST, says: {}, when: "in 1h", by: "agent", sessionId: "s" } as const;
  iris.timers.runNow(agent, iris.timers.set(says).id);
  expect(one.said().at(-1)).toBe(DENTIST);
  await one.chat.send("Yes, I will be there.");
  expect(read(one)).toMatchObject([{ yes: false, unsure: true }]);
  expect(one.steps()).toBe("");
  const results = one.requests.at(-1)!.turns.flatMap((turn) => turn.role === "tool" ? turn.results : []);
  expect(results.at(-1)?.output).toContain("their words do not say which they answer");
});

test("a yes given with a control runs what it was for, and leaves the other question open", async () => {
  const one = at([ask, step(1), { text: "Clean." }], { ...TOOLS, profile: "build" });
  await one.chat.send("Sort the photos.");
  await goesOff(one, "Clean up.");
  await one.chat.answer(questions(one)[1]!.id, "Yes", true);
  expect([one.steps(), one.said().at(-1)]).toEqual(["1", "Clean."]);
  expect(open(one)).toEqual([FOLDER]);
});

test("a letter it proposed is not sent on a yes that may be for another question", async () => {
  const letter = "Send to dev: Check R-418.";
  const one = at([
    ask,
    call("ask", { text: letter }),
    call("message_agent", { to: "dev", text: "Check R-418." }),
    { text: "Which of the two?" },
  ], { toolAssignments: ["ask", "message_agent"] });
  const { mission, workspace, profile } = one.agent;
  const dev = one.iris.createAgent({ name: "dev", mission, workspace, profile });
  await one.chat.send("Sort the photos.");
  await goesOff(one, "Have dev check it.");
  expect(open(one)).toEqual([FOLDER, letter]);
  await one.chat.send("Yes.");
  expect(read(one)).toMatchObject([{ yes: false }]);
  expect(one.iris.events({ agentId: dev.id })).toHaveLength(0);
  expect(one.said().at(-1)).toBe("Which of the two?");
});

test("what another agent answers waits behind any question", async () => {
  const one = at([
    call("message_agent", { to: "dev" }),
    ask,
    { text: "R-418 is in order." },
    { text: "The new one, then." },
    { text: "Dev says it is in order." },
  ], { toolAssignments: ["ask", "message_agent"] });
  const { mission, workspace, profile } = one.agent;
  const dev = one.iris.createAgent({ name: "dev", mission, workspace, profile });
  await one.chat.send("Send to dev: Check R-418.");
  await one.iris.terminal(dev, { sessionId: "d", show() {} }).send("");
  await one.chat.send("");
  expect([one.said(), one.waiting()]).toEqual([[FOLDER], 1]);
  await one.chat.send("The new one.");
  expect(one.said().slice(1)).toEqual(["The new one, then.", "Dev says it is in order."]);
});

test("however much waits in a long conversation, what comes next is found without reading it", () => {
  const log = openLog(join(newHome(), "iris.db"));
  const agent = log.createAgent({ name: "one", mission: "Work", workspace: "/", toolAssignments: [] });
  const where = { agentId: agent.id, sessionId: "s" };
  const text = "word ".repeat(40);
  log.tx(() => {
    for (let i = 0; i < 8_000; i += 1) log.append({ ...where, kind: "step", type: "note", payload: text });
    for (let i = 0; i < 40; i += 1) log.append({ ...where, kind: "in", type: "news", payload: { text } });
  });
  // Asked after every step of a run, and ten times a second by whoever keeps the agents awake.
  const lasts = (work: () => unknown): number => {
    const from = performance.now();
    work();
    return performance.now() - from;
  };
  const five = (): void => { for (let i = 0; i < 5; i += 1) log.nextInput(agent.id); };
  // The best of three: a machine that stops for a moment slows one round, not all of them.
  const asked = Math.min(lasts(five), lasts(five), lasts(five));
  expect(asked).toBeLessThan(lasts(() => log.events(where)));
  log.close();
});
