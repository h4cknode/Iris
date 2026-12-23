import { expect, test } from "bun:test";
import { Readable, Writable } from "node:stream";
import { render, Text } from "ink";
import { ChatFrame } from "./chat_frame.tsx";
import { transcriptOf } from "./transcript.ts";
import type { Entry } from "./transcript.ts";

const COLUMNS = 60;
const ROWS = 20;

/** A window of the terminal kept in memory: `shown` is all it holds, its scrollback included. */
function terminal() {
  let text = "";
  const write = (chunk: unknown, _encoding: unknown, done: () => void) => {
    if (String(chunk).trim()) text = Bun.stripANSI(String(chunk));
    done();
  };
  const stdout = Object.assign(new Writable({ write }), { columns: COLUMNS, rows: ROWS });
  const stdin = Object.assign(new Readable({ read() {} }), {
    isTTY: true, setRawMode() {}, ref() {}, unref() {},
  });
  const options = { stdout, stdin, debug: true, patchConsole: false } as unknown as Parameters<typeof render>[1];
  return { options, shown: () => text };
}

/** Messages of six rows each, that count how many times their text is asked for to be drawn. */
function messages(count: number, from = 0) {
  const reads = { count: 0 };
  const entries = transcriptOf(Array.from({ length: count }, (_, i) => ({
    kind: "person" as const,
    text: [`message ${from + i}.`, "a", "b", "c", "d"].join("\n"),
  }))).entries.map((entry, i): Entry => {
    const { text } = entry as Extract<Entry, { kind: "person" }>;
    return Object.defineProperty({ ...entry, id: from + i, gap: true }, "text", {
      get() { reads.count++; return text; },
    }) as Entry;
  });
  return { entries, reads };
}

function frame(entries: readonly Entry[], draft: string, given: { reopened?: boolean; archive?: boolean }) {
  return <ChatFrame entries={entries} rows={ROWS} columns={COLUMNS} reply={null} panel={false} browsing
    archive={given.archive ?? false} history={given.reopened ? { items: [] } : undefined}>
    <Text>{`draft: ${draft}`}</Text>
  </ChatFrame>;
}

/** Wait for the window to show something: a busy machine draws late. */
async function until(seen: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !seen(); i++) await Bun.sleep(10);
}

const numbers = (text: string) => [...text.matchAll(/message (\d+)\./g)].map(m => Number(m[1]));

for (const reopened of [true, false]) {
  const which = reopened ? "a reopened" : "a new";
  test(`writing in ${which} conversation lays out no finished message again`, async () => {
    const { options, shown } = terminal();
    const { entries, reads } = messages(40);
    const app = render(frame(entries, "", { reopened }), options);
    await until(() => numbers(shown()).at(-1) === 39);
    await Bun.sleep(60);
    expect(numbers(shown()).at(-1)).toBe(39);
    reads.count = 0;
    for (const draft of ["h", "he", "hel", "hell", "hello"]) {
      app.rerender(frame(entries, draft, { reopened }));
      await Bun.sleep(5);
    }
    await until(() => shown().includes("draft: hello"));
    await Bun.sleep(60);
    expect(shown()).toContain("draft: hello");
    expect(numbers(shown()).at(-1)).toBe(39);
    expect(reads.count).toBe(0);

    // What comes while the person writes still turns up, under the rest, and is laid out alone.
    const more = messages(1, 40);
    app.rerender(frame([...entries, ...more.entries], "hello", { reopened }));
    await until(() => numbers(shown()).at(-1) === 40);
    expect(numbers(shown()).slice(-2)).toEqual([39, 40]);
    expect(more.reads.count).toBeGreaterThan(0);
    expect(reads.count).toBe(0);
    app.unmount();
  });
}

test("messages left out of sight while the person writes reach the scrollback whole", async () => {
  const { options, shown } = terminal();
  const { entries } = messages(40);
  const app = render(frame(entries, "hello", {}), options);
  await until(() => shown().includes("draft: hello"));
  app.rerender(frame(entries, "hello!", {}));
  await until(() => shown().includes("draft: hello!") && numbers(shown()).length < 5);
  expect(numbers(shown()).length).toBeLessThan(5);

  app.rerender(frame(entries, "", { archive: true }));
  await until(() => numbers(shown()).length === 40);
  expect(numbers(shown())).toEqual(Array.from({ length: 40 }, (_, i) => i));
  expect(shown().match(/^ +d$/gm)?.length).toBe(40);
  app.unmount();
});
