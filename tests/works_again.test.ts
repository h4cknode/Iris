import { afterEach, expect, test } from "bun:test";
import { before, home, PLAN, signIn, tidyHomes, wrong } from "./stopping.ts";

// A stop is over when a model answers whoever it had stopped, and the person hears of that once too.
afterEach(tidyHomes);

test("an agent given another model does not end what still stops the others", async () => {
  const limit = home({ Iris: PLAN, Mail: PLAN, Work: PLAN }, (_, minute, { model }) => {
    const later = (180 - minute) * 60;
    if (model === PLAN && later > 0) throw wrong("The plan is at its limit.", { later });
  });
  limit.write("Iris", "Good morning.");
  limit.timer("Mail", "Look at the mail.");
  await limit.until(10);
  limit.give("Iris", "plan/small");
  await limit.until(20);
  limit.give("Iris", "local/small");
  limit.write("Iris", "And now?");
  await limit.until(170);
  expect(limit.told()).toHaveLength(1);
  expect(limit.stopped("Iris")).toBeNull();
  expect(limit.stopped("Work")).toMatchObject({ why: "The plan is at its limit." });
  await limit.until(200);
  expect(limit.told().map(({ minute }) => minute)).toEqual([0, 180]);
  // The last one it stopped was given another: it is over, and the person hears that this one works.
  const alone = home({ Iris: PLAN, Mail: "local/small" }, (_, _minute, { model }) => {
    if (model === PLAN) throw signIn();
  });
  alone.write("Iris", "Good morning.");
  await alone.until(10);
  alone.give("Iris", "local/small");
  await alone.until(20);
  expect(alone.told().map(({ text }) => text.slice(0, 16))).toEqual(["Iris cannot work", "Iris works again"]);
});

test("a reply that was under way when the others stopped does not say that they work again", async () => {
  const { write, timer, until, told } = home({ Iris: PLAN, Mail: PLAN }, async (name, minute) => {
    if (name === "Mail" && minute === 0) return Bun.sleep(30);
    if (minute < 180) throw wrong("The plan is at its limit.", { later: (180 - minute) * 60 });
  });
  timer("Mail", "Look at the mail.");
  write("Iris", "Good morning.");
  await until(170);
  expect(told()).toHaveLength(1);
  await until(200);
  expect(told()).toHaveLength(2);
});

test("a run that asks its model nothing does not say that the agents work again", async () => {
  const { write, timer, until, told } = home({ Iris: PLAN, Mail: PLAN }, (name) => {
    if (name === "Mail") return false;
    throw signIn();
  });
  write("Iris", "Good morning.");
  await until(5);
  timer("Mail", "Take the medicine");
  await until(10);
  expect(told()).toHaveLength(1);
});

test("an agent that has not tried is held to be stopped only while another one is", async () => {
  const { write, give, until, stopped } = home({ Iris: PLAN, Mail: PLAN }, (_, _minute, { model }) => {
    if (model === PLAN) throw signIn();
  });
  write("Iris", "Good morning.");
  await until(5);
  expect(stopped("Mail")).toMatchObject({ why: "The sign-in ran out.", yours: true });
  give("Iris", "local/small");
  await until(10);
  expect(stopped("Mail")).toBeNull();
});

test("agents with two models of one service are told of together, or each with its own hour", async () => {
  const agents = { Iris: PLAN, Mail: "plan/small" };
  // The service names each request: it is one trouble all the same.
  let request = 0;
  const down = home(agents, before(46, () => wrong(`Overloaded, request ${request += 1}.`, { later: 0 })));
  down.write("Iris", "Good morning.");
  down.timer("Mail", "Look at the mail.");
  await down.until(120);
  const [stop, over, ...more] = down.told();
  expect(stop?.text).toStartWith("None of your agents can work now. Overloaded, request ");
  expect(over?.text).toMatch(/^Your agents work again, after (4|5)\d min/);
  expect(over?.minute).toBeLessThan(65);
  expect(more).toEqual([]);

  const hours: Record<string, number> = { [PLAN]: 3, "plan/small": 96 };
  const apart = home(agents, (_, minute, { model }) => {
    const left = hours[model]! * 60 - minute;
    if (left > 0) throw wrong("This model is at its limit.", { later: left * 60 });
  });
  apart.write("Iris", "Good morning.");
  apart.write("Mail", "Anything new?");
  await apart.until(1);
  expect(apart.told().map(({ text }) => text.split(".")[0])).toEqual(
    ["Iris cannot work now", "Mail cannot work now"]);
  await apart.until(200);
  expect(apart.told().slice(2).map(({ text }) => text)).toEqual(["Iris works again, after 3 h."]);
  expect(apart.stopped("Mail")).toMatchObject({ why: "This model is at its limit." });
});

test("a trouble that reaches another model of its service later is told once, as is its end", async () => {
  const agents = { Iris: "plan/large", Mail: "plan/small", Work: "plan/mid" };
  // One that names its hour, and one that names none and is long only after a while.
  for (const [why, until] of [["The plan is at its limit.", 180], ["Overloaded.", 90]] as const) {
    const { write, timer, until: wait, told } = home(agents, (_, minute) => {
      if (minute < until) throw wrong(why, { later: until === 180 ? (until - minute) * 60 : 0 });
    });
    write("Iris", "Good morning.");
    await wait(10);
    timer("Mail", "Look at the mail.");
    await wait(20);
    timer("Work", "Look at the shop.");
    await wait(until + 60);
    const said = told().map(({ text }) => text.replace(/[.,] .*$/s, ""));
    expect(said).toEqual(["Iris cannot work now", "Iris works again"]);
  }
});

test("the first whose model answers has the others at work at once, before their own time", async () => {
  const { write, timer, until, log, runs } = home({ Iris: PLAN, Mail: PLAN }, (_, minute) => {
    if (minute < 62) throw signIn();
  });
  const waits = timer("Iris", "Look at what is new.");
  await until(62);
  const tried = runs("Iris");
  // By itself it would be tried a quarter of an hour after the last time.
  await until(64);
  expect(runs("Iris")).toBe(tried);
  write("Mail", "Anything new?");
  await until(65);
  expect(log.event(waits.id)?.state).toBe("done");
});

test("an agent that fails each time is left to its rest while another one works", async () => {
  const { write, timer, until, runs } = home({ Iris: PLAN, Mail: PLAN }, (name) => {
    if (name === "Iris") throw wrong("Overloaded.", { later: 0 });
  });
  write("Iris", "Good morning.");
  for (let minute = 0; minute < 120; minute += 2) {
    timer("Mail", "Look at the mail.");
    await until(minute + 1);
  }
  expect(runs("Mail")).toBe(60);
  expect(runs("Iris")).toBeLessThan(15);
});

test("a service that comes and goes is told once, and not at every turn of it", async () => {
  const names = ["Iris", "Mail", "Work", "House", "Money"];
  const agents = Object.fromEntries(names.map((name) => [name, PLAN]));
  const { timer, until, told } = home(agents, (name, minute) => {
    const lucky = (minute * 7 + names.indexOf(name) * 3) % 5 === 0;
    if (minute < 180 && !lucky) throw wrong("Overloaded.", { later: 0 });
  });
  for (let minute = 0; minute < 180; minute += 10) {
    names.forEach((name) => timer(name, "Look at what is new."));
    await until(minute + 9);
  }
  await until(240);
  const said = told().map(({ text }) => text.replace(/[,.].*/, ""));
  expect(said).toEqual(["None of your agents can work now", "Your agents work again"].slice(0, said.length));
  // Five agents, minute by minute for four hours: more than a check has on a machine at work.
}, 30_000);
