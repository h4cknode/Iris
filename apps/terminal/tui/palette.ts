/**
 * The few colours and marks the TUI uses, named once so that each means the same thing on every
 * screen. Content keeps the terminal's own foreground, so it reads on a dark background and on a
 * light one; secondary text is dim. Colours are the terminal's named ones, which its theme adapts.
 */

/** The one accent: where the person is and what they act on, such as the chosen row and the prompt. */
export const ACCENT = "magenta";

/** Code, inline and in blocks. */
export const CODE = "cyan";

/** The two colours that call for an eye: something to mind, and something that went wrong. */
export const WARNING = "yellow";
export const WRONG = "red";

/** What a fact of a status row is said in when it is more than a fact. */
export type Tone = "warning" | "wrong";

/** The colour of each tone. */
export const TONES: Record<Tone, string> = { warning: WARNING, wrong: WRONG };

/** The mark that opens the heading of a screen or a list: the hearth, where the agents are kept. */
export const MARK = "⌂";

/** The mark before the chosen row of a list. */
export const CURSOR = "▸";

/** The mark before the branch a folder is on, and the one before a pinned conversation. */
export const BRANCH = "⎇";
export const PIN = "★";

/** How an agent is at a glance, as the Agents screen marks it. */
export type Mood = "working" | "waiting" | "asks" | "failed" | "idle" | "new";

/** The mark and colour of each mood. Working is drawn as a spinner in its colour; dim has none. */
export const MOODS: Record<Mood, { mark: string; color?: string }> = {
  working: { mark: "", color: "green" },
  waiting: { mark: "●", color: WARNING },
  // The accent: it is the person's turn to act. A heading that asks the person wears it too.
  asks: { mark: "?", color: ACCENT },
  failed: { mark: "×", color: WRONG },
  idle: { mark: "●" },
  new: { mark: "○" },
};

/** The frames of the spinner shown while an agent works. */
export const SPINNER = ["◐", "◓", "◑", "◒"];

/** How long each frame of the spinner shows, in milliseconds. */
export const SPIN_MS = 120;

/** How a tool call stands, as one sign in the list of calls: its glyph, and a colour or dim. */
export type CallSign = { sign: string; color?: string; dim?: boolean };

/** The sign of each state of a call. Only one at work or one that failed is in colour. */
export const CALL_SIGNS: Record<string, CallSign> = {
  done: { sign: "✓", dim: true },
  failed: { sign: "✗", color: WRONG },
  "in progress": { sign: "◐", color: WARNING },
  requested: { sign: "◐", color: WARNING },
  approved: { sign: "◐", color: WARNING },
  "awaiting approval": { sign: "?", color: WARNING },
  "not approved": { sign: "–", dim: true },
  unfinished: { sign: "·", dim: true },
};

/** The sign of a call in a state the list does not know: said quietly, never left blank. */
export const CALL_SIGN: CallSign = { sign: "·", dim: true };
