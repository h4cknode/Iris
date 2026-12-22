import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openIris } from "../iris.ts";
import type { Model, ModelReply, ModelRequest, ToolCall } from "../types.ts";
import { contextFor } from "./length.ts";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

test("a large window leaves a fifth of itself free, and a small one what a round takes", () => {
  const most = (window: number): number => contextFor({ window }).most;
  expect(contextFor({}).most).toBe(1_000_000);
  expect([1_000_000, 200_000, 40_000].map(most)).toEqual([800_000, 160_000, 32_000]);
  expect([32_000, 16_000, 8_000].map(most)).toEqual([24_000, 8_000, 4_000]);
});

// A model that refuses what is longer than it can read. It reads three long files at every round.
function small(window: number, rounds: number): Model & { longest: number; summed: number } {
  const usage = { input: 0, output: 200, cacheRead: 0, cacheWrite: 0 };
  const model = {
    name: "small", window, longest: 0, summed: 0,
    async reply({ system, tools, turns }: ModelRequest): Promise<ModelReply> {
      const tokens = Math.ceil(JSON.stringify([system, tools, turns]).length / 3.4);
      if (tokens > window) throw new Error(`${tokens} tokens are too many`);
      model.longest = Math.max(model.longest, tokens);
      const last = turns.at(-1)!;
      const summing = last.role === "user" && last.text.includes("has grown long");
      if (summing) model.summed += 1;
      else rounds -= 1;
      const calls: ToolCall[] = summing || rounds < 0 ? [] : [1, 2, 3].map((at) => {
        return { id: `${rounds}-${at}`, name: "read", input: { path: `${at}.txt` } };
      });
      const native = { provider: "small", data: null };
      const said = { native, model: "small", usage: { ...usage, input: tokens } };
      if (calls.length > 0) return { ...said, text: "", calls, stop: "tools" };
      return { ...said, text: "What was read so far.", calls, stop: "done" };
    },
  };
  return model;
}

test("a model that reads little at once is never asked to read more than it can", async () => {
  const home = mkdtempSync(join(tmpdir(), "iris-length-"));
  homes.push(home);
  const lines = Array.from({ length: 700 }, (_, at) => `line ${at + 1} of a long report`);
  for (const at of [1, 2, 3]) writeFileSync(join(home, `${at}.txt`), lines.join("\n"));
  const models = [16_000, 32_000].map((window) => small(window, 12));
  for (const [at, model] of models.entries()) {
    const iris = openIris({ home: join(home, `home-${at}`), model });
    const given = { name: "reader", mission: "Read", workspace: home, toolAssignments: ["read"] };
    const run = iris.terminal(iris.createAgent(given), { sessionId: "s", show() {} }).send("Read them all.");
    // It got to say what it had read: nothing was refused on the way.
    expect((await run).map((each) => each.outcome)).toEqual(["message"]);
    iris.close();
    expect(model.summed).toBeGreaterThan(0);
  }
});
