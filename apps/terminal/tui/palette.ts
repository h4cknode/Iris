/**
 * The few colours and marks the TUI uses, named once so that each means the same thing on every
 * screen. Content keeps the terminal's own foreground, so it reads on a dark background and on a
 * light one; secondary text is dim. Colours are the terminal's named ones, which its theme adapts.
 */

/** The one accent: where the person is and what they act on, such as the chosen row and the prompt. */
export const ACCENT = "magenta";

/** Code, inline and in blocks. */
export const CODE = "cyan";

/** The mark that opens the heading of a screen or a list: the hearth, where the agents are kept. */
export const MARK = "⌂";

/** The mark before the chosen row of a list. */
export const CURSOR = "▸";

/** How an agent is at a glance, as the Agents screen marks it. */
export type Mood = "working" | "waiting" | "asks" | "failed" | "idle" | "new";

/** The mark and colour of each mood. Working is drawn as a spinner in its colour; dim has none. */
export const MOODS: Record<Mood, { mark: string; color?: string }> = {
  working: { mark: "", color: "green" },
  waiting: { mark: "●", color: "yellow" },
  // The accent: it is the person's turn to act. A heading that asks the person wears it too.
  asks: { mark: "?", color: ACCENT },
  failed: { mark: "×", color: "red" },
  idle: { mark: "●" },
  new: { mark: "○" },
};

/** The frames of the spinner shown while an agent works. */
export const SPINNER = ["◐", "◓", "◑", "◒"];

/** How long each frame of the spinner shows, in milliseconds. */
export const SPIN_MS = 120;
