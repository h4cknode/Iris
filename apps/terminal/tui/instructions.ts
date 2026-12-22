/**
 * The rules of an agent as its panel shows them: each rule of its rules.md, and how the file reads
 * once one of them is changed or taken away. A person may have written that file by hand, with
 * headings, blank lines and marks of their own: a change touches the lines of its rule and leaves
 * every other line as it was. Pure but for `instructionsOf`, which reads through Iris.
 */
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent } from "../../../src/runtime/types.ts";
import { messageOf } from "./errors.ts";
import type { Hint } from "./layout.tsx";

/** One rule: its words on one line, and the lines of the file that hold it, `to` not included. */
export type Rule = { text: string; from: number; to: number };

/**
 * The rules of a rules.md, in the order of the file. A line that starts with "- " or "* " begins
 * one, and so does a line after a blank one; the lines under it go on with it. A heading is no rule.
 */
export function rulesOf(text: string): Rule[] {
  const rules: Rule[] = [];
  let open: Rule | null = null;
  for (const [at, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) {
      open = null;
      continue;
    }
    const item = /^[-*]\s+(.*)$/.exec(line);
    if (item !== null || open === null) {
      open = { text: item?.[1] ?? line, from: at, to: at + 1 };
      rules.push(open);
    } else {
      open.text += ` ${line}`;
      open.to = at + 1;
    }
  }
  return rules;
}

/** What a person typed as a rule, as it is kept: on one line. */
export function ruleWords(typed: string): string {
  return typed.replace(/\s+/g, " ").trim();
}

/** The file with `rule` reworded: one line in place of its lines, with the mark and indent it had. */
export function ruleEdited(text: string, rule: Rule, words: string): string {
  const lines = text.split("\n");
  const lead = /^\s*(?:[-*]\s+)?/.exec(lines[rule.from] ?? "")?.[0] ?? "";
  lines.splice(rule.from, rule.to - rule.from, lead + ruleWords(words));
  return lines.join("\n");
}

/** The file without `rule`. Where it stood alone between two blank lines, one of them goes with it. */
export function ruleRemoved(text: string, rule: Rule): string {
  const lines = text.split("\n");
  lines.splice(rule.from, rule.to - rule.from);
  const blank = (at: number): boolean => at < 0 || lines[at]?.trim() === "";
  if (rule.from < lines.length && blank(rule.from) && blank(rule.from - 1)) {
    lines.splice(rule.from, 1);
  }
  return lines.join("\n");
}

/**
 * What the panel shows of an agent: its rules.md as read, the rules in it, the conventions of its
 * workspace, and why the rules could not be read when they could not.
 */
export type Instructions = { original: string; rules: Rule[]; local: string; unread: string };

/** What `instructionsOf` asks of Iris. */
type Source = { memory: Pick<Iris["memory"], "instructionFile"> };

/**
 * The instructions of an agent now, read through Iris. When nothing has changed it is `was`
 * itself, so that a panel that asks again and again has nothing to draw again.
 */
export function instructionsOf(was: Instructions | null, iris: Source, agent: Agent): Instructions {
  let original = "";
  let unread = "";
  try {
    original = iris.memory.instructionFile(agent, "rules");
  } catch (error) {
    unread = messageOf(error);
  }
  let local: string;
  try {
    local = iris.memory.instructionFile(agent, "workspace").trim();
  } catch (error) {
    // Said in its row: a workspace file that cannot be read must not hide the rules.
    local = `(${messageOf(error)})`;
  }
  const same = was !== null && was.original === original && was.local === local && was.unread === unread;
  return same ? was : { original, rules: rulesOf(original), local, unread };
}

/** The keys of the panel: on the list or on one row opened, and whether that row is a rule to change. */
export function instructionKeys(opened: boolean, rule: boolean): Hint {
  const change = rule ? [["e", "edit"], ["d", "delete"]] as const : [];
  if (opened) {
    return [...change, ["↑↓", "scroll"], ["esc", "back"]];
  }
  return [["↑↓", "choose"], ["enter", "open"], ["n", "new"], ...change, ["esc", "back"]];
}
