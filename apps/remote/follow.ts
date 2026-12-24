/**
 * One device on one conversation: it is shown what the log holds and then what changes, and what
 * the person does on it goes through the terminal channel like at any other interface.
 */
import type { Iris } from "../../src/runtime/iris.ts";
import type { Agent, Event } from "../../src/runtime/types.ts";
import { busyOf } from "./jobs.ts";
import { messagesOf } from "./messages.ts";
import type { ChatMessage, SentFile, Tell } from "./protocol.ts";
import { linesOf } from "./received.ts";

/** The most messages of a conversation a device is shown. */
export const MOST = 20_000;
// How far back the tools of a run are shown too, in entries of the log. Before that, what was said:
// an agent's steps are many times its words, and a long conversation would never open.
const STEPS = 800;

/**
 * The conversation a device has with an agent: its general one, wherever its person began it. What
 * was said on another channel is there, and the agent goes on from it. Before they wrote at all, what the
 * agent's timers and news brought is there.
 */
export const sessionOf = (iris: Pick<Iris, "common">, agentId: string): string => iris.common(agentId);

/** An open conversation. `look` says what is new in it, and is called a few times a second. */
export type Following = {
  agentId: string;
  sessionId: string;
  look(): void;
  send(id: string, text: string, files: readonly SentFile[]): void;
  decide(question: string, yes: boolean): void;
  choose(card: string, options: string[], fields: Record<string, string>): void;
  stop(): void;
  retry(): void;
  close(): void;
};

/** Follow `agent`'s conversation from its last `last` messages on. */
export function follow(iris: Iris, agent: Agent, last: number, tell: (what: Tell) => void): Following {
  const sessionId = sessionOf(iris, agent.id);
  const scope = { agentId: agent.id, sessionId };
  const { events, earlier } = pageOf(iris, scope, last);
  let cursor = events.at(-1)?.seq ?? 0;
  // What was said while no device looked is shown with the rest, so it counts as having arrived:
  // the channel passes over it from the first that still waits, and marks it.
  const waits = iris.events({ ...scope, kind: "out", state: "pending", limit: 1 })[0];
  const terminal = iris.terminal(agent, {
    sessionId, seen: waits ? waits.seq - 1 : cursor, remote: true, show: () => {},
  });
  const woken = new Map<string, boolean>();
  // What the device was last told, message by message.
  const told = new Map<string, string>();
  let was = "";
  let open = false;

  // A run says what woke it before it records anything else, so the answer never changes.
  function byPerson(runId: string): boolean {
    let person = woken.get(runId);
    if (person === undefined) {
      person = iris.wokenBy(runId).some(({ type }) => type === "message" || type === "agent");
      woken.set(runId, person);
    }
    return person;
  }
  function take(): boolean {
    const fresh = iris.events({ ...scope, afterSeq: cursor });
    events.push(...fresh);
    cursor = fresh.at(-1)?.seq ?? cursor;
    return fresh.length > 0;
  }
  function flight(): { runId: string; typing: string } | null {
    const run = iris.runs(agent.id, 1).at(-1);
    const alive = run && run.endedAt === null && Date.parse(run.leaseUntil) > Date.now();
    return alive && run.sessionId === sessionId ? { runId: run.id, typing: run.typing } : null;
  }

  function look(): void {
    const working = terminal.watch();
    take();
    let run = flight();
    // A reply recorded between the two readings would show twice: both are read again.
    while (take()) run = flight();
    const waiting = iris.asked(agent.id)
      .filter((question) => question.sessionId === sessionId)
      .map((question) => question.id);
    const queued = iris.events({ ...scope, kind: "in", type: "message", state: "pending" })
      .map(({ id }) => id);
    const busy = busyOf(iris);
    const now = JSON.stringify([cursor, run, waiting, queued, working, [...busy]]);
    if (now === was) return;
    was = now;
    const messages = messagesOf(events,
      { byPerson, busy, waiting: new Set(waiting), queued: new Set(queued), flight: run });
    const changed: ChatMessage[] = [];
    for (const message of messages) {
      const text = JSON.stringify(message);
      if (told.get(message.id) === text) continue;
      told.set(message.id, text);
      changed.push(message);
    }
    if (open) tell({ type: "change", agent: agent.id, messages: changed, working });
    else tell({ type: "chat", agent: agent.id, messages, earlier, working });
    open = true;
  }

  const failed = (id?: string) => (error: unknown): void =>
    tell({ type: "trouble", why: error instanceof Error ? error.message : String(error), id });
  // Wakes the agent, also one that has just failed, and sees the conversation through.
  const wake = (): void => void terminal.send("").catch(failed());

  return {
    agentId: agent.id,
    sessionId,
    look,
    send(id, text, files) {
      try {
        // A file that did not arrive whole is said here, and the message is not taken without it.
        const whole = [text, linesOf(agent, files)].filter((each) => each !== "").join("\n\n");
        tell({ type: "taken", id, message: terminal.post(whole, { requestId: id }).id });
      } catch (error) {
        failed(id)(error);
        return;
      }
      wake();
    },
    decide: (question, yes) =>
      void terminal.answer(question, yes ? "Allow" : "Don't allow", yes).catch(failed()),
    choose: (card, options, fields) => void terminal.choose(card, { options, fields }).catch(failed()),
    stop: () => void terminal.stop(),
    retry: wake,
    close: () => terminal.close(),
  };
}

// The last `last` messages with what was asked and noticed between them, and every entry of the recent ones.
function pageOf(
  iris: Iris, scope: { agentId: string; sessionId: string }, last: number,
): { events: Event[]; earlier: boolean } {
  const said = iris.events({ ...scope, type: "message", last });
  const earlier = said.length === last && last < MOST;
  const first = said.length === last ? said[0]!.seq : 0;
  const recent = iris.events({ ...scope, last: STEPS }).filter((event) => event.seq >= first);
  const from = recent[0]?.seq ?? 0;
  const others = ["question", "notice"].flatMap((type) => iris.events({ ...scope, type, afterSeq: first }));
  const old = [...said, ...others].filter((event) => event.seq < from)
    .sort((one, other) => one.seq - other.seq);
  return { events: [...old, ...recent], earlier };
}
