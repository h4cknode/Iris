/**
 * A text file read a line at a time, so that a file of any size can be shown in part: only the
 * lines asked for are kept, as many as fit, and the rest are only counted.
 */

/** What was kept of a file, and how much of it there is. */
export type Lines = {
  /** The lines kept, without their line ends. */
  kept: string[];
  /** How many lines the file has. A line end at the very end does not open another one. */
  total: number;
  /** True when lines asked for were left out because no more fit. */
  full: boolean;
  /** The length of the first line asked for, when it alone did not fit and only its start is kept. */
  long?: number;
};

// What a shown line costs beside its text: its number, a tab and its line end.
const NUMBERED = 10;

/**
 * Lines `first` to `first + count - 1` of the text file at `path`, counted from 1, as many as fit
 * in `room` characters. A Windows line end is shown as a plain one. A file that is not text throws.
 */
export async function linesOf(
  path: string,
  wanted: { first: number; count: number; room: number },
  signal: AbortSignal,
): Promise<Lines> {
  const { first, count, room } = wanted;
  const kept: string[] = [];
  let line = 1;
  let current = "";
  let length = 0;
  let used = 0;
  let full = false;
  let long: number | undefined;
  const asked = (): boolean => !full && line >= first && line < first + count;

  // The line just read is complete: keep it if it was asked for and fits.
  const close = (): void => {
    if (!asked()) {
      return;
    }
    const windows = current.endsWith("\r");
    const text = windows ? current.slice(0, -1) : current;
    const size = windows ? length - 1 : length;
    if (used + size + NUMBERED <= room) {
      kept.push(text);
      used += size + NUMBERED;
    } else if (kept.length === 0) {
      kept.push(text.slice(0, room - NUMBERED));
      long = size;
      full = true;
    } else {
      full = true;
    }
  };

  // Text as it is read, in pieces that may end anywhere in a line.
  const take = (text: string): void => {
    if (text.includes("\0")) {
      throw new Error("The file is binary, not text.");
    }
    let start = 0;
    for (;;) {
      const end = text.indexOf("\n", start);
      const piece = end === -1 ? text.slice(start) : text.slice(start, end);
      length += piece.length;
      // Only a line asked for is held, and no more of it than could be shown.
      if (asked() && current.length <= room) {
        current += piece.slice(0, room + 1 - current.length);
      }
      if (end === -1) {
        return;
      }
      close();
      line += 1;
      current = "";
      length = 0;
      start = end + 1;
    }
  };

  const decoder = new TextDecoder();
  for await (const chunk of Bun.file(path).stream()) {
    signal.throwIfAborted();
    take(decoder.decode(chunk, { stream: true }));
  }
  take(decoder.decode());
  if (length > 0) {
    close();
  }
  const total = length > 0 ? line : line - 1;
  return long === undefined ? { kept, total, full } : { kept, total, full, long };
}
