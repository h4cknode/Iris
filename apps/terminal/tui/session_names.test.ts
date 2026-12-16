import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_SESSION_TITLE, openIris } from "../../../src/runtime/iris.ts";
import { type Conversation, sessionChoice, sessionOption } from "./history.ts";
import { PIN } from "./palette.ts";
import { pinsOf, setTitle, titleOf, titleText, titlesOf, togglePin } from "./session_names.ts";

const home = mkdtempSync(join(tmpdir(), "iris-names-"));
const iris = openIris({ home });
const a = iris.createAgent({ name: "a", mission: "Look", workspace: home });
const b = iris.createAgent({ name: "b", mission: "Look", workspace: home });
// A conversation is there once something was said in it.
for (const [agent, sessionId] of [[a, "s1"], [a, "s2"], [b, "s9"]] as const) {
  iris.terminal(agent, { sessionId, show: () => {} }).post(`first line of ${sessionId}`);
}
afterAll(() => {
  iris.close();
  rmSync(home, { recursive: true, force: true });
});

test("a title is kept on one line, without what a terminal would obey, no longer than a row", () => {
  expect(titleText("  the \x1b[31mred\x1b[0m\n one\t ")).toBe("the red one");
  expect(titleText("x".repeat(500))).toHaveLength(MAX_SESSION_TITLE);
});

test("a conversation is named, named again, and loses its name with an empty one", () => {
  expect(titleOf(iris, a.id, "s1")).toBeNull();
  expect(setTitle(iris, a.id, "s1", " Invoices \n export ")).toBe("Invoices export");
  expect(setTitle(iris, a.id, "s2", "Other")).toBe("Other");
  expect(setTitle(iris, a.id, "s2", "x".repeat(500))).toHaveLength(MAX_SESSION_TITLE);
  expect(setTitle(iris, a.id, "s2", "Other")).toBe("Other");
  expect(titlesOf(iris, a.id)).toEqual({ s1: "Invoices export", s2: "Other" });
  expect(titlesOf(iris, b.id)).toEqual({});
  expect(setTitle(iris, a.id, "s1", "Invoices")).toBe("Invoices");
  expect(titleOf(iris, a.id, "s1")).toBe("Invoices");
  expect(setTitle(iris, a.id, "s2", "   ")).toBeNull();
  expect(titlesOf(iris, a.id)).toEqual({ s1: "Invoices" });
});

test("a pin is put and taken away by agent, the newest first", () => {
  expect(pinsOf(iris, a.id)).toEqual([]);
  expect(togglePin(iris, a.id, "s1")).toBe(true);
  expect(togglePin(iris, a.id, "s2")).toBe(true);
  expect(togglePin(iris, b.id, "s9")).toBe(true);
  expect(pinsOf(iris, a.id)).toEqual(["s2", "s1"]);
  expect(togglePin(iris, a.id, "s2")).toBe(false);
  expect(togglePin(iris, a.id, "s1")).toBe(false);
  expect(pinsOf(iris, a.id)).toEqual([]);
  expect(pinsOf(iris, b.id)).toEqual(["s9"]);
});

test("titles and pins are in the log and nowhere else, and a title from elsewhere is made safe", () => {
  expect(readdirSync(home).filter((name) => name.endsWith(".json"))).toEqual([]);
  iris.nameSession(a.id, "s2", "from \x1b[31melsewhere");
  expect(titleOf(iris, a.id, "s2")).toBe("from elsewhere");
  expect(titlesOf(iris, a.id).s2).toBe("from elsewhere");
  expect(() => setTitle(iris, a.id, "gone", "x")).toThrow("unknown conversation");
});

test("the list of conversations puts the pinned first, shows titles, and takes a pin or a name", () => {
  for (const id of ["s1", "s2"]) if (pinsOf(iris, a.id).includes(id)) togglePin(iris, a.id, id);
  setTitle(iris, a.id, "s2", "");
  const choice = sessionChoice(iris, a, () => {});
  expect(choice.options.map((option) => option.detail)).toEqual(["first line of s2", "Invoices"]);
  const pinned = choice.tab!(1);
  expect(pinned.at).toBe(0);
  expect(pinned.options.map((option) => option.detail)).toEqual(["Invoices", "first line of s2"]);
  expect(pinned.options[0]!.label.startsWith(PIN)).toBe(true);
  expect(choice.rename!.start(0)).toBe("Invoices");
  const renamed = choice.rename!.save(1, "Second");
  expect(renamed.options.map((option) => option.detail)).toEqual(["Invoices", "Second"]);
  // One that was deleted while the list was open takes no mark, and breaks nothing.
  iris.deleteConversation(a, "s2");
  expect(choice.tab!(1).options).toHaveLength(2);
  expect(pinsOf(iris, a.id)).toEqual(["s1"]);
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
