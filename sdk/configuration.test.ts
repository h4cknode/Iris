import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIris, type IrisClient } from "iris/sdk";
import { scripted } from "../src/runtime/models/index.ts";

let home: string;
let iris: IrisClient;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "iris-sdk-settings-"));
  iris = createIris({ home });
});
afterEach(() => {
  iris.close();
  rmSync(home, { recursive: true, force: true });
});

test("manage agents, assignments, personal tools, configuration and scoped documents", () => {
  const agent = iris.createAgent({ name: "scout", workspace: home, mission: "Catalog" });
  expect(iris.firstAgent()).toBeNull();
  expect(iris.agents().map(a => a.name)).toContain("iris");
  expect(iris.settings(agent.id).effectiveToolAssignments).toEqual(["shell", "memory"]);
  iris.replaceToolAssignments(agent.id, []);
  iris.updateToolAssignments(agent.id, { add: ["search"], remove: [] });
  expect(iris.catalog(iris.agent(agent.id)!).map(t => t.name)).toEqual(["search"]);
  expect(iris.toolChoices().some(t => t.id === "shell")).toBe(true);
  iris.setProfile(agent.id, "build");
  iris.setContext(agent.id, 30000);
  expect(iris.settings(agent.name)).toMatchObject({ effectiveContextLimit: 30000, profile: "build" });
  expect(() => iris.setContext(agent.id, 99)).toThrow();
  const memory = iris.memory;
  memory.saveIdentity(agent, memory.identity(agent), "My identity");
  memory.instruct(agent, "Keep the receipts");
  expect(memory.identity(agent)).toBe("My identity");
  expect(memory.instructionFile(agent, "rules")).toBe("- Keep the receipts\n");
  memory.saveInstructionFile(agent, "rules", "- Keep the receipts\n", "Mine alone");
  expect(memory.recall(agent)).toContain("Mine alone");
  const other = iris.createAgent({ name: "other", workspace: home, mission: "Else" });
  expect(memory.instructionFile(other, "rules")).toBe("");
  expect(memory.recall(other)).not.toContain("Mine alone");
  memory.saveInstructionFile(agent, "workspace", memory.instructionFile(agent, "workspace"), "Workspace");
  expect(memory.recall(agent)).toContain("Workspace");
  expect(() => memory.saveIdentity(agent, "stale", "overwrite")).toThrow();
  const dir = join(home, "agents", "scout", "tools", "my_clock");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "extension.json"), JSON.stringify({ script: "run.ts", tools: [{ name: "my_clock" }] }));
  writeFileSync(join(dir, "run.ts"), "");
  expect(iris.made(agent)).toContain("my_clock");
  iris.dropPersonal(agent, iris.personal(agent)[0]!);
  expect(existsSync(dir)).toBe(false);
  iris.configureStartup({ model: "fixture", maxTokens: 1024, window: 50000, effort: "low" });
  expect(iris.nativeDefaults()).toMatchObject({ model: "anthropic/fixture", maxTokens: 1024, effort: "low" });
  expect(() => iris.configureStartup({ model: "other", window: 0 })).toThrow();
  expect(iris.startup().model).toBe("fixture");
  iris.configureStartup({}, true);
  expect(iris.startup()).toEqual({});
  iris.deleteAgent(agent);
  expect(iris.agent(agent.id)).toBeNull();
});

test("configure extensions, sign in/out, refresh a provider and select only usable models", async () => {
  const dir = join(home, "extensions", "sample");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "extension.json"), JSON.stringify({
    script: "run.ts", login: "Sign in", logout: true, catalog: true,
  }));
  writeFileSync(join(dir, "run.ts"), [
    'import { join } from "node:path";',
    'import { rmSync } from "node:fs";',
    'const file = name => join(process.env.EXTENSION_DIR, name);',
    'if (process.argv[2] === "login") { console.log(JSON.stringify({say:"Ready"})); await Bun.write(file("login"),"Tester"); }',
    'if (process.argv[2] === "logout") rmSync(file("login"), { force: true });',
    'if (process.argv[2] === "catalog") await Bun.write(file("models.json"), JSON.stringify(' +
      '[{name:"small",about:"Fixture",free:true},{name:"batch",unavailable:"Batch only"}]));',
  ].join("\n"));
  iris.setExtension("local", "LOCAL_KEY", "fixture-key");
  iris.setExtension("telegram", "TELEGRAM_AGENT", iris.agent("iris")!.id);
  expect(JSON.stringify(iris.extensions())).not.toContain("fixture-key");
  expect(iris.extensions().find(e => e.name === "telegram")?.settings).toContainEqual(
    expect.objectContaining({ name: "TELEGRAM_AGENT", value: "iris" }));
  iris.unsetExtension("local", "LOCAL_KEY");
  const notices: string[] = [];
  await iris.login("sample", { say: text => notices.push(text), open() {}, ask: async () => "" },
    AbortSignal.timeout(5000));
  expect(notices).toEqual(["Ready"]);
  await iris.refreshModels("sample");
  expect(iris.listModels({ provider: "sample", free: true, search: "fixture" }).map(m => m.name)).toEqual(["sample/small"]);
  expect(iris.listModels({ provider: "sample", includeUnavailable: true })).toContainEqual(
    expect.objectContaining({ name: "sample/batch", unavailable: "Batch only" }));
  const id = iris.agent("iris")!.id;
  expect(() => iris.setModel(id, "sample/batch")).toThrow();
  expect(iris.setModel(id, "sample/small").model).toBe("sample/small");
  expect(iris.setModel(id, iris.models()[0]!.name).model).toBeNull();
  await iris.logout("sample");
  expect(iris.extensions().find(e => e.name === "sample")?.signed).toBeNull();
});

test("manage timers and monitors on the original session and process incoming news", async () => {
  iris.close();
  iris = createIris({ home, model: scripted([{ text: "Noted." }, { text: "Quiet." }]) });
  const agent = iris.agent("iris")!;
  const chat = iris.createSession(agent.name);
  await chat.send("Watch report 311 until its deadline");
  const request = chat.history({ kind: "in", type: "message" })[0]!;
  const monitor = iris.timers.set({ agent, sessionId: chat.id, by: "person", when: "every 1h", text: "Watch",
    source: "report 311", request: request.id, until: "2099-12-31" });
  expect(iris.timers.edit(agent, monitor, { when: "every 2h", text: monitor.text }).id).toBe(monitor.id);
  expect(iris.timers.status(agent, monitor.id)?.monitor?.source).toBe("report 311");
  expect(iris.timers.list(agent, chat.id).some(t => t.id === monitor.id)).toBe(true);
  expect(iris.timers.cancel(agent, monitor.id)).toBe(true);
  expect(iris.timers.status(agent, monitor.id)?.monitor?.closed).toBe("cancelled");
  const timer = iris.timers.set({ agent, when: "in 2h", by: "person", text: "Call back" });
  expect(iris.timers.waiting(agent).map(t => t.id)).toContain(timer.id);
  iris.timers.cancel(agent, timer.id);
  const controller = new AbortController();
  const keeper = iris.up({ signal: controller.signal, everyMs: 20, stamp: "test-app" });
  try {
    expect(iris.status().awake).toBe(true);
    expect(iris.status().keeper?.stamp).toBe("test-app");
    expect(() => iris.close()).toThrow("busy");
    iris.notify(agent, { from: "updates", text: "Report arrived" });
    for (let i = 0; i < 100 && !chat.history({ type: "news" }).some(e => e.state === "done"); i++) {
      await Bun.sleep(25);
    }
    expect(chat.history({ type: "news" })).toContainEqual(expect.objectContaining({ state: "done" }));
    expect(await iris.stopBackground()).toBe(true);
  } finally {
    controller.abort();
    await keeper;
  }
  expect(iris.status()).toMatchObject({ awake: false, resting: true });
});
