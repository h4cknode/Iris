/**
 * A model of the person's own as a model for Iris: one that runs on their computer or on their
 * network, behind a server that speaks the chat completions format. Ollama, vLLM, NIM, llama.cpp
 * and LM Studio all do. Iris asks the program one thing, and it speaks JSON, one object a line:
 *
 *   run model   is given a conversation on standard input, and prints the answer as it is written;
 *               what the model thinks first is printed apart, and is no part of the reply
 *
 * Its settings reach it in the environment:
 *
 *   LOCAL_URL       where the server answers, up to /v1
 *   LOCAL_MODEL     the model, by the name the server knows it
 *   LOCAL_KEY       the key the server asks for, when it asks for one
 *
 * LOCAL_CONTEXT, how many tokens the model reads at once, is Iris's to read: it sums a
 * conversation up before that is reached. The program keeps nothing between requests.
 *
 * Every failure ends in one line on standard error that says what to do, and never holds the key.
 * The exit code says whether asking again may help. That is Iris's to do: the program never waits.
 *
 * It passes 300 lines because it imports nothing, not even a type: it can be copied whole to start
 * a program of one's own.
 */

/** A request to run one tool. */
type Call = { id: string; name: string; input: unknown };

/** One turn of the conversation, as Iris gives it. */
type Turn =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; calls: Call[] }
  | { role: "tool"; results: { callId: string; output: string; isError: boolean }[] };

/** What `run model` is given: who the agent is, the conversation, the tools. */
type Asked = { system: string; turns: Turn[]; tools: Offered[] };
type Offered = { name: string; description: string; input: unknown };

/** What `run model` answers with, last: a reply in Iris's own terms. */
type Reply = {
  text: string;
  calls: Call[];
  stop: "done" | "tools" | "cut" | "refused";
  native: { provider: string; data: unknown };
  model: string;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
};

// What the server says of one reply, whole or a piece at a time: both have these parts.
// What it thinks comes in a field of its own, named as the server names it, or in the words
// themselves, between <think> and </think>.
type Said = { content?: unknown; reasoning_content?: unknown; reasoning?: unknown; tool_calls?: Piece[] };
type Piece = { index?: number; id?: string; function?: { name?: string; arguments?: string } };
type Chunk = {
  model?: string;
  choices?: { delta?: Said; message?: Said; finish_reason?: string | null }[];
  usage?: Counted;
};

type Counted = {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
};

/** A failure that is already words for the person: said as it is, with the exit code it ends in. */
class Plain extends Error {
  constructor(message: string, readonly code = 1) { super(message); }
}

// A server that is not up, or is busy, may answer in a while. A reply that broke off can be asked
// for again. An error of the server's own is neither here: a request can be what makes it fail.
// A key, an address or a model that is not right waits for the person.
const NOT_NOW = 75;
const BROKE_OFF = 74;
const YOURS = 77;
const ENDS: Record<number, number> = {
  401: YOURS, 403: YOURS, 404: YOURS, 408: NOT_NOW, 429: NOT_NOW, 503: NOT_NOW,
};

const URL_ = (process.env.LOCAL_URL ?? "").trim().replace(/\/+$/, "");
const MODEL = (process.env.LOCAL_MODEL ?? "").trim();
const KEY = (process.env.LOCAL_KEY ?? "").trim();

if (process.argv[2] === "model") {
  await model().then(finish, fail);
} else {
  fail(new Plain(`local has no command "${process.argv[2] ?? ""}": it has model.`));
}

async function model(): Promise<void> {
  if (URL_ === "" || MODEL === "") {
    const needs = "The local model has no address or no name yet: give it LOCAL_URL and LOCAL_MODEL.";
    throw new Plain(needs, YOURS);
  }
  const asked = askedOf(await Bun.stdin.text());
  const tools = asked.tools.map(({ name, description, input }) => {
    return { type: "function", function: { name, description, parameters: input } };
  });
  // Asked to write as it goes, so that a slow model shows it is at work, and to count its tokens.
  const counted = { stream: true, stream_options: { include_usage: true } };
  const body = { model: MODEL, messages: messagesOf(asked), ...counted };
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (KEY !== "") {
    headers.authorization = `Bearer ${KEY}`;
  }
  const sent = JSON.stringify(tools.length === 0 ? body : { ...body, tools });
  const response = await fetch(`${URL_}/chat/completions`, { method: "POST", headers, body: sent }).catch(
    (error: unknown) => {
      const why = error instanceof Error ? error.message : String(error);
      const ask = "Is it up, and is LOCAL_URL right?";
      throw new Plain(`The model server at ${URL_} cannot be reached: ${why}. ${ask}`, NOT_NOW);
    },
  );
  if (!response.ok) {
    throw new Plain(await refusal(response), ENDS[response.status] ?? 1);
  }
  const reply = await read(response).catch((error: Error) => {
    throw new Plain(`The model server broke its reply off: ${error.message}`, BROKE_OFF);
  });
  emit({ reply });
}

// The conversation as the chat completions format has it.
function messagesOf(asked: Asked): unknown[] {
  const messages: unknown[] = [{ role: "system", content: asked.system }];
  for (const turn of asked.turns) {
    if (turn.role === "user") {
      messages.push({ role: "user", content: turn.text });
    } else if (turn.role === "tool") {
      for (const result of turn.results) {
        messages.push({ role: "tool", tool_call_id: result.callId, content: result.output });
      }
    } else {
      const calls = turn.calls.map((call) => {
        const written = typeof call.input === "string" ? call.input : JSON.stringify(call.input ?? {});
        return { id: call.id, type: "function", function: { name: call.name, arguments: written } };
      });
      // A turn that only asks for tools has no words: the field is left out, not sent empty.
      const words = turn.text === "" && calls.length > 0 ? {} : { content: turn.text };
      messages.push({ role: "assistant", ...words, ...(calls.length === 0 ? {} : { tool_calls: calls }) });
    }
  }
  return messages;
}

// The reply, read as it is written when the server sends it in pieces, or whole when it does not.
async function read(response: Response): Promise<Reply> {
  let text = "";
  let ended = "";
  let name = MODEL;
  let usage: Counted | undefined;
  const pieces = new Map<number, { id: string; name: string; written: string }>();
  const split = thinkingApart();
  const take = (chunk: Chunk, live: boolean): void => {
    const choice = chunk.choices?.[0];
    const said = choice?.delta ?? choice?.message;
    const thought = typeof said?.reasoning_content === "string" ? said.reasoning_content : said?.reasoning;
    if (live && typeof thought === "string" && thought !== "") {
      emit({ thinking: thought });
    }
    if (typeof said?.content === "string" && said.content !== "") {
      text += said.content;
      if (live) {
        for (const piece of split(said.content)) {
          emit(piece);
        }
      }
    }
    // A call arrives a little at a time: its name first, then what it is given, in parts.
    for (const [at, piece] of (said?.tool_calls ?? []).entries()) {
      const index = piece.index ?? at;
      const call = pieces.get(index) ?? { id: "", name: "", written: "" };
      const written = call.written + (piece.function?.arguments ?? "");
      pieces.set(index, { id: piece.id ?? call.id, name: piece.function?.name ?? call.name, written });
    }
    ended = choice?.finish_reason ?? ended;
    usage = chunk.usage ?? usage;
    name = chunk.model ?? name;
  };
  if ((response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    let kept = "";
    const decoder = new TextDecoder();
    for await (const part of response.body ?? []) {
      const lines = (kept + decoder.decode(part, { stream: true })).split("\n");
      kept = lines.pop() ?? "";
      for (const line of lines) {
        const data = line.startsWith("data:") ? line.slice(5).trim() : "";
        if (data !== "" && data !== "[DONE]") {
          take(parsed(data), true);
        }
      }
    }
    for (const piece of split("", true)) {
      emit(piece);
    }
  } else {
    take(parsed(await response.text()), false);
  }
  const calls = [...pieces.entries()].sort(([a], [b]) => a - b).map(([index, call]) => {
    // What it wrote is handed on as it is when it is not JSON: Iris tells the model what it sent.
    let input: unknown = call.written;
    try {
      input = JSON.parse(call.written === "" ? "{}" : call.written);
    } catch {
      // Kept as the words it wrote.
    }
    return { id: call.id === "" ? `call_${index}` : call.id, name: call.name, input };
  });
  const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  let stop: Reply["stop"] = "done";
  if (ended === "length") stop = "cut";
  else if (calls.length > 0) stop = "tools";
  else if (ended === "content_filter") stop = "refused";
  return {
    // Some models think aloud before they answer: that is not part of what they say.
    text: text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, ""),
    calls,
    stop,
    native: { provider: "local", data: null },
    model: name,
    usage: {
      input: Math.max(0, (usage?.prompt_tokens ?? 0) - cached),
      output: usage?.completion_tokens ?? 0,
      cacheRead: cached,
      cacheWrite: 0,
    },
  };
}

// Words as they arrive, told apart: what stands between a leading <think> and its </think> is
// thinking, the rest is said. A tag can come cut in two, so the end of a piece that may be the
// start of one is kept back until the next piece, or until `last` says there is none.
function thinkingApart(): (piece: string, last?: boolean) => ({ text: string } | { thinking: string })[] {
  const [OPEN, CLOSE] = ["<think>", "</think>"];
  let state: "start" | "thinking" | "said" = "start";
  let kept = "";
  return (piece, last = false) => {
    const out: ({ text: string } | { thinking: string })[] = [];
    kept += piece;
    if (state === "start") {
      const begun = kept.trimStart();
      if (begun.startsWith(OPEN)) {
        state = "thinking";
        kept = begun.slice(OPEN.length);
      } else if (begun !== "" && !OPEN.startsWith(begun) || last) {
        state = "said";
      }
    }
    if (state === "thinking") {
      const end = kept.indexOf(CLOSE);
      // As much of the end as could be the start of the closing tag waits for what follows.
      let hold = 0;
      for (let n = Math.min(CLOSE.length - 1, kept.length); end < 0 && !last && n > 0 && hold === 0; n--) {
        hold = CLOSE.startsWith(kept.slice(-n)) ? n : 0;
      }
      const thought = end < 0 ? kept.slice(0, kept.length - hold) : kept.slice(0, end);
      if (thought !== "") out.push({ thinking: thought });
      kept = end < 0 ? kept.slice(kept.length - hold) : kept.slice(end + CLOSE.length).replace(/^\s+/, "");
      state = end < 0 ? state : "said";
    }
    if (state === "said" && kept !== "") {
      out.push({ text: kept });
      kept = "";
    }
    return out;
  };
}

// Why the server would not answer, in words that say what to look at. Never the key.
async function refusal(response: Response): Promise<string> {
  const written = (await response.text().catch(() => "")).replace(/\s+/g, " ").trim();
  const error = (parsed(written) as { error?: { message?: unknown } | string }).error;
  const told = typeof error === "string" ? error : error?.message;
  const said = typeof told === "string" ? told : written;
  const noTools = "the model, or the way the server runs it, does not take them: Iris needs one that does";
  const hints: Record<number, string> = {
    401: "Give it the key the server asks for: LOCAL_KEY.",
    403: "Give it the key the server asks for: LOCAL_KEY.",
    404: "Check that LOCAL_URL ends at /v1 and that LOCAL_MODEL is a model the server has.",
    400: `If it speaks of tools, ${noTools}.`,
  };
  const words = said.split(KEY === "" ? "\n" : KEY).join("…").slice(0, 400) || "nothing more";
  return `The model server answered ${response.status}: ${words}. ${hints[response.status] ?? ""}`;
}

// The request as Iris writes it. Anything else is a mistake to be told, not guessed around.
function askedOf(written: string): Asked {
  const asked = parsed(written) as Partial<Asked>;
  if (typeof asked.system !== "string" || !Array.isArray(asked.turns) || !Array.isArray(asked.tools)) {
    throw new Plain("The request is not JSON with a system text, turns and tools.");
  }
  return asked as Asked;
}

// What was written, as JSON. Something that is not is an empty object: nothing in it is found.
function parsed(written: string): Chunk {
  try {
    const value: unknown = JSON.parse(written);
    return typeof value === "object" && value !== null ? (value as Chunk) : {};
  } catch {
    return {};
  }
}

function emit(line: unknown): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

function finish(): void {
  process.stdout.write("", () => process.exit(0));
}

function fail(error: unknown): void {
  const said = error instanceof Error ? error.message : String(error);
  const why = error instanceof Plain ? said : `The local model extension failed: ${said}`;
  const code = error instanceof Plain ? error.code : 1;
  process.stderr.write(`${why.replace(/\s+/g, " ").trim()}\n`, () => process.exit(code));
}
