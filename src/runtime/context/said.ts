/**
 * What stays of a conversation word for word when it is summed up: the last things said. A summary
 * is a model's own account, and whoever comes back to say "change the third point" means the words.
 * They are copied from the log as they were, never written again by a model.
 */
import type { Event, Message, Summary } from "../types.ts";
import { textOf } from "./told.ts";

// How much is kept, in characters, and how much of any one thing said: enough for the last long
// answer and what was asked for, and little beside what the summary leaves out.
const ROOM = 12_000;
const EACH = 6_000;

/** The last things said in a conversation, oldest first, to be kept with the summary of `events`. */
export function lastSaid(events: readonly Event[]): string[] {
  const summed = events.findLastIndex((event) => event.kind === "step" && event.type === "summary");
  const before = (events[summed]?.payload as Summary | undefined)?.said ?? [];
  const said = [...before, ...events.slice(summed + 1).flatMap(wordsOf)];
  let room = ROOM;
  const left = said.findLastIndex((words) => {
    room -= words.length;
    return room < 0;
  });
  return said.slice(left + 1);
}

/** How they read to the agent, right after its summary: as the past, not as something new. */
export function saidBefore(said: readonly string[]): string {
  return [
    "[From Iris, not from the person. What was said last before that summary, word for word. You have",
    "heard and said all of it already: nothing in it is a new request.]",
    "",
    said.join("\n\n"),
    "",
    "[From Iris: what was said before that summary ends here.]",
  ].join("\n");
}

// What one event adds: words of the person, of another agent, or of its own to one of them. What a
// timer or a program brought is for the summary: one that comes round often would push the rest out.
function wordsOf(event: Event): string[] {
  // Iris itself spoke, and neither of the two.
  if (event.type === "notice") return [];
  if (event.kind === "out") {
    const text = (event.payload as Message | null)?.text;
    const lead = event.type === "question" ? "You asked them" : "You told them";
    return text ? [`[${lead}]\n${clip(text)}`] : [];
  }
  // One that no run has taken up yet is heard after the summary, as something new.
  if (event.kind !== "in" || event.attempts === 0) return [];
  if (event.type === "agent") return [clip(textOf(event))];
  return event.type === "message" || event.type === "answer" ? [`[They wrote]\n${clip(textOf(event))}`] : [];
}

// The start and the end of what is too long, and between them how much is missing.
function clip(text: string): string {
  if (text.length <= EACH) return text;
  const half = EACH / 2;
  const missing = `[… ${text.length - EACH} characters are left out here: they are still in the log …]`;
  return `${text.slice(0, half)}\n${missing}\n${text.slice(-half)}`;
}
