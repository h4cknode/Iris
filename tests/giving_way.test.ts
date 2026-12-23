import { afterEach, expect, test } from "bun:test";
import { resumedOn, STOPPED_WITH_WORK, waitsOn } from "../src/runtime/context/told.ts";
import type { Event } from "../src/runtime/types.ts";
import { at, call, step, tidy } from "./playing.ts";

// Whoever writes while an agent works is answered between two steps of the work, which then goes on
// from where it stands. Nothing is done twice, and what the model has read never changes.
afterEach(tidy);

// What Iris tells the agent, as the context words it.
const told = (words: (event: Event) => string, payload: object | null = null) => words({ payload } as Event);
const FIRST = told(waitsOn);
const STILL = told(waitsOn, { again: true });
const BACK = told(resumedOn);
const BACK_UNHEARD = told(resumedOn, { unheard: true });

test("whoever writes is answered between two steps, and the work goes on from there", async () => {
  const one = at([
    step(1),
    () => { one.chat.post("Where are you?"); return step(2); },
    { text: "Two of three." },
    step(3),
    { text: "All three are done." },
  ]);
  await one.chat.send("Do the three steps.");
  expect(one.said()).toEqual(["Two of three.", "All three are done."]);
  expect(one.steps()).toBe("1\n2\n3");
  expect(one.last(2)).toEndWith(FIRST);
  expect(one.last(3)).toEndWith(BACK);
  expect(one.waiting()).toBe(0);
  // Each request begins with all of the one before: a service finds again what it has read.
  for (const [n, { turns }] of one.requests.slice(1).entries()) {
    const before = [...one.requests[n]!.turns];
    const joined = before.at(-1)!.role === "user" ? before.slice(0, -1) : before;
    expect(turns.slice(0, joined.length)).toEqual(joined);
  }
});

test("while it looks something up to answer, what it owes them stands last again", async () => {
  const one = at([
    () => { one.chat.post("Who keeps the keys?"); return step(1); },
    call("shell", { command: "echo Pietro" }),
    { text: "Pietro does." },
    { text: "Done." },
  ]);
  await one.chat.send("Do the step.");
  expect(one.last(1)).toEndWith(FIRST);
  expect(one.last(2)).toBe(STILL);
  expect(one.said()).toEqual(["Pietro does.", "Done."]);
});

test("a whole answer sent with the tool ends that run, and the work reports in its own", async () => {
  const one = at([
    () => { one.chat.post("Where are you?"); return step(1); },
    call("send", { text: "One of two.", final: true }),
    step(2),
    { text: "Both are done." },
  ], { toolAssignments: ["shell", "send"] });
  await one.chat.send("Do the two steps.");
  expect(one.said()).toEqual(["One of two.", "Both are done."]);
  expect(one.requests).toHaveLength(4);
});

test("a line written in another conversation is heard as well, and each keeps to its own", async () => {
  const one = at([
    () => { other.post("Anna's number?"); return step(1); },
    { text: "It is in the book." },
    { text: "Done." },
  ]);
  const other = one.iris.terminal(one.agent, { sessionId: "other", show() {} });
  await one.chat.send("Do the step.");
  expect(one.events({ kind: "out" }).map(({ sessionId }) => sessionId)).toEqual(["other", "s"]);
  // Nothing is said there of work that belongs to another conversation.
  expect(one.last(1)).not.toContain(FIRST);
  expect(one.last(2)).toEndWith(BACK);
});

test("a second line while it answers the first is heard too, then what was left last goes on", async () => {
  const one = at([
    () => { one.chat.post("Who keeps the keys?"); return step(1); },
    () => { one.chat.post("And the car?"); return call("shell", { command: "echo keys" }); },
    { text: "Anna has the car." },
    { text: "Pietro keeps the keys." },
    step(2),
    { text: "Both are done." },
  ]);
  await one.chat.send("Do the two steps.");
  expect(one.said()).toEqual(["Anna has the car.", "Pietro keeps the keys.", "Both are done."]);
  expect(one.steps()).toBe("1\n2");
  // What each run had in hand, in the order they ran: the work and the two lines, in and out again.
  const lines = one.events({ kind: "in" }).map(({ id }) => id);
  const woke = one.events({ type: "woke" })
    .flatMap(({ payload }) => (payload as { events: string[] }).events);
  expect(woke.map((id) => lines.indexOf(id))).toEqual([0, 1, 2, 1, 0]);
});

test("a stop asked for beside a line stops the work, and the line is still answered", async () => {
  const one = at([
    () => { one.chat.post("Leave it. What time is it?"); one.chat.stop(); return step(1); },
    { text: "Three." },
  ]);
  await one.chat.send("Do the step.");
  await one.chat.send("");
  expect(one.iris.runs(one.agent.id).map(({ outcome }) => outcome)).toEqual(["stopped", "message"]);
  expect(one.said()).toEqual(["Three."]);
});

test("a stop while it answers ends the paused work too, and the agent is told of both", async () => {
  const one = at([
    () => { one.chat.post("Sum up the first."); return step(1); },
    () => { one.chat.stop(); return call("shell", { command: "echo reading" }); },
    { text: "Tirana." },
  ]);
  await one.chat.send("Do the two steps.");
  expect(one.iris.runs(one.agent.id).at(-1)?.outcome).toBe("stopped");
  expect([one.waiting(), one.requests.length]).toEqual([0, 2]);
  await one.chat.send("The capital of Albania?");
  expect(one.last(2)).toContain(STOPPED_WITH_WORK);
  expect(one.said()).toEqual(["Tirana."]);
});

test("a stop in another conversation leaves the paused work to go on", async () => {
  const one = at([
    () => { other.post("Anna's number?"); return step(1); },
    () => { other.stop(); return call("shell", { command: "echo looking" }); },
    step(2),
    { text: "Both are done." },
  ]);
  const other = one.iris.terminal(one.agent, { sessionId: "other", show() {} });
  await one.chat.send("Do the two steps.");
  expect(one.events({ type: "stopped" }).map(({ payload }) => payload)).toEqual([null]);
  expect(one.said()).toEqual(["Both are done."]);
});

test("work that nobody asked for goes on in silence, and the agent is told so", async () => {
  const one = at([
    { text: "Hello." },
    () => { one.chat.post("What time is it?"); return step(1); },
    { text: "Three." },
    { text: "All in order." },
  ]);
  await one.chat.send("Hello.");
  one.iris.notify(one.agent, { from: "mail", text: "A letter came." });
  await one.chat.send("");
  expect(one.last(3)).toEndWith(BACK_UNHEARD);
  expect(one.said()).toEqual(["Hello.", "Three."]);
});

test("a call that needs their yes holds the paused work, and runs once", async () => {
  const one = at([
    () => { one.chat.post("Clean up."); return call("write", { path: "a.txt", content: "a" }); },
    step(1),
    { text: "Cleaned." },
    call("write", { path: "b.txt", content: "b" }),
    { text: "Both are written." },
  ], { profile: "build", toolAssignments: ["shell", "write"] });
  await one.chat.send("Write the two files.");
  const [request] = one.iris.asked(one.agent.id);
  expect([one.requests.length, one.waiting(), one.steps()]).toEqual([2, 1, ""]);
  await one.chat.answer(request!.id, "Yes", true);
  expect(one.steps()).toBe("1");
  // With the yes in hand it does what it was for: nothing tells it to answer and stop there.
  expect(one.last(2)).not.toContain(FIRST);
  expect(one.said().slice(1)).toEqual(["Cleaned.", "Both are written."]);
});

test("a call already run on their yes is not run again when its work is taken up", async () => {
  const FILE = { path: "a.txt", content: "a" };
  for (const control of [true, false]) {
    const one = at([
      step(1),
      ...(control ? [] : [{ calls: [{ id: "yes", name: "decide", input: { leave: true } }] }]),
      () => { one.chat.post("Where are you?"); return call("write", FILE); },
      { text: "Nearly there." },
      { text: "All is done." },
    ], { profile: "build", toolAssignments: ["shell", "write"] });
    await one.chat.send("Do the step.");
    if (control) await one.chat.answer(one.iris.asked(one.agent.id)[0]!.id, "Yes", true);
    else await one.chat.send("Go ahead.");
    expect(one.said().slice(1)).toEqual(["Nearly there.", "All is done."]);
    expect(one.steps()).toBe("1");
  }
});

test("leave to write to another agent outlives the interruption", async () => {
  const one = at([
    () => { one.chat.post("Where are you?"); return step(1); },
    { text: "About to write." },
    call("message_agent", { to: "dev" }),
    { text: "Sent." },
  ], { toolAssignments: ["shell", "message_agent"] });
  const { mission, workspace, profile } = one.agent;
  const dev = one.iris.createAgent({ name: "dev", mission, workspace, profile });
  await one.chat.send("Send to dev: Check R-418.");
  const letters = one.iris.events({ agentId: dev.id, kind: "in" });
  expect(letters.map(({ payload }) => (payload as { text: string }).text)).toEqual(["Check R-418."]);
});

test("a conversation summed up after the answer still goes back to the work", async () => {
  const one = at([
    () => { one.chat.post("Where are you?"); return step(1); },
    { text: "One of two.", read: 95_000 },
    { text: "They want two steps, and one is done." },
    step(2),
    { text: "Both are done." },
  ]);
  await one.chat.send("Do the two steps.");
  expect(one.events({ type: "summary" })).toHaveLength(1);
  expect(JSON.stringify(one.requests[3]!.turns)).toContain("and one is done.");
  expect(one.last(3)).toContain(BACK);
  expect(one.said().at(-1)).toBe("Both are done.");
});

test("a job another agent gave is finished before its worker's person is heard", async () => {
  const tools = ["shell", "message_agent"];
  const one = at([
    { text: "Hello." },
    call("message_agent", { to: "dev" }),
    { text: "Asked." },
    () => { own.post("How are you?"); return step(1); },
    { text: "The room is booked." },
    { text: "Well." },
    { text: "Dev booked it." },
  ], { toolAssignments: tools });
  const { mission, workspace, profile } = one.agent;
  const dev = one.iris.createAgent({ name: "dev", mission, workspace, profile, toolAssignments: tools });
  const own = one.iris.terminal(dev, { sessionId: "d", show() {} });
  await own.send("Hello.");
  await one.chat.send("Send to dev: Book the room.");
  await own.send("");
  await one.chat.send("");
  const log = one.iris.events({ agentId: dev.id });
  expect(log.filter(({ type }) => type === "gave_way")).toHaveLength(0);
  expect(log.filter(({ kind }) => kind === "out").map(({ payload }) => payload)).toMatchObject([
    { text: "Hello." }, { text: "Well." },
  ]);
  expect(one.said().at(-1)).toBe("Dev booked it.");
});
