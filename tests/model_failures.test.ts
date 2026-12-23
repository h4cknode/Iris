import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// What the program of every model says of a failure by the way it ends: 75 when nothing of a reply
// came and it may in a while, 74 when one broke off, 1 for a fault of the request. The real programs,
// against a loopback service that answers as it is told. No account, no key, no network.
type Answer = (cut: () => void) => Response;
type Sent = { headers: Headers; body: Record<string, any>; at: number };

const FIRST = [{ role: "user", text: "hello" }];
const CLAUDE = ["anthropic", "claude-code"];

async function ask(program: string, answers: Answer[], turns: unknown = FIRST, model = "claude-opus-5-6") {
  const run = join(import.meta.dir, `../models/${program}/${program}.ts`);
  const home = mkdtempSync(join(tmpdir(), "iris-failures-"));
  const sent: Sent[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const at = Date.now();
      sent.push({ headers: request.headers, body: await request.json() as Sent["body"], at });
      const cut = (): void => void server.stop(true);
      return answers[sent.length - 1]?.(cut) ?? new Response("nothing more was planned", { status: 418 });
    },
  });
  const at = server.url.origin;
  try {
    const later = Date.now() + 3_600_000;
    writeFileSync(join(home, "login"), "someone");
    writeFileSync(join(home, "credentials.json"),
      JSON.stringify({ access: "local", refresh: "local", idToken: "", account: "local", expires: later }));
    if (answers.length === 0) await server.stop(true);
    const child = Bun.spawn([process.execPath, run, "model"], {
      env: { HOME: home, EXTENSION_DIR: home, ANTHROPIC_API_KEY: "local", ANTHROPIC_BASE_URL: at,
        CHATGPT_API: at, LOCAL_URL: at, LOCAL_MODEL: "own" },
      stdin: new Blob([JSON.stringify({ model, system: "Test", tools: [], turns })]),
      stdout: "pipe", stderr: "pipe",
    });
    const [out, said, code] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    const lines = out.split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const wait = lines.find((line) => line.wait)?.wait;
    return { code, said: said.trim(), sent, wait, reply: lines.at(-1)?.reply };
  } finally {
    await server.stop(true);
    rmSync(home, { recursive: true, force: true });
  }
}

const refuse = (status: number, type: string, message: string, headers = {}): Answer =>
  () => Response.json({ type: "error", error: { type, message } }, { status, headers });

// Events as a service sends them, one after another. When `broken`, the line is cut after the last.
const stream = (events: { type: string }[], broken = false): Answer => (cut) => {
  const body = new ReadableStream({
    async start(controller) {
      controller.enqueue(": the line is open\n\n");
      for (const event of events) {
        controller.enqueue(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      }
      await Bun.sleep(50);
      if (broken) cut(); else controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
};

const begun = { type: "message_start", message: { type: "message", id: "local", role: "assistant", model: "m",
  content: [], stop_reason: null, usage: { input_tokens: 8, output_tokens: 0 } } };
const words = (text: string) => [
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
];
const whole = [
  begun, ...words("ok"), { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } },
  { type: "message_stop" },
];
const overloaded = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
const bound = refuse(400, "invalid_request_error", "messages.1.content.0: Invalid `signature` in " +
  "`thinking` block. The block is bound to a different conversation. Remove the block.");

test("Claude: a service that does not answer now is told apart from a request at fault", async () => {
  await Promise.all(CLAUDE.map(async (program) => {
    const busy = await ask(program, [refuse(529, "overloaded_error", "Overloaded")]);
    expect(busy).toMatchObject({ code: 75, said: "529: Overloaded", wait: undefined });
    // The program asks once: how often, and when, is for Iris to decide.
    expect(busy.sent).toHaveLength(1);
    const slow = refuse(429, "rate_limit_error", "Slow down", { "retry-after": "3600" });
    const limited = await ask(program, [slow]);
    expect(limited).toMatchObject({ code: 75, wait: 3600 });
    expect(await ask(program, [])).toMatchObject({ code: 75, sent: [] });
    expect((await ask(program, [stream([overloaded])])).code).toBe(75);
    expect((await ask(program, [stream([], true)])).code).toBe(75);

    expect((await ask(program, [refuse(400, "invalid_request_error", "Too long")])).code).toBe(1);
    const never = refuse(500, "api_error", "No use", { "x-should-retry": "false" });
    expect((await ask(program, [never])).code).toBe(1);
  }));
}, 30_000);

test("Claude: a reply that broke off after it had begun is told apart from one that never came", async () => {
  await Promise.all(CLAUDE.map(async (program) => {
    expect((await ask(program, [stream([begun, ...words("Hel")], true)])).code).toBe(74);
    expect((await ask(program, [stream([begun, ...words("Hel"), overloaded])])).code).toBe(74);
    // Ended with no word that it was whole.
    expect((await ask(program, [stream([begun, ...words("Hel")])])).code).toBe(74);
  }));
}, 30_000);

test("Claude: a conversation whose tools changed goes on, without the reasoning tied to them", async () => {
  const drop = { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } };
  const beta = "thinking-binding-controls-2026-08-01";
  await Promise.all(CLAUDE.map(async (program) => {
    const { code, sent, reply } = await ask(program, [bound, stream(whole)]);
    expect(code).toBe(0);
    const betas = sent.map(({ headers }) => headers.get("anthropic-beta")!.split(","));
    expect(betas.map((each) => each.includes(beta))).toEqual([false, true]);
    expect(sent[0]!.body.thinking?.block_binding).toBeUndefined();
    expect(sent[1]!.body.thinking).toMatchObject(drop);

    // The rest of that conversation is sent so at once: it is not refused again at every request.
    const turns = [...FIRST, { role: "assistant", text: "ok", calls: [], native: reply.native }, ...FIRST];
    const next = await ask(program, [stream(whole)], turns);
    expect(next.sent).toHaveLength(1);
    expect(next.sent[0]!.body.thinking).toMatchObject(drop);
    expect(next.sent[0]!.body.messages[1].content).toEqual(reply.native.data);
    expect(next.reply.native).toEqual(reply.native);

    // A model that knows nothing of it is asked without, and what follows is asked as that was.
    const old = refuse(400, "invalid_request_error", "adaptive thinking is not supported on this model");
    const other = await ask(program, [old, stream(whole)], turns, "claude-haiku-4-5");
    expect(other).toMatchObject({ code: 0 });
    expect(other.sent[1]!.body.thinking).toBeUndefined();
    expect(other.reply.native).not.toHaveProperty("loose");
  }));
}, 30_000);

test("Claude: a reply says until when its service keeps what it read, from when it was asked", async () => {
  const kept = { anthropic: { minutes: 5, ttl: undefined }, "claude-code": { minutes: 60, ttl: "1h" } };
  await Promise.all(Object.entries(kept).map(async ([program, { minutes, ttl }]) => {
    const { sent, reply } = await ask(program, [bound, stream(whole)]);
    const { cache_control: conversation, system } = sent[1]!.body;
    for (const asked of [conversation, system.at(-1).cache_control]) expect(asked.ttl).toBe(ttl);
    // Asked twice: it counts from the request that was answered, and not from the end of its reply.
    const asked = Date.parse(reply.keptUntil) - minutes * 60_000;
    expect(asked).toBeGreaterThanOrEqual(sent[0]!.at);
    expect(asked).toBeLessThanOrEqual(sent[1]!.at);
  }));
}, 30_000);

test("ChatGPT: a limit says when it lifts, and an answer that broke off is told from none", async () => {
  const words = { type: "response.output_text.delta", item_id: "1", delta: "Hel" };
  const failed = { type: "response.failed", response: { error: { code: "server_error", message: "Sorry" } } };
  const until = { type: "usage_limit_reached", resets_in_seconds: 7200 };
  const limit = () => Response.json({ error: until }, { status: 429 });
  const [gone, down, limited, early, late, cut, refused] = await Promise.all([
    ask("chatgpt", []),
    ask("chatgpt", [refuse(503, "server_error", "Down")]),
    ask("chatgpt", [limit]),
    ask("chatgpt", [stream([{ type: "response.created" }, failed])]),
    ask("chatgpt", [stream([words, failed])]),
    ask("chatgpt", [stream([words])]),
    ask("chatgpt", [refuse(400, "invalid_request_error", "No")]),
  ]);
  expect([gone, down, limited, early].map(({ code }) => code)).toEqual([75, 75, 75, 75]);
  expect(limited.wait).toBeGreaterThan(7190);
  expect([late, cut].map(({ code }) => code)).toEqual([74, 74]);
  expect(refused.code).toBe(1);
}, 30_000);

test("a local model: a server not up or busy may answer in a while, a broken one may not", async () => {
  const words = { type: "chunk", choices: [{ delta: { content: "Hel" } }] };
  const [gone, busy, cut, broken] = await Promise.all([
    ask("local", []),
    ask("local", [refuse(503, "busy", "Loading model")]),
    ask("local", [stream([words], true)]),
    ask("local", [refuse(500, "server_error", "Out of memory")]),
  ]);
  expect([gone, busy, cut, broken].map(({ code }) => code)).toEqual([75, 75, 74, 1]);
}, 30_000);
