import { expect, test } from "bun:test";
import type { Event, EventQuery, Run } from "../../../src/runtime/types.ts";
import { lastWoken } from "./last_run.ts";

// An agent's runs, oldest first, each with how it ended and what woke it.
function ran(...each: { outcome: Run["outcome"]; woke?: string[] }[]) {
  const runs = each.map(({ outcome }, at) => ({ id: `${at}`, sessionId: "one", outcome }) as Run);
  return {
    runs: (_agent: string, last = runs.length) => runs.slice(-last),
    events: ({ runId }: EventQuery) => {
      const woke = each[Number(runId)]?.woke;
      return woke === undefined ? [] : [{ payload: { events: woke } } as Event];
    },
  };
}
const given = { outcome: "message" as const, woke: ["e1"] };

test("the row of an agent speaks of the last run something woke", () => {
  expect(lastWoken(ran(), "a")).toBeUndefined();
  expect(lastWoken(ran(given), "a")?.id).toBe("0");
  // A timer that had nothing to say is a run like any other.
  expect(lastWoken(ran(given, { outcome: "silent", woke: ["e2"] }), "a")?.id).toBe("1");
  // One that nothing woke only summed the conversation up, to its end or until someone wrote.
  expect(lastWoken(ran(given, { outcome: "silent", woke: [] }), "a")?.id).toBe("0");
  expect(lastWoken(ran(given, { outcome: "interrupted", woke: [] }), "a")?.id).toBe("0");
});

test("a run at work, or one that failed, is always the one spoken of", () => {
  expect(lastWoken(ran(given, { outcome: null, woke: [] }), "a")?.id).toBe("1");
  expect(lastWoken(ran(given, { outcome: "error", woke: [] }), "a")?.id).toBe("1");
  // What woke a run that was cut at its very start may be missing: it is not taken for nothing.
  expect(lastWoken(ran(given, { outcome: "interrupted" }), "a")?.id).toBe("1");
});
