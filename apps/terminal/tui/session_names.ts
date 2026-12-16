/**
 * What a person adds to a conversation to find it again: a title in place of its first line, and
 * a pin that keeps it at the top of the list. This file is the only one that knows where the two
 * are kept: for now `titles.json` and `pins.json` in the home, the terminal's own files, which no
 * other interface reads. Every caller goes through these five functions.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Iris } from "../../../src/runtime/iris.ts";
import { terminalText } from "./tool_activity.ts";

/** All these functions need of Iris: where its home is. */
type Home = Pick<Iris, "home">;

/** The longest title kept, in characters: a title is a row of a list, not a text. */
export const TITLE_MAX = 120;

/** A title as it is kept: on one line, with nothing a terminal would obey, and no longer than a row. */
export function titleText(typed: string): string {
  return terminalText(typed).replace(/\s+/g, " ").trim().slice(0, TITLE_MAX).trim();
}

/** The titles a person gave, by conversation. */
export function titlesOf(iris: Home): Record<string, string> {
  return read(iris, "titles.json");
}

/** The title a person gave this conversation, or null. */
export function titleOf(iris: Home, sessionId: string): string | null {
  return titlesOf(iris)[sessionId] ?? null;
}

/** Names a conversation, and gives the title as kept. An empty one takes its name away: null. */
export function setTitle(iris: Home, sessionId: string, typed: string): string | null {
  const titles = titlesOf(iris);
  const title = titleText(typed);
  if (title === "") {
    delete titles[sessionId];
  } else {
    titles[sessionId] = title;
  }
  write(iris, "titles.json", titles);
  return title === "" ? null : title;
}

/** The conversations of an agent a person pinned, the newest pin first. */
export function pinsOf(iris: Home, agentId: string): string[] {
  const pins = read<string[]>(iris, "pins.json")[agentId];
  return Array.isArray(pins) ? pins : [];
}

/** Pins a conversation, or takes its pin away if it had one. True when it is pinned now. */
export function togglePin(iris: Home, agentId: string, sessionId: string): boolean {
  const all = read<string[]>(iris, "pins.json");
  const was = pinsOf(iris, agentId);
  const pinned = !was.includes(sessionId);
  const now = pinned ? [sessionId, ...was] : was.filter((id) => id !== sessionId);
  if (now.length === 0) {
    delete all[agentId];
  } else {
    all[agentId] = now;
  }
  write(iris, "pins.json", all);
  return pinned;
}

// A file that is missing or cannot be read says nothing: a title is never worth a screen that fails.
function read<Value = string>(iris: Home, name: string): Record<string, Value> {
  try {
    const kept: unknown = JSON.parse(readFileSync(join(iris.home, name), "utf8"));
    const named = kept !== null && typeof kept === "object" && !Array.isArray(kept);
    return named ? kept as Record<string, Value> : {};
  } catch {
    return {};
  }
}

// Written beside the file and moved over it, so that a process killed half way leaves the old one whole.
function write(iris: Home, name: string, value: object): void {
  const file = join(iris.home, name);
  const beside = `${file}.${process.pid}.tmp`;
  writeFileSync(beside, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(beside, file);
}
