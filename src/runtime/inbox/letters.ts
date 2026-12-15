/**
 * The assignment step is the durable return address. A job joins the one conversation its worker
 * has with their person; one that cannot (a review, a worker nobody wrote to) has a session named
 * by its id.
 */
import type { Agent, AgentLetter, Assignment, Event, Inbox, Log, ModelReply, Run } from "../types.ts";
import type { ToolResult } from "../types.ts";
import { flowActive } from "./mail.ts";
import { reviewAvailable } from "./reviews.ts";

type Add = Inbox["add"];

/** Look up the actual initial delivery. User and extension session names are otherwise unrestricted. */
export function privateSession(log: Log, run: Pick<Run, "agentId" | "sessionId">): boolean {
  if (!run.sessionId.startsWith("job:")) return false;
  const first = log.event("in:" + run.sessionId);
  return first?.agentId === run.agentId && first.type === "agent" && first.sessionId === run.sessionId;
}

/** Where a job reached its worker: the session, and the place in the log it starts from. */
export function deliveredIn(log: Log, task: Event): { sessionId: string; seq: number } {
  const first = log.event("in:" + task.id);
  return { sessionId: first?.sessionId ?? task.id, seq: first?.seq ?? task.seq };
}

/** The assignment this worker owns, even after a restart or conversation summary. */
export function assigned(log: Log, run: Run): Event | null {
  const event = log.event(run.sessionId);
  if (event?.type === "assignment") return (event.payload as Assignment).to === run.agentId ? event : null;
  return taken(log, run, 0);
}

// In the worker's own conversation the job is the one this run took up: a letter of it woke the
// run, or the person answers what an earlier run of the job asked them.
function taken(log: Log, run: Run, depth: number): Event | null {
  const woke = log.events({ agentId: run.agentId, runId: run.id, kind: "in" });
  for (const event of woke) {
    const letter = event.type === "agent" ? event.payload as AgentLetter : undefined;
    const task = letter?.job ? log.event(letter.task) : null;
    const mine = task?.type === "assignment" && (task.payload as Assignment).to === run.agentId;
    if (task && mine && log.event("final:" + task.id) === null) return task;
  }
  if (depth >= 8 || !woke.some((event) => event.type === "message" || event.type === "answer")) return null;
  const here = { agentId: run.agentId, sessionId: run.sessionId, kind: "out", type: "question" } as const;
  const asked = log.events(here).findLast((each) => each.runId !== run.id && each.seq < woke[0]!.seq);
  const before = asked?.runId ? log.run(asked.runId) : null;
  return before ? taken(log, before, depth + 1) : null;
}

/** Send one internal letter. A retry of the same operation records the original letter once. */
export function deliver(
  add: Add, from: Agent, destination: { agentId: string; sessionId: string }, id: string,
  task: string, mode: AgentLetter["mode"], text: string, via?: string, monitorId?: string,
  did?: string, job?: true,
): void {
  const payload: AgentLetter = { task, from: from.name, fromId: from.id, mode, text, via, did, job };
  add({ ...destination, id, type: "agent", payload, monitorId });
}

/**
 * The tools a worker used in a job, counted from its log: "3 tool calls (read 2, shell 1), 1 failed".
 * A report says what was found. This says what was opened to find it, and the worker cannot write it.
 */
export function footprint(log: Log, worker: Agent, task: Event): string {
  // Counted from where the job arrived: its worker's conversation holds other work before it.
  const place = deliveredIn(log, task);
  const here = { agentId: worker.id, sessionId: place.sessionId, kind: "step" } as const;
  const since = (events: Event[]): Event[] => events.filter((event) => event.seq > place.seq);
  const replies = since(log.events({ ...here, type: "model" }));
  const names = replies.flatMap((reply) => (reply.payload as ModelReply).calls.map((call) => call.name));
  if (names.length === 0) return "no tool call";
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const each = [...counts].map(([name, times]) => `${name} ${times}`).join(", ");
  const results = since(log.events({ ...here, type: "tool_result" }));
  const failed = results.filter((result) => (result.payload as ToolResult).isError).length;
  const calls = `${names.length} tool call${names.length === 1 ? "" : "s"} (${each})`;
  return failed === 0 ? calls : `${calls}, ${failed} failed`;
}

/** Return a result exactly once to the living assignment, together with its evidence in the worker's log. */
export function report(log: Log, add: Add, task: Event, mode: "result" | "blocked", text: string): void {
  const work = task.payload as Assignment;
  const worker = log.agent(work.to);
  if (worker === null || task.sessionId === null || log.event("final:" + task.id) !== null) return;
  const destination = { agentId: task.agentId, sessionId: task.sessionId };
  log.retireCheck(task.id);
  const did = footprint(log, worker, task);
  const id = "final:" + task.id;
  deliver(add, worker, destination, id, task.id, mode, text, work.via, task.monitorId, did);
  const payload = { task: task.id, mode, text };
  const sessionId = deliveredIn(log, task).sessionId;
  log.append({ agentId: worker.id, sessionId, kind: "step", type: "reported", payload });
}

/** Closing a turn can deliver a result, leave a question open, or report a terminal failure. */
export function finishWork(log: Log, add: Add, run: Run, stopped?: string): void {
  const task = assigned(log, run);
  if (task === null || log.event("final:" + task.id) !== null) return;
  if (stopped !== undefined) {
    report(log, add, task, "blocked", stopped);
    return;
  }
  const here = { agentId: run.agentId, sessionId: run.sessionId };
  const block = log.events({ ...here, kind: "step", type: "agent_blocked", runId: run.id, last: 1 })[0];
  if (block) {
    report(log, add, task, "blocked", (block.payload as { text: string }).text);
    return;
  }
  const { review, flow } = task.payload as Assignment;
  if (flow && !flowActive(log, flow)) {
    report(log, add, task, "blocked", "The person changed or revoked this message flow.");
    return;
  }
  const source = review && log.events({ ...here, kind: "step", type: "review_read", limit: 1 })[0];
  if (review && (!source || !reviewAvailable(review))) {
    report(log, add, task, "blocked", "The reviewer did not obtain a successful reading of the repository source.");
    return;
  }
  const place = deliveredIn(log, task);
  const shared = place.sessionId !== task.id;
  // In its own conversation the worker can ask its person: their answer goes on with the job.
  if (shared && log.events({ ...here, kind: "out", type: "question", runId: run.id }).length > 0) return;
  const sent = log.assignments(run.agentId, "sent", run.sessionId);
  if (sent.some((job) => !shared || job.seq > place.seq)) return;
  // Use the session's last recorded reply. A crash may have saved it just before closing the run.
  const said = log.events({ ...here, kind: "step", type: "model", last: 1 })[0];
  const last = said && said.seq > place.seq ? said : undefined;
  const waiting = log.events({ ...here, kind: "step", type: "agent_wait", last: 1 })[0];
  if (waiting && waiting.seq > place.seq && (waiting.payload as { task?: string }).task === task.id) {
    const heard = log.events({ ...here, kind: "in", type: "agent" }).findLast(e =>
      e.attempts > 0 && (e.payload as AgentLetter).fromId === task.agentId &&
      (e.payload as AgentLetter).task === task.id);
    if (waiting.seq > (heard?.seq ?? 0)) return;
  }
  const reply = last?.payload as ModelReply | undefined;
  if (reply?.stop === "done" && reply.text.trim()) {
    report(log, add, task, "result", reply.text.trim());
  } else {
    report(log, add, task, "blocked", reply?.note || "The specialist finished without a complete result.");
  }
}
