import { expect, test } from "bun:test";
import type { Event } from "../../../src/runtime/types.ts";
import { BRANCH } from "./palette.ts";
import { factsOf, fullOf } from "./status.ts";

// A reply's step that read and wrote this many tokens in all, at this place in the log.
const reply = (seq: number, tokens: number): Event => ({
  seq, kind: "step", type: "model",
  payload: { usage: { input: tokens - 10, output: 10, cacheRead: 0, cacheWrite: 0 } },
} as Event);
const summary = (seq: number): Event => ({ seq, kind: "step", type: "summary", payload: {} } as Event);

test("a conversation is as full as its newest reply is long, against where it is summed up", () => {
  expect(fullOf(reply(4, 50_000), undefined, 100_000)).toBe(0.5);
  // Past the limit it says more than all of it: the summary comes once it is worth its cost.
  expect(fullOf(reply(4, 120_000), undefined, 100_000)).toBe(1.2);
  expect(fullOf(reply(9, 30_000), summary(6), 100_000)).toBe(0.3);
});

test("nothing is said before a first reply, nor between a summary and the reply after it", () => {
  expect(fullOf(undefined, undefined, 100_000)).toBeNull();
  expect(fullOf(reply(4, 90_000), summary(6), 100_000)).toBeNull();
  // A source that counts no tokens, or an agent with no limit to measure against.
  expect(fullOf(reply(4, 0), undefined, 100_000)).toBeNull();
  expect(fullOf(reply(4, 50_000), undefined, 0)).toBeNull();
});

test("the facts are the branch, how full, and that Iris is down only when it is", () => {
  expect(factsOf({ branch: "main", full: 0.42, up: true }, 100)).toEqual([
    { text: `${BRANCH} main` },
    { text: "42% ctx", dim: true },
  ]);
  expect(factsOf({ branch: null, full: null, up: true }, 100)).toEqual([]);
  const down = factsOf({ branch: null, full: null, up: false }, 100);
  expect(down).toEqual([{ text: "Iris is down", tone: "warning" }]);
});

test("how full takes a tone only when the summary is near, and another when it is due", () => {
  const tone = (full: number) => factsOf({ branch: null, full, up: true }, 100)[0]?.tone;
  expect(tone(0.7)).toBeUndefined();
  expect(tone(0.71)).toBe("warning");
  expect(tone(0.9)).toBe("warning");
  expect(tone(0.91)).toBe("wrong");
});

test("a narrow screen keeps the last facts, and a long branch is cut", () => {
  const now = { branch: "feature/a-very-long-branch-name-that-goes-on", full: 0.5, up: false };
  expect(factsOf(now, 69).map((fact) => fact.text)).toEqual(["50% ctx", "Iris is down"]);
  expect(factsOf(now, 57).map((fact) => fact.text)).toEqual(["down"]);
  expect(factsOf(now, 70)[0]?.text).toBe(`${BRANCH} feature/a-very-long-branch-…`);
});
