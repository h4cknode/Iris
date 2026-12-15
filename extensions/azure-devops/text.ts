/**
 * What the Azure DevOps tools share when they put a result in words: what they were given, how
 * much fits in one result, and the note that says how to read on. Nothing is cut where the agent
 * cannot tell. An extension stands alone, so this is its own copy of what the Git one also has.
 */

/**
 * The most one result holds, in characters. Iris cuts the middle out of a result longer than
 * 30,000: staying under it is what lets a tool stop where it can say how to read on.
 */
export const ROOM = 28_000;
/** How many lines of a file, a patch or a blame one call shows. */
export const PAGE = 400;

/** The fields a tool was given. Every one is text, and one left out is empty. */
export type Input = Record<string, string>;

/** What the model sent, as text fields with no space around them. */
export function fieldsOf(given: unknown): Input {
  if (typeof given !== "object" || given === null || Array.isArray(given)) {
    throw new Error("The input must be an object of text fields.");
  }
  const fields: Input = {};
  for (const [name, value] of Object.entries(given)) {
    fields[name] = typeof value === "string" ? value.trim() : String(value ?? "");
  }
  return fields;
}

/** A whole number given as text: `fallback` when empty, refused when not from `least` to `most`. */
export function numberOf(input: Input, field: string, fallback: number, least: number, most: number): number {
  const said = input[field] ?? "";
  if (said === "") {
    return fallback;
  }
  const value = Number(said);
  if (!/^\d+$/.test(said) || value < least || value > most) {
    throw new Error(`"${field}" is a whole number from ${least} to ${most}, or empty for ${fallback}.`);
  }
  return value;
}

/** As many of `lines` as fit in a result, up to `most`. A line longer than the room is cut, and says so. */
export function fitting(lines: readonly string[], most = PAGE): string[] {
  const kept: string[] = [];
  let used = 0;
  for (const line of lines.slice(0, most)) {
    if (kept.length > 0 && used + line.length + 1 > ROOM) {
      break;
    }
    const whole = line.length <= ROOM;
    const note = `[this line has ${line.length} characters: the rest is cut]`;
    kept.push(whole ? line : `${line.slice(0, ROOM)} ${note}`);
    used += line.length + 1;
  }
  return kept;
}

/** The lines of a text, without the empty one a final line end would add. */
export function linesOf(text: string): string[] {
  const whole = text.endsWith("\n") ? text.slice(0, -1) : text;
  return whole === "" ? [] : whole.split("\n");
}

/**
 * Lines `first` on of `text`, as many as fit, with a note that says how to read on when there are
 * more: `onward` is told the next line and names the field to give it in. `numbered` puts each
 * line's number before it, as reading a file does.
 */
export function paged(
  text: string,
  first: number,
  numbered: boolean,
  onward?: (next: number) => string,
): string {
  const lines = linesOf(text);
  if (first > lines.length) {
    throw new Error(`There are ${lines.length} lines: line ${first} is past the end.`);
  }
  const wanted = lines.slice(first - 1).map((line, index) => (numbered ? `${first + index}\t${line}` : line));
  const kept = fitting(wanted);
  const last = first + kept.length - 1;
  if (last >= lines.length) {
    return kept.join("\n");
  }
  const how = onward?.(last + 1) ?? `use offset ${last + 1}`;
  return `${kept.join("\n")}\n[lines ${first}-${last} of ${lines.length}. To read on, ${how}.]`;
}

/** The rows of a list, as many as fit and at most `most`, with a note on how to see the rest. */
export function listed(rows: readonly string[], most: number, narrow: string): string {
  const kept = fitting(rows, most);
  const left = rows.length - kept.length;
  return left === 0 ? kept.join("\n") : `${kept.join("\n")}\n[${left} more are not shown: ${narrow}.]`;
}

/** A moment as a person reads it, in the time of this machine: 2026-12-09 17:03. */
export function stamp(at: Date): string {
  const two = (value: number): string => String(value).padStart(2, "0");
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `${day} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** A moment Azure DevOps gave, as a person reads it. Empty when it gave none. */
export function day(iso: string | undefined): string {
  return iso === undefined || iso === "" || Number.isNaN(Date.parse(iso)) ? "" : stamp(new Date(iso));
}

/** How long something took, from its two moments: 4m 12s. Empty while it has not ended. */
export function took(from: string | undefined, to: string | undefined): string {
  const seconds = Math.round((Date.parse(to ?? "") - Date.parse(from ?? "")) / 1000);
  if (Number.isNaN(seconds) || seconds < 0) {
    return "";
  }
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60)];
  const shown = hours > 0 || minutes > 0 ? `${minutes}m` : "";
  const parts = [hours > 0 ? `${hours}h` : "", shown, `${seconds % 60}s`];
  return parts.filter((part) => part !== "").join(" ");
}

/** What a person wrote in Azure DevOps, which keeps it as a web page, put back in plain words. */
export function plain(html: string | undefined): string {
  const text = (html ?? "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<\/\s*(p|div|h[1-6]|tr|ul|ol|pre)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&");
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** A long text kept to `most` characters, with a note that says how much of it is left out. */
export function cut(text: string, most: number, what: string): string {
  const left = text.length - most;
  const note = `[${what} has ${left} more characters: they are cut here.]`;
  return left <= 0 ? text : `${text.slice(0, most)}\n${note}`;
}

/** The first line of a text: the subject of a commit's message. */
export function firstLine(text: string | undefined): string {
  return (text ?? "").split("\n")[0]?.trim() ?? "";
}
