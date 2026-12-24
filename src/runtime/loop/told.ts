/**
 * What an agent is told at the start of a run that can change from one run to the next: its scoped
 * instructions, its memory, and where it stands with its person. Each is told when it has changed since this
 * conversation was last told, and not again. The loop records what is handed back here as a step,
 * so the log holds what the agent knew, and when, and what an earlier request showed the model
 * never reads differently later.
 */
import type { Event, Memory, Message, Outbox, Remembered, Rules, RunInput, Where } from "../types.ts";

/** The one way to reach the person that is always there. Any other is a channel, by its name. */
export const TERMINAL = "terminal";

/** Replace the previous instruction snapshot, including house rules recorded by an older version. */
export function instructionsChanged(input: RunInput, text: string): boolean {
  const last = lastTold(input, "instructions");
  if (last) return (last.payload as Rules).text !== text;
  if (text || lastTold(input, "rules")) return true;
  const memory = lastTold(input, "memory")?.payload as Remembered | undefined;
  return memory?.kept.startsWith("The person's instructions. They wrote these;") ?? false;
}

/** What to show the agent of its memory now, or null when this conversation has it already. */
export function recollect(memory: Pick<Memory, "recall" | "said">, input: RunInput): Remembered | null {
  const kept = memory.recall(input.agent);
  if (input.newSession) {
    // Only a new conversation needs telling what was said before: an old one holds it already.
    const said = memory.said(input.agent);
    return said.length === 0 ? { kept } : { kept, said };
  }
  const last = lastTold(input, "memory");
  return last !== undefined && (last.payload as Remembered).kept === kept ? null : { kept };
}

/**
 * Where the agent stands with its person now, or null when there is nothing to tell: the
 * conversation was last told the same, or the terminal is the one way there is and the person is
 * writing at it. `woke` is the way the message that woke the run came through, null when nobody wrote.
 */
export function standing(
  parts: {
    outbox?: Pick<Outbox, "held" | "remote" | "unasked">; channels?: readonly string[]; rings?: boolean;
  },
  input: RunInput,
  woke: string | null,
  origin?: string,
): Where | null {
  const channels = parts.channels ?? [];
  // How much it wrote by itself is told when nobody wrote: that is when it speaks unasked.
  const unasked = woke === null ? parts.outbox?.unasked(input.agent.id) : undefined;
  const last = lastTold(input, "where");
  const wrote = input.events.findLast((event) => event.type === "message");
  const remote = wrote === undefined
    ? parts.outbox?.remote(input.agent.id, input.run.sessionId) === true
    : (wrote.payload as Message | null)?.remote === true;
  // Back at the computer after the app is told too: what was said of the app holds no more.
  const before = last?.payload as Where | undefined;
  const left = before?.remote === true || before?.phone === true;
  if (channels.length === 0 && unasked === undefined && !remote && !left) {
    return null;
  }
  const held = parts.outbox?.held(input.agent.id, input.run.sessionId) ?? null;
  const where: Where = { ways: [TERMINAL, ...channels], woke, held, to: woke ?? origin ?? TERMINAL };
  if (remote) {
    where.remote = true;
  }
  if (parts.rings === true && channels.length > 0) {
    where.rings = true;
  }
  if (unasked !== undefined) {
    where.unasked = unasked;
  }
  return last !== undefined && JSON.stringify(last.payload) === JSON.stringify(where) ? null : where;
}

// The last step of this type that the model still sees: what came before the last summary it no
// longer does, so only what was told since counts.
function lastTold(input: RunInput, type: string): Event | undefined {
  const events = input.history();
  const isStep = (event: Event, of: string): boolean => event.kind === "step" && event.type === of;
  const since = events.slice(events.findLastIndex((event) => isStep(event, "summary")) + 1);
  return since.findLast((event) => isStep(event, type));
}
