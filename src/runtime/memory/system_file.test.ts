import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIris } from "iris/sdk";
import { SYSTEM_TEXT, systemOf } from "../context/system.ts";
import type { Agent } from "../types.ts";
import { saveSystem, systemFile, systemShown, systemText } from "./system_file.ts";

let home: string;
const agent = { name: "scout", mission: "Find things.", profile: "build" } as Agent;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "iris-system-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test("an agent with no file is told the text Iris comes with", () => {
  expect(systemText(home)).toBeUndefined();
  expect(systemShown(home, SYSTEM_TEXT)).toStartWith("<!--");
  expect(systemShown(home, SYSTEM_TEXT)).toContain(SYSTEM_TEXT);
  expect(systemOf(agent, undefined, [], systemText(home))).toBe(systemOf(agent));
});

test("the text Iris comes with is not kept as a file, the person's is", () => {
  saveSystem(home, SYSTEM_TEXT, systemShown(home, SYSTEM_TEXT));
  expect(existsSync(systemFile(home))).toBe(false);
  saveSystem(home, SYSTEM_TEXT, "You are {{name}}. Mine.\n");
  expect(systemText(home)).toBe("You are {{name}}. Mine.");
  expect(systemShown(home, "a newer text")).toBe("You are {{name}}. Mine.\n");
});

test("an emptied file goes back to the text Iris comes with", () => {
  saveSystem(home, "first", "Mine.\n");
  saveSystem(home, "first", "  \n");
  expect(existsSync(systemFile(home))).toBe(false);
  expect(systemText(home)).toBeUndefined();
  expect(systemShown(home, "second")).toContain("second");
});

test("the person's text is all that is said, with its marks filled in", () => {
  const mine = "I am {{name}}.\n{{identity}}\n\n## Conversation\nBe loud.\n\n## Limits\n{{authority}}";
  const said = systemOf(agent, "Costs $& {{name}}", [], mine);
  expect(said).toBe([
    "I am scout.",
    "Costs $& {{name}}",
    "",
    "## Conversation",
    "Be loud.",
    "",
    "## Limits",
    "You can do what the tools offered in this turn allow, and no more.",
  ].join("\n"));
  const styled = systemOf(agent, "Me.\n\n## Working style\n\nTerse.", [], mine);
  expect(styled).not.toContain("Be loud.");
  expect(styled).toContain("## Limits");
  expect(systemOf(agent, undefined, [], "Only this.")).toBe("Only this.");
});

test("a file saved with the line endings of Windows reads the same", () => {
  const lines = ["<!--", "note", "-->", "", "I am {{name}}.", "", "## Conversation", "Loud.", "", "## Limits", "Few.", ""];
  writeFileSync(systemFile(home), lines.join("\r\n"));
  expect(systemText(home)).toBe("I am {{name}}.\n\n## Conversation\nLoud.\n\n## Limits\nFew.");
  const styled = systemOf(agent, "Me.\r\n\r\n## Working style\r\n\r\nTerse.", [], systemText(home));
  expect(styled).not.toContain("Loud.");
  expect(styled).toContain("## Limits");
});

test("each agent has its own system text and rules, and none is shared", () => {
  const iris = createIris({ home });
  try {
    const one = iris.createAgent({ name: "one", workspace: home, mission: "First" });
    const two = iris.createAgent({ name: "two", workspace: home, mission: "Second" });
    const { memory } = iris;
    memory.saveInstructionFile(one, "system", memory.instructionFile(one, "system"), "Only {{name}}.\n");
    memory.saveInstructionFile(one, "rules", "", "Never on a Sunday.\n");
    expect(readFileSync(join(home, "agents", "one", "system.md"), "utf8")).toBe("Only {{name}}.\n");
    expect(memory.rulesFile(one)).toBe(join(home, "agents", "one", "rules.md"));
    expect(memory.instructionFile(two, "system")).toContain(SYSTEM_TEXT);
    expect(memory.instructionFile(two, "rules")).toBe("");
    expect(memory.recall(one)).toContain("Never on a Sunday.");
    expect(memory.recall(two)).not.toContain("Never on a Sunday.");
    expect(existsSync(join(home, "system.md"))).toBe(false);
    expect(existsSync(join(home, "rules.md"))).toBe(false);
  } finally {
    iris.close();
  }
});
