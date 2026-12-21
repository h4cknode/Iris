import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Request = { model: string; tools: { name: string }[]; output_config?: unknown; max_tokens: number };
const sonnet = "claude-sonnet-5-5";

// Exercise the actual extension against a loopback endpoint. No user account or external requests.
async function send(extra: object, select?: (request: Request) => string) {
  const home = mkdtempSync(join(tmpdir(), "iris-claude-"));
  const sent: Request[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const body = await request.json() as Request;
      sent.push(body);
      const block = select ? { type: "tool_use", name: select(body), id: "call", input: {} } : { type: "text", text: "ok" };
      const events = [
        { type: "message_start", message: { type: "message", id: "local", role: "assistant", model: body.model,
          content: [], stop_reason: null, usage: { input_tokens: 8, output_tokens: 0 } } },
        { type: "content_block_start", index: 0, content_block: block },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: select ? "tool_use" : "end_turn" }, usage: { output_tokens: 3 } },
        { type: "message_stop" },
      ];
      return new Response(events.map(e => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n").join(""),
        { headers: { "content-type": "text/event-stream" } });
    },
  });
  try {
    writeFileSync(join(home, "login"), "");
    writeFileSync(join(home, "credentials.json"), JSON.stringify({
      access: "local-test", refresh: "local-test", expires: Date.now() + 3600000,
    }));
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "../models/claude-code/claude-code.ts"), "model"], {
      env: { HOME: home, EXTENSION_DIR: home, ANTHROPIC_BASE_URL: server.url.origin },
      stdin: new Blob([JSON.stringify({
        model: sonnet, system: "Test", tools: [], turns: [{ role: "user", text: "hello" }], ...extra,
      })]),
      stdout: "pipe", stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    expect(code, err).toBe(0);
    expect(sent).toHaveLength(1);
    return { request: sent[0]!, reply: JSON.parse(out.trim().split("\n").at(-1)!).reply };
  } finally {
    server.stop(true);
    rmSync(home, { recursive: true, force: true });
  }
}

test("Claude Code respects the requested effort and reply limit, leaving defaults intact", async () => {
  const { request: normal } = await send({});
  expect(normal.max_tokens).toBe(64000);
  expect(normal).not.toHaveProperty("output_config");
  expect((await send({ settings: { effort: "medium" } })).request).toEqual({
    ...normal, output_config: { effort: "medium" },
  });
  expect((await send({ model: "claude-opus-5-5", settings: { effort: "high", maxTokens: 4096 } })).request)
    .toMatchObject({ output_config: { effort: "high" }, max_tokens: 4096 });
  expect((await send({ settings: { maxTokens: 2048 } })).request).toEqual({ ...normal, max_tokens: 2048 });
  expect((await send({ settings: { maxTokens: -1 } })).request).toEqual(normal);
  expect((await send({ model: "claude-haiku-4-5", settings: { effort: "medium" } })).request)
    .not.toHaveProperty("output_config");
}, 20000);

test("Claude Code preserves existing tool aliases and resumes native tool calls with explicit effort", async () => {
  const legacy = "shell_" + createHash("sha256").update("shell").digest("hex").slice(0, 24);
  const names = ["shell", "issue.read", "issue_read", legacy, "x".repeat(129)];
  const tools = names.map(name => ({ name, description: name, input: { type: "object", properties: {} } }));
  const { request, reply } = await send({ tools }, body => body.tools[1]!.name);
  const sent = request.tools.map(t => t.name);
  expect(sent[0]).toBe(legacy);
  expect(sent[1]).not.toBe(sent[2]);
  expect(sent[3]).not.toBe(legacy);
  expect(sent.every(n => /^[a-zA-Z0-9_-]{1,128}$/.test(n))).toBe(true);
  expect(new Set(sent).size).toBe(names.length);
  expect(reply.calls[0].name).toBe("issue.read");
  const turns = [
    { role: "user", text: "Check" },
    { role: "assistant", text: "", calls: [{ name: "shell", id: "old", input: {} }],
      native: { provider: "claude-code", data: [{ type: "tool_use", name: legacy, id: "old", input: {} }] } },
    { role: "tool", results: [{ callId: "old", output: "ok", isError: false }] },
  ];
  const resumed = await send({ tools, turns, settings: { effort: "medium" } }, () => legacy);
  expect(resumed.request.output_config).toEqual({ effort: "medium" });
  expect(resumed.reply.calls[0].name).toBe("shell");
  expect(resumed.request).toMatchObject({ messages: [
    { role: "user" }, { role: "assistant", content: [{ name: legacy }] }, { role: "user" },
  ] });
}, 20000);
