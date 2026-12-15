/**
 * What a model is to Iris is a contract, `Model` in `types.ts`: a request in, a reply out, and
 * nothing known of agents, runs or the log. No model of a service is here: each is a program in
 * `models/`, beside the code. This file holds the one model that is no service, for the checks.
 */
import type { Model, ModelReply, ModelRequest, ModelStop, ToolCall } from "../types.ts";

/**
 * One scripted reply. What is left out is filled in: no text, no calls, a stop that fits. `read`
 * is how many tokens the request is said to have held, for what depends on a conversation's length.
 */
export type Scripted = { text?: string; calls?: ToolCall[]; stop?: ModelStop; note?: string; read?: number };

/**
 * A model that answers from a script, in order, and keeps the requests it was given. It lets
 * examples run without a network, a key or a bill.
 */
export function scripted(script: readonly Scripted[]): Model & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    name: "scripted",
    requests,
    async reply(request: ModelRequest): Promise<ModelReply> {
      const next = script[requests.length];
      // Kept as given: a caller may go on appending to the array it passed.
      requests.push({ ...request, turns: structuredClone(request.turns) });
      if (next === undefined) {
        throw new Error(`the script has ${script.length} replies and a further one was asked for`);
      }
      const calls = next.calls ?? [];
      const text = next.text ?? "";
      if (text !== "") {
        // Written in two pieces, the way a real model streams, for whoever is watching.
        const half = Math.ceil(text.length / 2);
        request.onText?.(text.slice(0, half));
        request.onText?.(text.slice(half));
      }
      return {
        text,
        calls,
        stop: next.stop ?? (calls.length > 0 ? "tools" : "done"),
        native: { provider: "scripted", data: null },
        model: "scripted",
        usage: { input: next.read ?? 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        ...(next.note === undefined ? {} : { note: next.note }),
      };
    },
  };
}
