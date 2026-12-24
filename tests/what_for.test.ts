import { afterEach, expect, test } from "bun:test";
import { messagesOf } from "../apps/remote/messages.ts";
import { rowsOf } from "../apps/remote/rows.ts";
import { createOutside } from "../src/runtime/channels/outside.ts";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { openLog } from "../src/runtime/log/index.ts";
import { createOutbox } from "../src/runtime/outbox/index.ts";
import type { Extensions, Outgoing, Question } from "../src/runtime/types.ts";
import { at, call, newHome, tidy } from "./playing.ts";

// What an agent writes as it asks leave for a call is what the call is for: it reaches the person with the
// request, wherever they read it, and is no part of what their yes runs.
afterEach(tidy);

const WHY = "The invoice from October is there: I send it to Marta.";
const asking = { ...call("shell", { command: "echo sent" }), text: `${WHY}\n` };
const careful = { profile: "ask", toolAssignments: ["shell"] } as const;
const around = { byPerson: () => true, busy: new Set<string>(), flight: null };

test("a request says what it is for, once, in the list and in the chat of a device", async () => {
  const one = at([asking, { text: "Sent." }], careful);
  await one.chat.send("Send Marta the invoice");
  const [question] = one.iris.asked(one.agent.id);
  const { text, why, calls } = question!.payload as Question;
  expect(why).toBe(WHY);
  // What a yes in words is read against holds the calls alone, as before.
  expect(text).toBe("Can I run this?\nshell echo sent");
  expect(calls).toHaveLength(1);

  const [row] = rowsOf(one.iris);
  const held = [{ name: "shell", detail: "echo sent" }];
  expect(row!.waits![0]!.part).toMatchObject({ kind: "request", text: WHY, calls: held });
  const shown = messagesOf(one.events({ sessionId: "s" }), { ...around, waiting: new Set([question!.id]) });
  expect(shown.at(-1)!.parts).toEqual([expect.objectContaining({ kind: "request", text: WHY, open: true })]);

  await one.chat.answer(question!.id, "Yes", true);
  expect(one.said().at(-1)).toBe("Sent.");
});

test("a request that comes with no words says none, and one with a preview shows that", async () => {
  const silent = at([call("shell", { command: "echo hi" })], careful);
  await silent.chat.send("Go");
  expect(rowsOf(silent.iris)[0]!.waits![0]!.part).not.toHaveProperty("text", expect.anything());
  const preview = "Says hello.";
  const told = at([{ ...call("shell", { command: "echo hi", preview }), text: WHY }], careful);
  await told.chat.send("Go");
  expect(rowsOf(told.iris)[0]!.waits![0]!.part).toMatchObject({ text: preview });
});

test("a channel is given what the calls are for before what would run", async () => {
  const log = openLog(`${newHome()}/iris.db`);
  try {
    const [inbox, outbox] = [createInbox(log), createOutbox(log)];
    const agent = log.createAgent({ name: "one", mission: "Work", workspace: "/tmp", toolAssignments: [] });
    const calls = [{ id: "c1", name: "shell", input: { command: "echo sent" } }];
    const asked = "Can I run this?\nshell echo sent";
    const payload = { text: asked, calls, why: WHY, via: "phone" };
    log.append({ agentId: agent.id, sessionId: "phone", kind: "out", type: "question", payload });
    const given: Outgoing[] = [];
    const extensions = { channels: () => ["phone"], showing: () => [],
      deliver: async (_: string, outgoing: Outgoing) => void given.push(outgoing) } as unknown as Extensions;
    await createOutside({ extensions, inbox, outbox, log, draftConnectors: () => [] }).deliver();
    expect(given).toMatchObject([{ type: "request", text: `${WHY}\n\n${asked}` }]);
  } finally {
    log.close();
  }
});
