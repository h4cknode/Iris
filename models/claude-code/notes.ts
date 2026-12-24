/**
 * What Claude writes of its work between two tools: a line or two for whoever watches, in a block of its
 * own among those of its thinking. The service hands its words over only when a request asks for them:
 * without this an agent at work says nothing of what it does, nor of what it asks leave for.
 */
import type Anthropic from "@anthropic-ai/sdk";

type Block = Anthropic.Messages.ContentBlock;

// The models that write it so. Any other writes it among the rest of its words.
const NOTING = /claude-(?:(?:fable|mythos)-5|(?:opus|sonnet)-5-(?:[5-9]|[1-9]\d))(?!\d)/i;
/** What a request sends to be given these words, beside `display: "updates"`. */
export const NOTES_BETA = "thinking-display-updates-2026-08-18";
/** What a service says that does not know of them. Then it is not asked for them. */
export const UNNOTED = /thinking.*display|display.*thinking|Extra inputs are not permitted/i;

/** Whether a model writes of its work in blocks of their own. */
export const noting = (model: string): boolean => NOTING.test(model);

/** What a block holds of it. Asked for so, no other thinking comes with words. */
export const noteIn = (block: Block): string => block.type === "thinking" ? block.thinking.trim() : "";

/** What a reply says, piece by piece: its words, and what it writes of its work, a paragraph each. */
export function saying(): (text: string, note?: boolean) => string {
  let begun = false;
  let apart = false;
  return (text, note = false) => {
    if (text === "") return "";
    const piece = begun && (note || apart) ? `\n\n${text}` : text;
    begun = true;
    apart = note;
    return piece;
  };
}

/** All that a reply says. Without `notes` its thinking is no part of it. */
export function saidIn(content: readonly Block[], notes: boolean): string {
  const next = saying();
  return content.map((block) => block.type === "text" ? next(block.text)
    : notes ? next(noteIn(block), true) : "").join("");
}
