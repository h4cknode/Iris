/**
 * The agents as a device lists them: what each said last, what it does now, what of it waits for the
 * person, and why it cannot work when it cannot. Read from the log.
 */
import type { Iris } from "../../src/runtime/iris.ts";
import type { Event, Notice } from "../../src/runtime/types.ts";
import { sessionOf } from "./follow.ts";
import { holds } from "./jobs.ts";
import { messagesOf, textOf } from "./messages.ts";
import type { AgentRow, Waiting } from "./protocol.ts";
import { sentIn } from "./sent.ts";

// Of what was said last, and of what an agent is for, as much as a list can show.
const LAST = 400;
const ABOUT = 140;

/** Every agent, in the order they were made. */
export function rowsOf(iris: Iris): AgentRow[] {
  return iris.agents().map((agent) => {
    const sessionId = sessionOf(iris, agent.id);
    const last = lastOf(iris, agent.id, sessionId);
    const run = iris.runs(agent.id, 1).at(-1);
    const alive = run !== undefined && run.endedAt === null && Date.parse(run.leaseUntil) > Date.now();
    const waits = waitsOf(openOf(iris, agent.id));
    const stop = iris.stopped(agent);
    return {
      id: agent.id, name: agent.name, about: briefly(agent.mission),
      last: !last ? null
        : { text: said(textOf(last)).slice(0, LAST), at: last.at, seq: last.seq, mine: last.kind === "in" },
      busy: !alive ? null : run.sessionId === sessionId ? "here" : "elsewhere",
      asks: waits.length > 0, ...(waits.length > 0 && { waits }),
      job: holds(iris, agent.id),
      ...(stop && { stopped: { why: stop.why, since: stop.since, again: stop.again, yours: stop.yours } }),
    };
  });
}

// What was said last. That something was set aside counts: in the list nothing else tells it. What stops
// an agent has a place of its own there.
function lastOf(iris: Iris, agentId: string, sessionId: string): Event | undefined {
  const here = { agentId, sessionId };
  const message = iris.events({ ...here, type: "message", last: 1 })[0];
  const aside = iris.events({ ...here, type: "notice", last: 3 })
    .findLast(({ payload }) => (payload as Notice).aside !== undefined);
  return aside && aside.seq > (message?.seq ?? 0) ? aside : message;
}

/** What an agent asks where a device shows it, and has no answer yet: oldest first. */
export function openOf(iris: Pick<Iris, "asked" | "common">, agentId: string): Event[] {
  const sessionId = sessionOf(iris, agentId);
  return iris.asked(agentId).filter((question) => question.sessionId === sessionId);
}

/** Questions as they stand in their conversation, each with the message that asks it. */
export function waitsOf(questions: readonly Event[]): Waiting[] {
  const waiting = new Set(questions.map(({ id }) => id));
  const around = { byPerson: () => true, busy: new Set<string>(), waiting, flight: null };
  return messagesOf(questions, around).flatMap(({ id: message, seq, at, parts }) =>
    parts.flatMap((part) => part.kind === "text" || part.kind === "card" || part.kind === "request"
      ? [{ message, seq, at, part }] : []));
}

// Never cut inside a word: it is read as a sentence.
function briefly(text: string): string {
  const words = text.replace(/\s+/g, " ").trim();
  return words.length <= ABOUT ? words : `${words.slice(0, ABOUT).replace(/\s+\S*$/, "")}…`;
}

// A message in the list of agents: the files it brought are named, not the lines that tell the agent.
function said(text: string): string {
  const { text: words, files } = sentIn(text);
  return [words, ...files.map((file) => file.name)].filter((each) => each !== "").join(" · ");
}
