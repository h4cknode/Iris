import { expect, test } from "bun:test";
import type { Event } from "../../../src/runtime/types.ts";
import { itemsOf, shown, transcriptOf } from "./transcript.ts";

const failed = (payload: object): Event => ({
  seq: 1, id: "e1", kind: "step", type: "failed", runId: "r1", sessionId: "s", state: "done",
  at: "2026-01-05T10:00:00Z", payload,
} as Event);
const notes = (items: readonly { kind: string; text?: string }[]) => {
  return items.map((item) => item.text ?? item.kind);
};

test("a failure says when it is tried again, and the same outage is not said twice", () => {
  const again = new Date(Date.now() + 60_000).toISOString();
  const [note] = notes(itemsOf([failed({ error: "down", again })]));
  expect(note).toContain("The model does not answer now: down");
  expect(note).toContain("tried again at");
  expect(itemsOf([failed({ error: "down", again, told: true })])).toEqual([]);
  expect(notes(itemsOf([failed({ error: "wrong key" })]))[0]).toContain("The run failed: wrong key");
});

test("a reply that broke off is said where part of it was shown, and only there", () => {
  const typing = shown(transcriptOf([]), { kind: "typing", text: "I beg" });
  const broke = shown(typing, { kind: "again", reason: "cut", broke: true });
  expect(notes(broke.entries)).toEqual(["I beg", "that reply broke off, and is asked for again: cut"]);
  expect(shown(transcriptOf([]), { kind: "again", reason: "down", broke: false }).entries).toEqual([]);
});
