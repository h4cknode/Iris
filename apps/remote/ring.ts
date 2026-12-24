/**
 * What a device shows when it is rung: whose word it is, and either what kind of word or the word itself,
 * short and with no signs.
 */
import type { Agent, Event, Notice, Ring } from "../../src/runtime/types.ts";
import { textOf } from "./messages.ts";
import { waitsOf } from "./rows.ts";

// How much of what an agent wrote is shown.
const LONGEST = 180;

// `aside` is what is said of one agent's work that was given up on, and `elsewhere` when that work was asked
// for in a conversation the app does not show. `notice` is of agents that cannot work.
type Kind = "message" | "question" | "request" | "aside" | "elsewhere" | "notice";
/** One thing said to the person, and what it is to them. */
export type Word = { agent: Agent; event: Event; kind: Kind };

/** What a device is rung with to try it. */
export const TEST: Omit<Ring, "count"> = {
  id: "test", title: "Iris", text: "This is how your agents reach you while the app is closed.",
  thread: "iris", data: {},
};
const SAYS: Record<Exclude<Kind, "elsewhere" | "notice">, string> = {
  message: "Wrote to you.", question: "Has a question for you.", request: "Needs your permission to go on.",
  aside: "Something you asked for was set aside.",
};

/** What a device shows for a word of an agent, or of Iris itself. */
export function ringOf({ agent, event, kind }: Word, words: boolean, count: number): Ring {
  const data = { agent: agent.id, event: event.id, kind };
  if (kind === "elsewhere") {
    // The chat of that agent does not hold it, so none is opened.
    const text = words ? cut(`At the computer, in another conversation: ${textOf(event)}`)
      : `Something you asked ${agent.name} for was set aside, in another conversation at the computer.`;
    return { id: event.id, title: "Iris", text, thread: "iris", count, data: { event: event.id, kind } };
  }
  if (kind !== "notice") {
    const text = words ? wordsOf(event) || SAYS[kind] : SAYS[kind];
    return { id: event.id, title: agent.name, text, thread: agent.id, count, data };
  }
  const { over } = event.payload as Notice;
  const plain = over ? "Your agents work again." : "Some of your agents cannot work now.";
  // That they work again takes the place of what said that they did not, and disturbs nobody.
  return {
    id: over?.at(-1) ?? event.id, title: "Iris", text: words ? cut(textOf(event)) : plain,
    thread: "iris", count, data, ...(over && { silent: true as const }),
  };
}
function wordsOf(event: Event): string {
  const part = event.type === "question" ? waitsOf([event])[0]?.part : undefined;
  if (part?.kind !== "request") return cut(textOf(event));
  return cut(`May I? ${part.text ?? part.calls.map((call) => call.detail).join(" · ")}`);
}
// The signs of Markdown mean nothing there.
function cut(text: string): string {
  const plain = oneLine(text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`#>|]+/g, ""));
  return plain.length <= LONGEST ? plain : `${plain.slice(0, LONGEST).replace(/\s+\S*$/, "")}…`;
}
/** A text on one line. */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
