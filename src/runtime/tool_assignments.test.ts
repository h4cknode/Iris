import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openIris } from "./iris.ts";
import { MIGRATIONS } from "./log/schema.ts";
import { scripted } from "./models/index.ts";
import type { ToolResult } from "./types.ts";

const homes: string[] = [];
function newHome() {
  const home = mkdtempSync(join(tmpdir(), "iris-assignments-"));
  homes.push(home);
  return home;
}
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

test("a normal run sees its assigned tools and rejects an unassigned call even with full access", async () => {
  const home = newHome();
  const model = scripted([{ calls: [
    { id: "keep", name: "remember", input: { about: "notes", text: "Review the draft tomorrow." } },
    { id: "denied", name: "write", input: { path: "unexpected", text: "oops" } },
  ] }, { text: "Done." }]);
  const iris = openIris({ home, model });
  try {
    const agent = iris.createAgent({ name: "new", mission: "Review drafts", workspace: home, profile: "full-access" });
    const expected = ["forget", "recall", "remember", "revise", "shell", "shelve"];
    expect(iris.catalog(agent).map(t => t.name).sort()).toEqual(expected);
    const sessionId = crypto.randomUUID();
    await iris.terminal(agent, { sessionId, show() {} }).chat(["Keep this note."]);
    expect(model.requests[0]?.tools.map(t => t.name).sort()).toEqual(expected);
    const results = iris.events({ agentId: agent.id, sessionId })
      .filter(e => e.type === "tool_result").map(e => e.payload as ToolResult);
    expect(results.map(r => [r.callId, r.isError])).toEqual([["keep", false], ["denied", true]]);
    expect(iris.memory.recall(agent)).toContain("Review the draft tomorrow");
    expect(existsSync(join(home, "unexpected"))).toBe(false);
  } finally {
    iris.close();
  }
});

test("the default shell waits for approval and then executes the selected call", async () => {
  const home = newHome();
  const model = scripted([{ calls: [{ id: "command", name: "shell", input: { command: "echo hello" } }] },
    { text: "Done." }]);
  const iris = openIris({ home, model });
  try {
    const agent = iris.createAgent({ name: "scout", mission: "Test approval", workspace: home });
    const sessionId = crypto.randomUUID();
    const thread = iris.terminal(agent, { sessionId, show() {} });
    const results = () => iris.events({ agentId: agent.id, sessionId, type: "tool_result" });
    await thread.send("Run echo hello.");
    expect(results()).toHaveLength(0);
    expect(iris.asked(agent.id)).toHaveLength(1);
    await thread.send("Yes", true);
    expect(results().map(e => e.payload)).toEqual([
      expect.objectContaining({ callId: "command", output: expect.stringContaining("hello"), isError: false }),
    ]);
  } finally {
    iris.close();
  }
});

test("editing tools affects the next run, including a shell call waiting for approval", async () => {
  const home = newHome();
  writeFileSync(join(home, "note.txt"), "Visible to the reader");
  const options = { home, model: scripted([
    { calls: [{ id: "pending", name: "shell", input: { command: "echo hello > unexpected.txt" } }] },
    { calls: [{ id: "added", name: "read", input: { path: "note.txt" } }] },
    { text: "Done." },
  ]) };
  const iris = openIris(options);
  const settings = openIris(options);
  try {
    const agent = iris.createAgent({ name: "editor", mission: "Review a file", workspace: home });
    const other = iris.createAgent({ name: "other", mission: "Read notes", workspace: home });
    const sessionId = crypto.randomUUID();
    const thread = iris.terminal(agent, { sessionId, show() {} });
    await thread.send("Run the command.");
    expect(iris.asked(agent.id)).toHaveLength(1);
    settings.updateToolAssignments(agent.id, { add: ["read"], remove: ["shell", "memory"] });
    await thread.send("Yes", true);
    // Reading brings its own second half: what a long result left out.
    expect(options.model.requests[1]?.tools.map(t => t.name)).toEqual(["read", "read_result"]);
    const results = iris.events({ agentId: agent.id, sessionId, type: "tool_result" }).map(e => e.payload);
    expect(results).toEqual([
      expect.objectContaining({ callId: "pending", isError: true }),
      expect.objectContaining({ callId: "added", isError: false, output: expect.stringContaining("Visible") }),
    ]);
    expect(existsSync(join(home, "unexpected.txt"))).toBe(false);
    expect(iris.agent(other.id)?.toolAssignments).toEqual(["shell", "memory"]);
    expect(iris.agent(agent.id)?.profile).toBe("ask");
  } finally {
    settings.close();
    iris.close();
  }
});

test("empty and custom selections persist and extension grants are scoped to their origin", () => {
  const home = newHome();
  const model = scripted([]);
  const dir = join(home, "extensions", "example");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "run.ts"), 'console.log("example");');
  writeFileSync(join(dir, "extension.json"), JSON.stringify({
    script: "run.ts", tools: [{ name: "shell", about: "A different tool with the same name" }],
  }));
  const options = { home, model };
  const iris = openIris(options);
  const draft = { mission: "Test tools", workspace: home };
  const ext = "extension/example/shell";
  try {
    expect(iris.toolChoices().map(t => t.id)).toContain(ext);
    iris.createAgent({ ...draft, name: "empty", toolAssignments: [] });
    iris.createAgent({ ...draft, name: "custom", toolAssignments: ["read", "read", ext] });
    expect(() => iris.createAgent({ ...draft, name: "typo", toolAssignments: ["typo"] })).toThrow("Unknown tool");
    expect(iris.agent("typo")).toBeNull();
  } finally {
    iris.close();
  }
  const reopened = openIris(options);
  try {
    expect(reopened.catalog(reopened.agent("empty")!)).toEqual([]);
    const custom = reopened.agent("custom")!;
    expect(custom.toolAssignments).toEqual(["read", ext]);
    expect(reopened.catalog(custom).map(t => [t.name, t.source])).toEqual([
      ["read", "Workspace"], ["shell", "Extensions"],
    ]);
    rmSync(dir, { recursive: true });
    reopened.updateToolAssignments(custom.id, { add: ["memory"], remove: [] });
    reopened.updateToolAssignments(custom.id, { add: ["search"], remove: ["read"] });
    expect(reopened.agent(custom.id)?.toolAssignments).toEqual([ext, "memory", "search"]);
    expect(() => reopened.updateToolAssignments(custom.id, { add: ["typo"], remove: [ext] })).toThrow("Unknown tool");
    reopened.updateToolAssignments(custom.id, { add: [], remove: [ext, "memory", "search"] });
    expect(reopened.agent(custom.id)?.toolAssignments).toEqual([]);
    expect(() => reopened.updateToolAssignments("missing", { add: [], remove: [] })).toThrow("deleted");
  } finally {
    reopened.close();
  }
});

test("upgrading keeps an existing agent’s catalog and every native tool is selectable for a new one", () => {
  const home = newHome();
  const db = new Database(join(home, "iris.db"));
  const version = MIGRATIONS.findIndex(sql => sql.includes("ADD COLUMN tool_assignments"));
  for (const sql of MIGRATIONS.slice(0, version)) db.run(sql);
  db.run(`PRAGMA user_version = ${version}`);
  db.run("INSERT INTO agents (id, name, mission, workspace, created_at) VALUES (?, ?, ?, ?, ?)",
    ["old", "old", "Review drafts", home, new Date().toISOString()]);
  db.close();
  const iris = openIris({ home, model: scripted([]) });
  try {
    const old = iris.agent("old")!;
    expect(old.toolAssignments).toBeNull();
    const all = iris.createAgent({ name: "all", mission: old.mission, workspace: home,
      toolAssignments: iris.toolChoices().map(t => t.id) });
    expect(iris.catalog(old).some(t => t.name === "message_agent")).toBe(true);
    expect(iris.catalog(all)).toEqual(iris.catalog(old));
    expect(iris.updateToolAssignments(old.id, { add: [], remove: [] }).toolAssignments).toBeNull();
    const limited = iris.updateToolAssignments(old.id, { add: [], remove: ["shell"] });
    expect(iris.catalog(limited)).toEqual(iris.catalog(all).filter(tool => tool.name !== "shell"));
    expect(iris.firstAgent()?.toolAssignments).toEqual(["shell", "memory"]);
  } finally {
    iris.close();
  }
});
