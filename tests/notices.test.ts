import { afterEach, expect, test } from "bun:test";
import { before, home, MINUTE, PLAN, signIn, START, tidyHomes, wrong } from "./stopping.ts";

// Agents that cannot say a word themselves, because their model does not answer: the person hears of
// it from Iris, once, where they last wrote.
afterEach(tidyHomes);

test("a sign-in that ran out is told at once and once, and what they wrote is answered later", async () => {
  const { write, until, told, log } = home({ Iris: PLAN }, before(100, signIn));
  const wrote = write("Iris", "Book the dentist.", "chat");
  await until(90);
  expect(told()).toEqual([{
    minute: 0, via: "chat", run: null,
    text: "Iris cannot work now. The sign-in ran out. This is yours to put right: work goes on by itself " +
      "after that. What waits is kept: 1 message of yours.",
  }]);
  expect(log.event(wrote.id)?.state).toBe("pending");
  await until(120);
  expect(log.event(wrote.id)?.state).toBe("done");
  expect(told()).toHaveLength(2);
  const again = expect.stringMatching(/^Iris works again, after 1 h \d+ min\.$/);
  expect(told()[1]).toMatchObject({ via: "chat", text: again });
});

test("work waits for the person however long they are away", async () => {
  // Longer than the day after which anything else is given up on.
  const away = 26 * 60;
  const { write, until, told, log } = home({ Iris: PLAN }, before(away, signIn));
  const wrote = write("Iris", "Book the dentist.");
  await until(away + 30, 10 * MINUTE);
  expect(log.event(wrote.id)?.state).toBe("done");
  expect(told().map(({ text }) => text.slice(0, 16))).toEqual(["Iris cannot work", "Iris works again"]);
});

test("a plan at its limit is told with when it goes on, and what waited is counted after it", async () => {
  const { write, timer, until, told } = home({ Iris: PLAN, Job: PLAN }, (_, minute) => {
    if (minute < 180) throw wrong("The plan is at its limit.", { later: (180 - minute) * 60 });
  });
  write("Iris", "Good morning.", "chat");
  await until(5);
  timer("Job", "Look for new openings.");
  await until(200);
  const goesOn = new Date(START + 180 * MINUTE);
  const at = goesOn.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  expect(told().map(({ text }) => text)).toEqual([
    "None of your agents can work now. The plan is at its limit. " +
      `Work goes on by itself at ${at}. What waits is kept: 1 message of yours.`,
    "Your agents work again, after 3 h. What waited is taken up now: 1 timer.",
  ]);
});

test("the same trouble stops many agents, and is told once for all of them", async () => {
  const names = ["Iris", "Mail", "Work", "House", "Money"];
  const { timer, until, told, stopped } = home(Object.fromEntries(names.map((name) => [name, PLAN])),
    (_, minute) => { if (minute < 60) throw signIn(); });
  names.forEach((name) => timer(name, "Look at what is new."));
  await until(50);
  expect(told()).toHaveLength(1);
  expect(told()[0]!.text).toStartWith("None of your agents can work now. The sign-in ran out.");
  expect(stopped("Mail")).toMatchObject({ why: "The sign-in ran out.", yours: true });
  await until(90);
  // The first that goes through has the others tried at once, and says it for all of them.
  expect(told()).toHaveLength(2);
  expect(told()[1]!.text).toStartWith("Your agents work again");
  expect(names.map((name) => stopped(name))).toEqual(names.map(() => null));
});

test("agents with another model are not said to be stopped", async () => {
  const { write, until, told, stopped } = home({ Iris: PLAN, Mail: "local/small" }, (name) => {
    if (name === "Iris") throw signIn();
  });
  write("Mail", "Anything new?", "chat");
  await until(1);
  write("Iris", "Book the dentist.");
  await until(20);
  expect(told()).toHaveLength(1);
  expect(told()[0]!.text).toStartWith("Iris cannot work now.");
  expect(stopped("Mail")).toBeNull();
});

test("a short trouble is told to nobody, and a longer one sooner to who waits", async () => {
  const short = home({ Iris: PLAN }, before(3, () => wrong("Overloaded.", { later: 0 })));
  short.timer("Iris", "Look at what is new.");
  await short.until(30);
  expect(short.told()).toEqual([]);

  const down = before(40, () => wrong("Overloaded.", { later: 0 }));
  const alone = home({ Iris: PLAN }, down);
  alone.timer("Iris", "Look at what is new.");
  await alone.until(60);
  const waited = home({ Iris: PLAN }, down);
  waited.write("Iris", "Are you there?");
  await waited.until(60);
  expect(alone.told().map(({ minute }) => minute)).toEqual([31, 46]);
  expect(waited.told().map(({ minute }) => minute)).toEqual([2, 46]);
});

test("who writes on a channel while the agent is stopped is told that it is kept", async () => {
  const { write, until, told } = home({ Iris: PLAN }, before(60, signIn));
  write("Iris", "Book the dentist.", "chat");
  await until(10);
  write("Iris", "Did you?", "chat");
  await until(20);
  const kept = /What you wrote is kept\.$/;
  expect(told().map(({ minute, text }) => [minute, text.split(". ")[0], kept.test(text)]))
    .toEqual([[0, "Iris cannot work now", false], [10, "Iris still cannot work", true]]);
  // Typed at a terminal, the run that failed says it there.
  write("Iris", "Hello?");
  await until(40);
  expect(told()).toHaveLength(2);
});

test("one trouble told in other words is one, until the person did something about it", async () => {
  for (const names of [["Iris"], ["Mail", "Iris"]]) {
    let why = "plan: 401: The sign-in ran out.";
    const agents = Object.fromEntries(names.map((name) => [name, PLAN]));
    const { write, timer, until, told, mend, log } = home(agents, () => {
      const failed = wrong(why, { later: 0, yours: true });
      if (!why.includes("ended")) why = "The models of plan cannot be used: it still needs you to sign in.";
      throw failed;
    });
    const writes = (words: string): void => {
      write("Iris", words);
      log.askAgain(log.agents().find(({ name }) => name === "Iris")!.id);
    };
    names.forEach((name) => timer(name, "Look at what is new."));
    await until(0);
    // Written to at a terminal it is tried at once, and that puts nothing right.
    writes("Did you?");
    await until(30);
    expect(told()).toHaveLength(1);
    why = "plan: 403: This plan has ended.";
    mend();
    writes("Try now.");
    await until(31);
    expect(told()).toHaveLength(2);
    expect(told()[1]!.text).toContain("This plan has ended.");
  }
});

test("a short trouble at the end of long work is a short one", async () => {
  for (const wakes of ["write", "timer"] as const) {
    let first = true;
    const { until, told, ...given } = home({ Iris: PLAN }, (_, _minute, { takes }) => {
      if (!first) return;
      first = false;
      takes(45);
      throw wrong("Overloaded.", { later: 0 });
    });
    given[wakes]("Iris", "Go through the whole archive.");
    await until(120);
    expect(told()).toEqual([]);
  }
});

test("the days a person was away are not held against a short trouble that comes after", async () => {
  const back = 26 * 60;
  const { write, until, told, mend, log } = home({ Iris: PLAN }, (_, minute) => {
    if (minute < back) throw signIn();
    if (minute < back + 10) throw wrong("Overloaded.", { later: 0 });
  });
  const wrote = write("Iris", "Book the dentist.");
  await until(back - 1, 10 * MINUTE);
  mend();
  await until(back + 60);
  expect(log.event(wrote.id)?.state).toBe("done");
  const [, second, ...more] = told();
  expect(second?.text).toStartWith("Iris cannot work now. Overloaded.");
  expect(second?.minute).toBeGreaterThanOrEqual(back + 2);
  expect(more.map(({ text }) => text.slice(0, 16))).toEqual(["Iris works again"]);
});

test("it is said where the person last wrote, whichever agent that was", async () => {
  const { write, until, told, log } = home({ Iris: PLAN, Shop: "local/small" }, (name, minute) => {
    if (name === "Shop" && minute < 30) throw signIn();
  });
  const iris = log.agents().find(({ name }) => name === "Iris")!;
  write("Iris", "Good morning.", "chat");
  await until(1);
  write("Shop", "How is it going?", "elsewhere");
  await until(5);
  // The channel they wrote from is not there any more: it waits for whoever opens the conversation.
  expect(told()).toMatchObject([{ via: undefined }]);
  write("Iris", "And now?", "chat");
  await until(60);
  expect(told()).toHaveLength(2);
  const [back] = log.events({ agentId: iris.id, kind: "out", type: "notice" });
  expect(back?.payload).toMatchObject({ via: "chat", text: expect.stringMatching(/^Shop works again/) });
});
