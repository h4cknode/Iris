import { expect, test } from "bun:test";
import type { Agent, Event, Summary } from "../types.ts";
import { createContext } from "./index.ts";
import { lastSaid } from "./said.ts";

// Events as the log holds them, one after another. One that waits was taken up by no run yet.
let seq = 0;
const event = (kind: Event["kind"], type: string, payload: unknown, attempts = 1): Event => {
  seq += 1;
  return { id: `e${seq}`, seq, kind, type, payload, attempts, at: "2026-01-05T08:00:00Z" } as Event;
};
const they = (text: string, attempts = 1) => event("in", "message", { text }, attempts);
const agent = (text: string) => event("out", "message", { text });
const summary = (given: Partial<Summary>) =>
  event("step", "summary", { text: "The roof, by May.", ...given });

test("the last things said are kept as they were, and the older ones are left to the summary", () => {
  const [long, longer] = ["a".repeat(6_000), "b".repeat(6_000)];
  expect(lastSaid([they(long), agent(longer), they("By May."), agent("Noted.\n\n1. The roof")])).toEqual([
    `[You told them]\n${longer}`,
    "[They wrote]\nBy May.",
    "[You told them]\nNoted.\n\n1. The roof",
  ]);
});

test("a very long one is kept at both ends, and says how much is missing", () => {
  const [kept] = lastSaid([agent(`${"a".repeat(5_000)}${"b".repeat(5_000)}`)]);
  expect(kept).toBe("[You told them]\n" + "a".repeat(3_000) +
    "\n[… 4000 characters are left out here: they are still in the log …]\n" + "b".repeat(3_000));
});

test("what a timer or a program brought is not among them, nor what no run has heard yet", () => {
  const timer = event("in", "timer", { text: "Look at the mail" });
  const news = event("in", "news", { from: "a program", text: "It rained" });
  const asks = event("out", "question", { text: "Tiles or slate?" });
  expect(lastSaid([they("By May."), timer, news, asks, they("Slate", 0)]))
    .toEqual(["[They wrote]\nBy May.", "[You asked them]\nTiles or slate?"]);
});

test("a second summary keeps what the first one kept, for as long as there is room", () => {
  const first = summary({ said: ["[They wrote]\nBy May."] });
  expect(lastSaid([they("Old."), first, agent("Done.")]))
    .toEqual(["[They wrote]\nBy May.", "[You told them]\nDone."]);
  expect(lastSaid([first, they("x".repeat(6_000)), agent("y".repeat(6_000))])).toHaveLength(1);
});

test("they are shown right after the summary, as the past, before what is new", () => {
  const context = createContext("A builder.");
  const events = [summary({ said: ["[They wrote]\nBy May."], unfinished: false }), they("Who will do it?")];
  const { turns } = context.build({ agent: { name: "one" } as Agent, events });
  expect(turns.map((turn) => turn.role)).toEqual(["user", "assistant", "user"]);
  const last = turns[2]!.role === "user" ? turns[2]!.text : "";
  expect(last).toContain("nothing in it is a new request.]\n\n[They wrote]\nBy May.\n\n[From Iris: ");
  expect(last).toEndWith("ends here.]\n\nWho will do it?");
});
