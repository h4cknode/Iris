/**
 * One entry of a memory: a line a person can read and correct. What Iris knows of an entry beyond
 * its words is in a tag at the end of its line: the day it was saved, what woke the run that
 * saved it, a key when the fact is one that changes, other words to find it by, and the day it
 * stopped holding. Iris writes the tag, never the model. A line with no tag is one a person
 * wrote: it holds, and nothing more is known of it.
 */
import { readable } from "./plain.ts";

/** What an entry holds: its words, and what Iris wrote beside them. */
export type Entry = {
  text: string;
  /** The day it was saved, as YYYY-MM-DD on the machine's clock. */
  saved?: string;
  /** What woke the run that saved it: "you" for a message of the person, else what it was. */
  origin?: string;
  /** The name of a fact that changes: a newer entry with the same key takes this one's place. */
  key?: string;
  /** Other words to find it by. */
  also?: string;
  /** The day it stopped holding. An entry with one is history: kept, and no longer current. */
  until?: string;
};

/** How long one entry may be: in the files always shown, and in a topic. */
export const MAX_ENTRY = 400;
export const MAX_TOPIC_ENTRY = 2_000;
/** How long a key, a topic's name and the other words to find an entry by may be. */
export const MAX_NAME = 40;
export const MAX_ALSO = 120;

const ORIGINS = ["you", "timer", "news", "agent"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TAG = /\s\[([^\[\]]+)\]$/;
// A name is also a file name, on every system: nothing in it can lead out of the folder.
const NAMED = /^[a-z0-9][a-z0-9-]*$/;

/** Read one entry from its line, without the dash. A bracket Iris did not write is its words. */
export function entryFrom(body: string): Entry {
  const tag = TAG.exec(body);
  const fields = tag?.[1]?.split(" · ") ?? [];
  const entry: Entry = { text: tag ? body.slice(0, tag.index).trim() : body.trim() };
  for (const field of fields) {
    if (DAY.test(field)) entry.saved = field;
    else if (ORIGINS.includes(field)) entry.origin = field;
    else if (field.startsWith("key: ")) entry.key = field.slice(5);
    else if (field.startsWith("also: ")) entry.also = field.slice(6);
    else if (field.startsWith("until ") && DAY.test(field.slice(6))) entry.until = field.slice(6);
    else return { text: body.trim() };
  }
  return entry;
}

/** One entry as its line in a file. */
export function lineOf(entry: Entry): string {
  const fields = [entry.saved, entry.origin, entry.key && `key: ${entry.key}`,
    entry.also && `also: ${entry.also}`, entry.until && `until ${entry.until}`].filter(Boolean);
  return `- ${entry.text}${fields.length > 0 ? ` [${fields.join(" · ")}]` : ""}`;
}

/** One entry as the agent reads it: its words, then what it is called and how old it is. */
export function shown(entry: Entry): string {
  const beside = [entry.key && `key ${entry.key}`, entry.saved,
    entry.until && `held until ${entry.until}`].filter(Boolean);
  return `- ${entry.text}${beside.length > 0 ? ` (${beside.join(", ")})` : ""}`;
}

/** Today as a memory writes a day, on the machine's clock. */
export function today(now: Date = new Date()): string {
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** The words of an entry as they are stored: one line, with nothing in it a person could not see. */
export function wordsOf(text: unknown, most: number): string {
  const words = String(text ?? "").replace(/\s*\n\s*/g, " ").trim();
  if (words === "") {
    throw new Error("An entry cannot be empty. To take one away, use forget.");
  }
  readable(words);
  if (words.length > most) {
    throw new Error(`An entry here is at most ${most} characters; this is ${words.length}. ` +
      "Save it as several entries, or keep the detail in a file and note where it is.");
  }
  return words;
}

/** A key or a topic's name: lowercase letters, digits and dashes. */
export function nameOf(value: unknown, what: string): string {
  const name = String(value ?? "").trim();
  if (!NAMED.test(name) || name.length > MAX_NAME) {
    throw new Error(`${what} is lowercase letters, digits and dashes, at most ${MAX_NAME} characters, ` +
      `such as supplier-address; this is "${name}".`);
  }
  return name;
}

/** The other words an entry is found by, or nothing when none were given. */
export function alsoOf(value: unknown): string | undefined {
  const words = String(value ?? "").replace(/[\[\]·\n]/g, " ").replace(/\s+/g, " ").trim();
  if (words === "") {
    return undefined;
  }
  readable(words);
  if (words.length > MAX_ALSO) {
    throw new Error(`The other words to find an entry by are at most ${MAX_ALSO} characters.`);
  }
  return words;
}
