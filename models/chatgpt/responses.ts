/**
 * One request to ChatGPT's model service, and its answer read into a reply. The service speaks
 * OpenAI's Responses format: the conversation goes as a list of items, and the answer comes back
 * as a stream of events, item by item. It stores nothing, so each request carries everything.
 *
 * The model's reasoning comes back sealed, and is valid only in the conversation it was written
 * in, in front of the calls it led to. It is kept in the reply's native data with the rest of the
 * answer, and handed back in its place: to the same model only, since no other can read it.
 *
 * It passes 300 lines because it is the whole of one exchange with one service: what is sent,
 * what comes back, and the words for what the service refuses. Apart, each part would have to
 * know the shapes of the others.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Credentials } from "./account.ts";
import { Plain, number, plainly, record, text, unreached } from "./account.ts";
import type { Asked, Call, Reply, Result, Turn } from "./chatgpt.ts";

// What a reply hands back on later requests: the items of the answer, and the model they are for.
type Native = { model: string; items: Item[] };
type Item = Record<string, unknown>;

const API = process.env.CHATGPT_API ?? "https://chatgpt.com/backend-api/codex";
const PROVIDER = "chatgpt";
// How hard the model thinks. Set here, so that a change of the service's default cannot move it.
const EFFORT = "medium";
// The longest the service may stay silent before it answers, or in the middle of an answer.
const SILENT_MS = 10 * 60_000;

/** Send the conversation to the model service. What it answers is the caller's to read. */
export async function send(asked: Asked, credentials: Credentials): Promise<Response> {
  // The service keeps a conversation's beginning at hand when its requests say they go together.
  const together = conversationOf(asked);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), SILENT_MS);
  try {
    return await fetch(`${API}/responses`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${credentials.access}`,
        "chatgpt-account-id": credentials.account,
        "content-type": "application/json",
        accept: "text/event-stream",
        "openai-beta": "responses=v1",
        originator: "iris",
        "user-agent": "iris",
        "session-id": together,
      },
      body: JSON.stringify(bodyOf(asked, together)),
      signal: stop.signal,
    });
  } catch (error) {
    throw new Plain(`ChatGPT cannot be reached: ${unreached(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

/** Why the service did not take the request, as one line a person can act on. */
export async function refusal(response: Response, asked: Asked, credentials: Credentials): Promise<Plain> {
  let body: Item = {};
  try {
    body = record(JSON.parse(await response.text()));
  } catch {
    // Not JSON: a page from something in between. The status says enough.
  }
  const error = { message: body.detail ?? body.message, ...record(body.error) };
  const line = lineOf(error, response.status, asked, credentials, response.headers.get("retry-after"));
  return new Plain(line);
}

/** Read the streamed answer into a reply, handing each piece of text to `piece` as it comes. */
export async function read(
  response: Response,
  asked: Asked,
  credentials: Credentials,
  piece: (text: string) => void,
): Promise<Reply> {
  const items: Item[] = [];
  let end: Item | null = null;
  // The message being written. A new one starts a new paragraph, as it does in the whole reply.
  let writing = "";
  for await (const event of events(response)) {
    const type = text(event.type);
    if (type === "response.output_text.delta" && text(event.delta) !== "") {
      const apart = writing !== "" && text(event.item_id) !== writing;
      piece(`${apart ? "\n\n" : ""}${text(event.delta)}`);
      writing = text(event.item_id);
    } else if (type === "response.output_item.done") {
      items.push(record(event.item));
    } else if (type === "response.completed" || type === "response.incomplete") {
      end = record(event.response);
      break;
    } else if (type === "response.failed" || type === "error") {
      const error = type === "error" ? event : record(record(event.response).error);
      throw new Plain(lineOf(error, 0, asked, credentials, null));
    }
  }
  if (end === null) {
    throw new Plain("ChatGPT's answer broke off before its end: try again.");
  }
  return replyOf(items, end, asked);
}

function bodyOf(asked: Asked, together: string): Item {
  const tools = asked.tools.map((tool) => ({
    type: "function",
    name: wire(tool.name),
    description: tool.description,
    parameters: tool.input,
    strict: false,
  }));
  return {
    model: asked.model,
    instructions: asked.system,
    input: asked.turns.flatMap((turn) => itemsOf(turn, asked.model)),
    tools: tools.length > 0 ? tools : undefined,
    reasoning: { effort: EFFORT },
    // With nothing stored by the service, the sealed reasoning has to travel with the answer.
    include: ["reasoning.encrypted_content"],
    store: false,
    stream: true,
    prompt_cache_key: together,
  };
}

// A result's words, with the pictures it shows. One that is not kept any more is said in words.
function outputOf(result: Result): string | Item[] {
  const words = result.isError ? `Error: ${result.output}` : result.output;
  if (result.pictures === undefined) return words;
  return [{ type: "input_text", text: words }, ...result.pictures.map((picture): Item => {
    try {
      const data = readFileSync(picture.path).toString("base64");
      return { type: "input_image", image_url: `data:${picture.type};base64,${data}` };
    } catch {
      return { type: "input_text", text: `[The picture at ${picture.path} is not kept any more.]` };
    }
  })];
}

function itemsOf(turn: Turn, model: string): Item[] {
  if (turn.role === "user") {
    return [{ role: "user", content: [{ type: "input_text", text: turn.text }] }];
  }
  if (turn.role === "tool") {
    // The service has no mark for a call that failed: the words say it.
    return turn.results.map((result) => ({
      type: "function_call_output",
      call_id: result.callId,
      output: outputOf(result),
      status: "completed",
    }));
  }
  const own = turn.native?.provider === PROVIDER ? nativeOf(turn.native.data) : null;
  if (own !== null) {
    // Its own earlier answer, exactly as it was kept. Another model is shown all but the reasoning.
    return own.model === model ? own.items : own.items.filter((item) => item.type !== "reasoning");
  }
  // An answer from another provider: only its words and its calls carry over.
  const items: Item[] = turn.text === "" ? [] : [said(turn.text)];
  for (const call of turn.calls) {
    items.push(called(call.id, wire(call.name), JSON.stringify(call.input ?? {})));
  }
  return items;
}

function nativeOf(data: unknown): Native | null {
  const kept = record(data);
  const items = Array.isArray(kept.items) ? kept.items.map(record) : null;
  return typeof kept.model === "string" && items !== null ? { model: kept.model, items } : null;
}

function said(words: string): Item {
  return { role: "assistant", content: [{ type: "output_text", text: words }] };
}

function called(id: string, name: string, input: string): Item {
  return { type: "function_call", call_id: id, name, arguments: input, status: "completed" };
}

// The service takes tool names of letters, digits, _ and - only.
function wire(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_");
}

// The same for every request of one conversation: its model, its system text and its first turn.
function conversationOf(asked: Asked): string {
  const seed = [asked.model, asked.system, JSON.stringify(asked.turns[0] ?? null)].join("\0");
  const hex = createHash("sha256").update(seed).digest("hex");
  // Shaped as the ids of conversations usually are.
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");
}

// The service's events: one object for each line "data: {...}" that it sends.
async function* events(response: Response): AsyncGenerator<Item> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    return;
  }
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      const { value, done } = await within(reader.read());
      rest += done ? "\n" : decoder.decode(value, { stream: true });
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        const data = line.startsWith("data:") ? line.slice(5).trim() : "";
        if (data !== "" && data !== "[DONE]") {
          yield eventOf(data);
        }
      }
      if (done) {
        return;
      }
    }
  } finally {
    // Once the last event is in, the rest of the stream is not waited for.
    await reader.cancel().catch(() => {});
  }
}

function eventOf(data: string): Item {
  try {
    return record(JSON.parse(data));
  } catch {
    throw new Plain("ChatGPT sent an answer this program cannot read: try again.");
  }
}

// One read of the stream, unless the service stays silent too long or the connection breaks.
async function within<T>(reading: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<never>((_, reject) => {
    const why = new Plain("ChatGPT stopped answering midway: try again.");
    timer = setTimeout(() => reject(why), SILENT_MS);
  });
  const broken = reading.catch((error: unknown) => {
    throw new Plain(`ChatGPT's answer broke off before its end: ${unreached(error)}. Try again.`);
  });
  try {
    return await Promise.race([broken, silent]);
  } finally {
    clearTimeout(timer);
  }
}

function replyOf(items: Item[], end: Item, asked: Asked): Reply {
  // A call comes back under the name the service was given, and goes on under Iris's.
  const names = new Map(asked.tools.map((tool) => [wire(tool.name), tool.name]));
  const kept: Item[] = [];
  const calls: Call[] = [];
  const words: string[] = [];
  let refused = "";
  for (const item of items) {
    if (item.type === "reasoning") {
      kept.push(item);
    } else if (item.type === "message") {
      const parts = Array.isArray(item.content) ? item.content.map(record) : [];
      const written = parts.map((part) => (part.type === "output_text" ? text(part.text) : "")).join("");
      refused += parts.map((part) => (part.type === "refusal" ? text(part.refusal) : "")).join("");
      if (written !== "") {
        words.push(written);
        kept.push(said(written));
      }
    } else if (item.type === "function_call") {
      const [id, name, input] = [text(item.call_id), text(item.name), text(item.arguments)];
      calls.push({ id, name: names.get(name) ?? name, input: inputOf(input) });
      kept.push(called(id, name, input));
    }
  }
  const reason = text(record(end.incomplete_details).reason);
  const usage = record(end.usage);
  const cached = number(record(usage.input_tokens_details).cached_tokens);
  const reply: Reply = {
    text: words.join("\n\n"),
    calls,
    stop: stopOf(reason, refused, calls.length),
    native: { provider: PROVIDER, data: { model: asked.model, items: kept } },
    model: text(end.model) || asked.model,
    usage: {
      // The service counts what it read from its cache within what it read.
      input: Math.max(0, number(usage.input_tokens) - cached),
      output: number(usage.output_tokens),
      cacheRead: cached,
      cacheWrite: 0,
    },
  };
  if (reply.stop === "refused") {
    reply.note = refused || "ChatGPT's content filter stopped the answer.";
  }
  return reply;
}

// A call's input as the model wrote it. Not JSON, it is passed on as it is, for the tools to refuse
// in words the model can read.
function inputOf(written: string): unknown {
  try {
    return JSON.parse(written === "" ? "{}" : written);
  } catch {
    return written;
  }
}

// Why the answer ended. Cut short, its calls are not to be run, whatever they say.
function stopOf(reason: string, refused: string, calls: number): Reply["stop"] {
  if (refused !== "" || reason === "content_filter") {
    return "refused";
  }
  if (reason !== "") {
    return "cut";
  }
  return calls > 0 ? "tools" : "done";
}

// One line for what the service said went wrong. `status` is 0 for an answer that failed midway.
function lineOf(error: Item, status: number, asked: Asked, kept: Credentials, retry: string | null): string {
  const code = text(error.code) || (error.type === "error" ? "" : text(error.type));
  const words = plainly(text(error.message), [kept.access, kept.refresh, kept.idToken]);
  if (code === "usage_limit_reached" || /usage limit/i.test(words)) {
    return limitOf(error, retry);
  }
  if (code === "context_length_exceeded") {
    return `The conversation is too long for ${asked.model} to read at once: it needs summing up first.`;
  }
  const why = words || code;
  if (status === 429) {
    const seconds = Number(retry);
    return `ChatGPT asks to slow down: try again in ${seconds > 0 ? `${seconds} seconds` : "a minute"}.`;
  }
  if (status === 0) {
    return `ChatGPT could not finish the answer${why === "" ? "" : `: ${why}`}. Try again.`;
  }
  if (status >= 500) {
    return `ChatGPT is failing (${status})${why === "" ? "" : `: ${why}`}. Try again in a while.`;
  }
  return `ChatGPT refuses the request (${status})${why === "" ? "" : `: ${why}`}.`;
}

// The plan's limit, and when it lifts. The service says when as a moment, or as seconds from now.
function limitOf(error: Item, retry: string | null): string {
  const seconds = number(error.resets_in_seconds) || Number(retry ?? "") || 0;
  const at = number(error.resets_at) > 0 ? number(error.resets_at) * 1000 : Date.now() + seconds * 1000;
  const plan = text(error.plan_type);
  const named = `${plan.charAt(0).toUpperCase()}${plan.slice(1)}`;
  const whose = plan === "" ? "The ChatGPT plan's" : `The ChatGPT ${named} plan's`;
  if (at <= Date.now()) {
    return `${whose} limit is reached: try again later.`;
  }
  return `${whose} limit is reached until ${clock(at)}.`;
}

// A moment as a person reads a clock: the time today, the day and time later on. Rounded up, so
// that the limit has lifted by then.
function clock(ms: number): string {
  const at = new Date(Math.ceil(ms / 60_000) * 60_000);
  const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  if (at.toDateString() === new Date().toDateString()) {
    return time;
  }
  return `${at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}
