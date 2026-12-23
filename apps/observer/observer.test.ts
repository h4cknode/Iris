/** Checks of the observer: how rows become operations, and that its window on the log cannot write. */
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openWatch } from "../../src/runtime/log/watch.ts";
import type { WatchRow } from "../../src/runtime/log/watch.ts";
import { CLIP, folder } from "./operations.ts";
import type { Operation } from "./operations.ts";
// @ts-expect-error The page is plain JavaScript, with no types.
import { derive, titleOf } from "./page/derive.js";
// @ts-expect-error As above.
import { state } from "./page/store.js";
import { observe } from "./server.ts";

let seq = 0;
function row(kind: WatchRow["kind"], type: string, payload: unknown, more: Partial<WatchRow> = {}): WatchRow {
  seq += 1;
  const at = new Date(1_800_000_000_000 + seq * 1000).toISOString();
  const base = { seq, id: `e${seq}`, agent_id: "a1", session_id: "s1", run_id: "r1", state: null, at };
  return { ...base, kind, type, payload: JSON.stringify(payload), ...more };
}

const usage = { input: 100, output: 20, cacheRead: 5000 };

test("a tool call and its result are one operation, paid once", () => {
  const fold = folder(() => "Iris");
  const calls = [
    { id: "c1", name: "shell", input: { command: " bun test " } },
    { id: "c2", name: "read", input: { path: "a.ts" } },
  ];
  const made = fold.feed([row("step", "model", { text: "", calls, usage, model: "m" })]);
  expect(made.map((op) => [op.kind, op.text])).toEqual([["shell", "bun test"], ["tool", "read"]]);
  expect(made[0]?.tokens).toEqual([100, 20, 5000]);
  expect(made[1]?.tokens).toBeUndefined();
  expect(made[0]?.output).toBeUndefined();
  const done = fold.feed([row("step", "tool_result", { callId: "c1", output: "1 fail", isError: true })]);
  expect(done).toHaveLength(1);
  expect(done[0]?.id).toBe(made[0]?.id);
  expect(done[0]?.error).toBe(true);
  expect(done[0]?.ended).toBeGreaterThan(done[0]?.t ?? 0);
});

test("words the model wrote that then left as a message are not shown twice", () => {
  const fold = folder(() => "Iris");
  const [note] = fold.feed([row("step", "model", { text: "Done.", calls: [], usage })]);
  expect(note?.kind).toBe("said");
  const after = fold.feed([row("out", "message", { text: "Done.", via: "telegram", unasked: true })]);
  expect(after.find((op) => op.kind === "said")?.sent).toBe(true);
  const sent = after.find((op) => op.kind === "message_out");
  expect([sent?.via, sent?.unasked]).toEqual(["telegram", true]);
});

test("an event joins the run that took it up, and remembers a retry", () => {
  const fold = folder(() => "Iris");
  const waiting = { run_id: null, state: "pending" };
  const [news] = fold.feed([row("in", "news", { text: "x", from: "watcher" }, waiting)]);
  expect([news?.run, news?.from, news?.state]).toEqual(["", "watcher", "pending"]);
  fold.feed([row("step", "woke", { events: [`e${news?.seq}`] }, { run_id: "r1" })]);
  fold.feed([row("step", "woke", { events: [`e${news?.seq}`] }, { run_id: "r2" })]);
  expect([news?.run, news?.woke]).toEqual(["r1", ["r1", "r2"]]);
  const changed = fold.states([{ seq: news?.seq ?? 0, state: "failed" }]);
  expect(changed[0]?.state).toBe("failed");
  expect(fold.states([{ seq: news?.seq ?? 0, state: "failed" }])).toHaveLength(0);
});

/** What the page works out from these operations. */
function seen(ops: Operation[]) {
  state.ops = new Map(ops.map((op) => [op.id, op]));
  state.version += 1;
  return derive();
}

test("work paused to answer the person is told from work tried again", () => {
  const fold = folder(() => "Iris");
  // Read once it is over: the row of the message names the last run that had it in hand.
  const [asked] = fold.feed([row("in", "message", { text: "Do it." }, { run_id: "r4", state: "done" })]);
  const woke = (run_id: string) => row("step", "woke", { events: [asked && `e${asked.seq}`] }, { run_id });
  const ops = fold.feed([
    woke("r1"), row("step", "gave_way", null), row("out", "message", { text: "Here." }, { run_id: "r2" }),
    woke("r3"), row("step", "failed", { error: "down" }, { run_id: "r3" }),
    woke("r4"), row("step", "stopped", { work: true }, { run_id: "r4" }),
  ]);
  expect(asked?.run).toBe("r1");
  const runs = [...seen(ops).runs.values()];
  expect(runs.map(({ key, again, status, title }) => [key, again, status, title]).sort()).toEqual([
    ["r1", "", "paused", "Do it."], ["r2", "", "ok", "Here."],
    ["r3", "resumed", "ko", "Do it."], ["r4", "retry", "ok", "Do it."],
  ]);
  const told = ops.filter(({ kind }) => kind === "pause" || kind === "stop").map((op) => titleOf(op));
  expect(told).toEqual(["Work paused to answer you", "Stopped by user, with the work that was paused"]);
});

test("a question waits until it is answered, also when a timer speaks after it", () => {
  const fold = folder(() => "Iris");
  const ops = fold.feed([
    row("out", "question", { text: "Red or blue?" }, { state: "claimed" }),
    row("in", "timer", { text: "Tea." }, { run_id: "r2", state: "done" }),
    row("out", "message", { text: "Tea is ready." }, { run_id: "r2" }),
  ]);
  const asked = ops[0]!;
  expect([...seen(ops).asking]).toEqual([asked.id]);
  expect(fold.states([{ seq: asked.seq, state: "done" }])).toEqual([asked]);
  expect(seen(ops).asking.size).toBe(0);
});

test("a long text travels cut, and says how long it was", () => {
  const fold = folder(() => "Iris");
  const [op] = fold.feed([row("in", "message", { text: "x".repeat(CLIP + 50) })]);
  expect([op?.text.length, op?.more]).toEqual([CLIP, CLIP + 50]);
  const [bad] = fold.feed([row("in", "message", {}, { payload: "not json" })]);
  expect([bad?.kind, bad?.text]).toEqual(["message_in", ""]);
});

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "iris-observer-"));
  const db = new Database(join(dir, "iris.db"), { create: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("CREATE TABLE agents (id TEXT, name TEXT, profile TEXT, model TEXT, created_at TEXT)");
  db.run(
    "CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT, agent_id TEXT, session_id TEXT, "
      + "run_id TEXT, kind TEXT, type TEXT, payload TEXT, state TEXT, at TEXT)",
  );
  db.run(
    "CREATE TABLE runs (id TEXT, agent_id TEXT, session_id TEXT, started_at TEXT, ended_at TEXT, "
      + "outcome TEXT, error TEXT)",
  );
  db.run("CREATE TABLE timers (id TEXT, agent_id TEXT, text TEXT, due_at TEXT, again TEXT, monitor TEXT, "
    + "paused_at TEXT)");
  const now = new Date().toISOString();
  db.run("INSERT INTO agents VALUES ('a1', 'Iris', 'shell', NULL, ?)", [now]);
  db.run("INSERT INTO runs VALUES ('r1', 'a1', 's1', ?, NULL, NULL, NULL)", [now]);
  const add = "INSERT INTO events (id, agent_id, session_id, run_id, kind, type, payload, state, at) VALUES ";
  db.run(`${add}('e1', 'a1', 's1', 'r1', 'in', 'message', '{"text":"hello"}', 'claimed', ?)`, [now]);
  db.run("INSERT INTO timers VALUES ('t1', 'a1', 'check', ?, 'every day at 9:00', NULL, NULL)", [now]);
  // Closed, as when no other process has the log open: the window must still read it.
  db.close();
  return dir;
}

test("the window reads a log no other process has open", () => {
  const dir = home();
  const watch = openWatch(join(dir, "iris.db"));
  expect(watch.agents().map((agent) => agent.name)).toEqual(["Iris"]);
  expect(watch.rows(watch.before("2000-01-01T00:00:00.000Z"), 10).map((each) => each.id)).toEqual(["e1"]);
  expect(watch.rows(watch.before("2999-01-01T00:00:00.000Z"), 10)).toHaveLength(0);
  expect(watch.runs("2999-01-01T00:00:00.000Z").map((run) => run.id)).toEqual(["r1"]);
  expect(watch.timers()).toHaveLength(1);
  watch.close();
  expect(() => openWatch(join(dir, "missing.db"))).toThrow();
  rmSync(dir, { recursive: true });
});

test("of what an agent said, only the state of a question is followed", () => {
  const dir = home();
  const log = new Database(join(dir, "iris.db"));
  const said = "INSERT INTO events (id, agent_id, kind, type, state) VALUES (?, 'a1', 'out', ?, 'claimed')";
  for (const type of ["question", "message"]) log.run(said, [type, type]);
  log.close();
  const watch = openWatch(join(dir, "iris.db"));
  expect(watch.states(0).map((each) => each.seq)).toEqual([1, 2]);
  watch.close();
  rmSync(dir, { recursive: true });
});

test("the server answers this machine only, and only readings", async () => {
  const dir = home();
  const observer = observe({ home: dir, port: 0, days: 1 });
  const all = (await (await fetch(`${observer.url}api/all`)).json()) as { ops: { text: string }[] };
  expect(all.ops.map((op) => op.text)).toEqual(["hello"]);
  const other = await fetch(`${observer.url}api/all`, { headers: { host: "evil.example" } });
  expect(other.status).toBe(403);
  expect((await fetch(`${observer.url}api/all`, { method: "POST" })).status).toBe(405);
  expect((await fetch(`${observer.url}secrets`)).status).toBe(404);
  const whole = (await (await fetch(`${observer.url}api/whole?id=1`)).json()) as { text: string };
  expect(whole.text).toBe("hello");
  observer.stop();
  const after = new Database(join(dir, "iris.db"));
  expect(after.query("SELECT COUNT(*) AS n FROM events").get()).toEqual({ n: 1 });
  after.close();
  rmSync(dir, { recursive: true });
});
