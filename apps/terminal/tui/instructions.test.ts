import { expect, test } from "bun:test";
import type { Agent } from "../../../src/runtime/types.ts";
import { instructionKeys, instructionsOf, ruleEdited, ruleRemoved, rulesOf } from "./instructions.ts";

// A rules.md a person wrote by hand: a heading, two kinds of mark, a rule on two lines, a paragraph.
const FILE = "# House rules\n\n- Never on a Sunday.\n* Ask before\n  you pay.\n\n" +
  "Write in Italian.\n\n  - indented\n";

test("each bullet and each paragraph is a rule; a heading is not, and lines under a rule go on it", () => {
  expect(rulesOf(FILE).map((rule) => rule.text)).toEqual([
    "Never on a Sunday.", "Ask before you pay.", "Write in Italian.", "indented",
  ]);
  expect(rulesOf("")).toEqual([]);
  expect(rulesOf("- one\n")).toEqual([{ text: "one", from: 0, to: 1 }]);
});

test("rewording a rule changes its lines and no other, and keeps its mark and indent", () => {
  const rules = rulesOf(FILE);
  expect(ruleEdited(FILE, rules[1]!, " Ask before\nyou buy. ")).toBe(
    "# House rules\n\n- Never on a Sunday.\n* Ask before you buy.\n\nWrite in Italian.\n\n  - indented\n");
  expect(ruleEdited(FILE, rules[2]!, "Scrivi in italiano.")).toContain("\n\nScrivi in italiano.\n\n");
  expect(ruleEdited(FILE, rules[3]!, "still indented")).toEndWith("\n  - still indented\n");
});

test("taking a rule away leaves the rest as it was, and no hole where it stood alone", () => {
  const rules = rulesOf(FILE);
  expect(ruleRemoved(FILE, rules[0]!)).toBe(
    "# House rules\n\n* Ask before\n  you pay.\n\nWrite in Italian.\n\n  - indented\n");
  expect(ruleRemoved(FILE, rules[2]!)).toBe(
    "# House rules\n\n- Never on a Sunday.\n* Ask before\n  you pay.\n\n  - indented\n");
  expect(ruleRemoved("- one\n- two\n", rulesOf("- one\n- two\n")[1]!)).toBe("- one\n");
  expect(ruleRemoved("- one\n", rulesOf("- one\n")[0]!)).toBe("");
});

test("what was read is the same object until a file changes, and a failure is said, not thrown", () => {
  const files: Record<string, string> = { rules: "- one\n", workspace: " local \n" };
  const iris = { memory: { instructionFile: (_: Agent, scope: string) => {
    const text = files[scope];
    if (text === undefined) throw new Error("no such file");
    return text;
  } } };
  const agent = {} as Agent;
  const first = instructionsOf(null, iris, agent);
  expect(first.rules.map((rule) => rule.text)).toEqual(["one"]);
  expect(first.local).toBe("local");
  expect(instructionsOf(first, iris, agent)).toBe(first);
  files.rules = "- one\n- two\n";
  expect(instructionsOf(first, iris, agent).rules).toHaveLength(2);
  delete files.workspace;
  delete files.rules;
  expect(instructionsOf(first, iris, agent)).toEqual({
    original: "", rules: [], local: "(no such file)", unread: "no such file",
  });
});

test("the keys offer to change a row only when it is a rule", () => {
  const keys = (opened: boolean, rule: boolean) => instructionKeys(opened, rule).map(([key]) => key);
  expect(keys(false, true)).toEqual(["↑↓", "enter", "n", "e", "d", "esc"]);
  expect(keys(false, false)).toEqual(["↑↓", "enter", "n", "esc"]);
  expect(keys(true, true)).toEqual(["e", "d", "↑↓", "esc"]);
  expect(keys(true, false)).toEqual(["↑↓", "esc"]);
});
