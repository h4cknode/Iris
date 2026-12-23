/** Drive the public CLI in a fresh home. All provider traffic stays on the loopback interface. */
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS } from "../tui/commands.ts";
import { commands, help, invocation } from "./cli_args.ts";

const entry = join(import.meta.dir, "cli.ts");
let root: string;
let home: string;
let env: Record<string, string>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "iris-cli-"));
  home = join(root, "data");
  env = { PATH: process.env.PATH!, HOME: root, IRIS_HOME: home, ANTHROPIC_API_KEY: "test-only",
    ANTHROPIC_BASE_URL: "http://127.0.0.1:1", TELEGRAM_API: "http://127.0.0.1:1" };
});

async function call(args: string[], input = "", code = 0): Promise<string> {
  const process = Bun.spawn([Bun.which("bun")!, entry, ...args], { cwd: root, env, stdin: new Blob([input]),
    stdout: "pipe", stderr: "pipe" });
  const [out, err, result] = await Promise.all([new Response(process.stdout).text(),
    new Response(process.stderr).text(), process.exited]);
  if (result !== code) throw new Error(args.join(" ") + " exited " + result + "\n" + out + err);
  return code ? err : out;
}

/** What a stand-in for the service streams back: words, or a command to run. */
function streamed(model: string, said: { text: string } | { command: string }): Response {
  const calls = "command" in said;
  const block = calls ? { type: "tool_use", id: "call_fixture", name: "shell", input: {} }
    : { type: "text", text: "" };
  const delta = calls ? { type: "input_json_delta", partial_json: JSON.stringify(said) }
    : { type: "text_delta", text: said.text };
  const message = { type: "message", id: "msg_fixture", role: "assistant", model,
    content: [], stop_reason: null, usage: { input_tokens: 8, output_tokens: 0 } };
  const events = [{ type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", usage: { output_tokens: 2 },
      delta: { stop_reason: calls ? "tool_use" : "end_turn" } },
    { type: "message_stop" }];
  return new Response(events.map(e => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream" } });
}

afterEach(async () => {
  try {
    if (existsSync(join(home, "up.pid"))) await call(["down"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("every command has individual help; unused arguments fail before creating a home", async () => {
  const index = help();
  const cliReference = await Bun.file(new URL("../../../docs/cli.md", import.meta.url)).text();
  for (const command of COMMANDS) expect(cliReference).toContain("`/" + command.name + "`");
  for (const [name, spec] of Object.entries(commands)) {
    const section = help(name);
    expect(section).toContain("iris " + name);
    for (const flag of spec.flags ?? []) expect(section).toContain("--" + flag);
    expect(index).toContain("iris " + name);
  }
  for (const args of [["agents", "--profile", "ask"], ["delete", "a", "b", "--yes"],
    ["chat", "a", "--session", "s", "-c"], ["model", "a", "b", "--free"], ["timers", "a", "--edit", "t"],
    ["tools", "a", "add", "read", "--tools", "none"], ["status", "--unknown"], ["set", "a", "b", "c", "d"],
    ["profile", "a", "-w", "."], ["new", "a", "b", "-p", "ask", "--profile", "build"]]) {
    expect(() => invocation(args)).toThrow();
  }
  expect(await call(["tools", "--help"])).toBe(await call(["help", "tools"]));
  expect(await call(["agents", "--tools", "none"], "", 1)).toContain("does not apply");
  expect(existsSync(home)).toBe(false);
});

test("tool assignment edits are scoped, atomic, and merge across processes", async () => {
  await call(["new", "scout", "Review", "-w", root]);
  await call(["new", "other", "Other"]);
  expect(await call(["agents"])).toContain("scout  ask");
  expect(await call(["profile", "other", "build"])).toContain("build profile");
  // A folder that is gone is said, and another is given without moving anything.
  const elsewhere = join(home, "elsewhere");
  expect(await call(["folder", "other", join(home, "missing")], "", 1)).toContain("not a directory");
  mkdirSync(elsewhere);
  expect(await call(["folder", "other", elsewhere])).toContain("Nothing was moved");
  expect(JSON.parse(await call(["settings", "other"])).workspace).toBe(elsewhere);
  rmSync(elsewhere, { recursive: true });
  expect(await call(["folder", "other"])).toContain("That folder is not there");
  await call(["context", "scout", "30k"]);
  expect(JSON.parse(await call(["settings", "scout"])).effectiveContextLimit).toBe(30000);
  expect(await call(["memory", "other"])).toContain("About the person");
  expect(await call(["log", "scout", "--ids"])).toBe("");
  const assignments = async (name = "scout") => JSON.parse(await call(["tools", name, "assigned"]));
  expect(await assignments()).toEqual(["shell", "memory"]);
  await call(["tools", "scout", "--tools", "none"]);
  expect(await assignments()).toEqual([]);
  await Promise.all([call(["tools", "scout", "add", "read"]), call(["tools", "scout", "add", "search"])]);
  expect((await assignments()).sort()).toEqual(["read", "search"]);
  expect(await call(["tools", "scout", "set", "shell,not-a-tool"], "", 1)).toContain("Unknown tool");
  expect((await assignments()).sort()).toEqual(["read", "search"]);
  await call(["tools", "scout", "remove", "read"]);
  expect(JSON.parse(await call(["settings", "scout"])).effectiveToolAssignments).toEqual(["search"]);
  expect(await assignments("other")).toEqual(["shell", "memory"]);
  expect(JSON.parse(await call(["tools", "scout", "available"])).some((c: { id: string }) => c.id === "shell")).toBe(true);
  expect(JSON.parse(await call(["tools", "scout", "catalog"])).map((c: { name: string }) => c.name)).toEqual(["search"]);
  expect(await call(["tools", "scout"])).toContain("no tool of its own");
  const own = join(home, "agents", "scout", "tools", "my_clock");
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, "extension.json"), JSON.stringify({ script: "tool.ts", tools: [{ name: "my_clock" }] }));
  writeFileSync(join(own, "tool.ts"), "");
  expect(await call(["tools", "scout", "personal"])).toContain("my_clock");
  await call(["tools", "scout", "drop", "my_clock"]);
  expect(existsSync(own)).toBe(false);
  expect(await call(["tools", "scout", "drop", "missing"], "", 1)).toContain("Unknown personal tool");
}, 15000);

test("documents round trip verbatim, including empty files, with independent scopes", async () => {
  const large = "# policy\n" + "read this line\n".repeat(8000);
  await call(["new", "scout", "Mission", "-w", root]);
  await call(["rules", "scout", "--file", "-"], large);
  expect(await call(["rules", "scout"])).toBe(large);
  expect(await call(["rules", "iris"])).toBe("");
  const file = join(root, "identity-source");
  writeFileSync(file, "Personal identity\n");
  await call(["identity", "scout", "--file", file]);
  await call(["rules", "scout", "--file", "-"], "Rule one\n");
  await call(["instruct", "scout", "one more"]);
  expect(await call(["rules", "scout"])).toBe("Rule one\n- one more\n");
  expect(await call(["identity", "scout"])).toBe("Personal identity\n");
  await call(["workspace", "scout", "--file", "-"], "Workspace instructions\n");
  expect(await call(["workspace", "scout"])).toBe("Workspace instructions\n");
  expect(await call(["workspace", "scout", "--file", "-"], large, 1)).toContain("64 KiB");
  expect(await call(["workspace", "scout"])).toBe("Workspace instructions\n");
  await call(["rules", "scout", "--file", "-"]);
  expect(await call(["rules", "scout"])).toBe("");
  expect(await call(["system", "scout"])).toContain("You are {{name}}.");
  await call(["system", "scout", "--file", "-"], "Only {{name}}.\n");
  expect(await call(["system", "scout"])).toBe("Only {{name}}.\n");
  expect(await call(["system", "iris"])).toContain("## How a run goes");
  await call(["system", "scout", "--file", "-"]);
  expect(await call(["system", "scout"])).toContain("## How a run goes");
  expect(existsSync(join(home, "agents", "scout", "system.md"))).toBe(false);
  await call(["delete", "scout", "--yes"]);
  expect(existsSync(join(home, "agents", "scout"))).toBe(false);
}, 15000);

test("extension settings, validation and local OAuth sign-out", async () => {
  await call(["set", "local", "LOCAL_KEY"], "dummy-key");
  // A source of models is listed with the models, and never among the extensions.
  const sources = await call(["models"]);
  expect(sources).not.toContain("dummy-key");
  expect(sources).toContain("LOCAL_KEY  set");
  expect(await call(["extensions"])).not.toContain("LOCAL_KEY");
  const agent = JSON.parse(await call(["settings", "iris"]));
  await call(["set", "telegram", "TELEGRAM_AGENT", agent.id]);
  expect(await call(["extensions"])).toContain("TELEGRAM_AGENT  iris");
  await call(["set", "telegram", "TELEGRAM_SUGGESTIONS", "on"]);
  expect(await call(["set", "telegram", "TELEGRAM_SUGGESTIONS", "maybe"], "", 1)).toContain("on or off");
  expect(await call(["extensions"])).toContain("TELEGRAM_SUGGESTIONS  on");
  await call(["set", "openrouter", "OPENROUTER_API_KEY"], "fixture");
  await call(["unset", "openrouter", "OPENROUTER_API_KEY"]);
  expect(await call(["models"])).toContain("OPENROUTER_API_KEY  not set");
  // A source of models of the person's own, with a sign-in: it goes in the home's `models`.
  const dir = join(home, "models", "signed");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "extension.json"), JSON.stringify({ script: "run.ts", login: "Test", logout: true }));
  writeFileSync(join(dir, "run.ts"), [
    'import {rmSync} from "node:fs";',
    'import {join} from "node:path";',
    'if (process.argv[2] === "logout") for (const name of ["login", "credentials.json"])',
    '  rmSync(join(process.env.EXTENSION_DIR, name), { force: true });',
  ].join("\n"));
  for (const name of ["login", "credentials.json"]) writeFileSync(join(dir, name), "synthetic");
  await call(["logout", "signed"]);
  await call(["logout", "signed"]);
  for (const name of ["login", "credentials.json"]) expect(existsSync(join(dir, name))).toBe(false);
  expect(await call(["logout", "local"], "", 1)).toContain("does not provide");
}, 15000);

test("catalog filters, model selection and offline provider login", async () => {
  const dir = join(home, "extensions", "sample");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "extension.json"), JSON.stringify({ script: "run.ts", login: "Test login", catalog: true }));
  writeFileSync(join(dir, "run.ts"), [
    'import {join} from "node:path";',
    'const dir = process.env.EXTENSION_DIR;',
    'if (process.argv[2] === "login") await Bun.write(join(dir,"login"),"sample");',
    'if (process.argv[2] === "catalog") await Bun.write(join(dir,"models.json"), JSON.stringify(' +
      '[{name:"cheap",free:true,about:"Small"},{name:"large",free:false},{name:"other",unavailable:"Batch only"}]));',
  ].join("\n"));
  await call(["login", "sample"]);
  const rows = await call(["model", "iris", "--provider", "sample", "--free", "--search", "SMALL"]);
  expect(rows).toContain("sample/cheap");
  expect(rows).not.toContain("sample/large");
  expect(await call(["model", "iris", "--provider", "sample", "--all"])).toContain("Batch only");
  expect(await call(["model", "iris", "sample/other"], "", 1)).toContain("not a model");
  await call(["model", "iris", "sample/cheap"]);
  expect(JSON.parse(await call(["settings", "iris"])).model).toBe("sample/cheap");
}, 15000);

test("keeper reads persisted model settings; sessions and monitor edits retain their destination", async () => {
  const received: { model: string; max_tokens: number; output_config: { effort: string } }[] = [];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const body = await request.json() as (typeof received)[number];
    received.push(body);
    return streamed(body.model, { text: "Local reply" });
  } });
  env.ANTHROPIC_BASE_URL = server.url.href;
  try {
    await call(["new", "scout", "Test"]);
    expect(JSON.parse(await call(["status"])).awake).toBe(false);
    // The model is a program of `models/`, and is given its key as a person gives it.
    await call(["set", "anthropic", "ANTHROPIC_API_KEY"], "fixture-key");
    expect(await call(["send", "scout", "First test"])).toContain("Local reply");
    const [id] = JSON.parse(await call(["sessions", "scout"])) as string[];
    if (!id) throw new Error("Missing session");
    const keyed = ["send", "scout", "Keyed test", "--request-id", "transport-retry"];
    const accepted = await call(keyed);
    const count = received.length;
    const replayed = await call(keyed);
    expect(replayed).toContain(accepted.match(/message (request:[0-9a-f]+)/)![1]!);
    expect(replayed).toContain("Local reply");
    expect(received).toHaveLength(count);
    expect(JSON.parse(await call(["status"])).awake).toBe(true);
    expect(await call(["chat", "scout", "--session", id], "Second test\n")).toContain("Local reply");
    expect(await call(["log", "scout", "--session", id, "--since", "2h"])).toContain("Second test");
    expect(await call(["notify", "scout", "Test notice", "--from", "fixture"])).toContain("scout was told");
    await call(["runtime", "--startup-model", "claude-haiku-4-5", "--window", "100000", "--effort", "high", "--max-tokens", "4096"]);
    await call(["send", "scout", "Observe example until its deadline", "--session", id]);
    expect(received.at(-1)).toMatchObject({ model: "claude-haiku-4-5", max_tokens: 4096, output_config: { effort: "high" } });
    expect(JSON.parse(await call(["settings", "scout"])).effectiveContextLimit).toBe(80000);
    const rows = (await call(["log", "scout", "--session", id, "--ids"])).trim().split("\n").map(line => JSON.parse(line));
    const person = rows.findLast(e => e.kind === "in" && e.type === "message");
    const scope = ["--session", id, "--request", person.id, "--source", "item 123", "--until", "2099-12-31"];
    const monitor = (await call(["timer", "scout", "every 1h", "Watch item", ...scope])).match(/watch-[0-9a-f]+/)![0];
    expect(await call(["timers", "scout", "--status", monitor])).toContain("item 123");
    await call(["timers", "scout", "--edit", monitor, "--when", "every 2h"]);
    expect(await call(["timers", "scout", "--edit", monitor, "--text", "Another task"], "", 1)).toContain("agreed task");
    await call(["timer", "scout", "in 2h", "General timer"]);
    const threadTimer = (await call(["timer", "scout", "in 2h", "Thread timer", "--session", id])).split("Set ")[1]!.split("  ")[0]!;
    await call(["timers", "scout", "--edit", threadTimer, "--text", "Updated"]);
    const threadList = await call(["timers", "scout", "--session", id]);
    expect(threadList).toContain("Updated");
    expect(threadList).not.toContain("General timer");
    expect(await call(["send", "iris", "wrong agent", "--session", id], "", 1)).toContain("Unknown session");
    await call(["timers", "scout", "--cancel", monitor]);
    await call(["sessions", "scout", "--delete", id, "--yes"]);
    expect(JSON.parse(await call(["sessions", "scout"]))).not.toContain(id);
    expect(await call(["runtime", "--effort", "low", "--max-tokens", "invalid"], "", 1)).toContain("integer");
    expect(JSON.parse(await call(["runtime"])).stored.effort).toBe("high");
    await call(["runtime", "--reset"]);
    expect(JSON.parse(await call(["runtime"])).stored).toEqual({});
  } finally {
    server.stop(true);
  }
}, 30000);

test("a message sent while the agent is at work is answered before the work ends", async () => {
  const [begun, written] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const { model, messages } = await request.json() as { model: string; messages: unknown[] };
    const read = JSON.stringify(messages);
    if (read.includes("Halfway.") || (read.includes("tool_result") && !read.includes("How far"))) {
      return streamed(model, { text: "All done." });
    }
    if (read.includes("How far")) return streamed(model, { text: "Halfway." });
    // The work's first step is asked for once the second message is in.
    begun.resolve();
    await written.promise;
    return streamed(model, { command: "echo step" });
  } });
  env.ANTHROPIC_BASE_URL = server.url.href;
  try {
    await call(["new", "worker", "Test", "--profile", "full-access", "-w", root]);
    await call(["set", "anthropic", "ANTHROPIC_API_KEY"], "fixture-key");
    const work = call(["send", "worker", "Do the work."]);
    await begun.promise;
    const asked = call(["send", "worker", "How far are you?", "--continue"]);
    const log = new Database(join(home, "iris.db"), { readonly: true });
    const heard = log.query<{ n: number }, []>("SELECT count(*) AS n FROM events WHERE kind = 'in'");
    for (let look = 0; look < 100 && heard.get()?.n !== 2; look += 1) await Bun.sleep(50);
    log.close();
    written.resolve();
    for (const shown of await Promise.all([work, asked])) {
      const told = shown.match(/work paused|Halfway\.|All done\./g);
      expect(told).toEqual(["work paused", "Halfway.", "All done."]);
    }
  } finally {
    written.resolve();
    server.stop(true);
  }
}, 30000);
