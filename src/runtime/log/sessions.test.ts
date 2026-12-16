import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../context/index.ts";
import type { Agent, Log } from "../types.ts";
import { openLog } from "./index.ts";
import { MIGRATIONS } from "./schema.ts";
import { MAX_SESSION_TITLE } from "./sessions.ts";

const homes: string[] = [];
const logs: Log[] = [];
function newFile(): string {
  const home = mkdtempSync(join(tmpdir(), "iris-sessions-"));
  homes.push(home);
  return join(home, "iris.db");
}
function newLog(file = newFile()): { log: Log; agent: Agent } {
  const log = openLog(file);
  logs.push(log);
  const draft = { name: "scout", mission: "Look", workspace: "/tmp", toolAssignments: [] };
  return { log, agent: log.agent("scout") ?? log.createAgent(draft) };
}
function say(log: Log, agent: Agent, sessionId: string, text: string): void {
  log.append({ agentId: agent.id, sessionId, kind: "in", type: "message", payload: { text } });
}
afterEach(() => {
  for (const log of logs.splice(0)) log.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

test("a title stands in place of the first line until it is taken away, and its history stays", () => {
  const { log, agent } = newLog();
  say(log, agent, "one", "the first line");
  expect(log.sessions(agent.id, 0).map((each) => each.title)).toEqual(["the first line"]);
  expect(log.nameSession(agent.id, "one", "  Budget \n 2027 ")).toBe("Budget 2027");
  log.nameSession(agent.id, "one", "Budget 2027");
  expect(log.sessions(agent.id, 0).map((each) => each.title)).toEqual(["Budget 2027"]);
  expect(log.sessionMarks(agent.id)).toEqual([{ id: "one", title: "Budget 2027", pinnedAt: null }]);
  expect(log.nameSession(agent.id, "one", " ")).toBeNull();
  expect(log.sessions(agent.id, 0).map((each) => each.title)).toEqual(["the first line"]);
  expect(log.sessionMarks(agent.id)).toEqual([]);
  // The same title twice was written once: two changes, two steps.
  const kept = log.events({ agentId: agent.id, sessionId: "one", kind: "step", type: "title" });
  expect(kept.map((event) => event.payload)).toEqual([{ title: "Budget 2027" }, { title: null }]);
  expect(kept.every((event) => event.runId === null && event.state === null)).toBe(true);
});

test("a title or a pin is not activity: the list keeps its moments and its order", async () => {
  const { log, agent } = newLog();
  say(log, agent, "old", "said first");
  await Bun.sleep(5);
  say(log, agent, "new", "said last");
  const before = log.sessions(agent.id, 0);
  await Bun.sleep(5);
  log.nameSession(agent.id, "old", "Renamed");
  log.pinSession(agent.id, "old", true);
  const after = log.sessions(agent.id, 0);
  expect(after.map((each) => each.id)).toEqual(["new", "old"]);
  expect(after.map((each) => each.lastActivity)).toEqual(before.map((each) => each.lastActivity));
  expect(Object.keys(after[0]!).sort()).toEqual(["id", "lastActivity", "title"]);
});

test("the list still comes thirty at a time", () => {
  const { log, agent } = newLog();
  for (let n = 0; n < 31; n += 1) say(log, agent, `s${n}`, `line ${n}`);
  log.nameSession(agent.id, "s0", "The oldest");
  expect(log.sessions(agent.id, 0)).toHaveLength(30);
  expect(log.sessions(agent.id, 30)).toEqual([expect.objectContaining({ id: "s0", title: "The oldest" })]);
  expect(log.sessions(agent.id, 31)).toEqual([]);
});

test("pins come newest first, before what is only named, and one agent's are not another's", async () => {
  const { log, agent } = newLog();
  const other = log.createAgent({ name: "other", mission: "Look", workspace: "/tmp", toolAssignments: [] });
  for (const id of ["a", "b", "c"]) say(log, agent, id, id);
  say(log, other, "a", "theirs");
  log.nameSession(agent.id, "c", "Named");
  log.pinSession(agent.id, "a", true);
  log.pinSession(agent.id, "b", true);
  log.pinSession(agent.id, "b", true);
  expect(log.sessionMarks(agent.id).map((mark) => mark.id)).toEqual(["b", "a", "c"]);
  expect(log.sessionMarks(agent.id, "a")).toEqual([
    { id: "a", title: null, pinnedAt: expect.stringMatching(/^\d{4}-.*Z$/) },
  ]);
  log.pinSession(agent.id, "b", false);
  log.pinSession(agent.id, "a", false);
  log.pinSession(agent.id, "a", true);
  expect(log.sessionMarks(agent.id).map((mark) => mark.id)).toEqual(["a", "c"]);
  expect(log.sessionMarks(agent.id, "b")).toEqual([]);
  expect(log.sessionMarks(other.id)).toEqual([]);
  expect(log.events({ agentId: agent.id, sessionId: "b", type: "pin" })).toHaveLength(2);
});

test("a mark needs a conversation that is there and a title that fits a row", () => {
  const { log, agent } = newLog();
  say(log, agent, "one", "hello");
  expect(() => log.nameSession(agent.id, "none", "x")).toThrow("unknown conversation");
  expect(() => log.pinSession(agent.id, "none", true)).toThrow("unknown conversation");
  expect(() => log.nameSession("nobody", "one", "x")).toThrow("unknown conversation");
  expect(() => log.nameSession(agent.id, "one", "x".repeat(MAX_SESSION_TITLE + 1))).toThrow("at most");
  expect(log.nameSession(agent.id, "one", "x".repeat(MAX_SESSION_TITLE))).toHaveLength(MAX_SESSION_TITLE);
  // A conversation that so far is only a timer can be named too.
  log.addTimer({ agentId: agent.id, text: "look", dueAt: new Date().toISOString(), again: null,
    sessionId: "later", by: "person" });
  expect(log.nameSession(agent.id, "later", "Later")).toBe("Later");
  expect(log.sessions(agent.id, 0).map((each) => each.title)).toContain("Later");
});

test("the model reads the same conversation with a title and a pin on it as without", () => {
  const { log, agent } = newLog();
  say(log, agent, "one", "what is the time?");
  log.append({ agentId: agent.id, sessionId: "one", kind: "step", type: "model",
    payload: { text: "Noon.", calls: [], usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } } });
  const read = (summing: boolean): string => {
    const events = log.events({ agentId: agent.id, sessionId: "one" });
    return JSON.stringify(createContext().build({ agent, events, summing }).turns);
  };
  const [plain, summed] = [read(false), read(true)];
  log.nameSession(agent.id, "one", "SECRET-TITLE");
  log.pinSession(agent.id, "one", true);
  say(log, agent, "one", "and now?");
  log.nameSession(agent.id, "one", "SECRET-AGAIN");
  expect(log.events({ agentId: agent.id, sessionId: "one" })).toHaveLength(6);
  expect(read(false)).not.toContain("SECRET");
  expect(read(true)).not.toContain("SECRET");
  expect(read(false).startsWith(plain.slice(0, -1))).toBe(true);
  expect(summed).not.toBe(plain);
  // Nor does a search of what was said find it.
  expect(log.search({ agentId: agent.id, words: ["SECRET"], limit: 5, offset: 0 })).toEqual([]);
});

test("deleting a conversation takes its title and its pin with it", () => {
  const { log, agent } = newLog();
  say(log, agent, "one", "hello");
  say(log, agent, "two", "hello");
  log.nameSession(agent.id, "one", "Gone");
  log.pinSession(agent.id, "one", true);
  log.pinSession(agent.id, "two", true);
  log.deleteSession(agent.id, "one");
  expect(log.sessionMarks(agent.id).map((mark) => mark.id)).toEqual(["two"]);
  expect(log.events({ agentId: agent.id, sessionId: "one" })).toEqual([]);
});

test("the index of the marks is outside the schema: a home from before takes them as it is", () => {
  const file = newFile();
  const db = new Database(file);
  for (const sql of MIGRATIONS) db.run(sql);
  db.run(`PRAGMA user_version = ${MIGRATIONS.length}`);
  const at = "2026-01-01T00:00:00.000Z";
  db.run(`INSERT INTO agents (id, name, mission, workspace, created_at)
          VALUES ('old', 'scout', 'Look', '/tmp', ?)`, [at]);
  db.run(`INSERT INTO events (id, agent_id, session_id, kind, type, payload, state, at)
          VALUES ('e1', 'old', 'one', 'in', 'message', '{"text":"from before"}', 'done', ?)`, [at]);
  db.close();
  const { log, agent } = newLog(file);
  expect(log.sessions(agent.id, 0)).toEqual([{ id: "one", title: "from before", lastActivity: at }]);
  log.nameSession(agent.id, "one", "Now named");
  expect(log.sessions(agent.id, 0)).toEqual([{ id: "one", title: "Now named", lastActivity: at }]);
  log.close();
  logs.splice(0);
  // The file is of the same version as before, so an Iris without titles still opens it.
  const after = new Database(file);
  const version = after.query<{ user_version: number }, []>("PRAGMA user_version").get();
  expect(version?.user_version).toBe(MIGRATIONS.length);
  const plan = after.query<{ detail: string }, []>(`EXPLAIN QUERY PLAN SELECT seq FROM events
    WHERE agent_id = 'old' AND kind = 'step' AND type IN ('title','pin')`).all();
  expect(plan.map((row) => row.detail).join(" ")).toContain("events_marks");
  // Without the index the answers are the same.
  after.close();
  const bare = new Database(file);
  bare.run("DROP INDEX events_marks");
  bare.close();
  const again = newLog(file);
  expect(again.log.sessionMarks(again.agent.id)).toEqual([{ id: "one", title: "Now named", pinnedAt: null }]);
});
