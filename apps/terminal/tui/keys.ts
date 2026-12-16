/**
 * What keys do to the things a person moves through: a line being typed, and a list to choose
 * from. Pure, so that every screen edits text and moves in a list the same way.
 */
import type { Key } from "ink";

/** A line being typed, and where the cursor is in it. */
export type Line = { text: string; cursor: number };

/** A line holding `text`, with the cursor at its end. */
export function lineOf(text: string): Line {
  return { text, cursor: text.length };
}

/** The line after a key, or null when the key does not edit a line and is someone else's. */
export function edited(line: Line, input: string, key: Partial<Key>): Line | null {
  const { text, cursor } = line;
  if (key.leftArrow) {
    return { text, cursor: Math.max(0, cursor - 1) };
  }
  if (key.rightArrow) {
    return { text, cursor: Math.min(text.length, cursor + 1) };
  }
  if (key.home || (key.ctrl && input === "a")) {
    return { text, cursor: 0 };
  }
  if (key.end || (key.ctrl && input === "e")) {
    return lineOf(text);
  }
  if (key.backspace && cursor > 0) {
    return { text: text.slice(0, cursor - 1) + text.slice(cursor), cursor: cursor - 1 };
  }
  if (key.backspace) {
    return line;
  }
  if (key.delete) {
    return { text: text.slice(0, cursor) + text.slice(cursor + 1), cursor };
  }
  const other = key.ctrl || key.meta || key.escape || key.return || key.tab;
  if (other || key.upArrow || key.downArrow || key.pageUp || key.pageDown) {
    return null;
  }
  // A paste arrives as one input. The line is one line, and control characters are not text.
  const typed = input.replace(/[\r\n]+/g, " ").replace(/[\u0000-\u001f\u007f]/g, "");
  if (typed === "") {
    return null;
  }
  return { text: text.slice(0, cursor) + typed + text.slice(cursor), cursor: cursor + typed.length };
}

/** One option in a list: what it is called, and one line about it. */
export type Option = { label: string; detail: string; terms?: string; free?: boolean };

/**
 * A question with options, what is chosen at first, and what to do with the one picked. `note` is a
 * dim line under the question.
 */
export type Choice = {
  title: string;
  searchable?: boolean;
  freeFilter?: boolean;
  empty?: string;
  size?: number;
  note?: string;
  options: Option[];
  chosen?: number;
  pick(index: number): void;
  /**
   * What tab does to the option at `index`, when it does something. The sessions pin a
   * conversation with it.
   */
  tab?(index: number): Moved;
  /**
   * Renaming with ctrl-r, when the options can be renamed: what the line starts with for the
   * option at `index`, and what saving `text` does.
   */
  rename?: { start(index: number): string; save(index: number, text: string): Moved };
};

/** A choice after one of its options changed: the options again, and where that option now is. */
export type Moved = { options: Option[]; at: number };

/** What a confirmation says besides its question: a line under it, and a word next to "Yes". */
export type Wording = { note?: string; detail?: string };

/**
 * Ask before something that cannot be undone. "No" comes first and is chosen at first, so a person
 * who presses Enter without reading keeps what they have. `detail` is said next to "Yes".
 */
export function confirmation(title: string, yes: () => void, said: Wording): Choice {
  const options = [
    { label: "No, keep it", detail: "" },
    { label: "Yes, delete it", detail: said.detail ?? "" },
  ];
  const pick = (index: number): void => {
    if (index === 1) {
      yes();
    }
  };
  return { title, note: said.note, options, chosen: 0, pick };
}

/**
 * A value chosen along a bar: its stops from the least to the most, the one it is on, and what to
 * do with the one that is kept. `said` puts a stop in words; `note` is a dim line under the title.
 */
export type Slide = {
  title: string;
  note?: string;
  stops: readonly number[];
  at: number;
  said(stop: number): string;
  keep(stop: number): void;
};

/** The stop a bar is on after a key: Left and Right move one stop, Home and End go to an end. */
export function slid(at: number, count: number, input: string, key: Key): number {
  if (key.leftArrow || key.downArrow) {
    return Math.max(0, at - 1);
  }
  if (key.rightArrow || key.upArrow) {
    return Math.min(count - 1, at + 1);
  }
  if (key.home || (key.ctrl && input === "a")) {
    return 0;
  }
  return key.end || (key.ctrl && input === "e") ? count - 1 : at;
}

/** The choice in a list of `count` after a key: Up and Down move, staying inside the list. */
export function moved(index: number, count: number, key: Key): number {
  if (key.upArrow) {
    return Math.max(0, index - 1);
  }
  if (key.downArrow) {
    return Math.min(count - 1, index + 1);
  }
  return index;
}

/** Move within the visible page, or straight to either end of a long list. */
export function paged(index: number, count: number, size: number, key: Key): number {
  let next: number;
  if (key.home) next = 0;
  else if (key.end) next = count - 1;
  else if (key.pageUp) next = index - size;
  else if (key.pageDown) next = index + size;
  else next = moved(index, count, key);
  return Math.max(0, Math.min(count - 1, next));
}

/** How much of a list of `count` shows in `size` rows, "8 of 14", or nothing when all of it does. */
export function outOf(count: number, size: number): string {
  return count > size ? `${size} of ${count}` : "";
}

/** Which part of a list of `count` to show, at most `size` long, so that `chosen` is in it. */
export function windowOf(count: number, chosen: number, size: number): { start: number; end: number } {
  const start = Math.max(0, Math.min(chosen - Math.floor(size / 2), count - size));
  return { start, end: Math.min(count, start + size) };
}

// Keep document offsets while wrapping long Markdown paragraphs to the terminal width.
export function rowsOf(text: string, width: number) {
  const rows: { start: number; text: string }[] = [];
  let start = 0;
  let offset = 0;
  let used = 0;
  for (const char of text) {
    const size = Bun.stringWidth(char);
    if (char === "\n" || (used > 0 && used + size > width)) {
      rows.push({ start, text: text.slice(start, offset) });
      start = char === "\n" ? offset + 1 : offset;
      used = 0;
    }
    if (char !== "\n") used += size;
    offset += char.length;
  }
  rows.push({ start, text: text.slice(start) });
  return rows;
}
