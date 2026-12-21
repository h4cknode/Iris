import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIris, type Model, type Shown } from "iris/sdk";
import { shown, transcriptOf } from "../apps/terminal/tui/transcript.ts";

type Line = { text?: string; thinking?: string; reply?: { text: string } };
const homes: string[] = [];
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })));

// The real extension against a loopback server that streams these deltas. No model, no network.
async function local(deltas: object[]): Promise<Line[]> {
  const chunks = deltas.map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch: () => new Response(chunks.join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } }),
  });
  try {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "../models/local/local.ts"), "model"], {
      env: { LOCAL_URL: `${server.url.origin}/v1`, LOCAL_MODEL: "thinker" },
      stdin: new Blob([JSON.stringify({ system: "Test", tools: [], turns: [{ role: "user", text: "hello" }] })]),
      stdout: "pipe", stderr: "pipe",
    });
    const out = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    return out.trim().split("\n").map((line) => JSON.parse(line) as Line);
  } finally {
    await server.stop(true);
  }
}
const joined = (lines: Line[], key: "text" | "thinking"): string => lines.map((line) => line[key] ?? "").join("");

test("a local model's thinking in a field of its own is printed apart from what it says", async () => {
  for (const field of ["reasoning_content", "reasoning"]) {
    const lines = await local([{ [field]: "Two and " }, { [field]: "two." }, { content: "Four." }]);
    expect(joined(lines, "thinking")).toBe("Two and two.");
    expect(joined(lines, "text")).toBe("Four.");
    expect(lines.at(-1)?.reply?.text).toBe("Four.");
  }
});

test("thinking between tags is told apart, even when a tag comes cut in two", async () => {
  const lines = await local([{ content: "<th" }, { content: "ink>Two and" }, { content: " two.</thi" },
    { content: "nk>\n\nFour" }, { content: "." }]);
  expect(joined(lines, "thinking")).toBe("Two and two.");
  expect(joined(lines, "text")).toBe("Four.");
  expect(lines.at(-1)?.reply?.text).toBe("Four.");
});

test("words that only look like the start of a tag are said, and a thought never closed is shown", async () => {
  expect(joined(await local([{ content: "<t" }, { content: "able> is a tag" }]), "text")).toBe("<table> is a tag");
  expect(joined(await local([{ content: "<" }]), "text")).toBe("<");
  const open = await local([{ content: "<think>still at it" }]);
  expect(joined(open, "thinking")).toBe("still at it");
  expect(joined(open, "text")).toBe("");
});

test("what a model thinks reaches whoever watches, and is kept in no event", async () => {
  const home = mkdtempSync(join(tmpdir(), "iris-thinking-"));
  homes.push(home);
  const model: Model = {
    name: "test/thinker",
    async reply(request) {
      request.onThinking?.("Two and ");
      request.onThinking?.("two.");
      // The run turns to the log a few times a second: what it thought is seen there by then.
      await Bun.sleep(400);
      request.onText?.("Four.");
      return { text: "Four.", calls: [], stop: "done", native: { provider: "test", data: null },
        model: "thinker", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } };
    },
  };
  const iris = createIris({ home, model });
  try {
    iris.createAgent({ name: "scout", workspace: home, mission: "Add" });
    const seen: Shown[] = [];
    const chat = iris.createSession("scout", { onEvent: (event) => seen.push(event) });
    const turn = await chat.send("What is two and two?");
    expect(turn.text).toBe("Four.");
    const thought = seen.flatMap((piece) => piece.kind === "thinking" ? [piece.text] : []).join("");
    expect(thought).toBe("Two and two.");
    expect(seen.findIndex((piece) => piece.kind === "thinking"))
      .toBeLessThan(seen.findIndex((piece) => piece.kind === "typing"));
    expect(JSON.stringify(chat.history())).not.toContain("Two and two.");
    expect(turn.runs.at(-1)?.thinking).toBe("");
  } finally {
    iris.close();
  }
});

test("the screen keeps what was thought above the answer, dim, and apart from it", () => {
  let screen = transcriptOf([]);
  for (const piece of [{ kind: "thinking", text: "Two and" }, { kind: "thinking", text: " two.\n" },
    { kind: "typing", text: "Four." }, { kind: "typed" }] as Shown[]) {
    screen = shown(screen, piece);
  }
  expect(screen.entries.map(({ kind, text, aside }: any) => ({ kind, text, aside }))).toEqual([
    { kind: "agent", text: "Two and two.", aside: true },
    { kind: "agent", text: "Four.", aside: undefined },
  ]);
  expect(screen.thinking).toBe(false);
});
