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
