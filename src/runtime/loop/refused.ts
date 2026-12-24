/**
 * A picture the model's service would not take. It is in the conversation, so every later request would
 * hold it and be refused too: the agent would never say another word, whatever its person wrote. It is
 * left out instead, the agent is told why, and the run goes on.
 */
import type { Emitted, Refused, Turn } from "../types.ts";

/**
 * Record which pictures of these turns are left out from now on, after a request that failed with
 * `error`. False when it is no refusal of a picture, or the request showed none.
 */
export function leftOut(error: unknown, turns: readonly Turn[], emit: (event: Emitted) => void): boolean {
  if ((error as Partial<Refused> | null)?.refused !== "pictures") return false;
  // The ones it has not answered about yet come first: the others it took before.
  const answered = turns.findLastIndex(({ role }) => role === "assistant");
  const calls = shownIn(turns.slice(answered + 1));
  const refused = calls.length > 0 ? calls : shownIn(turns);
  if (refused.length === 0) return false;
  const reason = error instanceof Error ? error.message : String(error);
  emit({ kind: "step", type: "pictures_refused", payload: { error: reason, calls: refused } });
  return true;
}

// The calls whose results show pictures.
function shownIn(turns: readonly Turn[]): string[] {
  const results = turns.flatMap((turn) => (turn.role === "tool" ? turn.results : []));
  return results.filter(({ pictures }) => pictures?.length).map(({ callId }) => callId);
}
