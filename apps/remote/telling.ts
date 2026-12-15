/**
 * What a program wrote for an agent, in the few words a person needs to know what arrived. Many write
 * JSON, or a word to the agent and then JSON. It knows no program: what is the same each time says
 * nothing, so what differs from the others of the same source is shown. Pure.
 */

// The fields programs use to say what happened, the most telling first.
const FIELDS = ["title", "subject", "summary", "message", "text", "body", "event", "description"];
// How many other facts stand for one that uses none of them.
const FACTS = 3;

type Fact = { name: string; value: string };
/** `facts` says that the words are only facts, such as a count, and no sentence on what happened. */
export type Telling = { words: string; facts: boolean };

/** The words for each text of one source, in their order. */
export function tellingOf(texts: readonly string[]): Telling[] {
  const all = texts.map((text) => ({ text, facts: factsIn(text) }));
  const times = new Map<string, number>();
  for (const { facts } of all) {
    for (const key of new Set((facts ?? []).map(keyOf))) times.set(key, (times.get(key) ?? 0) + 1);
  }
  const everywhere = (fact: Fact): boolean => all.length > 1 && times.get(keyOf(fact)) === all.length;
  return all.map(({ text, facts }) => {
    if (facts === null) return { words: text, facts: false };
    const named = FIELDS.flatMap((field) => facts.find(({ name }) => name === field) ?? [])[0];
    if (named) return { words: named.value, facts: false };
    const own = facts.filter((fact) => !everywhere(fact) && !isCode(fact.value)).slice(0, FACTS);
    if (own.length > 0) return { words: own.map(wordsOf).join(" · "), facts: true };
    return { words: facts.find(({ value }) => value.includes(" "))?.value ?? text, facts: true };
  });
}

/** All of a text, as a person reads it: the words before its JSON, then a line for each fact. */
export function wholeOf(text: string): string {
  const read = readIn(text);
  if (read === null || read.facts.length === 0) return text.trim();
  const lines = read.facts.map(({ name, value }) => name === "" ? value : `${spaced(name)}: ${value}`);
  return [read.before.trim(), lines.join("\n")].filter((part) => part !== "").join("\n\n");
}

const keyOf = ({ name, value }: Fact): string => `${name} ${value}`;
// A value of more words needs no name beside it.
const wordsOf = ({ name, value }: Fact): string =>
  value.includes(" ") || name === "" ? value : `${spaced(name)}: ${value}`;
const spaced = (name: string): string =>
  name.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
// An id, a path or a moment: true, and of no use to a person here.
const isCode = (value: string): boolean =>
  /^\d{4}-\d\d-\d\d/.test(value) || (!value.includes(" ") && value.length > 8 && /\d|\//.test(value));

const factsIn = (text: string): Fact[] | null => readIn(text)?.facts ?? null;

// The facts of the JSON a text is, or ends with, and the words before it. Null when it is only words.
function readIn(text: string): { before: string; facts: Fact[] } | null {
  for (const { index } of text.matchAll(/[{[]/g)) {
    if (!/[}\]]\s*$/.test(text)) return null;
    try {
      return { before: text.slice(0, index), facts: [...factsOf(JSON.parse(text.slice(index)))] };
    } catch {
      // A bracket of the words before it: the next one may begin the JSON.
    }
  }
  return null;
}

// Every fact in a value with its name, in the order they are written. What is false or empty is none.
function* factsOf(value: unknown, name = ""): Generator<Fact> {
  if (typeof value === "string" || typeof value === "number") {
    if (String(value).trim() !== "") yield { name, value: String(value) };
  } else if (Array.isArray(value)) {
    for (const each of value) yield* factsOf(each, name);
  } else if (typeof value === "object" && value !== null) {
    for (const [field, inside] of Object.entries(value)) yield* factsOf(inside, field);
  }
}
