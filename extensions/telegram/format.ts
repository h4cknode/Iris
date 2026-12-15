/**
 * How what an agent writes is marked for Telegram. A bot's text is shown exactly as it is sent
 * unless the message says how it is marked, so the Markdown a model writes by habit would reach
 * the person as stars and backticks. What Telegram can show is turned into its HTML: bold, italic,
 * struck-out words, code, a block of code, a heading, a link, a quotation. What it cannot show is
 * given a shape a phone reads well: a list gets bullets, a table becomes one line for each row.
 *
 * Telegram takes code only bare, inside no other mark, so code is set aside first and put back
 * last, and no mark is ever opened around it. A star or an underscore inside a word is part of a
 * name (my_gmail_watch), not emphasis, and an address is never read for marks at all.
 */

// What is set aside while the rest is read: code, a link, an address. Each leaves a number between
// two characters no text holds, and comes back as HTML or, inside a link, as the words it held.
const OPEN = "";
const CLOSE = "";
const HELD = new RegExp(`(${OPEN}\\d+${CLOSE})`);
const EVERY_HELD = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");
type Held = { html: string; plain: string };

const FENCE = /```[^\n`]*\n([\s\S]*?)\n?```/g;
const CODE = /`([^`\n]+)`/g;
const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
const ADDRESS = /https?:\/\/[^\s<>]+/g;
const BOLD = /\*\*(?=\S)([^\n]+?)(?<=\S)\*\*/g;
const STRUCK = /~~(?=\S)([^~\n]+?)(?<=\S)~~/g;
// Emphasis stands apart from the words around it: a star or an underscore inside a word is not one.
const STARRED = /(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])/g;
const UNDERLINED = /(?<=^|[\s(])_(?=[^\s_])([^_\n]+?)(?<=[^\s_])_(?=$|[\s.,;:!?)])/gm;
const HEADING = /^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm;
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm;
const TICKED = /^([ \t]*)[-*+][ \t]+\[([ xX])\][ \t]+/gm;
const BULLET = /^([ \t]*)[-*+][ \t]+/gm;
// A table's second line, which is what tells a table from a line that merely holds a bar.
const RULED = /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/;

/**
 * The text as Telegram's HTML, or null when it holds nothing Telegram would show differently: it
 * is then sent as it is, with nothing escaped.
 */
export function marked(text: string): string | null {
  const held: Held[] = [];
  let found = false;
  const aside = (html: string, plain: string, counts = true): string => {
    found ||= counts;
    held.push({ html, plain });
    return `${OPEN}${held.length - 1}${CLOSE}`;
  };
  const back = (words: string, as: keyof Held): string => {
    return words.replace(EVERY_HELD, (_, at: string) => held[Number(at)]?.[as] ?? "");
  };
  // Never around what is set aside: Telegram shows code and links only outside other marks.
  const span = (tag: string, words: string): string => {
    found = true;
    const wrapped = (part: string): string => {
      return part.trim() === "" || HELD.test(part) ? part : `<${tag}>${part}</${tag}>`;
    };
    return words.split(HELD).map(wrapped).join("");
  };

  let work = text.replaceAll(OPEN, "").replaceAll(CLOSE, "");
  work = work.replace(FENCE, (_, code: string) => aside(`<pre>${escaped(code)}</pre>`, code));
  work = work.replace(CODE, (_, code: string) => aside(`<code>${escaped(code)}</code>`, code));
  work = work.replace(LINK, (_, words: string, address: string) => {
    const named = back(words, "plain").replace(/\*\*|~~/g, "");
    const to = escaped(address).replace(/"/g, "&quot;");
    return aside(`<a href="${to}">${escaped(named)}</a>`, named);
  });
  work = work.replace(ADDRESS, (address) => aside(escaped(address), address, false));
  work = escaped(work);

  // What Telegram has no mark for is given a shape instead: a table, a rule, a list.
  const written = work;
  work = tabled(work);
  work = work.replace(RULE, "———");
  work = work.replace(TICKED, (_, indent: string, tick: string) => {
    return `${indent}${tick === " " ? "☐" : "☑"} `;
  });
  work = work.replace(BULLET, (_, indent: string) => `${indent}• `);
  found ||= work !== written;
  work = work.replace(HEADING, (_, words: string) => span("b", words.replace(/\*\*/g, "")));
  work = quoted(work, () => {
    found = true;
  });
  work = work.replace(BOLD, (_, words: string) => span("b", words));
  work = work.replace(STRUCK, (_, words: string) => span("s", words));
  work = work.replace(STARRED, (_, words: string) => span("i", words));
  work = work.replace(UNDERLINED, (_, words: string) => span("i", words));
  return found ? back(work, "html") : null;
}

/**
 * A text in pieces of at most `longest` characters, each ending where a reader would stop: at a
 * blank line, else at the end of a line, else between two words. A piece is never cut in its first
 * half for that, which would make crumbs of a long line.
 */
export function pieces(text: string, longest: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > longest) {
    const head = rest.slice(0, longest);
    const ends = ["\n\n", "\n", " "].map((end) => head.lastIndexOf(end));
    const cut = ends.find((at) => at >= longest / 2) ?? longest;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  return rest === "" ? parts : [...parts, rest];
}

// A table as lines a phone can show: one for each row, its first cell in bold, and each further
// cell under the name its column has. Telegram has no table, and a wide one in fixed letters wraps.
function tabled(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? "";
    const under = lines[at + 1] ?? "";
    const names = cells(line);
    const table = line.includes("|") && RULED.test(under) && cells(under).length === names.length;
    if (!table || names.length < 2) {
      out.push(line);
      continue;
    }
    // Two columns say what they hold once, above the rows. More say it in every row.
    if (names.length === 2) {
      out.push(`**${names.map((name) => name.replace(/\*\*/g, "")).join(" — ")}**`);
    }
    for (at += 2; at < lines.length && (lines[at] ?? "").includes("|"); at += 1) {
      out.push(rowOf(names, cells(lines[at] ?? "")));
    }
    at -= 1;
  }
  return out.join("\n");
}

// One row of a table on one line. The marks a model puts on a cell would be lost on it.
function rowOf(names: readonly string[], row: readonly string[]): string {
  const [first = "", ...others] = row.map((cell) => cell.replace(/\*\*/g, ""));
  const named = others.flatMap((cell, at) => {
    const name = (names[at + 1] ?? "").replace(/\*\*/g, "");
    return cell === "" ? [] : [names.length > 2 && name !== "" ? `${name}: ${cell}` : cell];
  });
  const head = first === "" ? "" : `**${first}**`;
  return `• ${[head, named.join(" · ")].filter((part) => part !== "").join(" — ")}`;
}

// The cells of one line of a table, without the bars at its two ends.
function cells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split("|").map((cell) => cell.trim());
}

// Lines that begin with ">" one after another are one quotation. The text is escaped by now.
function quoted(text: string, mark: () => void): string {
  const out: string[] = [];
  let quote: string[] = [];
  const close = (): void => {
    if (quote.length > 0) {
      mark();
      out.push(`<blockquote>${quote.join("\n")}</blockquote>`);
      quote = [];
    }
  };
  for (const line of text.split("\n")) {
    const said = /^[ \t]*&gt; ?(.*)$/.exec(line);
    if (said === null) {
      close();
      out.push(line);
    } else {
      quote.push(said[1] ?? "");
    }
  }
  close();
  return out.join("\n");
}

// The three characters that Telegram's HTML would take for a tag or an entity.
function escaped(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
