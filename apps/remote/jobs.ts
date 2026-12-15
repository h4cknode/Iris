/**
 * The work agents hand to one another, for a device: who is at work now, whose job an agent holds, and
 * all that was written about one job. Read from the log: a job is known by the letters that name it.
 */
import type { Iris } from "../../src/runtime/iris.ts";
import type { AgentLetter } from "../../src/runtime/types.ts";
import type { Thread } from "./protocol.ts";

// How far back the letters of a job are looked for, in each agent's log.
const BACK = 400;

/** The agents with a run at work now. */
export function busyOf(iris: Iris): Set<string> {
  const busy = new Set<string>();
  for (const agent of iris.agents()) {
    const run = iris.runs(agent.id, 1).at(-1);
    if (run && run.endedAt === null && Date.parse(run.leaseUntil) > Date.now()) busy.add(agent.id);
  }
  return busy;
}

/** Who gave the job this agent still holds, or null when it holds none. */
export function holds(iris: Iris, agentId: string): string | null {
  const scope = { agentId, last: 40 } as const;
  const given = iris.events({ ...scope, kind: "in", type: "agent" })
    .map((event) => event.payload as AgentLetter)
    .filter((letter) => letter.job === true && letter.mode === "request");
  if (given.length === 0) return null;
  const closed = new Set(iris.events({ ...scope, kind: "step", type: "reported" })
    .map((event) => (event.payload as { task: string }).task));
  return given.findLast((letter) => !closed.has(letter.task))?.from ?? null;
}

/** All that was written about one job, between the agent that gave it and the one that took it. */
export function threadOf(iris: Iris, task: string): Thread {
  const found = iris.agents().flatMap((agent) =>
    iris.events({ agentId: agent.id, kind: "in", type: "agent", last: BACK })
      .filter((event) => (event.payload as AgentLetter).task === task)
      .map((event) => ({ event, letter: event.payload as AgentLetter, to: agent })));
  // A check is the giver's own timer on the job's silence: nobody wrote it.
  const written = found
    .flatMap((each) => each.letter.mode === "check" ? [] : [{ ...each, mode: each.letter.mode }])
    .sort((one, other) => one.event.seq - other.event.seq);
  const asked = written.find(({ letter }) => letter.mode === "request");
  if (!asked) throw new Error("This job is not in the log any more.");
  const end = written.findLast(({ letter }) => letter.mode === "result" || letter.mode === "blocked");
  const working = busyOf(iris).has(asked.to.id) ? "working" : "queued";
  return {
    task, from: asked.letter.from, to: asked.to.name,
    state: !end ? working : end.letter.mode === "result" ? "done" : "blocked",
    letters: written.map(({ event, letter, mode }) => ({
      id: event.id, at: event.at, from: letter.from, mode, text: letter.text, did: letter.did,
    })),
  };
}
