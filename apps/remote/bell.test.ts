import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { openIris } from "../../src/runtime/iris.ts";
import type { Iris } from "../../src/runtime/iris.ts";
import { openLog } from "../../src/runtime/log/index.ts";
import { scripted } from "../../src/runtime/models/index.ts";
import type { Model } from "../../src/runtime/types.ts";
import { at, call, newHome, tidy } from "../../tests/playing.ts";
import { ASKS, device, MINUTE, nobody, PHONE, ringing } from "../../tests/ringing.ts";
import { sessionOf } from "./follow.ts";
import { rowsOf } from "./rows.ts";

// What rings on a device whose app is closed, and what does not.
afterEach(tidy);

test("a closed app is rung once for each thing, without its words unless the person wants them", async () => {
  const one = at([{ text: "**Good** [morning](https://a.b)." }, call("ask", { text: "Which one?" }),
    { text: "Noted." }], ASKS);
  const { bells, mark, later, texts } = ringing(one.iris);
  expect(await bells.set(mark, PHONE)).toMatchObject({ on: true, words: false, quiet: [] });
  later(20_000);
  await device(one).send("Good morning");
  later(5_000);
  await bells.look(nobody);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "Wrote to you.", 0]]);

  await bells.set(mark, { words: true });
  await device(one).send("Ask me");
  later(5_000);
  await bells.look(nobody);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "Which one?", 1]]);
  await device(one).send("The first");
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "Noted.", 0]]);
  expect(await bells.set(mark, { address: "" })).toEqual({ on: false, words: false, quiet: [] });
});

test("what was said a moment ago waits: it may not be all, or the app may be on its way back", async () => {
  const one = at([{ text: "Good morning." }]);
  const { again, mark, later, texts } = ringing(one.iris);
  later(-MINUTE);
  const bells = again();
  later(MINUTE);
  await bells.set(mark, PHONE);
  await device(one).send("Good morning");
  await bells.look(nobody);
  expect(texts()).toEqual([]);
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "Wrote to you.", 0]]);
});

test("what was on the screen of an open app does not ring once it is put away", async () => {
  const one = at([{ text: "First." }, { text: "Second." }]);
  const { bells, mark, later, now, texts } = ringing(one.iris);
  await bells.set(mark, PHONE);
  later(20_000);
  await device(one).send("Hello");
  await bells.look(new Map([["other device", { heard: now(), away: false }]]));
  later(2_000);
  const heard = now();
  await bells.look(new Map([[mark, { heard, away: false }]]));
  await device(one).send("And then?");
  later(5_000);
  // It said nothing more: the last thing was sent to a device that may not have shown it.
  await bells.look(new Map([[mark, { heard, away: true }]]));
  expect(texts()).toEqual([["one", "Wrote to you.", 0]]);
});

test("whoever writes at the computer reads it there, and a question left open rings later", async () => {
  const one = at([{ text: "Here." }, call("ask", { text: "Which one?" })], ASKS);
  const { bells, mark, later, texts } = ringing(one.iris);
  await bells.set(mark, PHONE);
  later(20_000);
  await one.chat.send("Good morning");
  await one.chat.send("Ask me");
  await bells.look(nobody);
  later(MINUTE);
  await bells.look(nobody);
  expect(texts()).toEqual([]);
  later(3 * MINUTE);
  await bells.look(nobody);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "Has a question for you.", 1]]);
});

test("what a channel takes to the person does not ring as well", async () => {
  const one = at([{ text: "Taken there." }, { text: "Kept here." }]);
  const events: Iris["events"] = (query) => one.iris.events(query).map((event) => {
    const { text } = (event.payload ?? {}) as { text?: string };
    return text === "Taken there." ? { ...event, payload: { text, via: "telegram" } } : event;
  });
  const { bells, mark, later, texts } = ringing({ ...one.iris, events });
  await bells.set(mark, PHONE);
  later(20_000);
  await device(one).send("Hello");
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([]);
  await device(one).send("And here?");
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "Wrote to you.", 0]]);
});

test("the number on the app goes down when the person answers elsewhere, and nothing is shown", async () => {
  const one = at([call("ask", { text: "Which one?" }), { text: "Noted." },
    call("ask", { text: "And now?" }), { text: "Good." }], ASKS);
  const { bells, mark, later, now, numbers, texts } = ringing(one.iris);
  await bells.set(mark, PHONE);
  later(20_000);
  await device(one).send("Ask me");
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "Has a question for you.", 1]]);
  await one.chat.send("The first");
  later(5_000);
  await bells.look(nobody);
  await bells.look(nobody);
  expect(numbers.splice(0)).toEqual([0]);
  // Asked with the app open, and answered as it is put away: the app has no time to see that it was.
  await bells.set(mark, { quiet: [one.agent.id] });
  await device(one).send("Ask me again");
  await bells.look(new Map([[mark, { heard: now(), away: false }]]));
  await device(one).send("Yes");
  await bells.look(new Map([[mark, { heard: now(), away: true }]]));
  expect(numbers).toEqual([0]);
  expect(texts()).toEqual([]);
});

test("an agent that was silenced still rings when it needs the person", async () => {
  const one = at([{ text: "News." }, call("shell", { command: "echo hi" })], { profile: "ask" });
  const { bells, mark, later, texts } = ringing(one.iris);
  await bells.set(mark, { ...PHONE, quiet: [one.agent.id], words: true });
  later(20_000);
  await device(one).send("Anything new?");
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([]);
  await device(one).send("Say hi");
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "May I? echo hi", 1]]);
});

test("what an agent nobody has written to asks rings, and stands where their first words go", async () => {
  const one = at([call("ask", { text: "Which one?" }), { text: "Noted." }], ASKS);
  const { iris, agent } = one;
  const { bells, mark, later, texts } = ringing(iris);
  await bells.set(mark, PHONE);
  later(20_000);
  const timer = iris.timers.set({ agent, text: "Look around", when: "every day at 09:00", by: "person" });
  iris.timers.runNow(agent, timer.id);
  await one.chat.send("");
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "Has a question for you.", 1]]);
  expect(rowsOf(iris)).toMatchObject([{ asks: true }]);
  expect(iris.general(agent.id)).toBeNull();
  const sessionId = sessionOf(iris, agent.id);
  await iris.terminal(agent, { sessionId, remote: true, show: () => {} }).send("The first");
  expect(iris.general(agent.id)).toBe(sessionId);
  expect(new Set(iris.runs(agent.id).map((run) => run.sessionId))).toEqual(new Set([sessionId]));
});

test("each agent whose work was set aside rings for it, but not once it was read here", async () => {
  const fails = async (): Promise<never> => { throw new Error("400: The request is too long."); };
  const model: Model = { ...scripted([]), reply: fails };
  const home = newHome();
  const iris = openIris({ home, model });
  const both = ["one", "other"].map((name) => iris.createAgent({ name, mission: "Work", workspace: home }));
  const { bells, mark, later, rang } = ringing(iris);
  await bells.set(mark, PHONE);
  later(20_000);
  const threads = both.map((agent) => device({ iris, agent }));
  for (const thread of threads) for (const words of ["Go", "", ""]) await thread.send(words);
  later(5_000);
  await bells.look(nobody);
  expect(rang.splice(0)).toMatchObject(both.map(({ id: agent, name }) => ({
    title: name, text: "Something you asked for was set aside.", data: { kind: "aside", agent },
  })));
  const here = iris.terminal(both[0]!, { sessionId: "s", show: () => {} });
  for (const words of ["Again", "", ""]) await here.send(words);
  later(5_000);
  await bells.look(nobody);
  expect(rang).toEqual([]);
  // The chat of the app does not show what was asked in another conversation: the bell says where it is.
  const aside = iris.terminal(both[1]!, { sessionId: "aside", show: () => {} });
  for (const words of ["Look again", "", ""]) await aside.send(words);
  later(5 * MINUTE);
  await bells.look(nobody);
  expect(rang).toMatchObject([{ title: "Iris", thread: "iris",
    text: "Something you asked other for was set aside, in another conversation at the computer." }]);
  expect(rang[0]!.data.agent).toBeUndefined();
  iris.close();
});

test("each service that stops rings, also when another one is back before it could", async () => {
  const one = at([]);
  const { bells, mark, later, rang } = ringing(one.iris);
  await bells.set(mark, PHONE);
  later(20_000);
  const log = openLog(join(one.agent.workspace, "iris.db"));
  const tell = (notice: object): string =>
    log.append({ agentId: one.agent.id, sessionId: "s", kind: "out", type: "notice", payload: notice }).id;
  const stops = (from: string): string =>
    tell({ text: `${from} is down.`, stop: { why: "", since: "", from, models: [], agents: [] } });
  const first = stops("plan");
  later(5_000);
  await bells.look(nobody);
  const [second, short] = [stops("api"), stops("local")];
  tell({ text: "All but one are back.", over: [short, first] });
  log.close();
  later(5_000);
  await bells.look(nobody);
  const each = rang.map(({ id, silent = false }) => [id, silent]);
  expect(each).toEqual([[first, false], [second, false], [first, true]]);
});

test("agents that cannot work ring once, and that they work again takes its place in silence", async () => {
  let out = true;
  const answers = scripted([{ text: "Here." }]);
  const model: Model = { ...answers, async reply(request) {
    if (out) throw Object.assign(new Error("The sign-in ran out."), { later: 0, yours: true });
    return answers.reply(request);
  } };
  const home = newHome();
  const iris = openIris({ home, model });
  const one = { iris, agent: iris.createAgent({ name: "one", mission: "Work", workspace: home }) };
  const { bells, mark, later, rang } = ringing(iris);
  await bells.set(mark, PHONE);
  later(20_000);
  await device(one).send("Go");
  later(5_000);
  await bells.look(nobody);
  out = false;
  await device(one).send("");
  later(5_000);
  await bells.look(nobody);
  const [stop, over, ...more] = rang.filter(({ title }) => title === "Iris");
  expect(more).toEqual([]);
  // Nobody asked anything and nothing was written: what counts is that only the person can put it right.
  expect(stop).toMatchObject({ text: "Some of your agents cannot work now.", thread: "iris", count: 1 });
  expect(over).toMatchObject({ id: stop!.id, text: "Your agents work again.", silent: true });
  iris.close();
});
