/**
 * The tools an agent keeps its memory with. Each does one mechanical thing to one entry: save it,
 * correct it, say it no longer holds, move it out of what is always shown. Iris, not the agent,
 * writes beside an entry the day and what woke the run that saved it, so that a person who opens
 * the file can tell what they said from what the agent read somewhere.
 */
import type { RunInput, Tool, ToolSchema } from "../types.ts";
import type { Entry } from "./entries.ts";
import { MAX_ALSO, MAX_ENTRY, MAX_NAME, MAX_TOPIC_ENTRY } from "./entries.ts";
import { alsoOf, nameOf, today, wordsOf } from "./entries.ts";
import type { Stores } from "./stores.ts";
import { BUDGET, isCore, moreOf } from "./stores.ts";

const ABOUT = 'Where: "person", "notes", or the name of a topic, in lowercase letters, digits and ' +
  `dashes, at most ${MAX_NAME} characters.`;
const OLD = "Enough of the entry's words, quoted exactly, to tell it apart. Leave out its key and day.";

/** What woke the run, as a memory records it: "you" for a message of the person. */
export function originOf(input?: RunInput): string | undefined {
  const events = input?.events ?? [];
  if (events.some((event) => event.type === "message")) return "you";
  const first = events[0]?.type;
  return first === "timer" || first === "news" || first === "agent" ? first : undefined;
}

/** The tools over one agent's `stores`, in a run that `origin` woke. */
export function keepTools(stores: Stores, origin?: string): Tool[] {
  const about = (given: unknown): string => {
    const name = String(given ?? "").trim();
    if (name === "instructions" || name === "identity") {
      throw new Error("Those are the person's: only they change them. Use person for what they tell you.");
    }
    return isCore(name) ? name : nameOf(name, "A topic's name");
  };
  const core = (given: unknown) => {
    const name = about(given);
    if (!isCore(name)) {
      throw new Error('Only "person" and "notes" are always before you: shelve moves from those.');
    }
    return name;
  };
  const entry = (where: string, text: unknown): Entry =>
    ({ text: wordsOf(text, isCore(where) ? MAX_ENTRY : MAX_TOPIC_ENTRY), saved: today(), origin });
  const given = (value: unknown): string | undefined => {
    const text = String(value ?? "").trim();
    return text === "" ? undefined : text;
  };

  return [
    {
      name: "remember",
      needs: "read",
      description:
        "Save one entry to your memory. You forget everything between conversations except your " +
        "memory, so save as you go, without being asked: a conversation can end at any moment. " +
        "Two files are before you in every run, for what you need every time. About \"person\": " +
        "what the person tells you of themselves, a preference, a correction, how they like " +
        "things done. About \"notes\": the few facts and conventions of the work you must always " +
        "have at hand. Everything else goes in a topic: give its name as about, such as " +
        "supplier-contracts, and the entry is kept there with no limit of room. Your topics are " +
        "listed before you, and recall reads and searches them. Give a key to a fact that will " +
        "change, such as an address, a price or where something stands: saving it again under " +
        "the same key puts the new value in its place and keeps the old one as history. Keep the " +
        "person's own words and the dates they gave. Do not save what is obvious, what only " +
        "matters to this conversation, or secrets such as passwords, keys and tokens.",
      input: fields(["about", "text"], {
        about: ABOUT,
        text: `The entry, in one line: at most ${MAX_ENTRY} characters in person and notes, ` +
          `${MAX_TOPIC_ENTRY} in a topic.`,
        key: `Optional. The name of a fact that changes, in lowercase letters, digits and dashes, ` +
          `at most ${MAX_NAME} characters.`,
        also: "Optional. Other words someone might look for it by: names, another way to say it, " +
          `the question it answers. At most ${MAX_ALSO} characters.`,
        holds: "Optional, when the entry starts a new topic: what that topic holds, in one line.",
      }),
      async run(input) {
        const where = about(input.about);
        // What a program brought is not the person speaking: it does not write what is always shown.
        const kept = origin === "news" && isCore(where) ? moreOf(where) : where;
        const key = given(input.key) ? { key: nameOf(input.key, "A key") } : {};
        const also = alsoOf(input.also) ? { also: alsoOf(input.also) } : {};
        const made = { ...entry(where, input.text), ...key, ...also };
        const done = stores.add(kept, made, given(input.holds) && wordsOf(input.holds, MAX_ENTRY));
        return kept === where ? done
          : `${done} A run that a program woke does not write ${where}: it is kept beside it.`;
      },
    },
    {
      name: "revise",
      needs: "read",
      description:
        "Correct one entry: replace a passage of it with another. Use it for an entry that has no " +
        "key, or to fix how one is worded. The entry as it was is kept as history. A fact with a " +
        "key that changed is saved again with remember under that key.",
      input: fields(["about", "old", "new"], {
        about: ABOUT,
        old: "The passage to replace, quoted exactly. It must be in one entry only.",
        new: "The text that takes its place.",
      }),
      async run(input) {
        const where = about(input.about);
        const make = (text: string): Entry => entry(where, text);
        return stores.change(where, String(input.old ?? ""), String(input.new ?? ""), make);
      },
    },
    {
      name: "forget",
      needs: "read",
      description:
        "Say that an entry no longer holds. It leaves what is current and is kept as history, " +
        "where a search still finds it, marked with the day it stopped holding. Set erase to true " +
        "only for what should never have been saved, such as a secret: that is removed for good.",
      input: fields(["about", "old"], { about: ABOUT, old: OLD,
        erase: ["boolean", "True to remove it for good instead of keeping it as history."] }),
      async run(input) {
        return stores.drop(about(input.about), String(input.old ?? ""), input.erase === true);
      },
    },
    {
      name: "shelve",
      needs: "read",
      description:
        "Move an entry out of person or notes into a topic, word for word. It still holds: it is " +
        "only no longer before you in every run, and recall finds it. Use it when one of those " +
        `files is over its budget (${BUDGET.person} characters for person, ${BUDGET.notes} for ` +
        "notes), for what you do not need every time.",
      input: fields(["about", "old", "to"], {
        about: 'Which file it is in: "person" or "notes".',
        old: OLD,
        to: `The topic it goes to: lowercase letters, digits and dashes, at most ${MAX_NAME} characters.`,
        holds: "Optional, when it starts a new topic: what that topic holds, in one line.",
      }),
      async run(input) {
        const topic = nameOf(input.to, "A topic's name");
        const holds = given(input.holds) && wordsOf(input.holds, MAX_ENTRY);
        return stores.shelve(core(input.about), String(input.old ?? ""), topic, holds);
      },
    },
  ];
}

// The inputs of a tool: the `required` ones, then any other that is described. All are text
// unless said otherwise.
function fields(required: string[], described: Record<string, string | [string, string]>): ToolSchema {
  const properties: ToolSchema["properties"] = {};
  for (const [name, said] of Object.entries(described)) {
    const [type, description] = typeof said === "string" ? ["string", said] : said;
    properties[name] = { type: type as "string" | "boolean", description };
  }
  return { type: "object", properties, required, additionalProperties: false };
}
