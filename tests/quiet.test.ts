import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drain } from "../src/runtime/cycle.ts";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { openIris } from "../src/runtime/iris.ts";
import { openLog } from "../src/runtime/log/index.ts";
import { leftLong } from "../src/runtime/loop/quiet.ts";
import type { Emitted, Loop, Model, ModelReply, ModelRequest, Summary } from "../src/runtime/types.ts";

// An agent left alone with a long conversation puts it in a few words while its service still has it
// at hand, and wakes to little. Whoever is writing, or is owed an answer, finds it as it was.
const homes: string[] = [];
afterEach(() => {
  setSystemTime();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

const START = Date.parse("2026-01-05T08:00:00Z");
const MINUTE = 60_000;
const SUMMING = "has grown long";

type Asked = ModelRequest & { summing: boolean };

// The moment so many minutes from now, as a provider says until when its service keeps what it read.
const keptFor = (minutes: number | null): string | undefined =>
  minutes === null ? undefined : new Date(Date.now() + minutes * MINUTE).toISOString();

// A model that is said to have read `reads` tokens at each reply, in order, and whose service keeps
// them at hand for `kept` minutes. A summary takes until `summary` says so, or until it is given up.
function reading(
  reads: number[], summary: () => Promise<void> = async () => {}, kept: number | null = 5,
) {
  const asked: Asked[] = [];
  const model: Model = {
    name: "reading",
    async reply(request): Promise<ModelReply> {
      const last = request.turns.at(-1)!;
      const summing = last.role === "user" && last.text.includes(SUMMING);
      asked.push({ ...request, turns: structuredClone(request.turns), summing });
      const given = new Promise<never>((_, reject) => {
        request.signal?.addEventListener("abort", () => reject(request.signal?.reason), { once: true });
      });
      if (summing) await Promise.race([summary(), given]);
      const input = reads[asked.length - 1] ?? 0;
      const usage = { input, output: 100, cacheRead: 0, cacheWrite: 0 };
      const text = summing ? "They want the roof done by May." : `Reply ${asked.length}.`;
      const native = { provider: "reading", data: null };
      return { text, calls: [], stop: "done", native, model: "reading", usage, keptUntil: keptFor(kept) };
    },
  };
  return { model, asked };
}

// An agent and its keeper, on a clock that moves only when it is told to.
async function kept(model: Model, act: (at: {
  say(text: string): Promise<unknown>;
  send(text: string): Promise<unknown>;
  wait(minutes: number): Promise<void>;
  summaries(): Summary[];
}) => Promise<void>, context?: number): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), "iris-quiet-"));
  homes.push(home);
  setSystemTime(START);
  const iris = openIris({ home, model });
  const agent = iris.createAgent({ name: "one", mission: "Work", workspace: home, toolAssignments: [] });
  if (context !== undefined) iris.setContext(agent.id, context);
  const chat = iris.terminal(iris.agent(agent.id)!, { sessionId: "s", show() {} });
  const over = new AbortController();
  const keeper = iris.up({ signal: over.signal, everyMs: 5 });
  try {
    await act({
      say: (text) => chat.send(text),
      // From another terminal, as `iris send` does it.
      send: (text) => iris.terminal(iris.agent(agent.id)!, { sessionId: "s", show() {} }).chat([text]),
      async wait(minutes) {
        setSystemTime(Date.now() + minutes * MINUTE);
        await Bun.sleep(60);
      },
      summaries: () => iris.events({ agentId: agent.id, kind: "step", type: "summary" })
        .map((event) => event.payload as Summary),
    });
  } finally {
    over.abort();
    await keeper;
    iris.close();
  }
}

const words = (request: Asked | undefined): string => JSON.stringify(request?.turns);
const LONG = "And more. ".repeat(590);

test("just before its service lets go of what was said it sums it up, once, and goes on", async () => {
  const { model, asked } = reading([5_000, 20_000, 40_000, 40_100, 5_200]);
  await kept(model, async ({ say, wait, summaries }) => {
    await say(`The roof leaks. ${LONG}`);
    await say(`The door sticks. ${LONG}`);
    await say("I want it done by May.");
    await wait(3.9);
    expect(asked).toHaveLength(3);
    await wait(0.2);
    expect(summaries().map(({ text, unfinished }) => [text, unfinished])).toEqual([
      ["They want the roof done by May.", false],
    ]);
    // What the service has at hand is asked for as it was: the last request, its reply, the question.
    expect(asked[3]!.system).toBe(asked[2]!.system);
    expect(asked[3]!.tools).toEqual(asked[2]!.tools);
    expect(asked[3]!.turns.slice(0, asked[2]!.turns.length)).toEqual([...asked[2]!.turns]);
    for (const _ of [1, 2, 3]) await wait(2);
    expect(asked).toHaveLength(4);
    await say("Who will do it?");
    // The summary, and beside it the last words as they were said. The older ones are in the log.
    for (const kept of ["They want the roof", "The door sticks.", "I want it done by May.", "Reply 3."]) {
      expect(words(asked[4])).toContain(kept);
    }
    expect(words(asked[4])).not.toContain("The roof leaks.");
  });
});

test("a short conversation is left whole, and so is one whose limit its person raised", async () => {
  for (const [reads, context] of [[[5_000, 24_000], 100_000], [[5_000, 60_000], 400_000]] as const) {
    const { model, asked } = reading([...reads]);
    await kept(model, async ({ say, wait }) => {
      await say("The roof leaks.");
      await say("I want it done by May.");
      await wait(4.5);
      expect(asked).toHaveLength(2);
    }, context);
  }
});

test("a service that keeps it for an hour is taken at its word", async () => {
  const { model, asked } = reading([5_000, 40_000], undefined, 60);
  await kept(model, async ({ say, wait }) => {
    await say("The roof leaks.");
    await say("I want it done by May.");
    for (const minutes of [4.5, 54.4]) await wait(minutes);
    expect(asked).toHaveLength(2);
    await wait(0.2);
    expect(asked.map(({ summing }) => summing)).toEqual([false, false, true]);
  });
});

test("nothing is guessed of a service whose provider does not say", async () => {
  const { model, asked } = reading([5_000, 40_000], undefined, null);
  await kept(model, async ({ say, wait }) => {
    await say("The roof leaks.");
    await say("I want it done by May.");
    for (const minutes of [2.5, 2, 55]) await wait(minutes);
    expect(asked).toHaveLength(2);
  });
});

test("when the keeper was not there in that minute, the conversation is as it was", async () => {
  const { model, asked } = reading([5_000, 40_000]);
  await kept(model, async ({ say, wait }) => {
    await say("The roof leaks.");
    await say("I want it done by May.");
    await wait(90);
    expect(asked).toHaveLength(2);
  });
});

test("whoever writes meanwhile is answered at once, from the whole conversation", async () => {
  for (const way of ["say", "send"] as const) {
    const { model, asked } = reading([5_000, 40_000], () => new Promise(() => {}));
    await kept(model, async ({ wait, summaries, ...by }) => {
      await by.say("The roof leaks.");
      await by.say("I want it done by May.");
      await wait(4.1);
      expect(asked.map(({ summing }) => summing)).toEqual([false, false, true]);
      await by[way]("Who will do it?");
      await Bun.sleep(400);
      expect(asked.map(({ summing }) => summing)).toEqual([false, false, true, false]);
      expect(words(asked[3])).toContain("The roof leaks.");
      expect(summaries()).toEqual([]);
    });
  }
});

test("a summary that cannot be had leaves the conversation as it was, and is not retried", async () => {
  const { model, asked } = reading([5_000, 40_000], () => Promise.reject(new Error("529: Overloaded")));
  await kept(model, async ({ say, wait, summaries }) => {
    await say("The roof leaks.");
    await say("I want it done by May.");
    for (const _ of [1, 2, 3, 4]) await wait(4.1);
    expect(asked.map(({ summing }) => summing)).toEqual([false, false, true]);
    await say("Who will do it?");
    expect(words(asked[3])).toContain("The roof leaks.");
    expect(summaries()).toEqual([]);
  });
});

// What the log holds after a run that woke to `text` and said `outs`, and whether, `after` minutes
// later, the agent is to sum that conversation up. Each reply is said to have read 40,000 tokens
// more than the one before, and to be kept at hand for `kept` minutes from when it ended.
async function left(act: (at: {
  hear(text: string, more?: { type?: string; replyTo?: string }): Promise<void>;
  says(...outs: Emitted[]): void;
  asked(): string[];
}) => Promise<void>, { kept, after } = { kept: 5, after: 4.5 }): Promise<string | null> {
  const home = mkdtempSync(join(tmpdir(), "iris-left-"));
  homes.push(home);
  const log = openLog(join(home, "iris.db"));
  const inbox = createInbox(log);
  const agent = log.createAgent({ name: "one", mission: "Work", workspace: home, toolAssignments: [] });
  let read = 5_000;
  let outs: Emitted[] = [];
  const loop: Loop = async ({ emit }) => {
    const usage = { input: read, output: 100, cacheRead: 0, cacheWrite: 0 };
    const reply = { text: "", calls: [], stop: "done", usage, keptUntil: keptFor(kept) };
    emit({ kind: "step", type: "model", payload: reply });
    outs.forEach(emit);
    read += 40_000;
  };
  await act({
    async hear(text, { type = "message", replyTo } = {}) {
      inbox.add({ agentId: agent.id, type, sessionId: "s", replyTo, payload: { text } });
      await drain(agent.id, { log, inbox, loop });
    },
    says: (...said) => { outs = said; },
    asked: () => log.events({ agentId: agent.id, kind: "out", type: "question" }).map((event) => event.id),
  });
  const when = new Date(Date.now() + after * MINUTE);
  const found = leftLong(log, log.agent(agent.id)!, () => 90_000, when);
  log.close();
  return found;
}

const asks = (text: string): Emitted => ({ kind: "out", type: "question", payload: { text } });

test("while something is asked of the person, their conversation stays whole", async () => {
  expect(await left(async ({ hear }) => {
    await hear("The roof leaks.");
    await hear("Look at it again.", { type: "timer" });
  })).toBe("s");
  expect(await left(async ({ hear, says }) => {
    await hear("The roof leaks.");
    says(asks("Tiles or slate?"));
    await hear("Go on.");
  })).toBeNull();
  // Two questions, and an answer to one of them: the other still waits.
  expect(await left(async ({ hear, says, asked }) => {
    says(asks("Tiles or slate?"), asks("In May?"));
    await hear("The roof leaks.");
    says();
    await hear("Slate.", { type: "answer", replyTo: asked()[0] });
  })).toBeNull();
});

test("a conversation its person did not open is not taken for one they left", async () => {
  expect(await left(async ({ hear }) => {
    await hear("The mail is down.", { type: "news" });
    await hear("The mail is up.", { type: "news" });
  })).toBeNull();
});

test("an answer that took long to write is left to be read before anything is summed up", async () => {
  const twice = async ({ hear }: { hear(text: string): Promise<void> }): Promise<void> => {
    await hear("The roof leaks.");
    await hear("I want it done by May.");
  };
  // It took two minutes of the five: three are left, and its person has had the first two.
  expect(await left(twice, { kept: 3, after: 1.9 })).toBeNull();
  expect(await left(twice, { kept: 3, after: 2.5 })).toBe("s");
  // It took nearly four: the time is up before anyone could be said to have left.
  for (const after of [0.5, 1.1, 2.1]) expect(await left(twice, { kept: 1.2, after })).toBeNull();
});
