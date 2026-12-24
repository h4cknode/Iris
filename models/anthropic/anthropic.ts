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
 *   conversation that produced it, down to its tools and its system text (`LOOSE`);
 * - tool inputs stream as they are written, so the server no longer checks them: a reply cut short
 *   must never have its tools run (the loop and the tools block take care of that);
 * - a declined request falls back to another model on the server, and what the declined model had
 *   started must not be sent back.
 */
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import type { ModelReply, ModelStop, Seen, ToolSpec, Turn } from "../../src/runtime/types.ts";
import { NOTES_BETA, noteIn, noting, saidIn, saying, UNNOTED } from "./notes.ts";

const PROVIDER = "anthropic";
// Streaming has no request timeout to stay under, so the model gets room to finish.
const MAX_TOKENS = 64_000;
// How long the service keeps at hand what it reads when it is asked to as below (`ephemeral`),
// counted from the moment it is asked.
const KEPT_MS = 5 * 60_000;
const EFFORT = "medium";
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
// The person gave the agent a tool, or edited its identity: the reasoning so far followed something
// else, and the service refuses the whole conversation with these words, now and for good.
const BOUND = /The block is bound to a different conversation/;
// Sent so, it leaves that reasoning out and answers.
const LOOSE_BETA = "thinking-binding-controls-2026-08-01";
const LOOSE = { block_binding: { prefix_mismatch_behavior: "drop_block" } } as const;
// What a model or a service says that does not know of it. Then it does not ask for it either.
const UNKNOWN = /adaptive thinking is not supported|Extra inputs are not permitted/;
// How the program ends when its service gave nothing of a reply and may in a while, or broke it off
// after it had begun. Iris asks again after either: the program never waits by itself. With the last
// the person has something to put right first.
const NOT_NOW = 75;
const BROKE_OFF = 74;
const YOURS = 77;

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
// What the log keeps of a reply for this program: its blocks as they came, and whether they were
// asked for as `LOOSE`. What follows them in the conversation then is too.
type Native = { provider: string; data: unknown; loose?: boolean };

// How far the request had come: the service had answered, and its reply had begun.
let came: "nothing" | "answer" | "reply" = "nothing";
// True when the request shows pictures.
let pictured = false;
// What the SDK, and the service, say of a key that is not there, and the service of an empty account.
const KEYLESS = /api[_ -]?key|authToken|authentication/i;
const SPENT = /credit balance is too low/i;

function say(line: unknown): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

async function model(): Promise<void> {
  const asked = JSON.parse(await Bun.stdin.text()) as Asked;
  if (!asked.model || typeof asked.system !== "string" || !Array.isArray(asked.turns) ||
      !Array.isArray(asked.tools)) throw new Error("Invalid model request.");
  pictured = asked.turns.some((turn) =>
    turn.role === "tool" && turn.results.some(({ pictures }) => pictures?.length));
  const given = asked.settings?.effort;
  const effort = EFFORTS.find((each) => each === given) ?? EFFORT;
  const most = asked.settings?.maxTokens;
  const client = new Anthropic({ maxRetries: 0 });
  const last = asked.turns.findLast((turn) => turn.role === "assistant")?.native as Native | undefined;
  let loose = last?.provider === PROVIDER && last.loose === true;
  let notes = noting(asked.model);
  for (let turned = false; ;) {
    const keptUntil = new Date(Date.now() + KEPT_MS).toISOString();
    const stream = client.beta.messages.stream({
      model: asked.model,
      max_tokens: typeof most === "number" && most > 0 ? most : MAX_TOKENS,
      betas: [FALLBACK_BETA, ...(loose ? [LOOSE_BETA] : []), ...(notes ? [NOTES_BETA] : [])],
      ...((loose || notes) && {
        thinking: { type: "adaptive", ...(loose && LOOSE), ...(notes && { display: "updates" }) },
      }),
      // A request the model declines is answered by another model, chosen by the server.
      fallbacks: "default",
      output_config: { effort },
      // The system prompt is cached on its own, and the growing conversation after it.
      cache_control: { type: "ephemeral" },
      system: [{ type: "text", text: asked.system, cache_control: { type: "ephemeral" } }],
      tools: asked.tools.map(toolOf),
      messages: messagesOf(asked.turns),
    });
    stream.once("connect", () => came = "answer");
    stream.once("streamEvent", () => came = "reply");
    const next = saying();
    stream.on("text", (text) => say({ text: next(text) }));
    stream.on("contentBlock", (block) => {
      const note = notes ? noteIn(block) : "";
      if (note !== "") say({ text: next(note, true) });
    });
    try {
      say({ reply: { ...replyOf(await stream.finalMessage(), loose, notes), keptUntil } });
      return;
    } catch (error) {
      const why = String(error);
      if (notes && (UNNOTED.test(why) || UNKNOWN.test(why))) {
        notes = false;
      } else if (!turned && (loose ? UNKNOWN : BOUND).test(why)) {
        turned = true;
        loose = !loose;
      } else {
        throw error;
      }
    }
  }
}

// The exit code of a failure: whether asking again may help, and what it would cost.
function codeOf(error: unknown): number {
  const words = error instanceof Error ? error.message : "";
  if (came === "nothing" && !(error instanceof Anthropic.APIError) && KEYLESS.test(words)) return YOURS;
  if (!(error instanceof Anthropic.AnthropicError)) return 1;
  // A tool input that is not JSON at all ends here too: only a reply asked for anew can mend it.
  if (came === "reply") return BROKE_OFF;
  if (error instanceof Anthropic.APIConnectionError) return NOT_NOW;
  const { status, type, headers } = error as Partial<InstanceType<typeof Anthropic.APIError>>;
  if (status === undefined) {
    // An answer that was an error in place of a reply, or was cut before one. No answer: no key.
    const passes = !type || /overloaded|api_error|timeout|rate_limit/.test(type);
    return came === "answer" && passes ? NOT_NOW : 1;
  }
  if (status === 401 || status === 402 || status === 403 || SPENT.test(words)) return YOURS;
  if (status === 429) return NOT_NOW;
  if (headers?.get("x-should-retry") === "false") return 1;
  return status === 408 || status === 409 || status >= 500 ? NOT_NOW : 1;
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

function replyOf(message: Message, loose: boolean, notes: boolean): ModelReply {
  const content = echoable(message.content);
  const calls = content.flatMap((block) =>
    block.type === "tool_use" ? [{ id: block.id, name: block.name, input: block.input }] : [],
  );
  const native: Native = { provider: PROVIDER, data: content, ...(loose && { loose }) };
  const reply: ModelReply = {
    text: saidIn(content, notes),
    calls,
    stop: stopOf(message.stop_reason, calls.length),
    native,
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
  const api = error instanceof Anthropic.APIError ? error : null;
  const plain = error instanceof Error ? error.message : String(error);
  const said = api?.apiMessage ? `${api.status ?? api.type}: ${api.apiMessage}` : plain;
  // Of a key, in words for whoever has to give one: they reach the person as they are.
  const wrong = api === null ? "Claude has no key to work with. Give it yours"
    : "Claude refuses its key. Give it a good one";
  console.error(KEYLESS.test(said) ? `${wrong}: iris set anthropic ANTHROPIC_API_KEY` : said);
  const wait = Number(api?.headers?.get("retry-after")) || 0;
  if (wait > 0) say({ wait });
  // What the service would not take is a picture: Iris then asks again without them.
  const large = api?.status === 413 || (api?.status === 400 && /image/i.test(api.message));
  if (pictured && large) say({ refused: "pictures" });
  process.stdout.write("", () => process.exit(codeOf(error)));
}
