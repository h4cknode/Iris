/**
 * Markdown as the chat screen lays it out. Each line of a reply becomes a block (a heading, an item
 * of a list, a line of code, a line of text) and its text becomes spans with a style. Light on
 * purpose: what is not recognised is shown as written, and nothing here can throw.
 *
 * A reply reaches the screen a few whole lines at a time, and its last line while it is still being
 * typed. So a code block may open in one piece and close in another: the fence still open is handed
 * from one piece to the next. Pure: rows.tsx draws the result, and Ink wraps it to the width.
 */

/** A run of text and how it is drawn. */
export type Span = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  dim?: boolean;
};

/** Parsed table rows in source order. A null row is the Markdown header separator. */
export type TableRows = (Span[][] | null)[];

/** A part of a reply. `indent` is how many columns a line or an item is set in. */
export type Block =
  | { kind: "blank" }
  | { kind: "text"; indent: number; spans: Span[] }
  | { kind: "heading"; spans: Span[] }
  | { kind: "item"; indent: number; mark: string; spans: Span[] }
  | { kind: "quote"; spans: Span[] }
  | { kind: "code"; text: string }
  | { kind: "diagram"; source: string }
  | { kind: "table"; rows: TableRows }
  | { kind: "rule" };

/** The blocks of some lines, and the code fence still open after them, or null. */
export type Laid = { blocks: Block[]; fence: string | null; pendingDiagramAt?: number };

type Style = Omit<Span, "text">;
type Delimiter = "***" | "**" | "__" | "~~" | "*" | "_";

// Longest first, so that ** is never read as two *.
const DELIMITERS: readonly Delimiter[] = ["***", "**", "__", "~~", "*", "_"];
const ADDS: Record<Delimiter, Style> = {
  "***": { bold: true, italic: true },
  "**": { bold: true },
  __: { bold: true },
  "~~": { strike: true },
  "*": { italic: true },
  _: { italic: true },
};
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)\r?$/;
const HEADING = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE = /^\s*\|.*\|\s*$/;
const LINK = /^\[([^\]\n]+)\]\(([^)\s]+)\)/;
const WORD = /[\p{L}\p{N}]/u;

/**
 * The blocks of some lines of a reply, and the code fence still open after them. `fence` is the one
 * open before them, or null. `live` is for a line still being typed: a style that has opened applies
 * before it closes, and marks that may be half typed wait, so the line keeps its look as it grows.
 */
export function laidOut(text: string, fence: string | null, live = false): Laid {
  const blocks: Block[] = [];
  let open = fence;
  let diagramLine: number | null = null;
  const lines = text.split("\n");
  for (const [at, line] of lines.entries()) {
    const marker = FENCE.exec(line);
    // A run of backticks with more backticks after it is inline code, not a fence.
    const fenced = marker !== null && !(marker[1]?.startsWith("`") && marker[2]?.includes("`"));
    if (open !== null) {
      const closes = fenced && marker?.[2]?.trim() === "" && marker[1]?.[0] === open[0];
      if (closes && (marker?.[1]?.length ?? 0) >= open.length) {
        if (diagramLine !== null) {
          blocks.push({ kind: "diagram", source: lines.slice(diagramLine + 1, at).join("\n") });
          diagramLine = null;
        }
        open = null;
      } else if (diagramLine === null) {
        blocks.push({ kind: "code", text: line.replace(/\t/g, "    ") });
      }
    } else if (fenced) {
      // The fence lines themselves are not drawn: the code stands apart by its colour.
      open = marker?.[1] ?? "```";
      if (/^mermaid(?:\s|$)/i.test(marker?.[2]?.trim() ?? "")) diagramLine = at;
    } else {
      const last = blocks.at(-1);
      const partial = live && at === lines.length - 1 && last?.kind === "table"
        && line.trimStart().startsWith("|");
      if (isTableRow(line) || partial) {
        const cells = cellsOf(line.trim(), live);
        if (last?.kind === "table") last.rows.push(cells);
        else blocks.push({ kind: "table", rows: [cells] });
      } else {
        blocks.push(blockOf(line, live));
      }
    }
  }
  if (diagramLine !== null) {
    if (live) {
      blocks.push({ kind: "text", indent: 0, spans: [{ text: "Drawing diagram…", dim: true }] });
    } else {
      for (const line of lines.slice(diagramLine + 1)) {
        blocks.push({ kind: "code", text: line.replace(/\t/g, "    ") });
      }
    }
    const pendingDiagramAt = lines.slice(0, diagramLine).reduce((offset, line) => offset + line.length + 1, 0);
    return { blocks, fence: open, pendingDiagramAt };
  }
  return { blocks, fence: open };
}

/** True when `line` is a row of a table: it begins and ends with a bar. */
export function isTableRow(line: string): boolean {
  return TABLE.test(line);
}

/** The fence still open after these lines, when `fence` was open before them. */
export function fenceAfter(text: string, fence: string | null): string | null {
  return laidOut(text, fence).fence;
}

function blockOf(line: string, live: boolean): Block {
  if (line.trim() === "") {
    return { kind: "blank" };
  }
  const heading = HEADING.exec(line);
  if (heading !== null) {
    return { kind: "heading", spans: spansOf(heading[1] ?? "", live) };
  }
  if (RULE.test(line)) {
    return { kind: "rule" };
  }
  const item = ITEM.exec(line);
  if (item !== null) {
    const [, lead = "", mark = "", rest = ""] = item;
    const shown = /\d/.test(mark) ? mark : "•";
    return { kind: "item", indent: widthOf(lead), mark: shown, spans: spansOf(rest, live) };
  }
  const quote = QUOTE.exec(line);
  if (quote !== null) {
    return { kind: "quote", spans: spansOf(quote[1] ?? "", live) };
  }
  const lead = /^\s*/.exec(line)?.[0] ?? "";
  return { kind: "text", indent: widthOf(lead), spans: spansOf(line.slice(lead.length), live) };
}

function cellsOf(line: string, live: boolean): Span[][] | null {
  const cells = line.slice(1).replace(/\|$/, "").split("|").map(cell => cell.trim());
  if (cells.every(cell => /^:?-+:?$/.test(cell))) return null;
  return cells.map(cell => spansOf(cell.replace(/\t/g, "    "), live));
}

/** Cell widths within the reply, or null when the rows are more readable as labelled fields. */
export function tableWidths(rows: TableRows, columns: number): number[] | null {
  const widths: number[] = [];
  for (const row of rows) {
    row?.forEach((cell, column) => {
      const width = Bun.stringWidth(cell.map(span => span.text).join(""));
      widths[column] = Math.max(widths[column] ?? 0, width);
    });
  }

  // Each cell has two spaces of padding and a left border. The last cell closes the row.
  let room = columns - 3 * widths.length - 1;
  if (room < widths.reduce((sum, width) => sum + Math.min(4, width), 0)) return null;
  // Give short columns their natural width before sharing the rest among longer columns.
  const order = widths.map((width, column) => ({ width, column })).sort((a, b) => a.width - b.width);
  order.forEach(({ width: natural, column }, at) => {
    const width = Math.min(natural, Math.floor(room / (order.length - at)));
    widths[column] = width;
    room -= width;
  });
  return widths;
}

function spansOf(text: string, live: boolean): Span[] {
  const spans: Span[] = [];
  inline(live ? text.replace(/[*_~`]+$/, "") : text, {}, live, spans);
  return spans;
}

// Read `text` into spans that add to `style`. A delimiter opens only where it could close: after
// something that is not a letter, and before something that is not a space. Unclosed, it is text,
// unless the line is still being typed.
function inline(text: string, style: Style, live: boolean, out: Span[]): void {
  let plain = "";
  const flush = (): void => {
    if (plain !== "") {
      out.push({ ...style, text: plain });
      plain = "";
    }
  };
  let at = 0;
  while (at < text.length) {
    const char = text[at] ?? "";
    if (char === "\\" && /[!-/:-@[-`{-~]/.test(text[at + 1] ?? "")) {
      plain += text[at + 1];
      at += 2;
      continue;
    }
    if (char === "`") {
      const ticks = /^`+/.exec(text.slice(at))?.[0] ?? "`";
      const end = text.indexOf(ticks, at + ticks.length);
      if (end < 0 && !live) {
        plain += ticks;
        at += ticks.length;
        continue;
      }
      flush();
      const stop = end < 0 ? text.length : end;
      out.push({ ...style, code: true, text: text.slice(at + ticks.length, stop) });
      at = end < 0 ? text.length : end + ticks.length;
      continue;
    }
    const link = char === "[" ? LINK.exec(text.slice(at)) : null;
    if (link !== null) {
      const [whole, label = "", url = ""] = link;
      flush();
      inline(label, style, false, out);
      if (label !== url) {
        out.push({ ...style, dim: true, text: ` (${url})` });
      }
      at += whole.length;
      continue;
    }
    const mark = DELIMITERS.find((each) => text.startsWith(each, at));
    if (mark === undefined) {
      plain += char;
      at += 1;
      continue;
    }
    // A single one also needs a letter after it, so that a glob such as *.ts stays as written.
    const next = text[at + mark.length] ?? " ";
    const starts = mark.length === 1 ? WORD.test(next) || next === "`" : /\S/.test(next);
    const opens = starts && !WORD.test(text[at - 1] ?? " ");
    const end = opens ? closing(text, at + mark.length, mark) : -1;
    if (!opens || (end < 0 && !live)) {
      plain += mark;
      at += mark.length;
      continue;
    }
    flush();
    const stop = end < 0 ? text.length : end;
    inline(text.slice(at + mark.length, stop), { ...style, ...ADDS[mark] }, end < 0, out);
    at = end < 0 ? text.length : end + mark.length;
  }
  flush();
}

// Where `mark` closes after `from`, or -1. Code inside is skipped: a star in `a*b` closes nothing.
function closing(text: string, from: number, mark: Delimiter): number {
  for (let at = from + 1; at < text.length; at++) {
    if (text[at] === "\\") {
      at += 1;
    } else if (text[at] === "`") {
      const ticks = /^`+/.exec(text.slice(at))?.[0] ?? "`";
      const end = text.indexOf(ticks, at + ticks.length);
      at = (end < 0 ? at : end) + ticks.length - 1;
    } else if (text.startsWith(mark, at) && /\S/.test(text[at - 1] ?? " ")) {
      const after = text[at + mark.length] ?? " ";
      // A single star or underscore that is half of a double one does not close.
      const half = mark.length === 1 && (after === mark || text[at - 1] === mark);
      if (!half && !WORD.test(after)) {
        return at;
      }
    }
  }
  return -1;
}

function widthOf(lead: string): number {
  return lead.replace(/\t/g, "    ").length;
}
