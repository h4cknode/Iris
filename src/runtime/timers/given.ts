/** What may be given for a timer, checked: its words, when it is due, and what a change makes of one. */
import type { Log, Timer, TimerChange } from "../types.ts";
import { MAX_SAY } from "./say.ts";
import { titleGiven } from "./title.ts";
import { MAX_TEXT } from "./tools.ts";
import { whenOf } from "./when.ts";

/** The shortest wait an agent may set, and the shortest span a schedule may repeat at. */
export const MIN_WAIT_MS = 60_000;

/** The words of a timer: what the agent is to do, or with `says` what the person is to read. */
export function wordsGiven(value: string, says: Timer["says"]): string {
  const text = value.trim();
  const [most, what] = says ? [MAX_SAY, "what they are to read"] : [MAX_TEXT, "what to do when it fires"];
  if (!text || text.length > most) throw new Error(`Say ${what}, in at most ${most} characters.`);
  return text;
}

/** When it is due and how it comes round again. An agent and a rhythm wait a minute at least. */
export function schedule(when: string, now: Date, by: Timer["by"]) {
  const parsed = whenOf(when, now);
  const span = parsed.again && "everyMs" in parsed.again ? parsed.again.everyMs : null;
  if ((span !== null && span < MIN_WAIT_MS) || (by === "agent" && +parsed.due - +now < MIN_WAIT_MS)) {
    throw new Error("That is too soon: the shortest wait is one minute.");
  }
  return parsed;
}

/** What a change makes of a timer. One that belongs to a monitor or a job keeps what was agreed for it. */
export function changeGiven(log: Log, current: Timer, change: TimerChange, now: Date) {
  const text = wordsGiven(change.text, current.says);
  const title = change.title === undefined ? current.title : titleGiven(change.title);
  const m = current.monitor;
  if (m && (m.closed || now.toISOString() >= m.until)) throw new Error("This monitor has ended.");
  const kept = { due: new Date(current.dueAt), again: current.again };
  const given = change.when === undefined ? kept : schedule(change.when, now, change.by ?? "person");
  // The same rhythm said again, to change the words alone, does not put off the turn that is on its way.
  const same = given.again !== null && JSON.stringify(given.again) === JSON.stringify(current.again);
  const { due, again } = same && kept.due > now ? kept : given;
  const job = current.id.startsWith("job:") ? log.event(current.id) : null;
  if ((m || job) && text !== current.text) throw new Error("This check keeps its agreed task.");
  if (m && (!again || (change.when !== undefined && due.toISOString() >= m.until))) {
    throw new Error("Choose a recurring check before the agreed deadline.");
  }
  if (job && (again || log.event("final:" + job.id))) throw new Error("Choose one check for an open job.");
  if (job?.monitorId) {
    const parent = log.activeMonitor(job.monitorId, now)?.monitor;
    if (!parent || due.toISOString() >= parent.until) throw new Error("Outside the monitoring period.");
  }
  const says = current.says && (change.says ?? current.says);
  return { text, title, dueAt: due.toISOString(), again, says };
}
