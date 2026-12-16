/**
 * What a person adds to a conversation to find it again: a title in place of its first line, and
 * a pin that keeps it at the top of the list. Both are kept in the log, with the conversation they
 * are about, so every interface reads the same ones. Every caller goes through these five functions.
 */
import { MAX_SESSION_TITLE } from "../../../src/runtime/iris.ts";
import type { Iris } from "../../../src/runtime/iris.ts";
import { terminalText } from "./tool_activity.ts";

/** All these functions need of Iris. */
type Marks = Pick<Iris, "sessionMarks" | "nameSession" | "pinSession">;
/** What reading them needs. */
type Reads = Pick<Marks, "sessionMarks">;

/** A title as it is kept: on one line, with nothing a terminal would obey, and no longer than a row. */
export function titleText(typed: string): string {
  return terminalText(typed).replace(/\s+/g, " ").trim().slice(0, MAX_SESSION_TITLE).trim();
}

/** The titles a person gave to conversations of this agent, by conversation. */
export function titlesOf(iris: Reads, agentId: string): Record<string, string> {
  const titles: Record<string, string> = {};
  for (const mark of iris.sessionMarks(agentId)) {
    // Another interface may have written it: what a terminal would obey is taken out here too.
    if (mark.title !== null) titles[mark.id] = titleText(mark.title);
  }
  return titles;
}

/** The title a person gave this conversation, or null. */
export function titleOf(iris: Reads, agentId: string, sessionId: string): string | null {
  const title = iris.sessionMarks(agentId, sessionId)[0]?.title ?? null;
  return title === null ? null : titleText(title);
}

/** Names a conversation, and gives the title as kept. An empty one takes its name away: null. */
export function setTitle(iris: Marks, agentId: string, sessionId: string, typed: string): string | null {
  return iris.nameSession(agentId, sessionId, titleText(typed));
}

/** The conversations of an agent a person pinned, the newest pin first. */
export function pinsOf(iris: Reads, agentId: string): string[] {
  return iris.sessionMarks(agentId).filter((mark) => mark.pinnedAt !== null).map((mark) => mark.id);
}

/** Pins a conversation, or takes its pin away if it had one. True when it is pinned now. */
export function togglePin(iris: Marks, agentId: string, sessionId: string): boolean {
  const pinned = (iris.sessionMarks(agentId, sessionId)[0]?.pinnedAt ?? null) === null;
  iris.pinSession(agentId, sessionId, pinned);
  return pinned;
}
