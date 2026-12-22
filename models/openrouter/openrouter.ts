import type { ModelReply, ModelRequest, ToolCall } from "../../src/runtime/types.ts";
import { refresh, selected } from "./catalog.ts";
import { BROKE_OFF, type ErrorBody, Passing, providerError, request } from "./http.ts";

type Asked = Pick<ModelRequest, "system" | "tools" | "turns"> & { model: string };
type Call = { id: string; function: { name: string; arguments: string } };
type Message = { content?: string | null; reasoning_details?: unknown[]; tool_calls?: Call[]; refusal?: string };
type Answer = {
  model?: string; error?: ErrorBody;
  choices?: { message?: Message; finish_reason?: string }[];
  usage?: {
    prompt_tokens?: number; completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  };
};

// Chat Completions accepts a smaller alphabet than Iris does for tool names.
function wire(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function messagesOf(asked: Asked, tools: boolean): Record<string, unknown>[] {
  const system = tools ? asked.system : asked.system + "\nThis model can answer in text only. No tools are available.";
  const messages: Record<string, unknown>[] = [{ role: "system", content: system }];
  for (const turn of asked.turns) {
    if (turn.role === "user") {
      messages.push({ role: "user", content: turn.text });
    } else if (turn.role === "tool") {
      for (const result of turn.results) {
        const text = result.isError ? "Error: " + result.output : result.output;
        messages.push(tools ? { role: "tool", tool_call_id: result.callId, content: text }
          : { role: "user", content: `Prior tool result (${result.callId}): ${text}` });
      }
    } else {
      const native = turn.native?.provider === "openrouter"
        ? turn.native.data as { model?: string; reasoning_details?: unknown[] } | null : null;
      const calls = turn.calls.map(c => ({ id: c.id, type: "function", function: {
        name: wire(c.name), arguments: typeof c.input === "string" ? c.input : JSON.stringify(c.input)
      } }));
      const history = !tools && calls.length ? "\nPrior tool calls: " + JSON.stringify(calls) : "";
      messages.push({ role: "assistant", content: (turn.text + history) || null,
        tool_calls: tools && calls.length ? calls : undefined,
        reasoning_details: native?.model === asked.model ? native.reasoning_details : undefined });
    }
  }
  return messages;
}

function callOf(call: Call, names: Map<string, string>): ToolCall {
  if (!call.id || !call.function?.name) throw new Error("OpenRouter returned an incomplete tool call.");
  let input: unknown = call.function.arguments;
  try { input = JSON.parse(call.function.arguments); } catch { /* Iris reports malformed tool input. */ }
  return { id: call.id, name: names.get(call.function.name) ?? call.function.name, input };
}

async function reply(asked: Asked): Promise<ModelReply> {
  const model = selected(asked.model);
  const tools = model.tools ? asked.tools.map(tool => ({ type: "function", function: {
    name: wire(tool.name), description: tool.description, parameters: tool.input,
  } })) : [];
  const names = new Map(asked.tools.map(tool => [wire(tool.name), tool.name]));
  const response = await request("/chat/completions", {
    model: model.name, messages: messagesOf(asked, model.tools),
    tools: tools.length ? tools : undefined,
    provider: {
      require_parameters: tools.length > 0,
      max_price: model.free ? { prompt: 0, completion: 0, request: 0 } : undefined,
    },
  });
  const result = await response.json().catch((error: Error) => {
    throw new Passing(`OpenRouter's answer broke off: ${error.message}`, BROKE_OFF);
  }) as Answer;
  const choice = result.choices?.[0];
  const message = choice?.message;
  if (result.error) throw providerError(result.error.code ?? response.status, result.error, asked.model);
  if (!message || !choice?.finish_reason || choice.finish_reason === "error") {
    const why = `OpenRouter returned no completed answer (${choice?.finish_reason ?? "empty"}).`;
    throw new Passing(why, BROKE_OFF);
  }
  const text = message.content ?? message.refusal ?? "";
  let calls: ToolCall[] = [];
  let stop: ModelReply["stop"];
  if (choice.finish_reason === "length") {
    stop = "cut";
  } else if (choice.finish_reason === "content_filter" || message.refusal) {
    stop = "refused";
  } else {
    calls = (message.tool_calls ?? []).map(call => callOf(call, names));
    stop = calls.length ? "tools" : "done";
    if (!tools.length && calls.length) throw new Error("OpenRouter requested a tool when none was offered.");
    if (!calls.length && !text.trim()) throw new Error("OpenRouter returned no text or tool calls.");
  }
  const usage = result.usage;
  const cacheRead = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const cacheWrite = usage?.prompt_tokens_details?.cache_write_tokens ?? 0;
  return { text, calls, stop, note: message.refusal || undefined, model: result.model ?? model.name,
    native: { provider: "openrouter", data: { model: model.name, reasoning_details: message.reasoning_details } },
    usage: { input: Math.max(0, (usage?.prompt_tokens ?? 0) - cacheRead - cacheWrite),
      output: usage?.completion_tokens ?? 0, cacheRead, cacheWrite } };
}

try {
  if (process.argv[2] === "catalog") await refresh();
  else if (process.argv[2] === "model") {
    const answer = await reply(JSON.parse(await Bun.stdin.text()) as Asked);
    if (answer.text) console.log(JSON.stringify({ text: answer.text }));
    console.log(JSON.stringify({ reply: answer }));
  } else throw new Error("Expected catalog or model.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "OpenRouter request failed.");
  const passing = error instanceof Passing ? error : null;
  if (passing !== null && passing.wait > 0) console.log(JSON.stringify({ wait: passing.wait }));
  process.exitCode = passing?.exit ?? 1;
}
