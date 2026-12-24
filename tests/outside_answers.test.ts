import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { createOutside } from "../src/runtime/channels/outside.ts";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { openLog } from "../src/runtime/log/index.ts";
import { createOutbox } from "../src/runtime/outbox/index.ts";
import type { Heard, Message, Outgoing } from "../src/runtime/types.ts";
import { newHome, tidy } from "./playing.ts";

// On a channel all that an agent says stands in one place, whichever of its conversations it comes from.
// What the person writes back answers what they have just read.
afterEach(tidy);

function home(connectors: string[] = []) {
  const log = openLog(join(newHome(), "iris.db"));
  const [inbox, outbox] = [createInbox(log), createOutbox(log)];
  const agent = log.createAgent({ name: "one", mission: "Work", workspace: "/", toolAssignments: [] });
  const given: Outgoing[] = [];
  let heard = (_: string, __: Heard): void => {};
  const outside = createOutside({
    log, inbox, outbox, draftConnectors: () => connectors,
    extensions: {
      channels: () => ["chat"], showing: () => [], watch: async () => {},
      deliver: async (_, line) => { given.push(line); },
      listen: async (hear) => { heard = hear; },
    },
  });
  void outside.listen(new AbortController().signal);
  const says = async (sessionId: string, type: string, text: string): Promise<void> => {
    log.append({ agentId: agent.id, sessionId, kind: "out", type, payload: { text, via: "chat" } });
    await outside.deliver();
  };
  const writes = (text: string): { sessionId: string | null; several?: true } => {
    heard("chat", { agent: "one", text });
    const event = log.events({ agentId: agent.id, kind: "in", type: "message" }).at(-1);
    if (!event) return { sessionId: null };
    const { several } = event.payload as Message;
    return { sessionId: event.sessionId, ...(several && { several }) };
  };
  return { log, says, writes, given };
}

test("words on a channel answer what was asked there last, not what was asked first", async () => {
  const { says, writes, log } = home();
  await says("work", "question", "Send the quote?");
  expect(writes("Not yet, wait for the rate.")).toEqual({ sessionId: "work" });
  await says("house", "question", "Turn the heating off?");
  expect(writes("Yes.")).toEqual({ sessionId: "house" });
  log.close();
});

test("a yes where two conversations have just spoken is marked: it may be for either", async () => {
  const { says, writes, log } = home();
  await says("work", "question", "Send the quote?");
  await says("house", "question", "Turn the heating off?");
  expect(writes("Yes.")).toEqual({ sessionId: "house", several: true });
  log.close();
});

test("a reminder of another conversation after the question makes a yes unsure as well", async () => {
  const { says, writes, log } = home();
  await says("house", "question", "Turn the heating off?");
  await says("work", "message", "The call is in ten minutes.");
  expect(writes("Yes, thanks.")).toEqual({ sessionId: "house", several: true });
  // What was said before they last wrote is behind them.
  await says("house", "question", "The boiler too?");
  expect(writes("Yes.")).toEqual({ sessionId: "house" });
  log.close();
});

test("a draft that is to be shown before it is sent needs no portal to be written", async () => {
  const [plain, bound] = [home(), home(["portal", "registry"])];
  const words = "Write a draft for the plumber and ask me before sending it.";
  expect(plain.writes(words)).toEqual({ sessionId: "chat" });
  expect(plain.given).toEqual([]);
  // With somewhere to submit one, which of them is asked.
  expect(bound.writes(words)).toEqual({ sessionId: null });
  expect(bound.given[0]?.text).toContain("Available: portal, registry.");
  plain.log.close();
  bound.log.close();
});
