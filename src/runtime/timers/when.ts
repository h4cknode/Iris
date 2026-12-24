/**
 * How a person, or an agent, says when: "in 30m", "at 9:00", "every 2h", "every monday at 9:00".
 * Pure: every function is given the moment to count from. Hours are the computer's own.
 */
import type { Recurrence } from "../types.ts";

const SECOND = 1_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const UNITS: Record<string, number> = { s: SECOND, m: MINUTE, h: HOUR, d: DAY };
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const UNDERSTOOD =
  'Say when as "in 30m", "in 2h", "in 1d", "at 9:00", "at 2026-11-16 9:00", "every 30m", ' +
  '"every day at 9:00", "every weekday at 9:00" or "every monday at 9:00".';

/** What the words ask for: the first moment, and how it comes round again. Null means just once. */
export type When = { due: Date; again: Recurrence | null };

/** Read the words at the moment `now`. Throws, saying what is understood, when they are not. */
export function whenOf(words: string, now: Date): When {
  const text = words.trim().toLowerCase().replace(/\s+/g, " ");
  const span = /^(in|every) (\d+) ?(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?)$/.exec(text);
  if (span !== null) {
    const ms = Number(span[2]) * (UNITS[(span[3] ?? "").charAt(0)] ?? 0);
    if (ms <= 0) {
      throw new Error(`"${words}" is no time at all. ${UNDERSTOOD}`);
    }
    return { due: new Date(now.getTime() + ms), again: span[1] === "every" ? { everyMs: ms } : null };
  }
  const once = /^at (?:(\d{4})-(\d{1,2})-(\d{1,2}) )?(\d{1,2})[:.](\d{2})$/.exec(text);
  if (once !== null) {
    const at = clockOf(once[4], once[5], words);
    if (once[1] === undefined) {
      return { due: nextAt(at, [0, 1, 2, 3, 4, 5, 6], now), again: null };
    }
    const [hour = 0, minute = 0] = at.split(":").map(Number);
    const due = new Date(Number(once[1]), Number(once[2]) - 1, Number(once[3]), hour, minute);
    if (due.getFullYear() !== Number(once[1]) || due.getMonth() + 1 !== Number(once[2]) ||
        due.getDate() !== Number(once[3]) || due.getHours() !== hour || due.getMinutes() !== minute) {
      throw new Error("That local date or time does not exist.");
    }
    if (due <= now) {
      throw new Error(`"${words}" has already passed.`);
    }
    return { due, again: null };
  }
  const weekly = /^every ([a-z]+) at (\d{1,2})[:.](\d{2})$/.exec(text);
  if (weekly !== null) {
    const again = { at: clockOf(weekly[2], weekly[3], words), days: daysOf(weekly[1] ?? "", words) };
    return { due: nextAt(again.at, again.days, now), again };
  }
  throw new Error(`"${words}" is not a time I understand. ${UNDERSTOOD}`);
}

/** When a schedule that was due at `due` comes round next, seen from `now`. Never in the past. */
export function nextOf(again: Recurrence, due: Date, now: Date): Date {
  if ("everyMs" in again) {
    // However many turns were missed, it fires once for them and takes up its rhythm again.
    const turns = Math.floor(Math.max(0, now.getTime() - due.getTime()) / again.everyMs) + 1;
    return new Date(due.getTime() + turns * again.everyMs);
  }
  return nextAt(again.at, again.days, now > due ? now : due);
}

/** The last turn that has come by `now` of a schedule that was due at `due`. */
export function lastOf(again: Recurrence, due: Date, now: Date): Date {
  if ("everyMs" in again) {
    const turns = Math.floor(Math.max(0, now.getTime() - due.getTime()) / again.everyMs);
    return new Date(due.getTime() + turns * again.everyMs);
  }
  let last = due;
  for (let next = nextOf(again, last, last); next <= now; next = nextOf(again, next, next)) last = next;
  return last;
}

/** A recurrence in words: "every 30 minutes", "every weekday at 09:00". */
export function againWords(again: Recurrence): string {
  if ("everyMs" in again) {
    return `every ${spanWords(again.everyMs)}`;
  }
  const days = [...again.days].sort();
  let which: string;
  if (days.length === 7) which = "day";
  else if (days.join() === "1,2,3,4,5") which = "weekday";
  else which = days.map((day) => DAYS[day]).join(", ");
  return `every ${which} at ${again.at}`;
}

/** A span of time in words: "30 minutes", "2 hours 5 minutes", "1 day". */
export function spanWords(ms: number): string {
  if (ms < MINUTE) {
    const seconds = Math.max(1, Math.round(ms / SECOND));
    return `${seconds} second${seconds === 1 ? "" : "s"}`;
  }
  const minutes = Math.round(ms / MINUTE);
  const parts: [number, string][] = [
    [Math.floor(minutes / 1440), "day"],
    [Math.floor((minutes % 1440) / 60), "hour"],
    [minutes % 60, "minute"],
  ];
  const said = parts.filter(([count]) => count > 0);
  // The two largest parts are enough: nobody needs the minutes of a wait of days.
  return said.slice(0, 2).map(([count, unit]) => `${count} ${unit}${count === 1 ? "" : "s"}`).join(" ");
}

// The first moment after `after` that falls at this time of day on one of these days.
function nextAt(at: string, days: readonly number[], after: Date): Date {
  const [hour = 0, minute = 0] = at.split(":").map(Number);
  for (let ahead = 0; ahead <= 7; ahead++) {
    const day = after.getDate() + ahead;
    const candidate = new Date(after.getFullYear(), after.getMonth(), day, hour, minute);
    if (candidate > after && days.includes(candidate.getDay())) {
      return candidate;
    }
  }
  throw new Error("a schedule needs at least one day of the week");
}

// "9", "05" as "09:05", checked to be a time of day.
function clockOf(hour: string | undefined, minute: string | undefined, words: string): string {
  if (Number(hour) > 23 || Number(minute) > 59) {
    throw new Error(`"${words}" is not a time of day.`);
  }
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

// "day", "weekday", or the name of a day, which three letters are enough to tell.
function daysOf(word: string, words: string): number[] {
  if (word === "day") {
    return [0, 1, 2, 3, 4, 5, 6];
  }
  if (word === "weekday") {
    return [1, 2, 3, 4, 5];
  }
  const day = word.length < 3 ? -1 : DAYS.findIndex((name) => name.startsWith(word));
  if (day < 0) {
    throw new Error(`"${words}" names no day I know. ${UNDERSTOOD}`);
  }
  return [day];
}
