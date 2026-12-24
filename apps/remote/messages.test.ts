import { expect, test } from "bun:test";
import type { Event } from "../../src/runtime/types.ts";
import { messagesOf } from "./messages.ts";

let seq = 0;
function event(given: Partial<Event> & Pick<Event, "kind" | "type" | "payload">): Event {
  seq += 1;
  return {
    seq, id: `e${seq}`, agentId: "a", sessionId: "s", runId: null, replyTo: null, state: "done",
    attempts: 0, at: new Date(seq * 1000).toISOString(), ...given,
  } as Event;
}
const around = { byPerson: () => true, waiting: new Set<string>(), flight: null };

test("letters between agents are shown in the chat of each, with where the job stands", () => {
  const given = event({ id: "job:1", kind: "step", type: "assignment", runId: "r1",
    payload: { to: "dev-id", name: "dev", text: "Build it." } });
  const working = messagesOf([given], { ...around, busy: new Set(["dev-id"]) });
  expect(working[0]!.parts[0]).toMatchObject({
    kind: "letter", task: "job:1", who: "dev", way: "to", mode: "request", state: "working",
  });
  const waiting = messagesOf([given], { ...around, busy: new Set() });
  expect(waiting[0]!.parts[0]).toMatchObject({ state: "queued" });
  const letter = { task: "job:1", from: "dev", fromId: "dev-id", mode: "result", text: "Built." };
  const back = event({ kind: "in", type: "agent", payload: letter });
  const done = messagesOf([given, back], { ...around, busy: new Set() });
  expect(done[0]!.parts[0]).toMatchObject({ state: "done" });
  expect(done[1]!.parts[0]).toMatchObject({ who: "dev", way: "from", mode: "result", text: "Built." });
});

test("the worker's chat shows the request and the report that went back, once", () => {
  const from = { from: "boss", fromId: "boss-id" };
  const letter = { ...from, task: "job:2", mode: "request", text: "Build it.", job: true };
  const asked = event({ kind: "in", type: "agent", payload: letter });
  const wrote = event({ kind: "step", type: "agent_sent", runId: "r2",
    payload: { task: "job:2", mode: "result", text: "Built." } });
  const end = { task: "job:2", mode: "result", text: "Built." };
  const reported = event({ kind: "step", type: "reported", payload: end });
  const shown = messagesOf([asked, wrote, reported], { ...around, busy: new Set() });
  expect(shown.map((message) => message.parts[0])).toMatchObject([
    { who: "boss", way: "from", mode: "request" },
    { who: "boss", way: "to", mode: "result", text: "Built." },
  ]);
});

test("a model that does not answer is said once, with when it is tried again", () => {
  const again = "2026-01-05T10:04:30Z";
  const ran = (runId: string, payload: object) => [
    event({ kind: "step", type: "model", runId, payload: { text: "I look.", calls: [] } }),
    event({ kind: "step", type: "failed", runId, payload: { error: "down", ...payload } }),
  ];
  const events = [...ran("r3", { again }), ...ran("r4", { again, told: true })];
  const shown = messagesOf(events, { ...around, busy: new Set() });
  expect(shown.map((message) => message.ended)).toEqual([{ how: "failed", why: "down", again }, undefined]);
});

test("words that may have been for something else are neither a yes nor a no to a request", () => {
  const calls = [{ id: "c1", name: "shell", input: { command: "ls" } }];
  const answerAfter = (read: object): string | undefined => {
    const asked = event({ kind: "out", type: "question", runId: "r6", payload: { text: "Can I?", calls } });
    const given = { request: asked.id, reply: "m1", ...read };
    const step = event({ kind: "step", type: "assent", runId: "r7", payload: given });
    const [shown] = messagesOf([asked, step], { ...around, busy: new Set() });
    const part = shown!.parts.find(({ kind }) => kind === "request");
    return part?.kind === "request" ? part.answer : "none";
  };
  expect(answerAfter({ yes: true })).toBe("yes");
  expect(answerAfter({ yes: false })).toBe("no");
  expect(answerAfter({ yes: false, unsure: true })).toBeUndefined();
});

test("why a run failed is said without what tells a person nothing", () => {
  const why = (error: string): string | undefined => {
    const failed = event({ kind: "step", type: "failed", runId: "r5", payload: { error } });
    return messagesOf([failed], { ...around, busy: new Set() })[0]!.ended?.why;
  };
  expect(why("some-model: 400: The request is too long.")).toBe("The request is too long.");
  expect(why("some-model: The service is down (503).")).toBe("The service is down (503).");
  expect(why("404: There is no such model.")).toBe("There is no such model.");
  expect(why("The folder is not there: 404: yes.")).toBe("The folder is not there: 404: yes.");
});
