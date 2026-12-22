/**
 * The tool that changes part of a file. The passage to replace must stand in the file once, as it
 * was given. Only what no reader sees is forgiven: the spaces at the end of a line, and how a line
 * ends. Anything else is not guessed at: the model is shown the nearest passage the file has, so
 * that it can give it word for word without reading the file again.
 */
import { relative, resolve } from "node:path";
import { PATH, place, textOf } from "./files.ts";
import { schema } from "./tool.ts";
import type { Tool } from "./tool.ts";

// The longest passage shown to a model that gave one the file does not have, and the most places
// named to one whose passage stands in several.
const NEAREST_SHOWN = 4_000;
const PLACES_NAMED = 10;
// How much of what was given has to stand in a passage for it to be the one that was meant.
const NEAR = 0.5;
// Letters that look alike, each with the plain one a model writes in its place.
const ALIKE: [RegExp, string][] = [[/[‘’‚‛′]/g, "'"], [/[“”„‟″]/g, '"'], [/[‐‑‒–—―−]/g, "-"]];

export const edit: Tool = {
  name: "edit",
  needs: "write",
  description:
    "Change part of a text file in the workspace: replace one passage with another. The passage " +
    "must appear exactly once, so include enough of the lines around it to make it unique. " +
    "Read the file first.",
  input: schema(
    {
      path: ["string", PATH],
      old: ["string", "The exact text to replace, as it is in the file."],
      new: ["string", "The text that takes its place. Empty removes the passage."],
    },
    ["path", "old", "new"],
  ),
  async run(input, root, _signal, fullAccess) {
    const path = fullAccess ? resolve(root, String(input.path)) : place(root, String(input.path));
    const text = await textOf(path);
    const old = String(input.old);
    let found = placesOf(text, old);
    if (found.length === 0) {
      found = placesOf(text, old.replace(/[ \t]+(?=\r?\n)/g, ""), "[ \\t]*");
    }
    const [passage] = found;
    if (passage === undefined) {
      throw new Error(`The text to replace is not in the file. ${nearest(text, old)}`);
    }
    if (found.length > 1) {
      const named = found.slice(0, PLACES_NAMED).map(({ index }) => text.slice(0, index).split("\n").length);
      const lines = named.join(", ") + (found.length > PLACES_NAMED ? "…" : "");
      const many = `The text to replace appears ${found.length} times, at lines ${lines}.`;
      throw new Error(`${many} Include more of the lines around it.`);
    }
    // In a file whose lines all end the Windows way, the new text is given the same line ends: read
    // shows lines without them, so the model writes plain ones.
    const windows = text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
    const given = String(input.new);
    const written = windows ? given.replace(/\r?\n/g, "\r\n") : given;
    const rest = text.slice(passage.index + passage[0].length);
    await Bun.write(path, text.slice(0, passage.index) + written + rest);
    const spaces = /[ \t]\r?\n/.test(passage[0]) && !/[ \t]\r?\n/.test(old);
    const note = spaces ? " Lines of the passage ended in spaces, which are gone with it." : "";
    return `Edited ${relative(root, path)}.${note}`;
  },
};

// Where `old` stands in `text`, its lines ending in either way, and after `more` when it is given.
function placesOf(text: string, old: string, more = ""): RegExpExecArray[] {
  const lines = old.split(/\r?\n/).map((line) => line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return old === "" ? [] : [...text.matchAll(new RegExp(lines.join(`${more}\\r?\\n`), "g"))];
}

// The passage of the file that holds most of the lines of `old`, whatever their spaces, in words
// for the model that gave `old`; or what to do when none comes near.
function nearest(text: string, old: string): string {
  const lines = text.split(/\r?\n/);
  const wanted = old.split(/\r?\n/).map(bare);
  const places = Map.groupBy(lines.keys(), (at) => bare(lines[at] ?? ""));
  // Each line of `old` that stands in the file speaks for where the passage would begin, as loud
  // as it is long: a lone bracket says little.
  const loud = new Map<number, number>();
  wanted.forEach((line, at) => {
    for (const place of line === "" ? [] : places.get(line) ?? []) {
      loud.set(place - at, (loud.get(place - at) ?? 0) + line.length);
    }
  });
  const [start = 0, share = 0] = [...loud].sort(([, one], [, other]) => other - one)[0] ?? [];
  const again = "Read it again: it must match exactly.";
  if (share === 0 || share < wanted.join("").length * NEAR) {
    return again;
  }
  const first = Math.max(0, start);
  const passage = lines.slice(first, start + wanted.length);
  const where = `Lines ${first + 1}-${first + passage.length} come nearest`;
  const shown = passage.join("\n");
  return shown.length > NEAREST_SHOWN ? `${where}. ${again}` : `${where}, and are exactly:\n${shown}`;
}

// A line without what a model most often gets wrong: its spaces, the number read shows before it,
// and which of several letters that look alike is used.
function bare(line: string): string {
  const plain = ALIKE.reduce((text, [these, one]) => text.replace(these, one), line.replace(/^\s*\d+\t/, ""));
  return plain.replace(/\s+/g, "");
}
