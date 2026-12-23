/** What a person sees of work that was paused to answer them: while it happens, and when they come back. */
import { afterEach, expect, test } from "bun:test";
import { follow } from "../apps/remote/follow.ts";
import type { ChatMessage } from "../apps/remote/protocol.ts";
import { resumeHistory } from "../apps/terminal/tui/resume.ts";
import { shown, transcriptOf } from "../apps/terminal/tui/transcript.ts";
import type { Item } from "../apps/terminal/tui/transcript.ts";
import { plain } from "../src/runtime/iris.ts";
import type { Shown } from "../src/runtime/iris.ts";
import { at, step, tidy } from "./playing.ts";
import type { Played } from "./playing.ts";

afterEach(tidy);

const PAUSED = "work paused to answer you: it goes on afterwards";

// Each thing on the screen in words. The person's own lines are left out: the screen draws them itself.
const read = (items: readonly Item[]): string[] => items.flatMap((item) => {
  if (item.kind === "person" || item.kind === "header") return [];
  if (item.kind === "tool") return [item.line];
  return [item.kind === "agent" && item.aside ? `(to itself) ${item.text}` : item.text];
});
const live = (pieces: readonly Shown[]): string[] => read(pieces.reduce(shown, transcriptOf([])).entries);
const printed = (pieces: readonly Shown[]): string => {
  let text = "";
  pieces.forEach(plain((piece) => { text += piece; }));
  return text;
};

// The same conversation as it is read back from the log.
const reopened = ({ iris, agent }: ReturnType<typeof at>): string[] => {
  const header = { kind: "header", name: agent.name, detail: "" } as const;
  return read(resumeHistory(iris, agent.id, "s", header, 1000).page.items);
};

// Three steps of work, with a line of the person after the first, and `before` short exchanges first.
function interrupted(before = 0) {
  const greeted = Array.from({ length: before }, (_, n): Played => ({ text: `Hello ${n}.` }));
  const one = at([
    ...greeted,
    { ...step(1), text: "I start." },
    () => {
      one.chat.post("Where are you?");
      return { ...step(2), text: "I go on." };
    },
    { text: "Two of three." },
    { ...step(3), text: "The last." },
    { text: "All three are done." },
  ]);
  const work = async (): Promise<void> => {
    for (let n = 0; n < before; n += 1) await one.chat.send(`Hello ${n}`);
    await one.chat.send("Do the three steps.");
  };
  return { ...one, work };
}

// Short, a conversation is read back whole. Long, a page at a time.
for (const before of [0, 12]) {
  test(`paused work reads the same live and reopened, after ${before} exchanges`, async () => {
    const one = interrupted(before);
    await one.work();
    const hello = Array.from({ length: before }, (_, n) => `Hello ${n}.`);
    const seen = live(one.pieces);
    expect(seen).toEqual([
      ...hello, "I start.", "shell echo 1 >> steps.txt", "I go on.", "shell echo 2 >> steps.txt", PAUSED,
      "Two of three.", "The last.", "shell echo 3 >> steps.txt", "All three are done.",
    ]);
    expect(reopened(one)).toEqual(seen);
    // The answer stands apart from the note above it.
    const { entries } = one.pieces.reduce(shown, transcriptOf([]));
    expect(entries.find((entry) => "text" in entry && entry.text === "Two of three.")?.gap).toBe(true);
  });
}

test("a device opened later shows the tools of both halves of the work", async () => {
  const one = interrupted();
  await one.work();
  const told: ChatMessage[] = [];
  const device = follow(one.iris, one.agent, 50, (what) => {
    if (what.type === "chat") told.push(...what.messages);
  });
  device.look();
  device.close();
  const parts = told.map(({ from, parts }) => [from, ...parts.map((part) => {
    if (part.kind === "tool") return `${part.name} ${part.state}`;
    return part.kind === "text" ? part.text : part.kind;
  })]);
  expect(parts).toEqual([
    ["person", "Do the three steps."],
    ["agent", "I start.", "shell done", "I go on.", "shell done"],
    ["person", "Where are you?"],
    ["agent", "Two of three."],
    ["agent", "The last.", "shell done", "All three are done."],
  ]);
});

test("a stop says whether paused work was stopped with it", async () => {
  const both = at([
    { ...step(1), text: "I start." },
    () => {
      both.chat.post("Where are you?");
      return step(2);
    },
    () => {
      both.chat.stop();
      return step(3);
    },
  ]);
  await both.chat.send("Do the three steps.");
  expect(live(both.pieces).at(-1)).toBe("stopped, with the work that was paused");
  expect(reopened(both)).toEqual(live(both.pieces));
  expect(printed(both.pieces)).toContain(`  (${PAUSED})\n`);
  expect(printed(both.pieces)).toEndWith("  (stopped, with the work that was paused)\n");
  const alone = at([() => {
    alone.chat.stop();
    return step(1);
  }]);
  await alone.chat.send("Do one step.");
  expect(live(alone.pieces).at(-1)).toBe("stopped");
  expect(reopened(alone)).toEqual(live(alone.pieces));
  expect(printed(alone.pieces)).toEndWith("  (stopped)\n");
});
