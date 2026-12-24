import { afterEach, expect, test } from "bun:test";
import type { Agent, AgentLetter } from "../src/runtime/types.ts";
import { at, call, step, tidy } from "./playing.ts";

// One agent among others: what it can know of them, and what of the person's words goes with its letters.
afterEach(tidy);

const TOOLS = { toolAssignments: ["ask", "send", "message_agent", "list_agents"] };
type One = ReturnType<typeof at>;

const peer = (one: One, name: string): Agent => {
  const { mission, workspace, profile } = one.agent;
  return one.iris.createAgent({ name, mission, workspace, profile, toolAssignments: ["ask"] });
};
// The person at the terminal of another agent.
const personAt = (one: One, other: Agent) => one.iris.terminal(other, { sessionId: other.name, show() {} });
// What the last tool the agent used handed back.
const result = (one: One): string =>
  (one.events({ type: "tool_result" }).at(-1)!.payload as { output: string }).output;
const letter = (one: One, to: Agent): AgentLetter =>
  one.iris.events({ agentId: to.id, kind: "in", type: "agent" }).at(-1)!.payload as AgentLetter;
const nowOf = (one: One): Record<string, string> => Object.fromEntries(
  (JSON.parse(result(one)) as { name: string; now: string }[]).map(({ name, now }) => [name, now]));

test("it sees who can take work up now, and who cannot and why", async () => {
  const one = at([
    call("ask", { text: "Which folder?" }),
    { text: "Hello." },
    call("ask", { text: "Which lamp?" }),
    call("list_agents", {}),
    { text: "I looked." },
  ], TOOLS);
  const [dev, lab, home] = [peer(one, "dev"), peer(one, "lab"), peer(one, "home")];
  await personAt(one, dev).send("Sort them.");
  // A model that is not there any more: the agent cannot say so itself.
  one.iris.setModel(lab.id, "gone/large");
  await personAt(one, lab).send("Measure it.");
  // A question in another conversation than the one a job would join is not in its way.
  await personAt(one, home).send("Hello.");
  await one.iris.terminal(home, { sessionId: "other", show() {} }).send("Fix the lamp.");
  await one.chat.send("Who is free?");
  expect(nowOf(one)).toEqual({
    dev: "waits for the person's answer, for 1 min: a job given to it waits behind that.",
    lab: "cannot work, for 1 min: The model gone/large is not there: nothing here brings it. Put that " +
      "right (iris models), or choose another. The person has to put it right, and it goes on by itself " +
      "after that.",
    home: "free",
  });
  // What they are at work on stays between each of them and the person.
  expect(result(one)).not.toMatch(/Which|lamp|Sort them|Measure it/);
  one.iris.deleteAgent(lab);
});

test("the person's own words go with a letter, with what they answer, whatever it says", async () => {
  const one = at([
    call("send", { text: "The living room is at 17 degrees. Shall I have home raise it?" }),
    { text: "" },
    { text: "Understood." },
    call("message_agent", { to: "home", text: "Raise the living room by two degrees." }),
    { text: "It is on its way." },
  ], TOOLS);
  const home = peer(one, "home");
  await one.chat.send("How warm is it?");
  await one.chat.send("Delegate on your own");
  await one.chat.send("Yes, but never above 20.");
  const { person, text } = letter(one, home);
  expect(text).toBe("Raise the living room by two degrees.");
  expect(person).toMatchObject({ text: "Yes, but never above 20.", before: "Understood." });
});

test("the agent a letter goes to reads the person's words as theirs, and as no yes to a call", async () => {
  const one = at([
    { text: "Shall I have home raise it to 20?" },
    call("message_agent", { to: "home", text: "Set the living room to 20." }),
    { text: "On its way." },
    { text: "Set to 20." },
  ], TOOLS);
  const home = peer(one, "home");
  await one.chat.send("Delegate on your own");
  await one.chat.send("Yes, until midnight.");
  await personAt(one, home).send("");
  const read = one.last(3);
  expect(read).toContain("Set the living room to 20.\n[Iris, from one's log: what the person wrote to it");
  expect(read).toContain('The last thing one had told them: "Shall I have home raise it to 20?".');
  expect(read).toContain("A call that waits for their yes still waits for it.]\nYes, until midnight.");
  expect(read).toContain("It is not the person's approval.");
});

test("a letter in the person's own words is said to be theirs once, and a timer's carries none", async () => {
  const one = at([
    call("message_agent", { to: "home" }),
    { text: "On its way." },
    { text: "Done." },
    { text: "Leave noted." },
    { text: "Home did it." },
    call("message_agent", { to: "home", text: "Close the blinds." }),
    { text: "" },
  ], TOOLS);
  const home = peer(one, "home");
  await one.chat.send("Send to home: Open the blinds.");
  await personAt(one, home).send("");
  expect(one.last(2)).toContain("Open the blinds.\n[Iris, from one's log: the person wrote these words");
  expect(one.last(2).split("Open the blinds.")).toHaveLength(2);
  await one.chat.send("Delegate on your own");
  await one.chat.send("");
  const { agent, iris } = one;
  const round = iris.timers.set({ agent, by: "person", when: "in 1m", text: "Evening.", sessionId: "s" });
  iris.timers.runNow(agent, round.id);
  await one.chat.send("");
  expect(letter(one, home)).toMatchObject({ text: "Close the blinds." });
  expect(letter(one, home).person).toBeUndefined();
});

test("a letter that repeats a part of what they wrote does not hide the rest", async () => {
  const one = at([
    { text: "Understood." },
    call("message_agent", { to: "home", text: "raise the living room to 20" }),
    { text: "On its way." },
    { text: "Raised." },
  ], TOOLS);
  const home = peer(one, "home");
  await one.chat.send("Delegate on your own");
  await one.chat.send("Have home raise the living room to 20, but not before eight.");
  await personAt(one, home).send("");
  expect(one.last(3)).toContain("\nHave home raise the living room to 20, but not before eight.");
});

test("what they wrote while the work was put aside goes with its letter too", async () => {
  const one = at([
    { text: "Understood." },
    () => {
      void one.chat.send("Make that 19, not 20.");
      return step(1);
    },
    { text: "19, then." },
    call("message_agent", { to: "home", text: "Set the living room to 19." }),
    { text: "On its way." },
  ], { ...TOOLS, toolAssignments: [...TOOLS.toolAssignments, "shell"] });
  const home = peer(one, "home");
  await one.chat.send("Delegate on your own");
  await one.chat.send("Have home set the living room to 20.");
  await one.chat.send("");
  expect(letter(one, home)).toMatchObject({
    text: "Set the living room to 19.",
    person: { text: "Have home set the living room to 20.\n\nMake that 19, not 20." },
  });
});

test("what they write as a letter goes out is not said to be behind it", async () => {
  const one = at([
    { text: "Understood." },
    () => {
      void one.chat.send("And close the blinds.");
      return call("message_agent", { to: "home", text: "Set the living room to 20." });
    },
    { text: "The blinds too, then." },
    { text: "Both are on their way." },
  ], TOOLS);
  const home = peer(one, "home");
  await one.chat.send("Delegate on your own");
  await one.chat.send("Have home set the living room to 20.");
  await one.chat.send("");
  expect(letter(one, home).person?.text).toBe("Have home set the living room to 20.");
});

test("an answer goes on with the job it was asked for, and not with whatever was asked last", async () => {
  const one = at([
    { text: "Hello." },
    call("message_agent", { to: "dev" }),
    { text: "On its way." },
    call("ask", { text: "Which branch?" }),
    call("ask", { text: "Shall I water the plants?" }),
    { text: "R-418 is in order." },
    { text: "Dev says it is in order." },
  ], TOOLS);
  const dev = peer(one, "dev");
  const there = personAt(one, dev);
  await there.send("Hello.");
  await one.chat.send("Send to dev: Check R-418.");
  await there.send("");
  const timer = one.iris.timers.set({
    agent: dev, text: "Water the plants.", when: "in 1h", by: "person", sessionId: "dev" });
  one.iris.timers.runNow(dev, timer.id);
  await there.send("");
  const asked = one.iris.asked(dev.id);
  expect(asked).toHaveLength(2);
  await there.answer(asked[0]!.id, "The main one.");
  expect(one.iris.events({ agentId: one.agent.id, kind: "in", type: "agent" })).toMatchObject([
    { payload: { mode: "result", text: "R-418 is in order." } },
  ]);
});

test("whoever hands work to an agent that cannot take it up now is told so", async () => {
  const one = at([
    call("ask", { text: "Which folder?" }),
    call("message_agent", { to: "dev" }),
    { text: "It waits for you." },
    call("message_agent", {}),
    { text: "Still so." },
  ], TOOLS);
  const dev = peer(one, "dev");
  await personAt(one, dev).send("Sort them.");
  await one.chat.send("Send to dev: Check R-418.");
  expect(result(one)).toContain("dev waits for the person's answer, for 1 min: a job given to it waits");
  await one.chat.send("Is it done?");
  expect(result(one)).toContain("(queued, dev waits for the person's answer");
});
