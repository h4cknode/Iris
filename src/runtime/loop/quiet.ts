/**
 * When an agent left alone sums up its conversation. A service keeps what it has just read at hand
 * for a while, and its provider says until when (`keptUntil`). Until then a summary costs little.
 * After it the next wake pays for the whole conversation again. So when its person has gone quiet,
 * an agent puts a long conversation in a few words just before that moment, and wakes to little.
 * While they write nothing is taken from it, and nothing is guessed of a service that does not say.
 */
import type { Agent, Log, ModelReply } from "../types.ts";

// How long before that moment the summary is asked for: in time to be answered from what is at hand,
// and no sooner, since whoever comes back first finds the conversation whole. Past the moment it
// would cost what it saves, and whoever has just opened the computer again may be about to write.
const BEFORE = 60_000;

// How long after its last run the person is taken to have gone quiet, at least. An answer that took
// long to write leaves little of the time a service gives, and they may still be reading it.
const QUIET = 2 * 60_000;

// What makes it long: this share of the length at which it is summed up anyway, added since it
// began or since its last summary, and never fewer tokens than these. Less is not worth a request.
const SHARE = 1 / 3;
const LEAST = 20_000;

/**
 * The conversation this agent is to sum up now that it was left alone, or null. It is the one it
 * last worked in, when its person opened it and nothing is asked of them there: a call that waits
 * for their yes must find its place. `limit` says at what length the agent sums up anyway, and is
 * asked for only when the moment has come.
 */
export function leftLong(log: Log, agent: Agent, limit: () => number, now: Date): string | null {
  const [run] = log.runs(agent.id, 1);
  if (run === undefined || agent.isolation || !["message", "silent"].includes(run.outcome ?? "")) {
    return null;
  }
  if (!(now.getTime() - Date.parse(run.endedAt ?? "") >= QUIET)) return null;
  const here = { agentId: agent.id, sessionId: run.sessionId } as const;
  // A run with no reply in it was this summary already, and is not made again.
  const [newest] = log.events({ ...here, runId: run.id, kind: "step", type: "model", last: 1 });
  const reply = newest?.payload as ModelReply | undefined;
  const left = Date.parse(reply?.keptUntil ?? "") - now.getTime();
  if (reply === undefined || !(left > 0 && left <= BEFORE)) return null;
  const [opened] = log.events({ ...here, kind: "in", limit: 1 });
  if (opened?.type !== "message") return null;
  const asks = { ...here, kind: "out", type: "question", limit: 1 } as const;
  const open = (["pending", "claimed"] as const).some((state) => log.events({ ...asks, state }).length > 0);
  if (open) return null;
  const [summed] = log.events({ ...here, kind: "step", type: "summary", last: 1 });
  const [first] = log.events({ ...here, kind: "step", type: "model", afterSeq: summed?.seq, limit: 1 });
  if (first === undefined) return null;
  const added = readBy(reply) + reply.usage.output - readBy(first.payload as ModelReply);
  return added >= Math.max(LEAST, limit() * SHARE) ? run.sessionId : null;
}

// How much the model read to write this reply, in tokens.
function readBy({ usage }: ModelReply): number {
  return usage.input + usage.cacheRead + usage.cacheWrite;
}
