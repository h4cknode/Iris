import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openIris } from "../src/runtime/iris.ts";
import { scripted } from "../src/runtime/models/index.ts";
import type { Scripted } from "../src/runtime/models/index.ts";
import { roomIn } from "../src/runtime/tools/result-preview.ts";
import type { Event, ModelRequest } from "../src/runtime/types.ts";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

// A folder with one long file, whose middle is what the work is about.
function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), "iris-whole-"));
  homes.push(home);
  const lines = Array.from({ length: 300 }, (_, at) => `line ${at + 1} of the report`);
  lines[150] = "the total is wrong here";
  writeFileSync(join(home, "report.txt"), lines.join("\n"));
  return home;
}

const input = { path: "report.txt" };
const reads = (id: string): Scripted => ({ calls: [{ id, name: "read", input }] });
const shown = (request: ModelRequest | undefined): string[] => {
  const turns = request?.turns ?? [];
  return turns.flatMap((turn) => (turn.role === "tool" ? turn.results.map((each) => each.output) : []));
};
const tools = (request: ModelRequest | undefined) => (request?.tools ?? []).map((tool) => tool.name);

// What an Iris before this one left in the log: the same results, with nothing said of how they show.
function asBefore(home: string): void {
  const db = new Database(join(home, "iris.db"));
  db.run("UPDATE events SET payload = json_remove(payload, '$.whole') WHERE type = 'tool_result'");
  db.close();
}

test("a long result is shown whole, and there is no second tool to read the rest of it", async () => {
  const home = newHome();
  const model = scripted([reads("one"), { text: "Found it." }]);
  const iris = openIris({ home, model });
  try {
    const given = { name: "reader", mission: "Read", workspace: home, toolAssignments: ["read"] };
    const agent = iris.createAgent(given);
    await iris.terminal(agent, { sessionId: "s", show() {} }).send("What is wrong in the report?");
    expect(shown(model.requests[1])).toEqual([expect.stringContaining("151\tthe total is wrong here")]);
    expect(tools(model.requests[1])).toEqual(["read"]);
  } finally {
    iris.close();
  }
});

test("what a small model has no room for is shown in part, and the rest in pages that fit", async () => {
  const home = newHome();
  const both = ["one", "two"].map((id) => ({ id, name: "read", input }));
  // Reads on from what was left out of the second result, wherever the log has put it.
  const rest = (): Scripted["calls"] => {
    const ref = Number(/read_result with ref (\d+)/.exec(shown(model.requests[1])[1]!)![1]);
    return [{ id: `rest-${model.requests.length}`, name: "read_result", input: { ref, offset: 900 } }];
  };
  // A conversation with this model is summed up at 32,000 tokens: the room is what is left of them.
  const model: ReturnType<typeof scripted> = Object.assign(scripted([
    { calls: both, read: 29_000 },
    { get calls() { return rest(); }, read: 31_000 },
    { get calls() { return rest(); }, read: 40_000 },
    { text: "What matters so far." }, { text: "Found it." },
  ]), { window: 40_000 });
  const iris = openIris({ home, model });
  try {
    const given = { name: "reader", mission: "Read", workspace: home, toolAssignments: ["read"] };
    await iris.terminal(iris.createAgent(given), { sessionId: "s", show() {} }).send("What is wrong?");
    const sizes = model.requests.map((request) => shown(request).map((each) => each.length));
    const [first, second, page, last] = sizes[3]!;
    // The second did not fit beside the first. A page of it is as long as there is room for: about
    // 3,000 characters, and then none, where it is as long as a short result, which always shows.
    expect(first).toBeGreaterThan(7_000);
    expect(second).toBe(2_000);
    expect(page).toBeWithin(2_500, 3_001);
    expect(last).toBeWithin(1_500, 2_001);
    expect(sizes).toEqual([[], [first!, second!], [first!, second!, page!], sizes[3]!, []]);
    const reader = ["read", "read_result"];
    expect(model.requests.map(tools)).toEqual([["read"], reader, reader, reader, ["read"]]);
  } finally {
    iris.close();
  }
});

test("an agent with no tool to read the rest is shown all, and goes on being shown it", async () => {
  const home = newHome();
  const calls = [{ id: "one", name: "shell", input: { command: "cat report.txt" } }];
  const model = Object.assign(scripted([
    { calls, read: 31_900 }, { text: "Found it.", read: 100 }, { text: "Still there." },
  ]), { window: 40_000 });
  const iris = openIris({ home, model });
  try {
    const given = { name: "worker", mission: "Work", workspace: home, toolAssignments: ["shell"] };
    const agent = iris.createAgent({ ...given, profile: "full-access" });
    const terminal = iris.terminal(agent, { sessionId: "s", show() {} });
    await terminal.send("What is wrong?");
    iris.updateToolAssignments(agent.id, { add: ["read"], remove: [] });
    await terminal.send("And now?");
    expect(tools(model.requests[2])).toEqual(["read", "shell"]);
    expect(shown(model.requests[1])).toEqual([expect.stringContaining("the total is wrong here")]);
    expect(shown(model.requests[2])).toEqual(shown(model.requests[1]));
  } finally {
    iris.close();
  }
});

test("a provider that does not count its tokens is taken at what the conversation holds", () => {
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const said = (text: string) => [{ kind: "step", type: "model", payload: { text, usage } }] as Event[];
  expect(roomIn(said("short"), 10_000)).toBeWithin(29_000, 30_000);
  expect(roomIn(said("long ".repeat(6_000)), 10_000)).toBeLessThan(0);
});

test("a conversation from before keeps what it showed and its reader until it is summed up", async () => {
  const home = newHome();
  const model = scripted([
    reads("old"), { text: "I looked." },
    { ...reads("new"), read: 500_000 }, { text: "What matters so far." }, { text: "I looked again." },
    { text: "Going on." },
  ]);
  const options = { home, model };
  const first = openIris(options);
  const draft = { name: "reader", mission: "Read", workspace: home, toolAssignments: ["read"] };
  const agent = first.createAgent(draft);
  await first.terminal(agent, { sessionId: "s", show() {} }).send("Look at the report.");
  first.close();
  asBefore(home);
  const iris = openIris(options);
  try {
    const thread = iris.terminal(agent, { sessionId: "s", show() {} });
    await thread.send("Look again.");
    const [before, after] = [model.requests[2], model.requests[3]];
    expect(tools(before)).toEqual(["read", "read_result"]);
    expect(shown(before)).toEqual([expect.stringContaining("for omitted content use read_result")]);
    // What was shown stays word for word, and the new result beside it is whole.
    expect(after?.turns.slice(0, before?.turns.length)).toEqual([...(before?.turns ?? [])]);
    expect(shown(after)[1]).toContain("the total is wrong here");
    await thread.send("Go on.");
    // It was summed up in the middle of a run. The rest of that run is offered what the next one is.
    for (const request of model.requests.slice(4)) {
      expect(tools(request)).toEqual(["read"]);
      expect(shown(request)).toEqual([]);
    }
    expect(model.requests).toHaveLength(6);
  } finally {
    iris.close();
  }
});
