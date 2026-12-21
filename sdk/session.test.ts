import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIris, type IrisClient, type Model, type Shown } from "iris/sdk";
import { scripted } from "../src/runtime/models/index.ts";

let home: string;
const clients: IrisClient[] = [];

function open(model: Model = scripted([])): IrisClient {
  const iris = createIris({ home, model });
  clients.push(iris);
  return iris;
}

beforeEach(() => { home = mkdtempSync(join(tmpdir(), "iris-sdk-chat-")); });
afterEach(() => {
  for (const iris of clients.splice(0)) iris.close();
  rmSync(home, { recursive: true, force: true });
});

test("streaming, memory tools, durable history, replay and session ownership", async () => {
  const sdk = open(scripted([
    { calls: [{ id: "memory-1", name: "remember", input: { about: "notes", text: "Blue notebook" } }] },
    { text: "I saved it." }, { text: "Here it is." },
  ]));
  const agent = sdk.createAgent({ name: "scout", workspace: home, mission: "Keep notes" });
  const seen: Shown[] = [];
  const chat = sdk.createSession("scout", { onEvent: event => seen.push(event) });
  const turn = await chat.send("Remember the blue notebook.");
  expect(turn.text).toBe("I saved it.");
  expect(turn.runs.at(-1)?.outcome).toBe("message");
  expect(seen.some(e => e.kind === "typing")).toBe(true);
  expect(seen).toContainEqual(expect.objectContaining({ kind: "tool", name: "remember" }));
  expect(sdk.memory.recall(agent)).toContain("Blue notebook");
  expect(sdk.listSessions("scout")).toEqual([chat.id]);
  expect(sdk.general(agent.id)).toBe(chat.id);
  const last = chat.history().at(-1)!.seq;
  const controller = new AbortController();
  const stream = chat.events({ afterSeq: last, signal: controller.signal });
  const next = stream.next();
  const resumed = sdk.continueSession(agent.id);
  expect(resumed.id).toBe(chat.id);
  await resumed.send("What did you record?");
  const first = (await next).value!;
  expect(first.seq).toBeGreaterThan(last);
  expect(first.sessionId).toBe(chat.id);
  controller.abort();
  expect((await stream.next()).done).toBe(true);
  expect(() => sdk.resumeSession("iris", chat.id)).toThrow("Unknown session");
  chat.close();
  await expect(chat.send("Closed")).rejects.toThrow("closed");
  sdk.deleteConversation(agent, chat.id);
  expect(sdk.listSessions(agent.id)).toEqual([]);
  expect(sdk.memory.recall(agent)).toContain("Blue notebook");
});

test("an approval survives closing the app; two clients cannot consume it twice", async () => {
  const first = open(scripted([{ calls: [{
    id: "once", name: "shell", input: { command: "echo ok >> receipt.txt" },
  }] }]));
  const agent = first.createAgent({ name: "scout", mission: "Testing", workspace: home });
  const chat = first.createSession(agent.name);
  const request = (await chat.send("Write the receipt.")).pending[0]!;
  expect(request.type).toBe("question");
  expect(existsSync(join(home, "receipt.txt"))).toBe(false);
  first.close();

  const model = scripted([{ text: "Written." }]);
  const a = open(model);
  const b = open(model);
  const left = a.resumeSession(agent.name, chat.id);
  const right = b.resumeSession(agent.id, chat.id);
  expect(left.pending()[0]?.id).toBe(request.id);
  await expect(a.createSession("iris").approve(request.id)).rejects.toThrow("no longer pending");
  const results = await Promise.allSettled([left.approve(request.id), right.approve(request.id)]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter(r => r.status === "rejected")).toHaveLength(1);
  expect(left.history({ type: "approved" })).toHaveLength(1);
  expect(readFileSync(join(home, "receipt.txt"), "utf8").trim()).toBe("ok");
  expect(right.pending()).toEqual([]);
});

test("a refusal and a revoked tool both prevent a pending command from executing", async () => {
  const command = { id: "refuse", name: "shell", input: { command: "echo bad > refused.txt" } };
  const model = scripted([{ calls: [command] }, { text: "Declined." },
    { calls: [{ ...command, id: "revoked" }] }, { text: "Revoked." }]);
  const sdk = open(model);
  const agent = sdk.createAgent({ name: "scout", mission: "Test", workspace: home });
  const chat = sdk.createSession(agent.id);
  const refusal = (await chat.send("Request one")).pending[0]!;
  expect((await chat.deny(refusal.id)).text).toBe("Declined.");
  expect(chat.history({ type: "assent" })).toHaveLength(0);
  expect(chat.history({ type: "approved" })).toHaveLength(0);
  const revoked = (await chat.send("Request two")).pending[0]!;
  sdk.updateToolAssignments(agent.id, { add: [], remove: ["shell"] });
  await chat.approve(revoked.id);
  expect(chat.history({ type: "tool_result" }).at(-1)?.payload).toMatchObject({ isError: true });
  expect(existsSync(join(home, "refused.txt"))).toBe(false);
});

test("answer a question by ID; posting a message survives close and can be picked up later", async () => {
  const sdk = open(scripted([{ calls: [{ id: "ask-1", name: "ask", input: { text: "Which folder?" } }] }]));
  sdk.createAgent({ name: "scout", mission: "Ask", workspace: home, toolAssignments: ["ask"] });
  const chat = sdk.createSession("scout");
  const question = (await chat.send("Ask me")).pending[0]!;
  await expect(chat.approve(question.id)).rejects.toThrow("written answer");
  sdk.close();
  const other = open(scripted([{ text: "Understood." }, { text: "Collected." }]));
  const resumed = other.resumeSession("scout", chat.id);
  expect((await resumed.answer(question.id, "Documents")).text).toBe("Understood.");
  const queued = resumed.post("Later");
  expect(queued.state).toBe("pending");
  other.close();
  const last = open(scripted([{ text: "Collected." }]));
  const collected = last.resumeSession("scout", chat.id);
  expect((await collected.retry()).text).toBe("Collected.");
  expect(collected.history({ kind: "in" }).filter(e => e.id === queued.id)).toHaveLength(1);
});

test("failed turns can be retried and a callback error leaves the result in history", async () => {
  const recovered = scripted([{ text: "Recovered" }, { text: "Still recorded" }]);
  let unavailable = true;
  const sdk = open({
    name: recovered.name,
    async reply(request) {
      if (unavailable) {
        unavailable = false;
        throw new Error("Temporary provider failure");
      }
      return recovered.reply(request);
    },
  });
  const chat = sdk.createSession("iris");
  const failed = await chat.send("Remember me");
  expect(failed.runs.at(-1)?.outcome).toBe("error");
  expect((await chat.retry()).text).toBe("Recovered");
  expect(chat.history({ kind: "in", type: "message" })).toHaveLength(1);
  const badListener = sdk.createSession("iris", { onEvent() { throw new Error("display failed"); } });
  await expect(badListener.send("Show this")).rejects.toThrow("display failed");
  expect(badListener.history({ kind: "out" }).at(-1)?.payload).toMatchObject({ text: "Still recorded" });
});

test("stop targets only an active run of the same conversation", async () => {
  const started = Promise.withResolvers<void>();
  const sdk = createIris({ home, model: { name: "waiting", async reply({ signal }) {
    started.resolve();
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  } } });
  clients.push(sdk);
  const chat = sdk.createSession("iris");
  const result = chat.send("Hold");
  await started.promise;
  expect(() => sdk.close()).toThrow("busy");
  expect(sdk.createSession("iris").stop()).toBe(false);
  expect(chat.stop()).toBe(true);
  expect((await result).runs.at(-1)?.outcome).toBe("stopped");
});

test("modelUsage reports each model response once within its own session", async () => {
  const sdk = open(scripted([
    { calls: [{ id: "one", name: "read", input: { path: "private-name" } }] },
    { text: "Done." }, { text: "Other session." },
  ]));
  sdk.createAgent({ name: "usage", mission: "Inspect files", workspace: home, toolAssignments: ["read"] });
  const session = sdk.createSession("usage");
  await session.send("Inspect.");
  await sdk.createSession("usage").send("Hello");
  const rows = session.modelUsage();
  expect(rows.map(row => row.tools)).toEqual([["read"], []]);
  expect(JSON.stringify(rows)).not.toContain("private-name");
  expect(session.modelUsage({ afterSeq: rows[0]!.seq })).toEqual(rows.slice(1));
  expect(session.modelUsage({ runId: "different-run" })).toEqual([]);
});
