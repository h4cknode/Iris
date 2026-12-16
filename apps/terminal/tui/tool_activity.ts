/** Reconstruct calls from one conversation. A granted call executes in the answering run. */
import { stripVTControlCharacters } from "node:util";
import type { Event, Message, ModelReply, Question, ToolCall, ToolResult } from "../../../src/runtime/types.ts";

export function terminalText(text: string): string {
  return stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
}

export type CallView = {
  key: string; call: ToolCall; runId: string | null; at: string; state: string; output?: string;
  /** When its result was recorded, for how long it took. */
  doneAt?: string;
};

export function callsOf(events: readonly Event[], activeRun?: string): CallView[] {
  const rows: CallView[] = [];
  const byRun = new Map<string, CallView>();
  const questions = new Map<string, CallView[]>();
  const grants = new Map<string, CallView>();
  const keyOf = (e: Event, id: string) => e.runId + "/" + id;

  for (const e of events) {
    if (e.kind === "step" && e.type === "model") {
      const reply = e.payload as ModelReply;
      for (const [i, call] of (reply.calls ?? []).entries()) {
        const state = reply.stop === "tools" && e.runId === activeRun ? "requested" : "unfinished";
        const row = { key: e.id + "/" + i, call, runId: e.runId, at: e.at, state };
        rows.push(row);
        byRun.set(keyOf(e, call.id), row);
      }
    } else if (e.kind === "out" && e.type === "question") {
      const waiting = (e.payload as Question).calls?.flatMap(call => byRun.get(keyOf(e, call.id)) ?? []);
      if (waiting?.length) {
        for (const row of waiting) row.state = "awaiting approval";
        questions.set(e.id, waiting);
      }
    } else if (e.kind === "in" && (e.type === "message" || e.type === "answer")) {
      for (const [id, rows] of questions) {
        if (e.replyTo && e.replyTo !== id) continue;
        const yes = e.replyTo === id && (e.payload as Message)?.approves;
        for (const row of rows) row.state = yes ? "approved" : "not approved";
        // A yes in words is read later, by the run: its `approved` step finds the rows here.
        for (const row of rows) grants.set(row.call.id, row);
        questions.delete(id);
      }
    } else if (e.kind === "step" && e.type === "approved") {
      for (const call of (e.payload as Question).calls ?? []) {
        const row = grants.get(call.id);
        grants.delete(call.id);
        if (row) {
          byRun.set(keyOf(e, call.id), row);
          row.state = e.runId === activeRun ? "in progress" : "unfinished";
        }
      }
    } else if (e.kind === "step" && e.type === "tool_result") {
      const result = e.payload as ToolResult;
      const row = byRun.get(keyOf(e, result.callId));
      if (row) {
        row.state = result.isError ? "failed" : "done";
        row.output = result.output;
        row.doneAt = e.at;
      }
    }
  }
  return rows.reverse();
}

/** How long a call took, from when it was asked to when its result was recorded: 80ms, 1.2s, 3m. */
export function tookOf(from: string, to?: string): string {
  const ms = to === undefined ? Number.NaN : Date.parse(to) - Date.parse(from);
  // A call without a result, or with dates that cannot be read, says nothing.
  if (!(ms >= 0)) {
    return "";
  }
  if (ms < 1000) {
    return `${ms}ms`;
  }
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 60_000)}m`;
}

/** What came back from a call, in one line: the first line of its result that says something. */
export function gistOf(output?: string): string {
  const lines = terminalText(output ?? "").split("\n").map((line) => line.trim());
  return lines.find((line) => line !== "") ?? "";
}
