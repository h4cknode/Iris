/** When two troubles are one, and when one is over: what decides that a person is told once. */
import type { Event, Failed, Run, Stop } from "../types.ts";

// Two moments of one service are the same when only the time they were asked for tells them apart.
const APART_MS = 2 * 60_000;

/** The same trouble in the words of a service, which names a moment or a request in them. */
export const alike = (one: string, other: string): boolean =>
  one.replace(/\d+/g, "") === other.replace(/\d+/g, "");

/** Two moments that are one. */
export const near = (one = "", other = ""): boolean =>
  one === other || Math.abs(Date.parse(one) - Date.parse(other)) < APART_MS;

/** The moment a service named. Without one, `again` is only when the agent is tried next. */
export const untilOf = ({ again, since }: Failed): string | undefined =>
  again === since ? again : undefined;

/** Whether it stops all the models of its source, as a sign-in does. A reason can name one: only that one. */
export const isWhole = ({ why, yours, models }: Pick<Stop, "why" | "yours" | "models">): boolean =>
  yours === true && !models.some((model) => why.includes(model));

/** Whether this run went through, and began after the trouble did. */
export function workedSince(run: Run | undefined, since: string): boolean {
  const through = ["message", "question", "silent"].includes(run?.outcome ?? "");
  return through && run!.startedAt >= since;
}

/** What an input that comes again and again comes from: its timer, or the program that brings it. */
export function comesRound({ type, payload }: Event): string | null {
  const { timer, again, from } = (payload ?? {}) as Partial<Record<string, string>>;
  if (type === "news") return `news ${from}`;
  return type === "timer" && again !== undefined ? `timer ${timer}` : null;
}
