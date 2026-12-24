import { afterEach, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drain } from "../src/runtime/cycle.ts";
import { found } from "../src/runtime/extensions/folder.ts";
import { answer } from "../src/runtime/extensions/service.ts";
import { pass } from "../src/runtime/hearth.ts";
import { host } from "../src/runtime/host.ts";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { openIris } from "../src/runtime/iris.ts";
import type { Shown } from "../src/runtime/iris.ts";
import { openLog } from "../src/runtime/log/index.ts";
import { scripted } from "../src/runtime/models/index.ts";
import type { Scripted } from "../src/runtime/models/index.ts";
import { createTimers } from "../src/runtime/timers/index.ts";
import type { Failed, Model, ModelRequest, Passing } from "../src/runtime/types.ts";

// A model whose service is down, or at its limit: the work is kept, nobody has to be there, and
// what the person said yes to is done once.
const homes: string[] = [];
afterEach(() => {
  setSystemTime();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), "iris-down-"));
  homes.push(home);
  return home;
}

const down = (later = 0): Error => Object.assign(new Error("529: Overloaded"), { later });
const START = Date.parse("2026-01-05T08:00:00Z");
const MINUTE = 60_000;

// An agent with one thing to do, and a hearth that looks every `step` of a clock of our own.
// `ask` is the service: it throws while it is down. `asked` are the minutes at which it was asked.
async function hearthFor(ask: (minute: number) => void) {
  const log = openLog(join(newHome(), "iris.db"));
  const inbox = createInbox(log);
  const timers = createTimers(log, inbox);
  const agent = log.createAgent({ name: "one", mission: "Work", workspace: "/", toolAssignments: [] });
  const asked: number[] = [];
  let at = START;
  const loop = async (): Promise<void> => {
    const minute = Math.floor((at - START) / MINUTE);
    asked.push(minute);
    ask(minute);
  };
  const wake = (id: string) => drain(id, { log, inbox, loop });
  setSystemTime(at);
  return {
    log, agent, asked,
    say(text: string) {
      return inbox.add({ agentId: agent.id, type: "message", sessionId: "s", payload: { text } });
    },
    async until(minute: number, step = MINUTE / 2): Promise<void> {
      const { signal } = new AbortController();
      for (; at <= START + minute * MINUTE; at += step) {
        setSystemTime(at);
        await Promise.all(pass({ log, timers, wake }, new Set(), signal, new Date(at)));
      }
    },
    failed(): Failed[] {
      const steps = log.events({ agentId: agent.id, kind: "step", type: "failed" });
      return steps.map((step) => step.payload as Failed);
    },
  };
}

test("a service that is down spends no try, and is asked after as long as it has been down", async () => {
  const hearth = await hearthFor((minute) => { if (minute < 40) throw down(); });
  const event = hearth.say("Work on this.");
  await hearth.until(60);
  expect(hearth.asked).toEqual([0, 1, 2, 4, 8, 16, 31, 46]);
  expect(hearth.log.event(event.id)?.state).toBe("done");
  // The person reads of it once, and not again at every try.
  expect(hearth.failed().map(({ told }) => told === true)).toEqual([false, ...Array(6).fill(true)]);
});

test("work that met nothing else for a day fails like any other, and lets go of what waits", async () => {
  const hearth = await hearthFor((minute) => { if (minute < 25 * 60) throw down(); });
  const first = hearth.say("Work on this.");
  await hearth.until(1);
  const second = hearth.say("And on this.");
  await hearth.until(26 * 60, 5 * MINUTE);
  expect(hearth.log.event(first.id)?.state).toBe("failed");
  expect(hearth.log.event(second.id)?.state).toBe("done");
  expect(hearth.failed().filter(({ again }) => again === undefined)).toHaveLength(3);
});

test("a service that says how long to leave it alone is obeyed, unless the person asks again", async () => {
  const hearth = await hearthFor((minute) => { if (minute < 180) throw down((180 - minute) * 60); });
  hearth.say("Work on this.");
  await hearth.until(60);
  expect(hearth.asked).toEqual([0]);
  hearth.say("Are you there?");
  await hearth.until(200);
  // Both are worked on once the time is over.
  expect(hearth.asked).toEqual([0, 60, 180, 180]);
  // And who wrote meanwhile was told again.
  expect(hearth.failed().map(({ told }) => told)).toEqual([undefined, undefined]);
});

// A model that answers from a script in which the service may be down.
function shaky(script: (Scripted | Error)[]): Model & { asked: number } {
  const inner = scripted(script.filter((each): each is Scripted => !(each instanceof Error)));
  const model = {
    ...inner, asked: 0,
    async reply(request: ModelRequest) {
      const next = script[model.asked];
      model.asked += 1;
      if (next instanceof Error) throw next;
      return inner.reply(request);
    },
  };
  return model;
}

const CALL = { id: "once", name: "shell", input: { command: "echo done >> receipt.txt" } };
const LEAVE = { calls: [{ id: "leave", name: "decide", input: { leave: true } }] };
const receipt = (home: string): string => {
  const file = join(home, "receipt.txt");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
};

test("a yes given with a control runs its calls once, though the service goes down after", async () => {
  const home = newHome();
  const iris = openIris({ home, model: shaky([{ calls: [CALL] }, down(), down(), { text: "Written." }]) });
  try {
    const agent = iris.createAgent({ name: "one", mission: "Work", workspace: home });
    const thread = iris.terminal(agent, { sessionId: "s", show() {} });
    await thread.send("Write the receipt.");
    await thread.answer(iris.asked(agent.id)[0]!.id, "yes", true);
    expect(receipt(home)).toBe("done\n");
    await thread.send("");
    expect((await thread.send(""))[0]?.outcome).toBe("message");
    expect(receipt(home)).toBe("done\n");
  } finally {
    iris.close();
  }
});

test("a yes in words is read when the service answers, and runs its calls once", async () => {
  const home = newHome();
  const model = shaky([{ calls: [CALL] }, down(), LEAVE, down(), { text: "Written." }]);
  const iris = openIris({ home, model });
  try {
    const agent = iris.createAgent({ name: "one", mission: "Work", workspace: home });
    const thread = iris.terminal(agent, { sessionId: "s", show() {} });
    await thread.send("Write the receipt.");
    await thread.send("Sure, go on.");
    expect(receipt(home)).toBe("");
    await thread.send("");
    expect(receipt(home)).toBe("done\n");
    expect((await thread.send(""))[0]?.outcome).toBe("message");
    expect(receipt(home)).toBe("done\n");
  } finally {
    iris.close();
  }
});

test("a terminal that waits behind another conversation is told, and does not go on asking", async () => {
  const home = newHome();
  const model = shaky(Array.from({ length: 20 }, () => down()));
  const iris = openIris({ home, model });
  try {
    const agent = iris.createAgent({ name: "one", mission: "Work", workspace: home });
    iris.terminal(agent, { sessionId: "first", show() {} }).post("Work on this.");
    const seen: Shown[] = [];
    await iris.terminal(agent, { sessionId: "second", show: (piece) => seen.push(piece) }).send("And this?");
    expect(model.asked).toBe(1);
    expect(seen).toEqual([{ kind: "failed", reason: "529: Overloaded", again: expect.any(String) }]);
  } finally {
    iris.close();
  }
});

test("a reply that broke off and is asked for again begins anew, for whoever watches", async () => {
  const home = newHome();
  const inner = scripted([{ text: "Hello there." }]);
  const reply = async (request: ModelRequest) => {
    request.onText?.("Hel");
    await Bun.sleep(200);
    request.onAgain?.("the line was cut");
    return inner.reply(request);
  };
  const iris = openIris({ home, model: { ...inner, reply } });
  try {
    const agent = iris.createAgent({ name: "one", mission: "Work", workspace: home });
    const seen: Shown[] = [];
    await iris.terminal(agent, { sessionId: "s", show: (piece) => seen.push(piece) }).send("Hi.");
    const at = seen.findIndex((piece) => piece.kind === "again");
    expect(seen[at]).toEqual({ kind: "again", reason: "the line was cut", broke: true });
    const typed = seen.slice(at).map((piece) => (piece.kind === "typing" ? piece.text : "")).join("");
    expect(typed).toBe("Hello there.");
  } finally {
    iris.close();
  }
});

// The program of a model that ends each time as the next line of its plan says: an exit code, and
// the seconds its service asked for.
const PROGRAM = `
import { appendFileSync, readFileSync } from "node:fs";
const at = (name) => process.env.EXTENSION_DIR + "/" + name;
appendFileSync(at("asked"), "x");
const n = readFileSync(at("asked"), "utf8").length;
const [code, wait] = JSON.parse(readFileSync(at("plan"), "utf8"))[n - 1];
if (wait) console.log(JSON.stringify({ wait }));
if (code) {
  console.error("trouble " + n);
  process.exit(code);
}
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const reply = { text: "ok", calls: [], stop: "done", native: {}, model: "m", usage };
console.log(JSON.stringify({ reply }));
`;

async function tried(plan: [code: number, wait?: number][]) {
  const home = newHome();
  const dir = join(home, "stand");
  mkdirSync(dir);
  writeFileSync(join(dir, "extension.json"), JSON.stringify({ script: "stand.ts", models: [{ name: "m" }] }));
  writeFileSync(join(dir, "stand.ts"), PROGRAM);
  writeFileSync(join(dir, "plan"), JSON.stringify(plan));
  const again: string[] = [];
  const request = { system: "", turns: [], tools: [], signal: new AbortController().signal,
    onAgain: (why: string) => again.push(why) };
  const [extension] = found(home, host);
  const how = await answer(extension!, "m", request, undefined, { 75: [10, 20], 74: [10] }).then(
    (reply) => reply.text,
    ({ message, later, yours }: Error & Partial<Passing>) => ({ message, later, yours }),
  );
  return { how, again, asked: readFileSync(join(dir, "asked"), "utf8").length };
}

test("a program's exit code says whether its model is asked again, and how the run ends", async () => {
  const [passed, gone, limited, broke, faulty, theirs] = await Promise.all([
    tried([[75], [74], [75], [0]]),
    tried([[75], [75], [75]]),
    tried([[75, 3600]]),
    tried([[74], [74]]),
    tried([[1]]),
    tried([[77]]),
  ]);
  const again = [1, 2, 3].map((n) => `stand: trouble ${n}`);
  expect(passed).toEqual({ how: "ok", again, asked: 4 });
  // Not now: the work is kept for a later run, at the moment the service named if it named one.
  expect(gone).toMatchObject({ how: { message: "stand: trouble 3", later: 0 }, asked: 3 });
  expect(limited).toMatchObject({ how: { later: 3600 }, again: [], asked: 1 });
  // A failure like any other: it spends one of the three tries of what was asked.
  expect(broke).toMatchObject({ how: { message: "stand: trouble 2", later: undefined }, asked: 2 });
  expect(faulty).toMatchObject({ how: { later: undefined }, again: [], asked: 1 });
  // Asking again is no use before the person has put it right: the work waits for them.
  expect(theirs).toMatchObject({ how: { later: 0, yours: true }, again: [], asked: 1 });
}, 20_000);
