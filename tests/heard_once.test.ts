import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { createContext } from "../src/runtime/context/index.ts";
import { drain } from "../src/runtime/cycle.ts";
import { createInbox } from "../src/runtime/inbox/index.ts";
import { openLog } from "../src/runtime/log/index.ts";
import { createLoop } from "../src/runtime/loop/index.ts";
import type { Model, Tools } from "../src/runtime/types.ts";
import { newHome, tidy } from "./playing.ts";

// A process that dies between an answer and the end of its run leaves a message that was heard already.
afterEach(tidy);

test("a message answered before a crash is not answered again, whatever was told since", async () => {
  const log = openLog(join(newHome(), "iris.db"));
  const inbox = createInbox(log);
  const agent = log.createAgent({ name: "one", mission: "Work", workspace: "/", toolAssignments: [] });
  const here = { agentId: agent.id, sessionId: "s" };
  const wrote = inbox.add({ ...here, type: "message", payload: { text: "How warm is it?" } });
  const model = { name: "m", reply: async () => { throw new Error("asked again"); } } as unknown as Model;
  const execute = async () => { throw new Error("no tools"); };
  const tools = { specs: () => [], execute } as unknown as Tools;
  // The run that answered, and never came to its end.
  const run = log.startRun({ ...here, leaseMs: -1 });
  const batch = inbox.next(agent.id)!;
  inbox.claim(batch, run);
  const said = { ...here, runId: run.id };
  log.append({ ...said, kind: "step", type: "woke", payload: { events: [wrote.id] } });
  const reply = { text: "Seventeen degrees.", calls: [], stop: "done" };
  log.append({ ...said, kind: "step", type: "model", payload: reply });
  log.append({ ...said, kind: "out", type: "message", payload: { text: "Seventeen degrees." } });
  // Told meanwhile by Iris and by a timer, with no run of the agent.
  log.append({ ...here, kind: "out", type: "notice", payload: { text: "one works again, after 3 min." } });
  const timers = [{ timer: "t", text: "Take the keys.", due: "" }];
  log.append({ ...here, kind: "out", type: "message", payload: { text: "Take the keys.", timers } });
  await drain(agent.id, { log, inbox, loop: createLoop({ model, tools, context: createContext() }) });
  expect(log.event(wrote.id)?.state).toBe("done");
  expect(log.events({ ...here, kind: "step", type: "failed" })).toEqual([]);
  expect(log.events({ ...here, kind: "step", type: "model" })).toHaveLength(1);
  log.close();
});
