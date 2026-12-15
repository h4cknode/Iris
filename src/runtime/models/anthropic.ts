/**
 * Claude, through the official Anthropic SDK. One streamed request per call.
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
import type {
  Model, ModelReply, ModelRequest, ModelStop, Seen, StartupModel, ToolSpec, Turn,
} from "../types.ts";

const PROVIDER = "anthropic";
const DEFAULT_MODEL = "claude-opus-5-5";
// Streaming has no request timeout to stay under, so the model gets room to finish.
const MAX_TOKENS = 64_000;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const INPUT_RETRIES = 2;
// What a model can read in one request, in tokens: a million for the current ones, less for an
// older one that is still offered.
const WINDOW = 1_000_000;
const SMALLER: Record<string, number> = { "claude-haiku-4-5": 200_000 };

/** How hard the model thinks: more effort costs more tokens and time. */
export type Effort = NonNullable<StartupModel["effort"]>;

/**
 * `client` is for tests and for callers that already hold one; credentials come from the
 * environment. `window` says how much the model reads at once, for one this file does not know.
 */
export type AnthropicOptions = StartupModel & { client?: Anthropic };

/** Resolve the startup model options shown by the CLI and sent to the SDK. */
export function startupDefaults(settings: StartupModel): Required<StartupModel> {
  const model = settings.model ?? DEFAULT_MODEL;
  return { model, effort: settings.effort ?? "medium", maxTokens: settings.maxTokens ?? MAX_TOKENS,
    window: settings.window ?? SMALLER[model] ?? WINDOW };
}

type Message = Anthropic.Beta.BetaMessage;
type Block = Anthropic.Beta.BetaContentBlock;
type BlockParam = Anthropic.Beta.BetaContentBlockParam;
type MessageParam = Anthropic.Beta.BetaMessageParam;
type TextBlockParam = Anthropic.Beta.BetaTextBlockParam;
type ImageBlockParam = Anthropic.Beta.BetaImageBlockParam;
type Media = Anthropic.Beta.BetaBase64ImageSource["media_type"];

/** Build the Claude model. Nothing is contacted until the first reply is asked for. */
export function anthropic(options: AnthropicOptions = {}): Model {
  const { model, effort, maxTokens, window } = startupDefaults(options);
  let client = options.client;
  return {
    name: `${PROVIDER}/${model}`,
    sees: true,
    window,
    async reply(request: ModelRequest): Promise<ModelReply> {
      client ??= new Anthropic();
      for (let attempt = 0; ; attempt++) {
        const stream = client.beta.messages.stream(
          {
            model,
            max_tokens: maxTokens,
            betas: [FALLBACK_BETA],
            // A request the model declines is answered by another model, chosen by the server.
            fallbacks: "default",
            output_config: { effort },
            // The system prompt is cached on its own, and the growing conversation after it.
            cache_control: { type: "ephemeral" },
            system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
            tools: request.tools.map(toolOf),
            messages: messagesOf(request.turns),
          },
          { signal: request.signal },
        );
        if (request.onText !== undefined) {
          stream.on("text", request.onText);
        }
        try {
          return replyOf(await stream.finalMessage());
        } catch (error) {
          // A tool input that is not JSON at all rejects here. Only that is asked again: an API
          // error (credentials, rate limit, a stop request) goes to the caller as it is.
          if (error instanceof Anthropic.APIError || attempt >= INPUT_RETRIES) {
            throw error;
          }
        }
      }
    },
  };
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
