/**
 * What an agent may know of its peers, and what goes with a letter to one of them.
 *
 * Of a peer it is told whether that one can take work up now, never what it is at work on or what it
 * asked: that stays between a peer and their person.
 *
 * Under a letter stand the words of the person it comes from. They are taken from the log, not from whoever
 * writes the letter: it can neither leave them out nor say that they said more.
 */
import type { Agent, Assent, Event, Log, Message, Notices, Permissions } from "../types.ts";
import type { PersonsWords, RunInput } from "../types.ts";
import { answeredBy, STEPS_BACK } from "./letters.ts";
import { direction } from "./mail.ts";

/** What the tools for other agents ask of the blocks that know. */
export type PeerParts = Pick<Permissions, "canDelegate"> & Pick<Notices, "stopped"> & {
  /** The questions of an agent that still wait for its person, oldest first. */
  asked(agentId: string): Event[];
};

// How much is kept of the person's words, and of what the agent had said before them.
const MOST_WORDS = 8_000;
const MOST_BEFORE = 600;

/** Why a peer would not take work up now, in words, and since when. Null when it would. */
export function heldUp(log: Log, peer: Agent, { stopped, asked }: PeerParts): string | null {
  const stop = stopped(peer);
  if (stop !== null) {
    const { why, since, again, yours } = stop;
    const next = yours ? "The person has to put it right, and it goes on by itself after that"
      : again ? `It goes on by itself at ${clock(again)}` : "It is tried again by itself";
    return `cannot work, for ${span(since)}: ${why.replace(/[.\s]+$/, "")}. ${next}.`;
  }
  // A job joins the one conversation it has with the person: a question open elsewhere is not in its way.
  const general = log.general(peer.id);
  const question = asked(peer.id).find(({ sessionId }) => sessionId === general);
  if (question === undefined) return null;
  return `waits for the person's answer, for ${span(question.at)}: a job given to it waits behind that.`;
}

/** What a peer is doing now, in words. */
export function stateOf(log: Log, peer: Agent, parts: PeerParts): string {
  const run = log.openRun(peer.id);
  return run === null ? heldUp(log, peer, parts) ?? "free" : `at work, for ${span(run.startedAt)}.`;
}

/**
 * The messages of the person that the work of a run comes from, oldest first. A yes to a call and an answer
 * go on with what they had asked for, which still holds: they are not to ask for it again. What they wrote
 * while the work was put aside counts too: the agent has heard it since, and it may correct what came before.
 * With `sure`, only what they are known to answer: an open question may have nothing to do with their words.
 */
export function heardIn(log: Log, { events }: RunInput, sure = false): Event[] {
  const all = new Map(heardFrom(log, events, sure).map((event) => [event.id, event]));
  return [...all.values()].sort((one, other) => one.seq - other.seq);
}

// From the first message among what woke a run, up to what that run asked. And what came before each answer.
function heardFrom(
  log: Log, events: readonly Event[], sure: boolean, until = Infinity, back = 0,
): Event[] {
  const said = events.filter(({ type }) => type === "message");
  const [first] = said;
  if (first === undefined) return [];
  const here = { agentId: first.agentId, sessionId: first.sessionId!, kind: "in", type: "message" } as const;
  const between = (after: number, before: number): Event[] => log.events({ ...here, afterSeq: after })
    .filter(({ seq, state }) => seq < before && (state === "claimed" || state === "done"));
  const wrote = between(first.seq - 1, until);
  if (back === STEPS_BACK) return wrote;
  return wrote.concat(said.flatMap((event) => {
    const asked = answered(log, event, sure);
    if (!asked?.runId) return [];
    const { agentId, runId, seq } = asked;
    // A card is tapped when they like: what they wrote since may take back what they had asked for, or be of
    // something else. It is read, and is no part of what they are known to have said for this.
    const since = between(seq, event.seq).filter(({ replyTo }) => replyTo === null || replyTo === asked.id);
    if (sure && since.some(({ replyTo }) => replyTo === null)) return [];
    const [woke] = log.events({ agentId, runId, kind: "step", type: "woke", limit: 1 });
    const ids = (woke?.payload as { events: string[] } | undefined)?.events ?? [];
    return since.concat(heardFrom(log, ids.flatMap((id) => log.event(id) ?? []), sure, seq, back + 1));
  }));
}

// What a message answers and goes on with: what it names, or what its words were read as a yes to. Where it
// need not be sure, also the question that was open. A no given with a control goes on with nothing.
function answered(log: Log, event: Event, sure: boolean): Event | null {
  if ((event.payload as Message | null)?.approves === false) return null;
  if (event.replyTo !== null) return log.event(event.replyTo);
  if (!sure) return answeredBy(log, event)[0] ?? null;
  const here = { agentId: event.agentId, sessionId: event.sessionId!, afterSeq: event.seq };
  const read = log.events({ ...here, kind: "step", type: "assent" })
    .map(({ payload }) => payload as Assent).find(({ reply, yes }) => yes && reply === event.id);
  return read === undefined ? null : log.event(read.request);
}

/** What these messages say, as one thing said, with what the last of them answers. */
export function asOne(log: Log, messages: readonly Event[]): PersonsWords | undefined {
  const all = messages.flatMap((event) => personsWords(log, event) ?? []);
  const before = all.findLast((each) => each.before !== undefined)?.before;
  const [first] = all;
  return first && { text: all.map(({ text }) => text).join("\n\n"), at: first.at, ...(before && { before }) };
}

/** The words of the person that go with a letter with this text. */
export function wordsUnder(log: Log, input: RunInput, text: string): PersonsWords | undefined {
  const words = asOne(log, heardIn(log, input, true));
  // Only where the letter is all they wrote is it not said twice: a part of it would hide the rest.
  const own = words && (direction(words.text.trim())?.text ?? words.text.trim()) === text;
  return own ? { ...words, letter: true } : words;
}

/** The words of the person in the event that woke a run, with what they answer. */
export function personsWords(log: Log, woke: Event | null): PersonsWords | undefined {
  const said = woke?.payload as Message | null | undefined;
  if (woke?.type !== "message" || !woke.sessionId || typeof said?.text !== "string") return undefined;
  // A decision made with a control holds no words of theirs, and a tapped suggestion holds the agent's.
  if (said.text.trim() === "" || said.approves !== undefined || said.suggested) return undefined;
  const here = { agentId: woke.agentId, sessionId: woke.sessionId };
  const earlier = (event: Event): boolean => event.seq < woke.seq && event.type !== "notice";
  const wrote = log.events({ ...here, kind: "in", type: "message" }).findLast(earlier);
  // What they answered, when they said it, or the last thing they had been told.
  const named = woke.replyTo === null ? null : log.event(woke.replyTo);
  const told = named?.kind === "out" ? named : log.events({ ...here, kind: "out" }).findLast(earlier);
  // "Yes, do that" says nothing without what it answers.
  const before = told && (named || told.seq > (wrote?.seq ?? 0)) ? (told.payload as Message).text : undefined;
  const text = said.text.length <= MOST_WORDS ? said.text
    : `${said.text.slice(0, MOST_WORDS)}\n[cut by Iris: ${said.text.length - MOST_WORDS} characters more]`;
  return { text, at: woke.at, ...(before && { before: ending(before) }) };
}

// The end of what was said: a question stands there.
const ending = (text: string): string => text.length <= MOST_BEFORE ? text : `…${text.slice(-MOST_BEFORE)}`;

// How long it has been, without a clock to get wrong.
function span(since: string): string {
  const minutes = Math.max(1, Math.round((Date.now() - Date.parse(since)) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

function clock(iso: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${time} on ${at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}`;
}
