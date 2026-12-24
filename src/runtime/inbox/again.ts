/**
 * When the work of a run that failed is tried again. A trouble that passes by itself, a service that
 * is down or at its limit, is no fault of the work: it spends none of its three tries, and the agent
 * is tried again after as long as the trouble has lasted. So a short one costs a minute, and a long
 * one is not asked after every minute. A service that says how long to leave it alone is obeyed.
 */
import type { Event, Failed, Log, Run, Trouble } from "../types.ts";

const SHORTEST_MS = 60_000;
const LONGEST_MS = 15 * 60_000;
// Work that has met nothing else for longer than this fails like any other, and lets go of what
// waits behind it: what looks like a service that is down may be a request it cannot take.
const PATIENCE_MS = 24 * 60 * 60_000;

/** What the log is to hold of a run that failed at `now` over `work`. */
export function failedOf(log: Log, run: Run, work: Event | undefined, trouble: Trouble, now: number): Failed {
  const { error, later, yours } = trouble;
  if (later === undefined) {
    return { error };
  }
  const { agentId, sessionId } = run;
  const before = log.runs(agentId, 2).find((each) => each.id !== run.id);
  const query = { agentId, runId: before?.id ?? "", kind: "step", type: "failed", last: 1 } as const;
  const step = before?.outcome === "error" ? log.events(query)[0] : undefined;
  const last = step?.payload as Failed | undefined;
  // Work taken up for the first time has a trouble of its own, however long the service is down. So has work
  // that waited for the person until now: the days they were away are not held against it.
  const own = work?.attempts === 1 || last?.yours !== yours;
  const began = last?.since === undefined || own ? now : Date.parse(last.since);
  const lasted = now - began;
  // What only the person can put right waits for them: they may be away for days.
  if (later === 0 && !yours && lasted > PATIENCE_MS) {
    return { error, since: iso(began) };
  }
  const rest = Math.min(Math.max(lasted, SHORTEST_MS), LONGEST_MS);
  const again = now + Math.max(rest, later * 1000);
  // The time a service asked for is no part of its trouble, which counts from the end of it.
  const failed: Failed = {
    error, again: iso(again), since: iso(later > 0 ? again : began), ...(yours && { yours }),
  };
  // Told already, when the notice is still the last thing said here and nobody asked again.
  if (last?.again === undefined || before?.sessionId !== sessionId || before.againAsked) {
    return failed;
  }
  const wrote = log.events({ agentId, sessionId, kind: "in", type: "message", afterSeq: step?.seq, last: 1 });
  return wrote.length > 0 ? failed : { ...failed, told: true };
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}
