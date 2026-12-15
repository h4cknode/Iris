/** A person's bounded request fixes one deadline, in the local calendar where it was accepted. */
import { createHash } from "node:crypto";
import type { Log, Message, Monitor, TimerAsked } from "../types.ts";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** A date includes its whole local day. An explicit hour ends the mandate at that instant. */
export function deadlineOf(words: string, origin: Date): Date {
  const match = /^(\d{4}-\d{2}-\d{2}|[\p{L}]+)(?:[ T](?:at )?(\d{1,2})(?::(\d{2}))?)?$/iu
    .exec(words.trim());
  if (!match) throw new Error("Give the last day as YYYY-MM-DD or a weekday, optionally with HH:MM.");
  const day = match[1]!.toLowerCase();
  const weekday = DAYS.indexOf(day);
  const date = new Date(origin);
  date.setHours(12, 0, 0, 0);
  if (weekday >= 0) {
    date.setDate(date.getDate() + (weekday - date.getDay() + 7) % 7);
  } else {
    const [year, month, nth] = day.split("-").map(Number);
    if (!year || !month || !nth) throw new Error("Choose a calendar date or a weekday.");
    date.setFullYear(year, month - 1, nth);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== nth) {
      throw new Error("That calendar date does not exist.");
    }
  }
  if (match[2] === undefined) {
    date.setDate(date.getDate() + 1);
    date.setHours(0, 0, 0, 0);
  } else {
    const hour = Number(match[2]);
    const minute = Number(match[3] ?? 0);
    date.setHours(hour, minute, 0, 0);
    if (date.getHours() !== hour || date.getMinutes() !== minute) throw new Error("Invalid local time.");
  }
  return date;
}

/** Bind a monitoring timer to the person's message. Replaying that request yields the same id. */
export function monitoring(log: Log, asked: TimerAsked): { id: string; monitor: Monitor } | undefined {
  if (asked.until === undefined && asked.source === undefined) return;
  const person = asked.request ? log.event(asked.request) : null;
  if (!person || person.agentId !== asked.agent.id || !asked.sessionId || person.sessionId !== asked.sessionId
      || person.kind !== "in" || person.type !== "message") {
    throw new Error("A bounded monitor needs a request from the person in this conversation.");
  }
  const source = asked.source?.trim();
  if (!source || source.length > 500 || !asked.until || asked.task !== undefined) {
    throw new Error("For a monitor give its source (including the item), deadline and check cadence.");
  }
  const key = createHash("sha256").update(JSON.stringify([person.id, source])).digest("hex").slice(0, 16);
  const until = deadlineOf(asked.until, new Date(person.at)).toISOString();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const via = (person.payload as Message).via;
  return { id: "watch-" + key, monitor: { request: person.id, source, until, zone, via } };
}

/** Always show the agreed timezone, even if the computer has travelled since the request. */
export function endWords(m: Monitor): string {
  const local = new Date(m.until).toLocaleString("sv-SE", { timeZone: m.zone, timeStyle: "short",
    dateStyle: "short" });
  return `${local} (${m.zone})`;
}
