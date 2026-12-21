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
const provider = "claude-code";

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
  let streamed = false;
  let refreshed = false;
  let versionRetried = false;
  // Only forward an explicit choice on models verified to accept all five levels.
  const effort = /^claude-(?:sonnet|opus)-5-5(?:-\d{8})?$/.test(asked.model) ? asked.settings?.effort : undefined;
  const limit = asked.settings?.maxTokens;
  let thinking = /claude-(?:sonnet-5|opus-5|fable-5|mythos-5)(?![0-9])/i.test(asked.model);
  for (;;) {
    try {
      const client = new Anthropic({
        authToken: auth.access, maxRetries: 0,
        baseURL: process.env.ANTHROPIC_BASE_URL,
        defaultHeaders: { "anthropic-beta": "claude-code-20250219,oauth-2025-04-20",
          "user-agent": claudeCliUserAgent(), "x-app": "cli" },
      });
      const stream = client.messages.stream({
        model: asked.model,
        max_tokens: limit && Number.isSafeInteger(limit) && limit > 0 ? limit : 64000,
        ...(effort && { output_config: { effort } }),
        ...(thinking ? { thinking: { type: "adaptive" as const, display: "summarized" as const } } : {}),
        // The system text is cached on its own, and the growing conversation after it: without
        // this a long conversation is read again at full price on every request. Kept an hour:
        // a person writes to an agent that is always on minutes apart, more often than seconds.
        cache_control: { type: "ephemeral", ttl: "1h" },
        system: [
          { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." },
          { type: "text", text: asked.system, cache_control: { type: "ephemeral", ttl: "1h" } },
        ],
        tools: asked.tools.map(tool => ({
          name: names.get(tool.name)!, description: tool.description,
          input_schema: tool.input as Anthropic.Messages.Tool["input_schema"],
        })),
        messages: messagesOf(asked.turns, names),
      });
      stream.on("text", text => { streamed = true; emit({ text }); });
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
      const reply: ModelReply = {
        text: answer.content.flatMap(block => block.type === "text" ? [block.text] : []).join(""),
        calls, stop, native: { provider, data: answer.content }, model: answer.model,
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
      if (!(error instanceof Anthropic.APIError) || streamed) throw error;
      const version = !versionRetried && requiredClaudeCliVersion(error);
      if (version) {
        versionRetried = true;
        learnClaudeCliVersion(version);
        continue;
      }
      if (thinking && /adaptive thinking is not supported on this model|thinking.*display|display.*thinking/i
        .test(error.message)) {
        thinking = false;
        continue;
      }
      if (error.status !== 401 || refreshed) throw error;
      refreshed = true;
      auth = await credentials(auth.access);
    }
  }
}

try {
  if (process.argv[2] === "login") await login();
  else if (process.argv[2] === "logout") await logout();
  else if (process.argv[2] === "model") await model();
  else if (process.argv[2] === "claude_usage") await usage();
  else throw new Error("Expected login, model or claude_usage.");
  process.stdout.write("", () => process.exit(0));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(message.replace(/\s+/g, " ") + "\n", () => process.exit(1));
}
