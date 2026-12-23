/**
 * The run an agent's row speaks of. One that nothing woke only put a long conversation in a few
 * words, once its person had gone quiet: they look for what the agent did before it.
 */
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Run } from "../../../src/runtime/types.ts";

/** An agent's newest run, or the one before it when nothing woke the newest and it is over. */
export function lastWoken(iris: Pick<Iris, "runs" | "events">, agentId: string): Run | undefined {
  const [last] = iris.runs(agentId, 1);
  if (last === undefined || (last.outcome !== "silent" && last.outcome !== "interrupted")) return last;
  const { id: runId, sessionId } = last;
  const [woke] = iris.events({ agentId, sessionId, runId, kind: "step", type: "woke", last: 1 });
  const nothing = (woke?.payload as { events: string[] } | undefined)?.events.length === 0;
  return nothing ? iris.runs(agentId, 2)[0] : last;
}
