/**
 * What a closed app has to be rung for, read from the log: what was said to the person, what waits for
 * them and which agents cannot work. Whoever is writing at the computer reads it there. Nothing is
 * changed here, and nobody is rung: `bell.ts` does that.
 */
import type { Iris } from "../../src/runtime/iris.ts";
import type { Agent, Event, Message, Notice } from "../../src/runtime/types.ts";
import { sessionOf } from "./follow.ts";
import type { Word } from "./ring.ts";
import { openOf } from "./rows.ts";

// What was said a moment ago may not be all of it, or the app may be on its way to the screen.
const SETTLED_MS = 3_000;
// Whoever wrote at the computer this lately reads the answer there.
const THERE_MS = 3 * 60_000;

/** What a device was rung for already, or had on its screen: up to where in the log, and which questions. */
export type Told = { told: number; asked: string[] };
export type Log = Pick<Iris, "agents" | "asked" | "common" | "events" | "notices" | "stopped">;

/** Read what is due from `iris`, by the clock `now`. */
export function reader(iris: Log, now: () => number) {
  // An agent that serves others writes to nobody here.
  const agents = (): Agent[] => iris.agents().filter((agent) => !agent.isolation);

  function isReading(agentId: string, sessionId: string): boolean {
    return ["message", "answer"].some((type) => {
      const wrote = iris.events({ agentId, sessionId, kind: "in", type, last: 1 })[0];
      return isHere(wrote) && now() - Date.parse(wrote.at) < THERE_MS;
    });
  }

  return {
    /** Where the log stands: the last thing said to the person, and all that is asked of them. */
    stand(): Told {
      // The last thing of any kind is past the last thing said, and is found at once in a log of any length.
      const last = agents().flatMap(({ id: agentId }) =>
        iris.events({ agentId, sessionId: sessionOf(iris, agentId), last: 1 }));
      const told = Math.max(0, ...[...last, ...iris.notices(1)].map((event) => event.seq));
      return { told, asked: agents().flatMap(({ id }) => openOf(iris, id).map((each) => each.id)) };
    },

    /**
     * What to ring for past `told`, in the order it was said: the one word of each agent that says most,
     * one for each whose work was set aside, one for each service that agents cannot work with, and one
     * for those that work again. The messages of the agents in `quiet` are not among them. `upTo` is where
     * the log was read to.
     */
    due({ told, asked, quiet }: Told & { quiet: readonly string[] }): { words: Word[]; upTo: number } {
      const settled = ({ at }: Event): boolean => now() - Date.parse(at) >= SETTLED_MS;
      const words = new Map<string, Word>();
      let upTo = told;
      for (const agent of agents()) {
        const agentId = agent.id;
        const sessionId = sessionOf(iris, agentId);
        const said = iris.events({ agentId, sessionId, kind: "out", type: "message", afterSeq: told })
          .filter((event) => settled(event));
        const open = openOf(iris, agentId).filter((event) =>
          !asked.includes(event.id) && isHere(event) && settled(event));
        // Looked at only with something to ring for: this is asked every two seconds, of a log that grows.
        if (said.length === 0 && open.length === 0) continue;
        const there = isReading(agentId, sessionId);
        const last = said.findLast((event) => isHere(event) && !(there && event.state !== "pending"));
        if (last && !quiet.includes(agentId)) words.set(agentId, { agent, event: last, kind: "message" });
        // One that is read at the computer and has no answer rings later: it is still open.
        const asks = there ? undefined : open.at(-1);
        const calls = (asks?.payload as { calls?: unknown } | undefined)?.calls;
        if (asks) words.set(agentId, { agent, event: asks, kind: calls ? "request" : "question" });
        upTo = Math.max(upTo, said.at(-1)?.seq ?? 0);
      }
      for (const event of iris.notices(20)) {
        if (event.seq <= told || !settled(event) || !isHere(event)) continue;
        upTo = Math.max(upTo, event.seq);
        const agent = agents().find(({ id }) => id === event.agentId);
        if (!agent || (event.state !== "pending" && isReading(agent.id, event.sessionId!))) continue;
        const { aside, over, stop } = event.payload as Notice;
        // That it is over takes back what was told of it, and nothing else that stopped since.
        for (const [key, word] of words) if (over?.includes(word.event.id)) words.delete(key);
        if (aside) {
          const kind = event.sessionId === sessionOf(iris, agent.id) ? "aside" : "elsewhere";
          words.set(`aside ${agent.id}`, { agent, event, kind });
        } else {
          words.set(over ? "over" : `stop ${stop?.from}`, { agent, event, kind: "notice" });
        }
      }
      return { words: [...words.values()].sort((one, other) => one.event.seq - other.event.seq), upTo };
    },

    /**
     * How many things need the person, counted as the app counts them on its first screen: all that is
     * asked, and what only they can put right, once for each reason. Words that were only said are not
     * among them.
     */
    count(): number {
      const toMend = new Set<string>();
      let open = 0;
      for (const agent of agents()) {
        const stop = iris.stopped(agent);
        if (stop?.yours) toMend.add(stop.why);
        open += openOf(iris, agent.id).length;
      }
      return open + toMend.size;
    },
  };
}

// Said with no channel to take it to the person, or written at this computer and not on a device.
function isHere(event: Event | undefined): event is Event {
  if (event === undefined) return false;
  const { via, remote } = (event.payload ?? {}) as Partial<Message>;
  return via === undefined && !(event.kind === "in" && remote === true);
}
