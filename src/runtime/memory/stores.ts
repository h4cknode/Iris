/**
 * Where an agent's memory is kept, and the only ways it changes. Two files are always before the
 * agent, `person.md` and `notes.md`: a short view, with a budget. Everything else is in topics,
 * `topics/<name>.md`: as many as needed, read on demand, with no budget. A topic is a Markdown
 * file a person can open and write in: its lines that begin with a dash are entries, and the rest
 * is theirs, kept as it is.
 *
 * Every change is mechanical: an entry is added, moved word for word, or marked as no longer
 * holding. Nothing here rewrites what was saved, and no model is asked to: a memory that is
 * summed up again and again loses what it held. An entry that stops holding is kept as history.
 * A new one never fails for lack of room: past twice its budget, a file always shown hands the
 * entry to the topic that holds what does not fit, where a search finds it.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Entry } from "./entries.ts";
import { entryFrom, lineOf, shown, today } from "./entries.ts";
import { replaceText } from "./instructions.ts";

/** How many characters of each file always shown are its budget. Past it, the agent is told. */
export const BUDGET = { person: 3_000, notes: 3_000 } as const;
/** How many times its budget a file always shown may hold before a new entry goes to a topic. */
export const CEILING = 2;
/** How many topics the agent is always shown by name: the ones that changed last. */
export const TOPICS_SHOWN = 30;

/** One of the two files always shown. */
export type Core = keyof typeof BUDGET;

/** One topic as it is listed: how much it holds, when it last changed, and what it is, in a line. */
export type Topic = { name: string; entries: number; size: number; changed: string; holds: string };

/** A piece of a topic that a search can find: an entry, or a line its person wrote. */
export type Piece = { topic: string; text: string; entry?: Entry };

// A line of a file: an entry, with the line it was read from in a topic, or anything else.
type Line = { entry: Entry; raw?: string } | { raw: string };

const DASH = /^\s*[-*]\s+(.*\S)\s*$/;

/** True for the two files always shown. Any other name is a topic. */
export const isCore = (about: string): about is Core => about === "person" || about === "notes";

/** The topic that holds what left a file always shown: what it was, and what did not fit. */
export const moreOf = (core: Core): string => `${core}-more`;

/** The memory kept in `folder`, an agent's own. */
export function createStores(folder: string) {
  const fileOf = (about: string): string => {
    if (/[\\/\0]/.test(about)) throw Error("Expected a topic name without a path");
    const dir = isCore(about) ? folder : join(folder, "topics");
    const path = join(dir, about + ".md");
    if ([folder, dir, path].some(p => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink())) {
      throw Error("Memory cannot follow a symbolic link");
    }
    return path;
  };

  const read = (about: string): Line[] => {
    if (!existsSync(fileOf(about))) return [];
    const lines = readFileSync(fileOf(about), "utf8").replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
    return lines.flatMap((line): Line[] => {
      const dash = DASH.exec(line);
      if (dash) return [{ entry: entryFrom(dash[1] ?? ""), ...(isCore(about) ? {} : { raw: line }) }];
      // In the two files always shown every line is an entry, as it always was.
      if (isCore(about)) return line.trim() === "" ? [] : [{ entry: entryFrom(line.trim()) }];
      return [{ raw: line }];
    });
  };
  const write = (about: string, lines: readonly Line[]): void => {
    mkdirSync(isCore(about) ? folder : join(folder, "topics"), { recursive: true, mode: 0o700 });
    const text = lines.map((line) => {
      if (!("entry" in line)) return line.raw;
      // An entry nobody changed is written back as it was found, to the letter: its indent too.
      const found = line.raw === undefined ? undefined : lineOf(entryFrom(DASH.exec(line.raw)?.[1] ?? ""));
      return found === lineOf(line.entry) ? (line.raw as string) : lineOf(line.entry);
    }).join("\n");
    replaceText(fileOf(about), text.replace(/\n+$/, "") + "\n");
  };
  const entriesOf = (lines: readonly Line[]): Entry[] =>
    lines.flatMap((line) => ("entry" in line ? [line.entry] : []));
  const current = (about: string): Entry[] => entriesOf(read(about)).filter((entry) => !entry.until);
  const sizeOf = (entries: readonly Entry[]): number => entries.map(shown).join("\n").length;

  // Add to a topic, which is made when it is first written to. `holds` is its one line of what it is.
  const put = (topic: string, entry: Entry, holds?: string): void => {
    const lines = read(topic);
    const said: Line[] = holds ? [{ raw: "" }, { raw: holds }] : [];
    const head: Line[] = [{ raw: `# ${topic}` }, ...said, { raw: "" }];
    write(topic, [...(lines.length === 0 ? head : lines), { entry }]);
  };
  // The one current entry that holds `quoted`. One that is exactly it wins over ones that contain it.
  const find = (about: string, lines: readonly Line[], quoted: string): Entry => {
    const live = entriesOf(lines).filter((entry) => !entry.until);
    // The agent reads an entry with its key and day beside it: a quote that took those along still finds it.
    const words = live.some((entry) => entry.text.includes(quoted)) ? quoted : bare(quoted);
    const exact = live.filter((entry) => entry.text === words);
    const found = exact.length > 0 ? exact : live.filter((entry) => entry.text.includes(words));
    if (words === "" || found.length === 0) {
      throw new Error(`No entry of ${about} holds that text. Quote its words exactly, without its key ` +
        `or day. It holds now:\n${numbered(live)}`);
    }
    if (found.length > 1) {
      throw new Error(`${found.length} entries of ${about} hold that text. Quote more of the one you mean.`);
    }
    return found[0] as Entry;
  };
  // Take an entry out of what holds now. In a topic it stays where it is, as history. A file
  // always shown holds only what holds: there it leaves for the topic that keeps what it was.
  const retire = (about: string, lines: readonly Line[], old: Entry, day: string): Line[] => {
    if (isCore(about)) {
      put(moreOf(about), { ...old, until: day });
      return lines.filter((line) => !("entry" in line) || line.entry !== old);
    }
    old.until = day;
    return [...lines];
  };
  // How full a file always shown is, and what to do when it is over.
  const state = (core: Core): string => {
    const live = current(core);
    const over = sizeOf(live) - BUDGET[core];
    if (over <= 0) return `${core} holds ${sizeOf(live)} of ${BUDGET[core]} characters.`;
    return `${core} is ${over} characters over its ${BUDGET[core]}: it is before you in every run, so ` +
      `shelve what need not be. It holds now:\n${numbered(live)}`;
  };

  /** The topics there are, the ones that changed last first, each with what it holds in a line. */
  const topics = (): Topic[] => {
    const dir = join(folder, "topics");
    const files = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".md")) : [];
    const listed = files.map((file) => {
      const name = file.slice(0, -".md".length);
      const lines = read(name);
      const live = entriesOf(lines).filter((entry) => !entry.until);
      // What it holds: the first line its person or the agent wrote of it, else its newest entry.
      const said = lines.find((line) => !("entry" in line) && !/^\s*(#|$)/.test(line.raw));
      const holds = (said && !("entry" in said) ? said.raw.trim() : live.at(-1)?.text) ?? "";
      const on = statSync(join(dir, file));
      return { name, entries: live.length, size: on.size, changed: today(on.mtime), holds };
    });
    // The ones that changed last come first. On one day, by name.
    return listed.sort((one, other) =>
      other.changed.localeCompare(one.changed) || one.name.localeCompare(other.name));
  
  };

  return {
    current,
    sizeOf,

    /** Save an entry. One with the key of a current entry takes its place, which becomes history. */
    add(about: string, entry: Entry, holds?: string): string {
      let lines = read(about);
      const live = entriesOf(lines).filter((each) => !each.until);
      if (live.some((each) => each.text === entry.text)) return "Already there: nothing changed.";
      const old = entry.key === undefined ? undefined : live.find((each) => each.key === entry.key);
      const replaced = old ? ` It takes the place of what was kept as ${entry.key}: ${old.text}` : "";
      if (old) lines = retire(about, lines, old, entry.saved ?? today());
      if (!isCore(about)) {
        if (lines.length === 0) put(about, entry, holds);
        else write(about, [...lines, { entry }]);
        return `Remembered in the topic ${about}.${replaced}`;
      }
      if (sizeOf([...entriesOf(lines), entry]) > BUDGET[about] * CEILING) {
        if (old) write(about, lines);
        put(moreOf(about), entry);
        return `Kept in the topic ${moreOf(about)}, where a search finds it: ${about} is full, and holds ` +
          `only what must be before you in every run. Shelve entries of it to make room.${replaced}`;
      }
      write(about, [...lines, { entry }]);
      return `Remembered.${replaced} ${state(about)}`;
    },

    /** Replace a passage of one entry. The entry as it was is kept as history. */
    change(about: string, quoted: string, passage: string, made: (text: string) => Entry): string {
      const lines = read(about);
      const old = find(about, lines, quoted);
      const cited = old.text.includes(quoted) ? quoted : bare(quoted);
      // A function, so that a "$" in the new text is not taken for a replacement pattern.
      const entry = { ...made(old.text.replace(cited, () => passage)), key: old.key, also: old.also };
      const at = lines.findIndex((line) => "entry" in line && line.entry === old);
      const kept = retire(about, lines, old, entry.saved ?? today());
      // In a file always shown it keeps its place. In a topic it follows what it was.
      kept.splice(isCore(about) ? at : kept.length, 0, { entry });
      write(about, kept);
      return `Revised. What it said before is kept as history.${isCore(about) ? " " + state(about) : ""}`;
    },

    /** Stop an entry from holding: it becomes history. With `erase` it is removed for good. */
    drop(about: string, quoted: string, erase: boolean): string {
      const lines = read(about);
      const old = find(about, lines, quoted);
      if (erase) {
        write(about, lines.filter((line) => !("entry" in line) || line.entry !== old));
        return "Erased for good.";
      }
      write(about, retire(about, lines, old, today()));
      const where = isCore(about) ? `the topic ${moreOf(about)}` : "its topic";
      const full = isCore(about) ? " " + state(about) : "";
      return `It no longer holds, and is kept as history in ${where}.${full}`;
    },

    /** Move an entry out of a file always shown into a topic, word for word. It still holds. */
    shelve(core: Core, quoted: string, topic: string, holds?: string): string {
      const lines = read(core);
      const entry = find(core, lines, quoted);
      put(topic, entry, holds);
      write(core, lines.filter((line) => !("entry" in line) || line.entry !== entry));
      return `Moved to the topic ${topic}, word for word. ${state(core)}`;
    },

    topics,

    /** A topic as it is on file, or null when there is none of that name. */
    topic(name: string): string | null {
      return existsSync(fileOf(name)) && !isCore(name) ? readFileSync(fileOf(name), "utf8").trim() : null;
    },

    /** Everything a search can find in the topics: each entry, and each line a person wrote. */
    pieces(): Piece[] {
      return topics().flatMap(({ name }) => read(name).flatMap((line): Piece[] => {
        if ("entry" in line) return [{ topic: name, text: line.entry.text, entry: line.entry }];
        return /^\s*(#\s*)?$/.test(line.raw) ? [] : [{ topic: name, text: line.raw.trim() }];
      }));
    },
  };
}

/** What the stores of one agent can do. */
export type Stores = ReturnType<typeof createStores>;

// A quote of an entry without the key and day the agent reads beside it.
function bare(quoted: string): string {
  return quoted.replace(/\s*\([^()]*\)$/, "");
}

function numbered(entries: readonly Entry[]): string {
  return entries.map((entry, index) => `${index + 1}. ${shown(entry).slice(2)}`).join("\n") || "(nothing)";
}
