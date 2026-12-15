/** What a timer is called, and how often it comes round: what a line of a calendar has room for. Pure. */
import type { Recurrence, Rhythm } from "../types.ts";
import { whenOf } from "./when.ts";

/** How long a title may be, in characters. The agent is told, so that it need not find out. */
export const MAX_TITLE = 60;
// How much of a text stands for a title: past the first words that make sense alone, up to a line.
const LEAST = 8;
const MOST = 42;
// Where a thought ends. A mark inside a number, as in 9:30, ends none.
const ENDS = /[,;:.!?](?=\s|$)|\s[(–—]|\n/g;

/** What a timer is called: the title it was given, or the first words of what it says. */
export function titleOf({ title, text }: { title?: string; text: string }): string {
  if (title) return title;
  const said = text.trim();
  const end = [...said.matchAll(ENDS)].find(({ index }) => index >= LEAST)?.index;
  const first = said.slice(0, end).replace(/\s+/g, " ");
  return first.length <= MOST ? first : `${first.slice(0, MOST).replace(/\s+\S*$/, "")}…`;
}

/** A title as it was given, or undefined when nothing was: then it is taken from the text. */
export function titleGiven(value: string | undefined): string | undefined {
  const title = value?.replace(/\s+/g, " ").trim();
  if (title && title.length > MAX_TITLE) throw new Error(`A title has at most ${MAX_TITLE} characters.`);
  return title || undefined;
}

/** How often a schedule comes round, as a calendar sorts it. */
export function rhythmOf(again: Recurrence | null): Rhythm {
  if (again === null) return "once";
  if ("everyMs" in again) return again.everyMs <= 86_400_000 ? "daily" : "some";
  if (again.days.length === 7) return "daily";
  return [...again.days].sort().join() === "1,2,3,4,5" ? "weekdays" : "some";
}

/** The same from a schedule in words, which is what is left of a timer that is gone. */
export function rhythmIn(words: string | undefined): Rhythm {
  if (words === undefined) return "once";
  try {
    return rhythmOf(whenOf(words, new Date()).again);
  } catch {
    return "some";
  }
}
