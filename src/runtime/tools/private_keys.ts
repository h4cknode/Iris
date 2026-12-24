/**
 * Where a private key stands in a text, however a tool shows it: with its lines numbered, marked as added or
 * taken out, or after the name of their file, with its line ends written out, all in one line, or cut before
 * its end. The text is read once, piece by piece: one pattern for all of it would try some texts in more ways
 * than there is time for, and then give up and leave the keys that are in them.
 */
const BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g;
const END = /-{5,}END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/y;

// What stands around a line of a key: quotes, commas and the like, or line ends written out. Five dashes are
// the start of a mark.
const SIGNS = /(?:\\{1,8}[nrt]|(?!-----)[ \t\r"'`,;+>()[\]\\-])+/y;
// A line of a key has nothing after it but such signs: the path of a file goes on.
const LINE = /(?:[A-Za-z0-9+/=]|\\\/){16,}(?=[\s"'`,;+>()[\]\\<]|-----|$)/y;
const SHORT = /[A-Za-z0-9+/=]{1,15}/y;
const HEADER = /[A-Z][A-Za-z-]{1,20}: [^\n\\"']*/y;

const LONGEST_NAME = 300;

/** The same text, with `mark` in place of each private key. */
export function withoutPrivateKeys(text: string, mark: string): string {
  let kept = "";
  let from = 0;
  for (const { index, 0: begin } of text.matchAll(BEGIN)) {
    const before = asBefore(text.slice(Math.max(0, index - LONGEST_NAME), index));
    const end = endOfKey(text, index + begin.length, before);
    if (end === null) continue;
    kept += text.slice(from, index) + mark;
    from = end;
  }
  return kept + text.slice(from);
}

// What a tool puts before the first line of a key it puts before them all, such as the name of the file or
// the time: only the numbers in it, the space around them and the sign after them change.
function asBefore(before: string): RegExp {
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const shape = line.replace(/\d+|\s+|[^\w\s]/g, (each, at: number) => {
    if (/\d/.test(each)) return "\\d+";
    if (/\S/.test(each)) return /[:-]/.test(each) ? "[:-]" : `\\${each}`;
    // Two numbers with no space between them could be read in many ways.
    return /\d\s+\d/.test(line.slice(at - 1, at + each.length + 1)) ? "[^\\S\\n]+" : "[^\\S\\n]*";
  });
  return new RegExp(shape, "y");
}

// Where the key ends whose first mark ends at `at`: null when what follows is no key.
function endOfKey(text: string, at: number, before: RegExp): number | null {
  const past = (piece: RegExp): boolean => {
    piece.lastIndex = at;
    const found = piece.test(text) && piece.lastIndex > at;
    if (found) at = piece.lastIndex;
    return found;
  };
  let end: number | null = null;
  // Its last line may be a short one, and a sum of a few letters may follow it.
  let short = 0;
  for (;;) {
    if (text[at] === "\n") {
      at += 1;
      past(before);
    } else if (past(END)) {
      return end === null ? null : at;
    } else if (short === 0 && past(LINE)) {
      end = at;
    } else if (end !== null && short < 2 && past(SHORT)) {
      short += 1;
    } else if (!past(SIGNS) && !(end === null && past(HEADER))) {
      return end;
    }
  }
}
