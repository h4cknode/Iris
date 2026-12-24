/**
 * A timer that speaks: words an agent leaves now for the person to read later. At its time the timer
 * tells them by itself, with no run and no model, so that they arrive also when the agent cannot work.
 *
 * The words are the agent's: a run recorded them, and only the moment was left to the clock. What is due
 * together for one conversation is one message.
 */
import type { Log, Message, Timer, TimerSaid } from "../types.ts";
import { againWords } from "./when.ts";

/** How long words left for later may be, in characters. The agent is told, so that it need not find out. */
export const MAX_SAY = 2_000;

// Later than this the person is told what moment the words were for: they may not hold any more.
const LATE_MS = 10 * 60_000;

/** Tell the person the words of these timers, each in its conversation. `channels` can reach them now. */
export function tell(log: Log, timers: readonly Timer[], channels: readonly string[], now: Date): void {
  const together = Map.groupBy(timers, (timer) => JSON.stringify(placeOf(log, timer, channels)));
  for (const [place, due] of together) {
    const { via, ...where } = JSON.parse(place) as ReturnType<typeof placeOf>;
    const payload: Message = {
      text: due.map((timer) => wordsAt(timer, now)).join("\n\n"),
      unasked: true, timers: due.map(turnOf), ...(via !== undefined && { via }),
    };
    const id = `said:${due[0]!.id}:${due[0]!.dueAt}`;
    log.append({ id, ...where, kind: "out", type: "message", payload });
  }
}

// The way the agent named, while it is still there. Without one, where the person last wrote in that
// conversation, as for anything else the agent says in it.
function placeOf(log: Log, timer: Timer, channels: readonly string[]) {
  const { agentId, says } = timer;
  const sessionId = timer.sessionId ?? log.common(agentId);
  const [last] = log.events({ agentId, sessionId, kind: "in", type: "message", last: 1 });
  const via = says?.via ?? (last?.payload as Message | null | undefined)?.via;
  return { agentId, sessionId, via: via !== undefined && channels.includes(via) ? via : undefined };
}

function turnOf({ id, text, title, dueAt, again }: Timer): TimerSaid {
  return { timer: id, text, title, due: dueAt, ...(again && { again: againWords(again) }) };
}

function wordsAt({ text, dueAt }: Timer, now: Date): string {
  const due = new Date(dueAt);
  if (now.getTime() - due.getTime() <= LATE_MS) return text;
  const time = due.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = due.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return `${text}\n(This was for ${due.toDateString() === now.toDateString() ? time : `${day}, ${time}`}.)`;
}
