import { afterEach, expect, test } from "bun:test";
import { runErrand } from "../src/runtime/loop/errand.ts";
import type { Errand, Event, Model, Proposal, RunInput } from "../src/runtime/types.ts";
import { lettersTo, peer, RATE, reads, results, TOOLS } from "./errands.ts";
import type { One } from "./errands.ts";
import { at, call, tidy } from "./playing.ts";

// A person says "tell Work that…" in their own language. That is leave enough for that letter.
afterEach(tidy);

// Every request begins with all that the one before it held.
const onlyGrows = (one: One, from: number, to: number): void => {
  const [first, then] = [one.requests[from]!.turns, one.requests[to]!.turns];
  expect(then.slice(0, first.length)).toEqual([...first]);
};

test("what the person asks to be told to another agent goes at once, whatever words they use", async () => {
  const one = at([
    { text: "The quote waits for the rate." },
    call("message_agent", { to: "work", text: RATE }),
    reads(true),
    { text: "Passed on." },
    { text: "Noted." },
  ], TOOLS);
  const work = peer(one, "work");
  await one.chat.send("Il preventivo?");
  await one.chat.send("Di' a chi fa i preventivi che la tariffa è 480 al giorno.");
  await one.iris.terminal(work, { sessionId: "w", show() {} }).send("");
  // The model that decides sees their words, what they answer, and the letter. Nothing else.
  const asked = one.requests[2]!;
  expect(asked.turns).toHaveLength(1);
  expect(asked.tools.map(({ name }) => name)).toEqual(["decide"]);
  expect(JSON.parse(one.last(2))).toEqual({
    before: "The quote waits for the rate.",
    wrote: "Di' a chi fa i preventivi che la tariffa è 480 al giorno.",
    letter: { to: "work", for: "Write the quotes", text: RATE },
  });
  const theirs = { text: expect.stringContaining("480") };
  expect(lettersTo(one, work)).toMatchObject([{ text: RATE, person: theirs }]);
  expect(one.events({ kind: "out", type: "question" })).toEqual([]);
  expect(one.said()).toEqual(["The quote waits for the rate.", "Passed on."]);
  onlyGrows(one, 1, 3);
});

test("a reading that does not say yes in the way it is asked to is a no", async () => {
  for (const read of [{ text: "Yes." }, call("decide", {}), call("decide", { asked: "yes" })]) {
    const one = at([call("message_agent", { to: "work", text: RATE }), read, { text: "Shall I?" }], TOOLS);
    const work = peer(one, "work");
    await one.chat.send("What do we charge Rossi?");
    expect(lettersTo(one, work)).toEqual([]);
  }
});

test("a letter they did not ask for does not go, and the agent is told to propose it", async () => {
  const one = at([
    call("message_agent", { to: "work", text: RATE }),
    reads(false),
    call("ask", { text: `Send to work: ${RATE}` }),
    call("decide", { leave: true }),
    call("message_agent", { to: "work" }),
    { text: "Passed on." },
  ], TOOLS);
  const work = peer(one, "work");
  await one.chat.send("What do we charge Rossi?");
  expect(results(one)[0]).toContain("Propose the exact send with ask.");
  expect(lettersTo(one, work)).toEqual([]);
  expect(one.events({ type: "errand" })).toMatchObject([{ payload: { yes: false, letter: { text: RATE } } }]);
  // The way that was there before still stands.
  await one.chat.send("Sì");
  expect(lettersTo(one, work)).toMatchObject([{ text: RATE }]);
});

test("a word more on a job goes by the same leave, and two messages are read as one", async () => {
  const more = "Take ten per cent off. It holds until June.";
  const one = at([
    call("message_agent", { to: "work" }),
    () => {
      void one.chat.send("Tell work to take ten per cent off.");
      void one.chat.send("And that it holds until June.");
      return { text: "On its way." };
    },
    () => call("message_agent", { task: one.events({ type: "assignment" })[0]!.id, text: more }),
    reads(true),
    { text: "Done." },
  ], TOOLS);
  const work = peer(one, "work");
  await one.chat.send(`Send to work: ${RATE}`);
  await one.chat.send("");
  const read = JSON.parse(one.last(3)) as { wrote: string };
  expect(read.wrote).toBe("Tell work to take ten per cent off.\n\nAnd that it holds until June.");
  expect(lettersTo(one, work)).toMatchObject([
    { mode: "request", text: RATE }, { mode: "update", text: more },
  ]);
});

test("a letter that could not go anyway is not read for", async () => {
  const one = at([
    call("message_agent", { to: "one", text: RATE }),
    { text: "That is me." },
  ], TOOLS);
  await one.chat.send("Tell yourself the rate.");
  expect(one.events({ type: "errand" })).toEqual([]);
  expect(one.requests).toHaveLength(2);
});

test("words given to be sent go as they stand", async () => {
  const one = at([
    call("message_agent", { to: "work", text: "The rate is 500." }),
    call("message_agent", { to: "work" }),
    { text: "Passed on." },
  ], TOOLS);
  const work = peer(one, "work");
  await one.chat.send(`Send to work: ${RATE}`);
  expect(results(one)[0]).toContain("they go as they stand. Give to alone");
  expect(lettersTo(one, work)).toMatchObject([{ text: RATE }]);
});

test("words given to be sent to one agent leave a letter to another to be asked for", async () => {
  const one = at([
    () => {
      void one.chat.send(`Send to work: ${RATE}`);
      void one.chat.send("And tell home that the plumber comes at nine.");
      return { text: "Hello." };
    },
    call("message_agent", { to: "work" }),
    call("message_agent", { to: "home", text: "The plumber comes at nine." }),
    reads(true),
    { text: "Passed on." },
  ], TOOLS);
  const [work, home] = [peer(one, "work"), peer(one, "home")];
  await one.chat.send("Hello.");
  await one.chat.send("");
  expect(lettersTo(one, work)).toMatchObject([{ text: RATE }]);
  expect(lettersTo(one, home)).toMatchObject([{ text: "The plumber comes at nine." }]);
});

test("only the person asks for a letter: a timer's words are not read as theirs", async () => {
  const one = at([
    call("message_agent", { to: "work", text: RATE }),
    { text: "" },
  ], TOOLS);
  const work = peer(one, "work");
  const { agent, iris } = one;
  const text = "Tell work the rate.";
  const timer = iris.timers.set({ agent, by: "agent", when: "in 1m", text, sessionId: "s" });
  iris.timers.runNow(agent, timer.id);
  await one.chat.send("");
  expect(results(one)[0]).toContain("Nothing the person wrote to you now asks for this letter");
  expect(one.requests).toHaveLength(2);
  expect(lettersTo(one, work)).toEqual([]);
});

test("leave given to one letter later on changes nothing the model has read", async () => {
  const one = at([
    { text: "I will." },
    call("message_agent", { to: "work", text: RATE }),
    { text: "Passed on." },
  ], TOOLS);
  const work = peer(one, "work");
  await one.chat.send("Delegate on your own");
  await one.chat.send("The rate is settled at 480.");
  expect(lettersTo(one, work)).toMatchObject([{ text: RATE }]);
  onlyGrows(one, 1, 2);
});

test("a run that begins again does not read the same words twice", async () => {
  const said = { id: "said", type: "message", payload: { text: "Tell work." } } as unknown as Event;
  const errand: Errand = {
    said, words: { text: "Tell work.", at: "" }, letter: { to: "w", name: "work", text: RATE }, does: "",
  };
  const read = { kind: "step", type: "errand", payload: { reply: "said", letter: errand.letter, yes: true } };
  const allowed: Errand[] = [];
  const asked = (each: Errand) => allowed.push(each);
  const proposal = { errand: () => errand, asked } as unknown as Proposal;
  const input = { events: [said], history: () => [read], atomic: (work: () => void) => work() } as
    unknown as RunInput;
  const model = { reply: () => { throw new Error("asked again"); } } as unknown as Model;
  const none = (): void => { throw new Error("recorded again"); };
  await runErrand({ id: "c", name: "message_agent", input: {} }, input, model, none, proposal);
  expect(allowed).toEqual([errand]);
});
