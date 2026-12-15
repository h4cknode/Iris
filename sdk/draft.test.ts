import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { scripted } from "../src/runtime/models/index.ts";
import type { IrisClient, Question, ToolCall } from "./index.ts";
import { content, envelope, fields, formsPortal, instruction } from "../tests/forms_portal.ts";

let portal: ReturnType<typeof formsPortal>;
const clients: IrisClient[] = [];

function open(steps: Parameters<typeof scripted>[0] = []): IrisClient {
  const client = portal.open(scripted(steps));
  clients.push(client);
  return client;
}

function call(id: string, name: string, input: Record<string, string>): ToolCall { return { id, name, input }; }
const draft = call("d", "case_draft", fields);
const submit = call("s", "case_submit", envelope);

beforeEach(() => { portal = formsPortal(); });
afterEach(() => { for (const client of clients.splice(0)) client.close(); portal.close(); });

test("scoped work survives a restart, refuses other capabilities, and consumes one review across clients", async () => {
  const first = open([
    { calls: [call("other", "message_agent", {}), call("sh", "shell", { command: "echo unrelated" })] },
    { calls: [draft] }, { calls: [submit] },
  ]);
  portal.setup(first);
  const chat = first.createSession("tester");
  const opts = { requestId: "request-with-lost-receipt" };
  const receipt = chat.post(instruction, opts);
  expect(chat.post(instruction, opts).id).toBe(receipt.id);
  expect(() => chat.post("different instruction", opts)).toThrow("different input");
  const prepared = await chat.retry();
  const q = prepared.pending[0]!;
  expect(q.payload as Question).toMatchObject({ explicit: true, prepared: true, calls: [{ name: submit.name, input: envelope }] });
  expect((q.payload as Question).text).toContain(content);
  expect(chat.history({ type: "tool_result" }).slice(0, 2).every(e => (e.payload as {isError:boolean}).isError)).toBe(true);
  expect(portal.ledger()).toMatchObject({ writes: 1, posts: 0, delivered: 0 });
  first.close();
  const reopened = open([{ text: "Receipt received." }]);
  const resumed = reopened.resumeSession("tester", chat.id);
  expect(resumed.post(instruction, opts).id).toBe(receipt.id);
  expect(resumed.pending().map(e => e.id)).toEqual([q.id]);
  await expect(reopened.createSession("tester").approve(q.id)).rejects.toThrow("no longer pending");
  const other = open([{ text: "Receipt received." }]).resumeSession("tester", chat.id);
  const decisions = await Promise.allSettled([resumed.approve(q.id), other.approve(q.id)]);
  expect(decisions.filter(d => d.status === "fulfilled")).toHaveLength(1);
  expect(portal.ledger()).toMatchObject({ delivered: 1, posts: 1 });
  expect(resumed.history({ type: "draft_scope" })).toHaveLength(1);
  expect(resumed.history({ type: "message", kind: "in" })).toHaveLength(2);
  expect((await resumed.send(instruction, opts)).runs[0]?.id).toBe(prepared.runs[0]?.id);
  expect(portal.ledger().posts).toBe(1);
});

test("denial, unrelated words, changed draft and a revoked tool cannot submit the displayed content", async () => {
  for (const action of ["deny", "unrelated", "changed", "revoke"]) {
    const client = open([{ calls: [draft] }, { calls: [{ ...submit, input: { ...envelope,
      revision: "r" + (1 + portal.ledger().writes) } }] }, { text: "Done." }]);
    if (action === "deny") portal.setup(client);
    const chat = client.createSession("tester");
    const question = (await chat.send("/draft forms Prepare R-418")).pending[0]!;
    if (action === "deny") await chat.send("/deny " + question.id);
    if (action === "unrelated") await chat.send("Change the recipient before sending.");
    if (action === "changed") {
      const replacement = new URL("/cases/R-418/draft", client.extensions().find(e => e.name === "forms")!
        .settings.find(s => s.name === "FORMS_URL")!.value!);
      await fetch(replacement, { method: "PUT", body: JSON.stringify({ recipient: "Changed", content: "Changed" }) });
      const result = await chat.approve(question.id);
      expect(result.messages.some(e => (e.payload as {text:string}).text.includes("unconfirmed"))).toBe(true);
    }
    if (action === "revoke") {
      client.updateToolAssignments(chat.agentId, { add: [], remove: ["extension/forms/case_submit"] });
      await chat.approve(question.id);
    }
    expect(portal.ledger().delivered).toBe(0);
  }
  expect(portal.ledger().posts).toBe(1);
});

test("process dies after the portal accepts, missing receipt is visible and recovery reads without resubmitting", async () => {
  const initial = open([{ calls: [draft] }, { calls: [submit] }]);
  portal.setup(initial);
  const chat = initial.createSession("tester");
  const question = (await chat.send(instruction, { requestId: "crash-418" })).pending[0]!;
  const accepted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  portal.pauseReceipt(() => { accepted.resolve(); return release.promise; });
  const worker = Bun.spawn([process.execPath, join(import.meta.dir, "../tests/approve_in_process.ts"),
    portal.home, chat.id, question.id], { stdout: "ignore", stderr: "inherit" });
  try {
    await Promise.race([accepted.promise, worker.exited.then(code => { throw new Error("Worker exited " + code); })]);
    expect(portal.ledger().delivered).toBe(1);
    worker.kill("SIGKILL");
    await worker.exited;
  } finally { release.resolve(); worker.kill(); }
  const run = initial.runs(chat.agentId).at(-1)!;
  expect(run.endedAt).toBeNull();
  expect(chat.history({ type: "submission_started" })).toHaveLength(1);
  initial.close();
  await Bun.sleep(Math.max(0, Date.parse(run.leaseUntil) - Date.now()) + 50);
  const recovered = open([{ calls: [call("verify", "case_read", { caseId: "R-418" })] }, { text: "Receipt DEMO-741." }]);
  const resumed = recovered.resumeSession("tester", chat.id);
  const turn = await resumed.retry();
  expect(turn.messages.map(e => (e.payload as {text:string}).text)).toContain(
    "Submission unconfirmed. Check the portal for its receipt before submitting again.");
  expect(turn.text).toContain("DEMO-741");
  expect(resumed.history({ type: "tool_result" }).some(e =>
    (e.payload as {output:string}).output.includes("DEMO-741"))).toBe(true);
  expect(portal.ledger()).toMatchObject({ reads: 1, posts: 1, delivered: 1 });
}, 45_000);
