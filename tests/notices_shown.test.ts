import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { follow } from "../apps/remote/follow.ts";
import { messagesOf } from "../apps/remote/messages.ts";
import type { ChatMessage } from "../apps/remote/protocol.ts";
import { rowsOf } from "../apps/remote/rows.ts";
import { itemsOf, shown, transcriptOf } from "../apps/terminal/tui/transcript.ts";
import { createContext } from "../src/runtime/context/index.ts";
import { openIris, plain } from "../src/runtime/iris.ts";
import type { Shown } from "../src/runtime/iris.ts";
import { scripted } from "../src/runtime/models/index.ts";
import type { Agent, Event, Model } from "../src/runtime/types.ts";

// What Iris itself says is told apart from what an agent says, wherever it is read.
const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

test("a terminal shows a stop once, in the words of Iris, and then that it is over", async () => {
  const folder = mkdtempSync(join(tmpdir(), "iris-shown-"));
  homes.push(folder);
  const answers = scripted([{ text: "Good morning." }, { text: "Here I am." }]);
  let out = true;
  const model: Model = { ...answers, async reply(request) {
    if (out) throw Object.assign(new Error("The sign-in ran out."), { later: 0, yours: true });
    return answers.reply(request);
  } };
  const iris = openIris({ home: folder, model });
  try {
    const agent = iris.createAgent({ name: "one", mission: "Work", workspace: folder });
    const pieces: Shown[] = [];
    const thread = iris.terminal(agent, { sessionId: "s", show: (piece) => pieces.push(piece) });
    await thread.send("Good morning");
    const stop = "one cannot work now. The sign-in ran out. This is yours to put right: work goes on by " +
      "itself after that. What waits is kept: 1 message of yours.";
    expect(pieces).toEqual([{ kind: "notice", text: stop }]);
    // Tried again before it is put right: nothing new is told, and why it waits is said to who asked.
    await thread.send("");
    expect(pieces.at(-1)).toMatchObject({ kind: "failed", reason: "The sign-in ran out.", yours: true });
    out = false;
    await thread.send("");
    const again = expect.stringMatching(/^one works again/);
    expect(pieces.at(-1)).toMatchObject({ kind: "notice", over: true, text: again });

    // Shown again from the log, it reads the same; and on a device it is not the agent speaking.
    const events = iris.events({ agentId: agent.id, sessionId: "s" });
    const live = pieces.reduce(shown, transcriptOf([])).entries.filter(({ kind }) => kind === "note");
    const later = transcriptOf(itemsOf(events)).entries.filter(({ kind }) => kind === "note");
    const told = (entries: typeof live) =>
      entries.map((each) => each.kind === "note" && [each.text, each.tone]);
    expect(told(later)).toEqual(told(live));
    expect(told(later)[0]).toEqual([stop, "failed"]);
    const none = new Set<string>();
    const around = { byPerson: () => true, busy: none, waiting: none, flight: null };
    expect(messagesOf(events, around).map((each) => each.notice ?? each.ended?.how ?? each.from))
      .toEqual(["person", "stopped", "failed", "agent", "again"]);

    // The agent hears of it with what wakes it next, and what it was shown before stays as it was.
    await thread.send("Are you there?");
    const [first, second] = answers.requests.map(({ turns }) => turns);
    expect(second!.slice(0, first!.length)).toEqual([...first!]);
    const heard = expect.stringMatching(/Iris itself told them.*one works again/s);
    expect(second!.at(-1)).toMatchObject({ role: "user", text: heard });
  } finally {
    iris.close();
  }
});

test("what was set aside is what a device lists of its agent, until something else is said", async () => {
  const folder = mkdtempSync(join(tmpdir(), "iris-shown-"));
  homes.push(folder);
  const answers = scripted([{ text: "Good morning." }]);
  let wrong = true;
  const model: Model = { ...answers, async reply(request) {
    if (wrong) throw new Error("The request is too large.");
    return answers.reply(request);
  } };
  const iris = openIris({ home: folder, model });
  try {
    const agent = iris.createAgent({ name: "one", mission: "Work", workspace: folder });
    const thread = iris.terminal(agent, { sessionId: "s", show: () => {} });
    const last = () => rowsOf(iris)[0]!.last;
    await thread.send("Look at this drawing.");
    await thread.send("");
    expect(last()).toMatchObject({ mine: true, text: "Look at this drawing." });
    await thread.send("");
    expect(last()).toMatchObject({
      mine: false, text: expect.stringMatching(/^one could not work on what you wrote, and it is set aside/),
    });
    wrong = false;
    await thread.send("Good morning");
    expect(last()).toMatchObject({ mine: false, text: "Good morning." });
  } finally {
    iris.close();
  }
});

test("a device hears which words of the person still wait while their agent cannot work", async () => {
  const folder = mkdtempSync(join(tmpdir(), "iris-shown-"));
  homes.push(folder);
  const answers = scripted([{ text: "Good morning." }]);
  let out = true;
  const model: Model = { ...answers, async reply(request) {
    if (out) throw Object.assign(new Error("The plan ran out."), { later: 3600 });
    return answers.reply(request);
  } };
  const iris = openIris({ home: folder, model });
  try {
    const agent = iris.createAgent({ name: "one", mission: "Work", workspace: folder });
    const thread = iris.terminal(agent, { sessionId: "s", show: () => {} });
    await thread.send("Good morning");
    const heard = new Map<string, ChatMessage>();
    const device = follow(iris, agent, 60, (what) => {
      if (what.type !== "chat" && what.type !== "change") return;
      for (const message of what.messages) heard.set(message.id, message);
    });
    const mine = () => [...heard.values()].find(({ from }) => from === "person");
    device.look();
    expect(mine()).toMatchObject({ queued: true });
    out = false;
    await thread.send("");
    device.look();
    expect(mine()).not.toHaveProperty("queued");
    device.close();
  } finally {
    iris.close();
  }
});

test("a command line prints what Iris says apart from what an agent says", () => {
  let printed = "";
  const print = plain((text) => { printed += text; });
  print({ kind: "notice", text: "one cannot work now." });
  print({ kind: "notice", text: "one works again.", over: true });
  print({ kind: "failed", reason: "The sign-in ran out.", again: "2026-01-05T10:00:00Z", yours: true });
  expect(printed.split("\n")).toEqual([
    "  ! one cannot work now.", "  (one works again.)", "  ! This needs you: The sign-in ran out.",
    "    What you sent is kept, and goes on by itself once that is put right. Press Enter to try now.", "",
  ]);
});

test("a notice written while an agent is at work changes nothing of what its model has read", () => {
  let seq = 0;
  const event = (kind: Event["kind"], type: string, payload: unknown, runId: string | null = "r1"): Event => {
    seq += 1;
    const at = new Date(seq * 1000).toISOString();
    return { seq, id: `e${seq}`, agentId: "a", sessionId: "s", runId, kind, type, payload, replyTo: null,
      state: "done", attempts: 1, at } as Event;
  };
  const agent = { id: "a", name: "one", mission: "Work" } as Agent;
  const turns = (events: Event[]) => createContext().build({ agent, events }).turns;
  const notice = (text: string): Event => event("out", "notice", { text }, null);
  const asks = event("in", "message", { text: "Look." });
  const events = [asks, event("step", "woke", { events: [asks.id] })];
  const read = [turns(events)];
  events.push(notice("other cannot work now."));
  const calls = [{ id: "c", name: "read", input: {} }];
  events.push(event("step", "model", { text: "", calls, stop: "tools" }));
  events.push(notice("other works again."));
  events.push(event("step", "tool_result", { callId: "c", name: "read", output: "ok", isError: false }));
  read.push(turns(events));
  events.push(event("step", "model", { text: "Done.", calls: [], stop: "done" }));
  const next = event("in", "message", { text: "Thanks." }, "r2");
  events.push(next, event("step", "woke", { events: [next.id] }, "r2"));
  read.push(turns(events));
  for (const [at, before] of read.slice(0, -1).entries()) {
    expect(read[at + 1]!.slice(0, before.length)).toEqual(before);
  }
  const last = read.at(-1)!.at(-1);
  expect(last?.role === "user" && last.text)
    .toMatch(/other cannot work now\.\n.*other works again\.\]\n\nThanks\.$/s);
});
