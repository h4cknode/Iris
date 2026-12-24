import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openIris } from "../src/runtime/iris.ts";
import { scripted } from "../src/runtime/models/index.ts";
import type { Scripted } from "../src/runtime/models/index.ts";
import type { Model, ModelRequest, Turn } from "../src/runtime/types.ts";

// A picture the model's service will not take is in the conversation: it must not cost the person the
// rest of it.
const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

const shown = (turns: readonly Turn[]): string[] => turns.flatMap((turn) =>
  turn.role === "tool" ? turn.results.flatMap(({ pictures }) => pictures ?? []).map(({ path }) => path) : []);

// A model that sees, whose service takes a request with at most `most` pictures.
function strict(script: Scripted[], most: number): Model & { requests: ModelRequest[] } {
  const inner = scripted(script);
  return {
    ...inner, sees: true,
    async reply(request) {
      if (shown(request.turns).length > most) {
        const why = "400: At least one of the image dimensions exceed max allowed size: 8000 pixels";
        throw Object.assign(new Error(why), { refused: "pictures" });
      }
      return inner.reply(request);
    },
  };
}

function home(model: Model) {
  const folder = mkdtempSync(join(tmpdir(), "iris-refused-"));
  homes.push(folder);
  for (const name of ["first.png", "drawing.png"]) {
    writeFileSync(join(folder, name), "\x89PNG " + name, "latin1");
  }
  const iris = openIris({ home: folder, model });
  const agent = iris.createAgent({ name: "one", mission: "Work", workspace: folder,
    toolAssignments: ["read"] });
  return { iris, agent, thread: iris.terminal(agent, { sessionId: "s", show() {} }) };
}
const look = (id: string, path: string): Scripted => ({ calls: [{ id, name: "look", input: { path } }] });

test("a refused picture is left out with the reason, and the same run goes on to answer", async () => {
  const model = strict([look("a", "drawing.png"), { text: "It is too large." }, { text: "Hello." }], 0);
  const { iris, agent, thread } = home(model);
  try {
    const [run] = await thread.send("What is in this drawing?");
    expect(run?.outcome).toBe("message");
    const result = model.requests.at(-1)!.turns.at(-1);
    expect(result?.role === "tool" && result.results[0]).toMatchObject({
      isError: false,
      output: expect.stringMatching(/shown with this result\.\n\n\[From Iris: .* 8000 pixels Make a smaller/),
    });
    // What they write next is heard, and the picture stays out without being refused again.
    expect((await thread.send("Never mind. Good morning."))[0]?.outcome).toBe("message");
    const refusals = iris.events({ agentId: agent.id, kind: "step", type: "pictures_refused" });
    expect(refusals).toHaveLength(1);
  } finally {
    iris.close();
  }
});

test("of several pictures only the new one is left out, unless the others are refused too", async () => {
  const script = [look("a", "first.png"), look("b", "drawing.png"), { text: "The first is a cat." }];
  const some = strict([...script], 1);
  const one = home(some);
  const none = strict([...script], 1);
  const other = home(none);
  try {
    await one.thread.send("Look at both.");
    expect(shown(some.requests.at(-1)!.turns)).toHaveLength(1);
    // The service changes its mind on what it took before: that is left out as well.
    await other.thread.send("Look at both.");
    const later = strict([{ text: "I cannot see them." }], 0);
    Object.assign(none, { reply: later.reply });
    expect((await other.thread.send("And now?"))[0]?.outcome).toBe("message");
    expect(shown(later.requests.at(-1)!.turns)).toEqual([]);
  } finally {
    one.iris.close();
    other.iris.close();
  }
});
