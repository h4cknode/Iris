import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Conversation, sessionOption } from "./history.ts";
import { PIN } from "./palette.ts";
import { pinsOf, setTitle, titleOf, titleText, titlesOf, TITLE_MAX, togglePin } from "./session_names.ts";

const home = mkdtempSync(join(tmpdir(), "iris-names-"));
const iris = { home };
afterAll(() => rmSync(home, { recursive: true, force: true }));

test("a title is kept on one line, without what a terminal would obey, no longer than a row", () => {
  expect(titleText("  the \x1b[31mred\x1b[0m\n one\t ")).toBe("the red one");
  expect(titleText("x".repeat(500))).toHaveLength(TITLE_MAX);
});

test("a conversation is named, named again, and loses its name with an empty one", () => {
  expect(titleOf(iris, "s1")).toBeNull();
  expect(setTitle(iris, "s1", " Invoices \n export ")).toBe("Invoices export");
  expect(setTitle(iris, "s2", "Other")).toBe("Other");
  expect(titlesOf(iris)).toEqual({ s1: "Invoices export", s2: "Other" });
  expect(setTitle(iris, "s1", "Invoices")).toBe("Invoices");
  expect(setTitle(iris, "s2", "   ")).toBeNull();
  expect(titlesOf(iris)).toEqual({ s1: "Invoices" });
});

test("a pin is put and taken away by agent, the newest first", () => {
  expect(pinsOf(iris, "a")).toEqual([]);
  expect(togglePin(iris, "a", "s1")).toBe(true);
  expect(togglePin(iris, "a", "s2")).toBe(true);
  expect(togglePin(iris, "b", "s9")).toBe(true);
  expect(pinsOf(iris, "a")).toEqual(["s2", "s1"]);
  expect(togglePin(iris, "a", "s2")).toBe(false);
  expect(togglePin(iris, "a", "s1")).toBe(false);
  expect(pinsOf(iris, "a")).toEqual([]);
  expect(pinsOf(iris, "b")).toEqual(["s9"]);
});

test("a file that cannot be read says nothing, and writing leaves nothing beside it", () => {
  writeFileSync(join(home, "titles.json"), "{ not json");
  expect(titlesOf(iris)).toEqual({});
  writeFileSync(join(home, "pins.json"), JSON.stringify(["a list"]));
  expect(pinsOf(iris, "a")).toEqual([]);
  setTitle(iris, "s1", "Again");
  expect(titlesOf(iris)).toEqual({ s1: "Again" });
  expect(readdirSync(home).filter((name) => name.endsWith(".tmp"))).toEqual([]);
});

test("the row of a conversation shows its pin and its title, and is still found by its first line", () => {
  const at = "2026-11-15T22:12:00.000Z";
  const session: Conversation = { sessionId: "s1", at, first: "export the invoices" };
  const plain = sessionOption(session, { pinned: false });
  expect(plain.label.startsWith("  ")).toBe(true);
  expect(plain.detail).toBe("export the invoices");
  expect(plain.terms).toBe("");
  const named = sessionOption(session, { pinned: true, title: "Invoices", question: "which month?" });
  expect(named.label.startsWith(`${PIN} `)).toBe(true);
  expect(named.detail).toBe("? Invoices · which month?");
  expect(named.terms).toBe("pinned export the invoices");
});
