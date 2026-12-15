/** Record the portal's exact review and the evidence of an interrupted submission. */
import type { Question, RunInput, ToolCall, ToolResult, Tools } from "../types.ts";

const UNCONFIRMED = "Submission unconfirmed. Check the portal for its receipt before submitting again.";

export function draftReview(input: RunInput, connector: string, calls: ToolCall[], via?: string, prepared = false): void {
  const id = crypto.randomUUID();
  const details = calls.map(call => call.name + " " + JSON.stringify(call.input, null, 2)).join("\n");
  const text = `Approve this action on ${connector}?\n${details}\n/approve ${id} or /deny ${id}`;
  input.emit({ id, kind: "out", type: "question", payload: { text, calls, explicit: true, prepared, via } });
}

/** A connector may return an immutable submit envelope together with its saved draft. */
export function preparedCall(draft: ToolCall, result: ToolResult, tools: Tools): ToolCall | undefined {
  if (result.isError || !tools.specs().some(s => s.name === draft.name && s.draftAction === "draft")) return;
  let review;
  try { review = JSON.parse(result.output)?.review; } catch { return; }
  const spec = tools.specs().find(s => s.name === review?.tool && s.draftAction === "submit");
  if (!spec || !review.input || typeof review.input !== "object") return;
  const args = review.input as Record<string, unknown>;
  if (!["recipient", "content", ...spec.input.required].every(k => typeof args[k] === "string" && args[k]) ||
      !Object.keys(args).every(k => Object.hasOwn(spec.input.properties, k))) return;
  return { id: crypto.randomUUID(), name: spec.name, input: args };
}

/** Identify a runtime-prepared call by the question its person explicitly approved. */
export function wasPrepared(input: RunInput, call: ToolCall): boolean {
  return input.events.some(e => e.replyTo && input.history().some(q =>
    q.id === e.replyTo && (q.payload as Question)?.prepared && (q.payload as Question).calls?.some(c => c.id === call.id)));
}

export function unconfirmed(input: RunInput, intentId: string, via?: string): void {
  input.emit({ id: "unconfirmed:" + intentId, kind: "out", type: "message", payload: { text: UNCONFIRMED, via } });
}

export function recoverSubmissions(input: RunInput, via?: string): void {
  const history = input.history();
  for (const event of history.filter(e => e.type === "submission_started")) {
    const { callId } = event.payload as { callId: string };
    const result = history.find(e => e.runId === event.runId && ["tool_result", "submission_result"].includes(e.type) &&
      (e.payload as ToolResult)?.callId === callId);
    if (result && !(result.payload as ToolResult).isError) continue;
    if (!history.some(e => e.id === "unconfirmed:" + event.id)) unconfirmed(input, event.id, via);
  }
}
