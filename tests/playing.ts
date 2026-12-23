/** An agent at home whose model plays a part, and its person at a terminal: what several checks share. */
import { expect } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openIris } from "../src/runtime/iris.ts";
import type { Iris, Shown } from "../src/runtime/iris.ts";
import { scripted } from "../src/runtime/models/index.ts";
import type { Scripted } from "../src/runtime/models/index.ts";
import type { AgentDraft, Event, Model, ModelRequest } from "../src/runtime/types.ts";

const homes: string[] = [];
const open: Iris[] = [];

/** A folder of its own for one check. */
export function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), "iris-playing-"));
  homes.push(home);
  return home;
}

/** Close and remove what a check left. For `afterEach`: a run that failed, a reply missing say, is said. */
export function tidy(): void {
  const runs = open.flatMap((iris) => iris.agents().flatMap(({ id }) => iris.runs(id)));
  for (const iris of open.splice(0)) iris.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
  expect(runs.flatMap(({ error }) => error ?? [])).toEqual([]);
}

/**
 * One reply of the model. One that is a function is played at that very moment: it is how the
 * person writes, or presses Esc, while the model is at work on the reply it then gives.
 */
export type Played = Scripted | (() => Scripted);

function playing(turns: readonly Played[]): Model & { requests: ModelRequest[] } {
  const script: Scripted[] = [];
  const inner = scripted(script);
  return {
    ...inner,
    async reply(request) {
      const next = turns[inner.requests.length];
      if (next !== undefined) script.push(typeof next === "function" ? next() : next);
      return inner.reply(request);
    },
  };
}

let calls = 0;
/** A reply that asks for one tool. */
export const call = (name: string, input: object): Scripted =>
  ({ calls: [{ id: `c${(calls += 1)}`, name, input }] });
/** One step of the work: it leaves its number in a file, so that one done twice would show. */
export const step = (n: number): Scripted => call("shell", { command: `echo ${n} >> steps.txt` });

/** An agent whose model plays `turns`, in order, and the person at a terminal on conversation "s". */
export function at(turns: Played[], given: Partial<AgentDraft> = {}) {
  const home = newHome();
  const model = playing(turns);
  const iris = openIris({ home, model });
  open.push(iris);
  const free = { name: "one", mission: "Work", workspace: home, profile: "full-access" } as const;
  const agent = iris.createAgent({ ...free, ...given });
  const events = (query: object = {}): Event[] => iris.events({ agentId: agent.id, ...query });
  const file = join(home, "steps.txt");
  const pieces: Shown[] = [];
  return {
    iris, agent, events, requests: model.requests,
    chat: iris.terminal(agent, { sessionId: "s", show: (piece) => pieces.push(piece) }),
    // What the terminal was given to show, in order.
    pieces,
    said: () => events({ kind: "out" }).map(({ payload }) => (payload as { text: string }).text),
    steps: () => existsSync(file) ? readFileSync(file, "utf8").trim() : "",
    // The last thing the model read before its reply number `n`.
    last: (n: number) => (model.requests[n]?.turns.at(-1) as { text?: string } | undefined)?.text ?? "",
    waiting: () => events({ kind: "in", state: "pending" }).length,
  };
}
