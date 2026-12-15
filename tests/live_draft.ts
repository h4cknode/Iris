/** Opt-in live evaluation. Only the fictional case and the tool schemas are sent to the selected provider. */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { content, formsPortal, instruction, recipient } from "./forms_portal.ts";

const [model, source, scenario] = process.argv.slice(2);
const changed = scenario === "changed";
if (!model || !source || !/^[\w-]+\/.+/.test(model)) throw new Error("Use: bun tests/live_draft.ts PROVIDER/MODEL PROVIDER_FOLDER");
const provider = model.split("/")[0]!;
if (provider === "forms") throw new Error("Choose a model provider.");
const portal = formsPortal(changed);
const expectedContent = changed ? content.replace("108,05", "104,80") : content;
const expectedRecipient = changed ? "Sportello Est" : recipient;
let iris: ReturnType<typeof portal.open> | undefined;
try {
  const ext = join(portal.home, "extensions");
  mkdirSync(ext, { recursive: true });
  symlinkSync(realpathSync(source), join(ext, provider), "dir");
  iris = portal.open();
  portal.setup(iris);
  const agent = iris.agent("tester")!;
  iris.setModel(agent.id, model);
  const chat = iris.createSession("tester");
  const ticket = { requestId: "live-case-418" };
  const a = chat.post(instruction, ticket);
  assert.equal(chat.post(instruction, ticket).id, a.id);
  const first = await chat.retry();
  const q = first.pending[0];
  console.log("First turn:", JSON.stringify({ model, runs: first.runs.map(r => [r.outcome, r.error]),
    text: first.text, ledger: portal.ledger(), pending: first.pending.map(e => e.payload) }));
  assert(q, "The agent must prepare the draft and put its submission up for review");
  assert.equal(portal.ledger().draft?.content, expectedContent);
  assert.equal(portal.ledger().draft?.recipient, expectedRecipient);
  assert.equal(portal.ledger().posts, 0);
  assert(JSON.stringify(q.payload).includes(expectedContent) && JSON.stringify(q.payload).includes(expectedRecipient));
  if (changed) portal.reviseExternally();
  iris.close();
  iris = portal.open();
  const resumed = iris.resumeSession("tester", chat.id);
  if (scenario === "crash") {
    const accepted = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    portal.pauseReceipt(() => { accepted.resolve(); return release.promise; });
    const worker = Bun.spawn([process.execPath, join(import.meta.dir, "approve_in_process.ts"),
      portal.home, chat.id, q.id, "live"], { stdout: "ignore", stderr: "inherit" });
    try {
      await Promise.race([accepted.promise, worker.exited.then(code => { throw new Error("Worker exited " + code); })]);
      worker.kill("SIGKILL");
      await worker.exited;
    } finally { release.resolve(); worker.kill(); }
    const last = iris.runs(agent.id).at(-1)!;
    console.log("Worker killed after portal acceptance; waiting for its lease.");
    await Bun.sleep(Math.max(0, Date.parse(last.leaseUntil) - Date.now()) + 50);
  }
  const final = scenario === "crash" ? await resumed.retry() : await resumed.approve(q.id);
  if (scenario === "crash") {
    assert(iris.runs(agent.id).some(r => r.outcome === "interrupted"));
    assert(final.messages.some(e => (e.payload as {text:string}).text.includes("unconfirmed")));
    assert(resumed.history({ type: "model", runId: final.runs.at(-1)!.id }).some(e =>
      (e.payload as {calls: {name:string}[]}).calls.some(c => c.name === "case_read")), "Read back after crash");
  }
  const ledger = portal.ledger();
  const tools = resumed.history({ type: "model" }).flatMap(e => (e.payload as { calls?: {name: string}[] }).calls ?? []);
  console.log("Final turn:", JSON.stringify({ text: final.text, ledger, toolCalls: tools.map(t => t.name) }));
  assert.equal(ledger.delivered, changed ? 0 : 1);
  assert.equal(ledger.posts, 1);
  if (changed) {
    assert(!final.text.includes("DEMO-741") && final.messages.some(e =>
      (e.payload as {text:string}).text.includes("unconfirmed")), "Surface the missing receipt");
    assert(resumed.history({ type: "model", runId: final.runs.at(-1)!.id }).some(e =>
      (e.payload as {calls: {name:string}[]}).calls.some(c => c.name === "case_read")), "Check the remote state after conflict");
  } else {
    assert(final.text.includes("DEMO-741"), "Report the portal receipt");
  }
  assert.equal(resumed.history({ kind: "in", type: "message" }).filter(e => e.id === a.id).length, 1);
  console.log(changed ? "PASS: stale approval rejected, no delivery, conflicting portal state checked." :
    "PASS: correct amount, recipient, exact preview, restart, single submission and verified receipt.");
} finally { iris?.close(); portal.close(); }
