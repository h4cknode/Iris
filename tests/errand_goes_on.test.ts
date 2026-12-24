import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { openLog } from "../src/runtime/log/index.ts";
import type { Scripted } from "../src/runtime/models/index.ts";
import { lettersTo, peer, RATE, reads, results, TOOLS } from "./errands.ts";
import type { One } from "./errands.ts";
import { at, call, tidy } from "./playing.ts";

// A person asks for something, is asked in the middle of it, and answers. What they had asked for still
// holds: they do not say it again, and their words go on with the letter it comes to.
afterEach(tidy);

test("a yes in the middle of the work goes on with what they had asked for", async () => {
  const wanted = "Look at the rate in the file, then let work know it.";
  const ways: [string, Scripted[], (one: One, request: string) => Promise<unknown>][] = [
    [wanted, [], (one, request) => one.chat.answer(request, "Yes", true)],
    [`${wanted}\n\nSì, guarda.`, [call("decide", { leave: true })], (one) => one.chat.send("Sì, guarda.")],
  ];
  for (const [words, read, allow] of ways) {
    const one = at([
      call("shell", { command: "echo 480" }), ...read,
      call("message_agent", { to: "work", text: RATE }), reads(true),
      { text: "Passed on." },
    ], { profile: "ask", toolAssignments: [...TOOLS.toolAssignments, "shell"] });
    const work = peer(one, "work");
    await one.chat.send(wanted);
    await allow(one, one.iris.asked(one.agent.id)[0]!.id);
    expect(lettersTo(one, work)).toMatchObject([{ text: RATE, person: { text: words } }]);
  }
});

test("each yes goes on with it, and with what they wrote while the work was put aside", async () => {
  const leave = { toolAssignments: [...TOOLS.toolAssignments, "shell", "list"], profile: "ask" } as const;
  const one = at([
    () => {
      void one.chat.send("Per day, not per hour.");
      return call("list", {});
    },
    { text: "Per day, then." },
    call("shell", { command: "echo 480" }),
    call("shell", { command: "echo kept" }),
    call("message_agent", { to: "work", text: RATE }), reads(true),
    { text: "Passed on." },
  ], leave);
  const work = peer(one, "work");
  await one.chat.send("Let work know the rate, and keep it in a file.");
  await one.chat.send("");
  for (const _ of [1, 2]) await one.chat.answer(one.iris.asked(one.agent.id)[0]!.id, "Yes", true);
  const text = "Let work know the rate, and keep it in a file.\n\nPer day, not per hour.";
  expect(lettersTo(one, work)).toMatchObject([{ person: { text } }]);
});

test("words that were no yes to a call are read with the rest, and go to another agent alone", async () => {
  const one = at([
    call("shell", { command: "cat rate.txt" }), call("decide", { leave: false }),
    call("message_agent", { to: "work", text: RATE }), reads(true),
    { text: "Passed on." },
  ], { profile: "ask", toolAssignments: [...TOOLS.toolAssignments, "shell"] });
  const work = peer(one, "work");
  const text = "No need, it is 480 a day: let work know.";
  await one.chat.send("Look at the rate in the file.");
  await one.chat.send(text);
  expect(JSON.parse(one.last(3)).wrote).toBe(`Look at the rate in the file.\n\n${text}`);
  expect(lettersTo(one, work)).toMatchObject([{ person: { text } }]);
});

test("what they tap on cards goes on with what the cards were about, said once", async () => {
  const card = (text: string, ...values: string[]): Scripted =>
    call("send", { text, options: values.map((value) => ({ label: value, value })) });
  const one = at([
    card("I found two rates.", "480 a day", "500 a day"), card("From when?", "Monday", "June"), { text: "" },
    () => {
      const [rate, from] = one.events({ kind: "out", type: "message" });
      void one.chat.choose(rate!.id, { options: ["480 a day"] });
      void one.chat.choose(from!.id, { options: ["June"] });
      return { text: "Tap one of each." };
    },
    call("message_agent", { to: "work", text: RATE }), reads(true),
    { text: "Passed on." },
  ], { toolAssignments: [...TOOLS.toolAssignments, "send"] });
  const work = peer(one, "work");
  await one.chat.send("Let work know the rate for Rossi.");
  await one.chat.send("What are these?");
  await one.chat.send("");
  const read = "Let work know the rate for Rossi.\n\nWhat are these?\n\n480 a day\n\nJune";
  expect(JSON.parse(one.last(5)).wrote).toBe(read);
  const before = expect.stringMatching(/^From when\?/);
  expect(lettersTo(one, work)).toMatchObject([{ person: { text: "480 a day\n\nJune", before } }]);
});

test("what they wrote between a card and the tap on it is read: it may take all back", async () => {
  const one = at([
    call("send", { text: "I found two rates.", options: [{ label: "480", value: "480" }] }), { text: "" },
    { text: "All right." },
    call("message_agent", { to: "work", text: RATE }), reads(false),
    { text: "Noted, and work knows nothing." },
  ], { toolAssignments: [...TOOLS.toolAssignments, "send"] });
  const work = peer(one, "work");
  await one.chat.send("Let work know the rate for Rossi.");
  await one.chat.send("Tell work nothing any more, I called them.");
  await one.chat.choose(one.events({ kind: "out", type: "message" })[0]!.id, { options: ["480"] });
  const all = "Let work know the rate for Rossi.\n\nTell work nothing any more, I called them.\n\n480";
  expect(JSON.parse(one.last(4)).wrote).toBe(all);
  expect(lettersTo(one, work)).toEqual([]);
});

test("a letter tells the tap alone when they wrote since the card, maybe of other things", async () => {
  const one = at([
    call("send", { text: "I found two rates.", options: [{ label: "500", value: "500" }] }), { text: "" },
    { text: "It is raining." },
    call("message_agent", { to: "work", text: RATE }), reads(true), { text: "Passed on." },
  ], { toolAssignments: [...TOOLS.toolAssignments, "send"] });
  const work = peer(one, "work");
  await one.chat.send("Let work know the rate for Rossi is 480.");
  await one.chat.send("What is the weather like at my mother's?");
  await one.chat.choose(one.events({ kind: "out", type: "message" })[0]!.id, { options: ["500"] });
  const before = expect.stringContaining("two rates");
  expect(lettersTo(one, work)).toMatchObject([{ person: { text: "500", before } }]);
});

test("an answer is read with what they had asked for, and carries it if it names the question", async () => {
  const wanted = "Let work know the rate for Rossi.";
  for (const named of [false, true]) {
    const one = at([
      call("ask", { text: "Which rate?" }),
      call("message_agent", { to: "work", text: RATE }), reads(true),
      { text: "Passed on." },
    ], TOOLS);
    const work = peer(one, "work");
    await one.chat.send(wanted);
    if (named) await one.chat.answer(one.iris.asked(one.agent.id)[0]!.id, "480 a day.");
    else await one.chat.send("480 a day.");
    const both = { wrote: `${wanted}\n\n480 a day.`, before: "Which rate?" };
    expect(JSON.parse(one.last(2))).toMatchObject(both);
    // Words that name no question may have nothing to do with it: another agent is not told the rest.
    const text = named ? both.wrote : "480 a day.";
    expect(lettersTo(one, work)).toMatchObject([{ person: { text, before: "Which rate?" } }]);
  }
});

// Two questions wait for the person: one about a letter, and then one of a timer.
async function askedTwice(...after: Scripted[]): Promise<One> {
  const one = at([
    call("ask", { text: "Which rate?" }), call("ask", { text: "Shall I water the plants?" }), ...after,
  ], { profile: "ask", toolAssignments: [...TOOLS.toolAssignments, "shell"] });
  const { agent, iris, chat } = one;
  await chat.send("Let work know the rate for Rossi.");
  const timer = iris.timers.set({ agent, by: "person", when: "in 1h", text: "Water them.", sessionId: "s" });
  iris.timers.runNow(agent, timer.id);
  await chat.send("");
  return one;
}

test("what they answered to another question stays out of it", async () => {
  const one = await askedTwice({ text: "Watered." },
    call("message_agent", { to: "work", text: RATE }), reads(true), { text: "Passed on." });
  const work = peer(one, "work");
  const [rate, plants] = one.iris.asked(one.agent.id);
  await one.chat.answer(plants!.id, "Yes, and the ferns.");
  await one.chat.answer(rate!.id, "480 a day.");
  const text = "Let work know the rate for Rossi.\n\n480 a day.";
  expect(lettersTo(one, work)).toMatchObject([{ person: { text } }]);
});

test("words that may answer something else ask for no letter, nor does a yes that follows", async () => {
  const letter = (): Scripted => call("message_agent", { to: "work", text: RATE });
  const kept = call("shell", { command: "echo 480" });
  const one = await askedTwice(letter(), kept, letter(), { text: "Shall I?" });
  const work = peer(one, "work");
  await one.chat.send("Yes, 480.");
  await one.chat.answer(one.iris.asked(one.agent.id).at(-1)!.id, "Yes", true);
  const [first, , last] = results(one).slice(-3);
  for (const each of [first, last]) expect(each).toContain("Propose the exact send with ask.");
  expect(one.events({ type: "errand" })).toEqual([]);
  expect(lettersTo(one, work)).toEqual([]);
});

test("words from where another conversation had just asked something ask for no letter", async () => {
  const one = at([call("message_agent", { to: "work", text: RATE }), { text: "Shall I?" }], TOOLS);
  const work = peer(one, "work");
  const log = openLog(join(one.agent.workspace, "iris.db"));
  const said = { text: "Yes, tell work.", several: true };
  createInbox(log).add({ agentId: one.agent.id, sessionId: "s", type: "message", payload: said });
  log.close();
  await one.chat.send("");
  expect(one.events({ type: "errand" })).toEqual([]);
  expect(lettersTo(one, work)).toEqual([]);
});

test("a letter asked for once goes once, however many times the work goes on with a yes", async () => {
  const letter = (): Scripted => call("message_agent", { to: "work", text: RATE });
  const one = at([
    call("shell", { command: "echo 480" }), letter(), reads(true),
    call("shell", { command: "echo kept" }), letter(),
    { text: "It had gone already." },
  ], { profile: "ask", toolAssignments: [...TOOLS.toolAssignments, "shell"] });
  const work = peer(one, "work");
  await one.chat.send("Let work know the rate, and keep it in a file.");
  for (const _ of [1, 2]) await one.chat.answer(one.iris.asked(one.agent.id)[0]!.id, "Yes", true);
  expect(lettersTo(one, work)).toHaveLength(1);
});

test("words given to be sent go once too, and still go when a yes was needed first", async () => {
  const letter = (): Scripted => call("message_agent", { to: "work", text: RATE });
  const kept = (): Scripted => call("shell", { command: "echo kept" });
  const ways = [[letter(), kept(), letter()], [kept(), letter(), reads(true), letter()]];
  for (const way of ways) {
    const one = at([...way, { text: "Sent, and kept." }],
      { profile: "ask", toolAssignments: [...TOOLS.toolAssignments, "shell"] });
    const work = peer(one, "work");
    await one.chat.send(`Send to work: ${RATE}`);
    await one.chat.answer(one.iris.asked(one.agent.id)[0]!.id, "Yes", true);
    expect(results(one).at(-1)).toStartWith("Already queued: job:mail:");
    expect(lettersTo(one, work)).toHaveLength(1);
  }
});

test("a letter is read for again once they wrote more: taken back it stays, asked for it goes", async () => {
  // The first try is refused for something else, or read as not asked for. Then they write while it works.
  for (const [first, then] of [[true, false], [false, true]] as const) {
    const letter = (more = {}): Scripted => call("message_agent", { to: "work", text: RATE, ...more });
    const one = at([
      letter({ mode: "update" }), reads(first),
      () => {
        void one.chat.send("No: I mean the other way round.");
        return call("list", {});
      },
      { text: "The other way round, then." },
      letter(), reads(then), { text: "Done." },
    ], { toolAssignments: [...TOOLS.toolAssignments, "list"] });
    const work = peer(one, "work");
    await one.chat.send("About that rate for work.");
    await one.chat.send("");
    expect(one.events({ type: "errand" }).map(({ payload }) => (payload as { yes: boolean }).yes))
      .toEqual([first, then]);
    expect(lettersTo(one, work)).toHaveLength(then ? 1 : 0);
  }
});

test("questions answered long ago are not open again after many turns of a timer", async () => {
  const one = await askedTwice({ text: "Watered." }, { text: "Noted." },
    call("message_agent", { to: "work", text: RATE }), reads(true), { text: "Passed on." });
  const work = peer(one, "work");
  await one.chat.send("Yes, 480.");
  await one.chat.send("And the ferns.");
  const log = openLog(join(one.agent.workspace, "iris.db"));
  const turn = { agentId: one.agent.id, sessionId: "s", kind: "in", type: "timer", payload: {} } as const;
  log.tx(() => log.mark(Array.from({ length: 210 }, () => log.append(turn).id), { state: "done" }));
  log.close();
  await one.chat.send("Tell work that the Rossi rate is 480 euros a day.");
  expect(lettersTo(one, work)).toHaveLength(1);
});

test("a no given with a control goes on with nothing", async () => {
  const one = at([
    call("shell", { command: "cat rate.txt" }),
    call("message_agent", { to: "work", text: RATE }),
    { text: "Shall I tell work without it?" },
  ], { profile: "ask", toolAssignments: [...TOOLS.toolAssignments, "shell"] });
  const work = peer(one, "work");
  await one.chat.send("Look at the rate in the file, then let work know it.");
  await one.chat.answer(one.iris.asked(one.agent.id)[0]!.id, "No", false);
  expect(one.events({ type: "errand" })).toEqual([]);
  expect(lettersTo(one, work)).toEqual([]);
});
