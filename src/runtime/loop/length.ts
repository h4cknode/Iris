/**
 * How long a conversation is, and how long it may grow before it is summed up. Pure: the loop
 * decides with these when to ask the model for a summary, and the interfaces what a person may set.
 */
import type { Agent, Event, Model, ModelReply, Turn } from "../types.ts";

/**
 * How long a conversation may grow, in tokens, before it is summed up: the least and the most a
 * person may set, and the usual, which the log gives a new agent. The usual is a little under
 * 100,000: some services charge several times as much for a request past that, and the one that
 * asks for the summary holds the whole conversation once more.
 */
export const CONTEXT = { least: 20_000, usual: 90_000, most: 1_000_000 } as const;

// A conversation is summed up before it fills this share of what the model can read at once: its
// reply, what the tools give back and the request that asks for the summary still have to fit.
const SHARE_OF_WINDOW = 0.8;
// They take about as much with any model: a small one leaves them this many tokens, or half of all.
const LEFT = 8_000;

/** The bounds of an agent's context with this model: never more than the model can take in. */
export function contextFor(model: Pick<Model, "window">): { least: number; most: number } {
  const window = model.window ?? Number.POSITIVE_INFINITY;
  const room = Math.max(window / 2, Math.min(window * SHARE_OF_WINDOW, window - LEFT));
  const most = Math.min(CONTEXT.most, Math.floor(room));
  return { least: Math.min(CONTEXT.least, most), most };
}

/** The length past which this agent's conversation is summed up: its own, within what its model takes. */
export function limitOf(agent: Pick<Agent, "context">, model: Pick<Model, "window">): number {
  return Math.min(agent.context, contextFor(model).most);
}

/**
 * How long the conversation is now, in tokens: what the model has just read, and what it wrote,
 * which it reads next time. A provider that does not say is taken at four characters a token.
 */
export function sizeOf(reply: ModelReply, turns: readonly Turn[]): number {
  const { input, output, cacheRead, cacheWrite } = reply.usage;
  const said = input + output + cacheRead + cacheWrite;
  return said > 0 ? said : Math.ceil((JSON.stringify(turns).length + reply.text.length) / 4);
}

// A conversation is summed up again only once this share of its limit has been added to it since
// the last time. What a summary cannot make shorter, the agent's memory and tools and the summary
// itself, is then not summed up over and over.
const WORTH_IT = 0.25;

/**
 * True when a conversation of `tokens` is due to be summed up: it has passed `limit`, and enough
 * was added since its last summary for a new one to be worth its cost. Fetch the conversation
 * only at the threshold: history also checks the log for new events.
 */
export function due(tokens: number, limit: number, history: () => readonly Event[]): boolean {
  if (tokens < limit) return false;
  const events = history();
  const summed = events.findLastIndex((event) => event.kind === "step" && event.type === "summary");
  const after = summed < 0 ? [] : events.slice(summed + 1);
  // What the first request after that summary held: the least this conversation can be.
  const first = after.find((event) => event.kind === "step" && event.type === "model");
  const read = (first?.payload as ModelReply | undefined)?.usage;
  const least = read === undefined ? 0 : read.input + read.cacheRead + read.cacheWrite;
  return tokens - least >= limit * WORTH_IT;
}

/**
 * The position after which the log still has to be read once this conversation is summed up.
 * Everything up to the last event is in the summary, but for a line that arrived meanwhile and
 * that no run has taken up yet: the reading starts before the oldest of those.
 */
export function readFrom(events: readonly Event[]): number {
  const waits = events.find((event) => event.kind === "in" && event.attempts === 0);
  return (waits?.seq ?? (events.at(-1)?.seq ?? 0) + 1) - 1;
}
