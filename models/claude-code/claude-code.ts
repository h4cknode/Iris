/** Claude with the person's own plan: an OAuth sign-in, and Iris's protocol for a model's program. */
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import type { ModelReply, Seen, StartupModel, ToolSpec, Turn } from "../../src/runtime/types.ts";
import { credentials, logout, saveLogin } from "./account.ts";
import { loginAnthropic } from "./anthropic.ts";
import { usage } from "./usage.ts";
import { claudeCliUserAgent, learnClaudeCliVersion, loadClaudeCliVersion, requiredClaudeCliVersion } from "./version.ts";

type Asked = {
  model: string; system: string; turns: Turn[]; tools: ToolSpec[];
  settings?: Pick<StartupModel, "effort" | "maxTokens">;
};
type Content = Anthropic.Messages.ContentBlockParam;
type Message = Anthropic.Messages.MessageParam;
type Shown = Anthropic.Messages.TextBlockParam | Anthropic.Messages.ImageBlockParam;
type Media = Anthropic.Messages.Base64ImageSource["media_type"];
// What the log keeps of a reply for this program: its blocks as they came, and whether they were
// asked for with `drop_block`. What follows them in the conversation then is too.
type Native = { provider: string; data: unknown; loose?: boolean };
const provider = "claude-code";
// The person gave the agent a tool, or edited its identity: the reasoning so far followed something
// else, and the service refuses the whole conversation with these words, now and for good. Told to
// drop such a block, it leaves that reasoning out and answers.
const BOUND = /The block is bound to a different conversation/;
const LOOSE_BETA = "thinking-binding-controls-2026-08-01";
const LOOSE = { block_binding: { prefix_mismatch_behavior: "drop_block" } };
// How long the service is asked to keep at hand what it reads, counted from the moment it is asked:
// a person writes to an agent that is always on minutes apart, more often than seconds.
const KEPT = { ttl: "1h", ms: 60 * 60_000 } as const;
// What a model says that does not think this way, and one that knows nothing of dropping a block.
const UNTHINKING = /adaptive thinking is not supported on this model|thinking.*display|display.*thinking/i;
const UNKNOWN = /Extra inputs are not permitted/;
// How the program ends when its service gave nothing of a reply and may in a while, or broke it off
// after it had begun. Iris asks again after either: the program never waits by itself.
const NOT_NOW = 75;
const BROKE_OFF = 74;

// How far the request had come: the service had answered, and its reply had begun.
let came: "nothing" | "answer" | "reply" = "nothing";

function emit(value: object): void {
  process.stdout.write(JSON.stringify(value) + "\n");
}

async function login(): Promise<void> {
  emit({ say: "Sign in to your Claude account in the browser." });
  const lines = createInterface({ input: process.stdin });
  const answer = new Promise<string>((resolve, reject) => {
    lines.once("line", resolve);
    lines.once("close", () => reject(new Error("Sign-in cancelled.")));
  });
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 15 * 60_000);
  const cancelled = new Promise<never>((_, reject) => {
    abort.signal.addEventListener("abort", () => reject(new Error("Sign-in timed out.")), { once: true });
  });
  try {
    const result = await loginAnthropic({
      signal: abort.signal,
      onAuth: ({ url }) => {
        emit({ open: url });
        emit({ ask: "If the browser cannot return here, paste the complete redirect URL or code.", secret: true });
      },
      onManualCodeInput: () => Promise.race([answer, cancelled]),
      onPrompt: () => Promise.race([answer, cancelled]),
    });
    await saveLogin(result);
    emit({ say: "Signed in to Claude." });
  } finally {
    clearTimeout(timeout);
    lines.close();
  }
}

function wireName(name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 90);
  const hash = createHash("sha256").update(name).digest("hex").slice(0, 24);
  return `${safe}_${hash}`;
}

// A result's words with the pictures it shows. One that is not kept any more is said in words.
function shownWith(output: string, pictures: readonly Seen[]): Shown[] {
  return [{ type: "text", text: output }, ...pictures.map((picture): Shown => {
    try {
      const data = readFileSync(picture.path).toString("base64");
      return { type: "image", source: { type: "base64", media_type: picture.type as Media, data } };
    } catch {
      return { type: "text", text: `[The picture at ${picture.path} is not kept any more.]` };
    }
  })];
}

function messagesOf(turns: readonly Turn[], names: Map<string, string>): Message[] {
  const messages: Message[] = [];
  for (const turn of turns) {
    if (turn.role === "user") messages.push({ role: "user", content: turn.text });
    else if (turn.role === "tool") messages.push({
      role: "user",
      content: turn.results.map(result => ({
        type: "tool_result", tool_use_id: result.callId, is_error: result.isError,
        content: result.pictures === undefined ? result.output : shownWith(result.output, result.pictures),
      })),
    });
    else {
      const content: Content[] = turn.native?.provider === provider && Array.isArray(turn.native.data)
        ? turn.native.data as Content[] : [
          ...(turn.text ? [{ type: "text" as const, text: turn.text }] : []),
          ...turn.calls.map(call => ({
            type: "tool_use" as const, id: call.id, name: names.get(call.name) ?? wireName(call.name), input: call.input,
          })),
        ];
      if (content.length) messages.push({ role: "assistant", content });
    }
  }
  return messages;
}

async function model(): Promise<void> {
  const asked = JSON.parse(await Bun.stdin.text()) as Asked;
  if (!asked.model || typeof asked.system !== "string" || !Array.isArray(asked.turns) ||
      !Array.isArray(asked.tools)) throw new Error("Invalid model request.");
  const names = new Map<string, string>();
  const original = new Map<string, string>();
  // A tool called earlier in the conversation may be asked for again when it is not offered: its
  // name goes back as it is, so that the agent is told that tool is not there, not a stranger's.
  for (const turn of asked.turns) {
    if (turn.role !== "assistant") continue;
    for (const call of turn.calls) original.set(wireName(call.name), call.name);
  }
  for (const tool of asked.tools) {
    const name = wireName(tool.name);
    names.set(tool.name, name);
    original.set(name, tool.name);
  }
  loadClaudeCliVersion();
  let auth = await credentials();
  let refreshed = false;
  let versionRetried = false;
  let loosened = false;
  // Only forward an explicit choice on models verified to accept all five levels.
  const effort = /^claude-(?:sonnet|opus)-5-5(?:-\d{8})?$/.test(asked.model) ? asked.settings?.effort : undefined;
  const limit = asked.settings?.maxTokens;
  let thinking = /claude-(?:sonnet-5|opus-5|fable-5|mythos-5)(?![0-9])/i.test(asked.model);
  const last = asked.turns.findLast(turn => turn.role === "assistant")?.native as Native | undefined;
  let loose = last?.provider === provider && last.loose === true;
  for (;;) {
    const betas = ["claude-code-20250219", "oauth-2025-04-20", ...(loose ? [LOOSE_BETA] : [])];
    const how = { type: "adaptive" as const, ...(thinking && { display: "summarized" as const }) };
    try {
      const keptUntil = new Date(Date.now() + KEPT.ms).toISOString();
      const client = new Anthropic({
        authToken: auth.access, maxRetries: 0,
        baseURL: process.env.ANTHROPIC_BASE_URL,
        defaultHeaders: {
          "anthropic-beta": betas.join(), "user-agent": claudeCliUserAgent(), "x-app": "cli" },
      });
      const stream = client.messages.stream({
        model: asked.model,
        max_tokens: limit && Number.isSafeInteger(limit) && limit > 0 ? limit : 64000,
        ...(effort && { output_config: { effort } }),
        ...((thinking || loose) && { thinking: { ...how, ...(loose && LOOSE) } }),
        // The system text is cached on its own, and the growing conversation after it: without
        // this a long conversation is read again at full price on every request.
        cache_control: { type: "ephemeral", ttl: KEPT.ttl },
        system: [
          { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." },
          { type: "text", text: asked.system, cache_control: { type: "ephemeral", ttl: KEPT.ttl } },
        ],
        tools: asked.tools.map(tool => ({
          name: names.get(tool.name)!, description: tool.description,
          input_schema: tool.input as Anthropic.Messages.Tool["input_schema"],
        })),
        messages: messagesOf(asked.turns, names),
      });
      stream.once("connect", () => came = "answer");
      stream.once("streamEvent", () => came = "reply");
      stream.on("text", text => emit({ text }));
      const answer = await stream.finalMessage();
      const calls = answer.content.flatMap(block => block.type === "tool_use" ?
        [{ id: block.id, name: original.get(block.name) ?? block.name, input: block.input }] : []);
      let stop: ModelReply["stop"] = "done";
      switch (answer.stop_reason) {
        case "refusal":
          stop = "refused";
          break;
        case "max_tokens":
        case "model_context_window_exceeded":
          stop = "cut";
          break;
        case "tool_use":
          if (calls.length) stop = "tools";
          break;
      }
      const native: Native = { provider, data: answer.content, ...(loose && { loose }) };
      const reply: ModelReply = {
        text: answer.content.flatMap(block => block.type === "text" ? [block.text] : []).join(""),
        calls, stop, native, keptUntil, model: answer.model,
        usage: { input: answer.usage.input_tokens, output: answer.usage.output_tokens,
          cacheRead: answer.usage.cache_read_input_tokens ?? 0, cacheWrite: answer.usage.cache_creation_input_tokens ?? 0 },
      };
      if (answer.stop_reason === "refusal") {
        reply.note = [answer.stop_details?.category, answer.stop_details?.explanation].filter(Boolean).join(": ") ||
          undefined;
      }
      emit({ reply });
      return;
    } catch (error) {
      if (!(error instanceof Anthropic.APIError) || came !== "nothing") throw error;
      const version = !versionRetried && requiredClaudeCliVersion(error);
      if (version) {
        versionRetried = true;
        learnClaudeCliVersion(version);
        continue;
      }
      if ((thinking || loose) && UNTHINKING.test(error.message)) {
        thinking = false;
        loose = false;
        continue;
      }
      if (loose && UNKNOWN.test(error.message)) {
        loose = false;
        continue;
      }
      if (!loosened && BOUND.test(error.message)) {
        loosened = true;
        loose = true;
        continue;
      }
      if (error.status !== 401 || refreshed) throw error;
      refreshed = true;
      auth = await credentials(auth.access);
    }
  }
}

// The exit code of a failure: whether asking again may help, and what it would cost.
function codeOf(error: unknown): number {
  // A tool input that is not JSON at all ends here too: only a reply asked for anew can mend it.
  if (came === "reply") return error instanceof Anthropic.AnthropicError ? BROKE_OFF : 1;
  if (error instanceof Anthropic.APIConnectionError) return NOT_NOW;
  // What renews the sign-in names its status too.
  const { status, type, headers } = error as Partial<InstanceType<typeof Anthropic.APIError>>;
  if (status === undefined) {
    // An answer that was an error in place of a reply, or was cut before one.
    const passes = !type || /overloaded|api_error|timeout|rate_limit/.test(type);
    return came === "answer" && passes ? NOT_NOW : 1;
  }
  if (status === 429) return NOT_NOW;
  if (headers?.get("x-should-retry") === "false") return 1;
  return status === 408 || status === 409 || status >= 500 ? NOT_NOW : 1;
}

try {
  if (process.argv[2] === "login") await login();
  else if (process.argv[2] === "logout") await logout();
  else if (process.argv[2] === "model") await model();
  else if (process.argv[2] === "claude_usage") await usage();
  else throw new Error("Expected login, model or claude_usage.");
  process.stdout.write("", () => process.exit(0));
} catch (error) {
  const api = error instanceof Anthropic.APIError ? error : null;
  const plain = error instanceof Error ? error.message : String(error);
  const said = api?.apiMessage ? `${api.status ?? api.type}: ${api.apiMessage}` : plain;
  const wait = Number(api?.headers?.get("retry-after")) || 0;
  process.stderr.write(said.replace(/\s+/g, " ") + "\n", () => {
    process.stdout.write(wait > 0 ? JSON.stringify({ wait }) + "\n" : "", () => process.exit(codeOf(error)));
  });
}
