import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIris, type IrisClient } from "iris/sdk";
import { scripted } from "../src/runtime/models/index.ts";
import type { AgentLetter, ToolResult } from "../src/runtime/types.ts";

let home: string;
let iris: IrisClient | undefined;

beforeEach(() => { home = mkdtempSync(join(tmpdir(), "iris-sdk-job-")); });
afterEach(() => {
  iris?.close();
  rmSync(home, { recursive: true, force: true });
});

test("a job joins the worker's one conversation, with its timers, and reports back", async () => {
  const tools = ["memory", "message_agent", "set_timer", "timers", "send"];
  const sdk = iris = createIris({ home, model: scripted([
    { text: "Hello." },
    { calls: [{ id: "c1", name: "message_agent", input: { to: "dev" } }] },
    { text: "Queued." },
    { calls: [{ id: "c2", name: "set_timer",
      input: { when: "in 2h", about: "Send the briefing.", title: "Briefing" } }] },
    { text: "Timer set." },
    { text: "Dev set the timer." },
  ]) });
  for (const name of ["boss", "dev"]) {
    sdk.createAgent({ name, workspace: home, mission: "Work", toolAssignments: tools });
  }
  const own = sdk.createSession("dev");
  await own.send("Hello.");
  const lead = sdk.createSession("boss");
  await lead.send("Send to dev: Set a timer for the briefing in two hours.");
  // The job is waiting in the conversation dev already has: no session of its own.
  await own.retry();
  expect(sdk.listSessions("dev")).toEqual([own.id]);
  // In its own conversation dev has its timers: a job in a session of its own has none.
  const steps = own.history({ kind: "step", type: "tool_result" });
  const results = steps.map((event) => event.payload as ToolResult);
  expect(results).toHaveLength(1);
  expect(results[0]).toMatchObject({ isError: false });
  // What dev answered went to boss, not to the person in dev's conversation.
  const said = own.history({ kind: "out" }).map((event) => (event.payload as { text: string }).text);
  expect(said).toEqual(["Hello."]);
  await lead.retry();
  const back = lead.history({ kind: "in", type: "agent" }).map((event) => event.payload as AgentLetter);
  expect(back).toHaveLength(1);
  expect(back[0]).toMatchObject({ from: "dev", mode: "result", text: "Timer set." });
  expect(back[0]!.did).toContain("set_timer 1");
  expect(lead.history({ kind: "out" }).at(-1)!.payload).toMatchObject({ text: "Dev set the timer." });
});

test("a worker nobody wrote to works the job in a session of its own", async () => {
  const tools = ["memory", "message_agent", "set_timer"];
  const sdk = iris = createIris({ home, model: scripted([
    { calls: [{ id: "c1", name: "message_agent", input: { to: "dev" } }] },
    { text: "Queued." },
    { text: "Done." },
  ]) });
  sdk.createAgent({ name: "boss", workspace: home, mission: "Coordinate", toolAssignments: tools });
  sdk.createAgent({ name: "dev", workspace: home, mission: "Build", toolAssignments: tools });
  const lead = sdk.createSession("boss");
  await lead.send("Send to dev: Say done.");
  // Nothing is written through this session: retrying only has dev take up what waits.
  await sdk.createSession("dev").retry();
  const sessions = sdk.listSessions("dev");
  expect(sessions).toHaveLength(1);
  expect(sessions[0]!.startsWith("job:")).toBe(true);
  const back = lead.history({ kind: "in", type: "agent" }).map((event) => event.payload as AgentLetter);
  expect(back[0]).toMatchObject({ mode: "result", text: "Done." });
});

test("a job that asks the worker's person goes on with their answer and then reports", async () => {
  const tools = ["memory", "message_agent", "ask"];
  const sdk = iris = createIris({ home, model: scripted([
    { text: "Hello." },
    { calls: [{ id: "c1", name: "message_agent", input: { to: "dev" } }] },
    { text: "Queued." },
    { calls: [{ id: "c2", name: "ask", input: { text: "Which day?" } }] },
    { text: "Booked for Monday." },
  ]) });
  sdk.createAgent({ name: "boss", workspace: home, mission: "Coordinate", toolAssignments: tools });
  sdk.createAgent({ name: "dev", workspace: home, mission: "Build", toolAssignments: tools });
  const own = sdk.createSession("dev");
  await own.send("Hello.");
  const lead = sdk.createSession("boss");
  await lead.send("Send to dev: Book the room.");
  const asked = await own.retry();
  const letters = (): AgentLetter[] =>
    lead.history({ kind: "in", type: "agent" }).map((event) => event.payload as AgentLetter);
  // The question is the person's to answer: nothing went back yet.
  expect(letters()).toEqual([]);
  const question = own.history({ kind: "out", type: "question" }).at(-1)!;
  expect(asked.runs.length).toBeGreaterThan(0);
  await own.answer(question.id, "Monday.");
  expect(letters()).toHaveLength(1);
  expect(letters()[0]).toMatchObject({ mode: "result", text: "Booked for Monday." });
});
