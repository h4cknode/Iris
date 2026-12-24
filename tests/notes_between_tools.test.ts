import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelReply } from "../src/runtime/types.ts";

// What Claude writes of its work between two tools comes in a block of its own, and its words only to who
// asks for them. The real programs, against a loopback service. No account, no key, no network.
type Sent = { betas: string[]; thinking?: { display?: string } };
type Said = { sent: Sent[]; pieces: string[]; reply: ModelReply };
const CLAUDE = ["anthropic", "claude-code"];
const BETA = "thinking-display-updates-2026-08-18";

const thought = (thinking: string) => ({ type: "thinking", thinking, signature: "sig" });
const words = (text: string) => ({ type: "text", text });
const tool = (id: string) => ({ type: "tool_use", id, name: "look", input: {} });
const WORK = [thought(""), words("Sure."), thought("The invoice is not in the mail. I look in the folder."),
  tool("a"), thought("And the contract."), tool("b")];

function streamed(content: object[]): Response {
  const start = { type: "message", id: "local", role: "assistant", model: "m", content: [], stop_reason: null,
    usage: { input_tokens: 8, output_tokens: 0 } };
  const blocks = (content as Record<string, string>[]).flatMap((block, index) => {
    const { type, text, thinking, signature } = block;
    const delta = (given: object) => ({ type: "content_block_delta", index, delta: given });
    return [
      { type: "content_block_start", index, content_block: type === "text" ? words("")
        : type === "thinking" ? { type, thinking: "", signature: "" } : block },
      ...(text ? [...text].map((each) => delta({ type: "text_delta", text: each })) : []),
      ...(thinking ? [delta({ type: "thinking_delta", thinking })] : []),
      ...(signature ? [delta({ type: "signature_delta", signature })] : []),
      { type: "content_block_stop", index },
    ];
  });
  const end = { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 3 } };
  const events = [{ type: "message_start", message: start }, ...blocks, end, { type: "message_stop" }];
  const lines = events.map((each) => `event: ${each.type}\ndata: ${JSON.stringify(each)}\n\n`);
  return new Response(lines.join(""), { headers: { "content-type": "text/event-stream" } });
}

async function ask(program: string, model: string, answers: (() => Response)[]): Promise<Said> {
  const home = mkdtempSync(join(tmpdir(), "iris-notes-"));
  const sent: Sent[] = [];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const { thinking } = await request.json() as Sent;
    sent.push({ betas: request.headers.get("anthropic-beta")!.split(","), thinking });
    return answers[sent.length - 1]!();
  } });
  try {
    writeFileSync(join(home, "login"), "someone");
    const login = { access: "local", refresh: "local", expires: Date.now() + 3_600_000 };
    writeFileSync(join(home, "credentials.json"), JSON.stringify(login));
    const run = join(import.meta.dir, `../models/${program}/${program}.ts`);
    const at = { ANTHROPIC_API_KEY: "local", ANTHROPIC_BASE_URL: server.url.origin };
    const asked = { model, system: "Test", tools: [], turns: [{ role: "user", text: "Go" }] };
    const child = Bun.spawn([process.execPath, run, "model"], {
      env: { HOME: home, EXTENSION_DIR: home, ...at },
      stdin: new Blob([JSON.stringify(asked)]), stdout: "pipe", stderr: "pipe",
    });
    const [out, wrong, code] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    expect(code, wrong).toBe(0);
    type Line = { text?: string; reply?: ModelReply };
    const lines = out.trim().split("\n").map((line) => JSON.parse(line) as Line);
    return { sent, pieces: lines.flatMap(({ text }) => text ?? []), reply: lines.at(-1)!.reply! };
  } finally {
    await server.stop(true);
    rmSync(home, { recursive: true, force: true });
  }
}

test("what the model writes of its work is part of what it says, as it comes and in the log", async () => {
  const whole = "Sure.\n\nThe invoice is not in the mail. I look in the folder.\n\nAnd the contract.";
  const models = ["claude-sonnet-5-6", "claude-fable-5-2"];
  await Promise.all(CLAUDE.flatMap((program) => models.map(async (model) => {
    const { sent, pieces, reply } = await ask(program, model, [() => streamed(WORK)]);
    expect(sent[0]!.betas).toContain(BETA);
    expect(sent[0]!.thinking).toMatchObject({ type: "adaptive", display: "updates" });
    // What was typed is what is kept: whoever watched is not shown it again.
    expect(pieces.join("")).toBe(whole);
    expect(reply).toMatchObject({ text: whole, stop: "tools", calls: [{ id: "a" }, { id: "b" }] });
    // It goes back to the model as it came: its reasoning is valid only so.
    expect(reply.native!.data).toEqual(WORK);
  })));
}, 30_000);

test("a model that writes it among its words is not asked, and its thinking is never said", async () => {
  await Promise.all(CLAUDE.map(async (program) => {
    const reasoned = [thought("They want the invoice."), words("I look."), tool("a")];
    const { sent, pieces, reply } = await ask(program, "claude-opus-5-20260401", [() => streamed(reasoned)]);
    expect(sent[0]!.betas).not.toContain(BETA);
    expect(sent[0]!.thinking?.display).not.toBe("updates");
    expect([pieces.join(""), reply.text]).toEqual(["I look.", "I look."]);
  }));
}, 30_000);

test("a service that knows nothing of it is asked again without", async () => {
  const message = "thinking.adaptive.display: Input should be 'summarized' or 'omitted'";
  const refused = () => Response.json({ type: "error", error: { type: "invalid_request_error", message } },
    { status: 400 });
  await Promise.all(CLAUDE.map(async (program) => {
    const answers = [refused, () => streamed([words("Done.")])];
    const { sent, reply } = await ask(program, "claude-sonnet-5-6", answers);
    expect(sent.map(({ betas }) => betas.includes(BETA))).toEqual([true, false]);
    expect(sent[1]!.thinking?.display).not.toBe("updates");
    expect(reply.text).toBe("Done.");
  }));
}, 30_000);
