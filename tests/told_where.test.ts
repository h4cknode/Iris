import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { whereOf } from "../src/runtime/context/told.ts";
import type { Event, Where } from "../src/runtime/types.ts";
import { at, tidy } from "./playing.ts";

// What an agent is told of the ways to reach its person: it chooses among them, so each is said as it is.
afterEach(tidy);

test("what is said in Iris is told to ring a phone only once something here can ring one", async () => {
  const one = at([{ text: "Good morning." }, { text: "Here." }, { text: "Still here." }]);
  const brings = (name: string, what: object): void => {
    const folder = join(one.agent.workspace, "extensions", name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "extension.json"), JSON.stringify({ about: name, script: "run.ts", ...what }));
    writeFileSync(join(folder, "run.ts"), "");
  };
  const told = () => one.events({ type: "where" }).map(({ payload }) => payload as Where);
  brings("chat", { channel: true });
  await one.chat.send("Good morning");
  brings("bell", { rings: "phones" });
  await one.chat.send("Are you there?");
  await one.chat.send("And now?");
  // Told again when it changed, and what it was told before stays as it was.
  const before = { ways: ["terminal", "chat"], woke: "terminal", held: "terminal", to: "terminal" };
  expect(told()).toEqual([before, { ...before, rings: true }]);

  const read = (where: Partial<Where>): string =>
    whereOf({ payload: { ...before, woke: "chat", to: "chat", ...where } } as Event);
  expect(read({})).toContain("the terminal, which they see when they next open Iris.");
  expect(read({ rings: true })).toContain("next open Iris, or at once on a phone they let it ring.");
});
