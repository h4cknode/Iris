import { afterEach, expect, test } from "bun:test";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { home, MINUTE, never, PLAN, signIn, tidyHomes, wrong } from "./stopping.ts";

// What an agent was given and could not do after its last try: the person hears of it from Iris, for each
// thing that will not come again.
afterEach(tidyHomes);

test("what they wrote is said to be set aside after its last try, with the reason", async () => {
  const { write, until, told, log } = home({ Iris: PLAN }, never);
  const wrote = write("Iris", "Look at this drawing.", "chat");
  await until(10);
  expect(log.event(wrote.id)?.state).toBe("failed");
  expect(told()).toEqual([{
    minute: 2, via: "chat", run: null,
    text: "Iris could not work on what you wrote, and it is set aside: “Look at this drawing.” " +
      "Every try failed: The request is too large. Send it again to have it tried anew.",
  }]);
});

test("a quote ends its sentence, and the reason comes without its number", async () => {
  const refuses = (): never => {
    throw new Error(`${PLAN.split("/")[0]}: 400: The request is too long`);
  };
  const { write, until, told } = home({ Iris: PLAN }, refuses);
  write("Iris", "Look at this drawing", "chat");
  await until(10);
  expect(told()[0]!.text).toEndWith("set aside: “Look at this drawing”. " +
    "Every try failed: The request is too long. Send it again to have it tried anew.");
});

test("what cuts its process off each time is told once it is set aside, and not before", async () => {
  const { write, until, told, log } = home({ Iris: PLAN }, () => {});
  const wrote = write("Iris", "Look at this drawing.", "chat");
  const inbox = createInbox(log);
  // A process that died with it in hand: its run is left open, and nobody renews it.
  const die = (): void => {
    const run = log.startRun({ agentId: wrote.agentId, sessionId: "s", leaseMs: 0 });
    inbox.claim(inbox.next(wrote.agentId)!, run);
  };
  die();
  await until(1);
  expect(log.event(wrote.id)?.state).toBe("done");
  expect(told()).toEqual([]);
  const other = write("Iris", "And at this one.", "chat");
  for (let n = 0; n < 2; n += 1) {
    die();
    const run = log.openRun(wrote.agentId)!;
    log.endRun(run.id, "interrupted");
    inbox.release(log.events({ agentId: wrote.agentId, runId: run.id, kind: "in", state: "claimed" }));
  }
  die();
  await until(3);
  expect(log.event(other.id)?.state).toBe("failed");
  expect(told()).toMatchObject([{ via: "chat", text: "Iris could not work on what you wrote, and it is " +
    "set aside: “And at this one.” Every try failed: Iris was cut off in the middle of it each time. " +
    "Send it again to have it tried anew." }]);
});

test("a report that cannot be taken in is told to the person, work given back undone is not", async () => {
  const { letter, until, told } = home({ Iris: PLAN }, never);
  letter("Iris", { text: "R-418 is in order." });
  await until(10);
  const text = "Iris could not take in what dev wrote back to it, and it is set aside: “R-418 is in " +
    "order.” Every try failed: The request is too large.";
  expect(told()).toMatchObject([{ text }]);
  // Whoever gave this work hears that it came back.
  letter("Iris", { text: "Check R-418.", mode: "request", job: true });
  await until(20);
  expect(told()).toHaveLength(1);
});

test("a timer that cannot be done is told once in a day for the same reason", async () => {
  const { timer, until, told } = home({ Iris: PLAN }, never);
  for (let hour = 0; hour < 5; hour += 1) {
    timer("Iris", "Look at the mail", "every hour");
    await until(hour * 60 + 30);
  }
  expect(told()).toHaveLength(1);
  expect(told()[0]!.text).toMatch(/^Iris could not do “Look at the mail”, due at .*Every try failed:/);
  expect(told()[0]!.text).toEndWith("every hour. While it fails like this you are told once a day.");
  await until(25 * 60, 5 * MINUTE);
  timer("Iris", "Look at the mail", "every hour");
  await until(26 * 60);
  expect(told()).toHaveLength(2);
});

test("each thing that will not come again is told, whatever was set aside before it", async () => {
  const { write, timer, news, until, told } = home({ Iris: PLAN }, never);
  write("Iris", "Look at this drawing.");
  await until(10);
  timer("Iris", "Take the medicine");
  await until(20);
  timer("Iris", "Call the school");
  await until(30);
  // The same one, set for another time after that: it had one turn, and this is one more.
  timer("Iris", "Call the school");
  await until(35);
  news("Iris", "orders", "Order 81 has arrived");
  await until(40);
  const starts = ["Iris could not work on what you wrote", "Iris could not do “Take the medicine”",
    "Iris could not do “Call the school”", "Iris could not do “Call the school”",
    "Iris could not take in what orders brought: “Order 81 has arrived”."];
  expect(told().map(({ text }, n) => text.slice(0, starts[n]?.length))).toEqual(starts);
  // What the same program brings next is told once a day, and that was said.
  news("Iris", "orders", "Order 82 has arrived");
  await until(50);
  news("Iris", "parcels", "One is at the door");
  await until(60);
  expect(told()).toHaveLength(6);
  expect(told().at(-1)?.text).toContain("what parcels brought");
});

test("nothing is said in the conversations of who an agent serves, only where the person looks", async () => {
  let fails: Error | undefined;
  const { write, customer, until, told, log } = home({ Iris: PLAN, Shop: PLAN }, () => {
    if (fails) throw fails;
  }, ["Shop"]);
  write("Iris", "Good morning.");
  await until(1);
  fails = wrong("The request is too large.");
  const asked = customer("Shop", "Where is my parcel?");
  await until(10);
  expect(log.event(asked.id)?.state).toBe("failed");
  expect(told()).toEqual([]);
  fails = signIn();
  customer("Shop", "And my order?");
  await until(20);
  expect(told()).toHaveLength(1);
  expect(log.notices(1)).toMatchObject([{ agentId: log.agents()[0]!.id, sessionId: "s" }]);
  // With nowhere the person looks, it is what an interface shows of the agent, and nothing more.
  const alone = home({ Shop: PLAN }, () => { throw signIn(); }, ["Shop"]);
  alone.customer("Shop", "Where is my parcel?");
  await alone.until(10);
  expect(alone.told()).toEqual([]);
  expect(alone.stopped("Shop")).toMatchObject({ why: "The sign-in ran out." });
});
