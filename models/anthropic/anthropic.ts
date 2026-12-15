/**
 * Claude with a key of the person's own, as a model for Iris, through the official Anthropic SDK.
 * Iris asks the program one thing, and it speaks JSON, one object a line:
 *
 *   run model   is given a conversation on standard input, and prints the answer as it is written
 *
 * Its key reaches it in the environment, from what the person gave it: ANTHROPIC_API_KEY.
 * ANTHROPIC_BASE_URL names another address that speaks the same API, when there is one.
 *
 * Three things here are easy to get wrong:
 * - a reply is handed back exactly as it came, because the model's reasoning is only valid in the
 *   conversation that produced it;
 * - tool inputs stream as they are written, so the server no longer checks them: a reply cut short
 *   must never have its tools run (the loop and the tools block take care of that);
 * - a declined request falls back to another model on the server, and what the declined model had
 *   started must not be sent back.
 */
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import type { ModelReply, ModelStop, Seen, ToolSpec, Turn } from "../../src/runtime/types.ts";

const PROVIDER = "anthropic";
// Streaming has no request timeout to stay under, so the model gets room to finish.
const MAX_TOKENS = 64_000;
const EFFORT = "medium";
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const INPUT_RETRIES = 2;

/** What `run model` is given. `settings` are the home's own, and each may be missing. */
type Asked = {
  model: string; system: string; turns: Turn[]; tools: ToolSpec[];
  settings?: { effort?: string; maxTokens?: number };
};

type Message = Anthropic.Beta.BetaMessage;
type Block = Anthropic.Beta.BetaContentBlock;
type BlockParam = Anthropic.Beta.BetaContentBlockParam;
type MessageParam = Anthropic.Beta.BetaMessageParam;
type TextBlockParam = Anthropic.Beta.BetaTextBlockParam;
type ImageBlockParam = Anthropic.Beta.BetaImageBlockParam;
type Media = Anthropic.Beta.BetaBase64ImageSource["media_type"];

function say(line: unknown): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

async function model(): Promise<void> {
  const asked = JSON.parse(await Bun.stdin.text()) as Asked;
  if (!asked.model || typeof asked.system !== "string" || !Array.isArray(asked.turns) ||
      !Array.isArray(asked.tools)) throw new Error("Invalid model request.");
  const given = asked.settings?.effort;
  const effort = EFFORTS.find((each) => each === given) ?? EFFORT;
  const most = asked.settings?.maxTokens;
  const client = new Anthropic();
  for (let attempt = 0; ; attempt++) {
    const stream = client.beta.messages.stream({
      model: asked.model,
      max_tokens: typeof most === "number" && most > 0 ? most : MAX_TOKENS,
      betas: [FALLBACK_BETA],
      // A request the model declines is answered by another model, chosen by the server.
      fallbacks: "default",
      output_config: { effort },
      // The system prompt is cached on its own, and the growing conversation after it.
      cache_control: { type: "ephemeral" },
      system: [{ type: "text", text: asked.system, cache_control: { type: "ephemeral" } }],
      tools: asked.tools.map(toolOf),
      messages: messagesOf(asked.turns),
    });
    let written = false;
    stream.on("text", (text) => {
      written = true;
      say({ text });
    });
    try {
      say({ reply: replyOf(await stream.finalMessage()) });
      return;
    } catch (error) {
      // A tool input that is not JSON at all rejects here. Only that is asked again, and only
      // while nothing was shown: an API error (the key, a limit) goes to the person as it is.
      if (error instanceof Anthropic.APIError || attempt >= INPUT_RETRIES || written) {
        throw error;
      }
    }
  }
}

function toolOf(spec: ToolSpec): Anthropic.Beta.BetaTool {
  return {
    name: spec.name,
    description: spec.description,
    input_schema: spec.input,
    eager_input_streaming: true,
  };
}

function messagesOf(turns: readonly Turn[]): MessageParam[] {
  const messages: MessageParam[] = [];
  for (const turn of turns) {
    if (turn.role === "user") {
      messages.push({ role: "user", content: turn.text });
    } else if (turn.role === "tool") {
      const content = turn.results.map((result) => ({
        type: "tool_result" as const,
        tool_use_id: result.callId,
        content: result.pictures === undefined ? result.output : shownWith(result.output, result.pictures),
        is_error: result.isError,
      }));
      messages.push({ role: "user", content });
    } else {
      const content = assistantContent(turn);
      if (content.length > 0) {
        messages.push({ role: "assistant", content });
      }
    }
  }
  return messages;
}

// A result's words with the pictures it shows. One that is not kept any more is said in words.
function shownWith(output: string, pictures: readonly Seen[]): (TextBlockParam | ImageBlockParam)[] {
  return [{ type: "text", text: output }, ...pictures.map((picture): TextBlockParam | ImageBlockParam => {
    try {
      const data = readFileSync(picture.path).toString("base64");
      return { type: "image", source: { type: "base64", media_type: picture.type as Media, data } };
    } catch {
      return { type: "text", text: `[The picture at ${picture.path} is not kept any more.]` };
    }
  })];
}

function assistantContent(turn: Extract<Turn, { role: "assistant" }>): BlockParam[] {
  if (turn.native?.provider === PROVIDER && Array.isArray(turn.native.data)) {
    // Its own earlier reply, read back from the log exactly as it was returned.
    return turn.native.data as BlockParam[];
  }
  // A reply from another provider: only its words and its calls carry over.
  const blocks: BlockParam[] = [];
  if (turn.text !== "") {
    blocks.push({ type: "text", text: turn.text });
  }
  for (const call of turn.calls) {
    blocks.push({ type: "tool_use", id: call.id, name: call.name, input: call.input });
  }
  return blocks;
}

function replyOf(message: Message): ModelReply {
  const content = echoable(message.content);
  const calls = content.flatMap((block) =>
    block.type === "tool_use" ? [{ id: block.id, name: block.name, input: block.input }] : [],
  );
  const reply: ModelReply = {
    text: content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""),
    calls,
    stop: stopOf(message.stop_reason, calls.length),
    native: { provider: PROVIDER, data: content },
    model: message.model,
    usage: {
      input: message.usage.input_tokens,
      output: message.usage.output_tokens,
      cacheRead: message.usage.cache_read_input_tokens ?? 0,
      cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
    },
  };
  if (message.stop_reason === "refusal") {
    const details = message.stop_details;
    reply.note = [details?.category, details?.explanation].filter(Boolean).join(": ") || undefined;
  }
  return reply;
}

// After a fallback, the declined model's reasoning and tool calls must not be sent back, and the
// marker must stay where it was: the API checks the blocks around it by its position.
function echoable(content: Block[]): Block[] {
  const boundary = content.findLastIndex((block) => block.type === "fallback");
  if (boundary < 0) {
    return content;
  }
  const dropped = new Set(["thinking", "redacted_thinking", "tool_use", "server_tool_use"]);
  return content.filter((block, index) => index >= boundary || !dropped.has(block.type));
}

function stopOf(reason: Message["stop_reason"], calls: number): ModelStop {
  if (reason === "refusal") {
    return "refused";
  }
  if (reason === "max_tokens" || reason === "model_context_window_exceeded") {
    return "cut";
  }
  return reason === "tool_use" && calls > 0 ? "tools" : "done";
}

try {
  const asked = process.argv[2];
  if (asked !== "model") throw new Error(`Iris asked for "${asked}", which is not known here.`);
  await model();
  // Flushed before leaving: a reply is one long line, and Iris reads it whole.
  process.stdout.write("", () => process.exit(0));
} catch (error) {
  const said = error instanceof Error ? error.message : String(error);
  const key = "Give it your key first: iris set anthropic ANTHROPIC_API_KEY";
  console.error(/api[_ -]?key|authToken|authentication/i.test(said) ? `${said} ${key}` : said);
  process.exit(1);
}
