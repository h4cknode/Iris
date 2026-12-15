/**
 * The checks: tools an agent made and gave a rhythm, which Iris runs by itself for as long as it
 * is up, with no model. One that prints nothing costs nothing. What one prints is news for the
 * agent that made it, in the conversation it was made in: it wakes, looks, and writes to its
 * person if they need to know. What to watch is the agent's to write, from what its person asked:
 * nothing here knows a folder from a mailbox.
 *
 * Two things keep a check from costing more than it is worth. After it woke its agent it rests,
 * so one that speaks every time wakes it a few times an hour at most, and what happens meanwhile
 * comes together at its next run. And one that fails is told to its agent once, then left alone
 * until the agent makes it again.
 */
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Agent, Heard } from "../types.ts";
import type { Extension, Machine } from "./folder.ts";
import { FAILED, RAN, checksIn, madeIn } from "./own.ts";
import { messageOf, pause } from "./polling.ts";
import { run } from "./program.ts";

/** How long a check rests after it woke its agent, however short its rhythm. */
export const QUIET_MS = 10 * 60_000;
// How long one may take, and how many run at once: one that is slow must not hold the others.
const SECONDS = 120;
const AT_ONCE = 8;
const SPOKE = "spoke";

/** What the checks are run with: whose they are, where each agent keeps them, and who hears them. */
export type Watched = {
  agents: () => Agent[];
  rootOf: (agent: Agent) => string;
  host: Machine;
  heard: (from: string, line: Heard) => void;
  said?: (line: string) => void;
  everyMs: number;
};

/** Run every agent's checks as they fall due, until `signal` aborts. */
export async function watch(watched: Watched, signal: AbortSignal): Promise<void> {
  const running = new Map<string, Promise<void>>();
  const look = (): void => {
    for (const agent of watched.agents()) {
      if (agent.profile !== "full-access") continue;
      if (agent.toolAssignments !== null && !agent.toolAssignments.includes("personal")) continue;
      for (const { extension, everyMs } of checksIn(watched.rootOf(agent), watched.host)) {
        const free = !running.has(extension.dir) && running.size < AT_ONCE;
        if (free && due(extension.dir, everyMs, Date.now())) {
          const ended = once(agent, extension, watched, signal).finally(() => running.delete(extension.dir));
          running.set(extension.dir, ended);
        }
      }
    }
  };
  let trouble = "";
  while (!signal.aborted) {
    // A folder that cannot be read now may be readable at the next look: the checks go on, and
    // the trouble is said when it changes, not every time.
    let why = "";
    try {
      look();
    } catch (error) {
      why = messageOf(error);
    }
    if (why !== "" && why !== trouble) {
      watched.said?.(`the checks could not be looked at: ${why}`);
    }
    trouble = why;
    await pause(watched.everyMs, signal);
  }
  await Promise.all(running.values());
}

// True when a check should run now: it never ran, or its rhythm has passed since it last did. One
// that spoke last time waits at least the quiet time, and one that failed waits to be made again.
function due(dir: string, everyMs: number, now: number): boolean {
  if (existsSync(join(dir, FAILED))) {
    return false;
  }
  const ran = statSync(join(dir, RAN), { throwIfNoEntry: false });
  if (ran === undefined) {
    return true;
  }
  const spoke = readFileSync(join(dir, RAN), "utf8") === SPOKE;
  return now - ran.mtimeMs >= (spoke ? Math.max(everyMs, QUIET_MS) : everyMs);
}

// One run of one check, in its agent's workspace, with nothing given to it.
async function once(agent: Agent, check: Extension, watched: Watched, signal: AbortSignal): Promise<void> {
  const tell = (text: string): void => {
    try {
      const from = madeIn(check.dir);
      const line: Heard = { agent: agent.name, text, news: true };
      watched.heard(check.name, from === null ? line : { ...line, madeIn: from });
    } catch (error) {
      // The log did not take it. Said, so that it is not lost without a word.
      watched.said?.(`${agent.name}: what its check ${check.name} said is lost: ${messageOf(error)}`);
    }
  };
  try {
    const limits = { cwd: agent.workspace, seconds: SECONDS, signal };
    const printed = (await run(check, check.name, "{}", limits)).trim();
    const text = printed === "(no output)" ? "" : printed;
    writeFileSync(join(check.dir, RAN), text === "" ? "quiet" : SPOKE);
    if (text !== "") {
      tell(text);
    }
  } catch (error) {
    if (signal.aborted) {
      // Iris is going down: that is not the check's failure, and it runs again when Iris is up.
      return;
    }
    const why = messageOf(error).replace(/\s+/g, " ").slice(0, 500);
    if (existsSync(check.dir)) {
      writeFileSync(join(check.dir, FAILED), why);
    }
    watched.said?.(`${agent.name}: its check ${check.name} failed, and waits to be made again: ${why}`);
    tell(`Your check ${check.name} failed, and Iris does not run it again until you make it again: ${why}`);
  }
}
