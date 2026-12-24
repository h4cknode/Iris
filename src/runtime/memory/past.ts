/**
 * What an agent keeps outside what is always before it, and how it looks there: its topics, and
 * everything that was said in its conversations. Nothing is stored for the conversations: the
 * log already holds every message, so this only looks there, when the agent asks.
 */
import type { Agent, Event, Found, Log, Tool } from "../types.ts";
import { shown } from "./entries.ts";
import { ranked } from "./find.ts";
import type { Piece, Stores, Topic } from "./stores.ts";

// How many results of each kind a search hands back, and how much of a message is shown: the one
// found, and the ones said just before and after it.
const FOUND = 8;
const SHOWN = 400;
const NEAR = 160;
// How much of one topic is shown at once.
const TOPIC = 8_000;

/** The tool an agent looks into its topics and its earlier conversations with. */
export function recallTool(log: Log, agent: Agent, stores: Stores, sessionId?: string): Tool {
  function who(event: Event): string {
    if (event.type === "notice") return "Iris itself";
    if (event.kind === "out") return "you";
    return event.type === "message" ? "the person" : event.type;
  }
  const line = (event: Event): string =>
    `- ${stamp(event.at)}, ${who(event)}: ${clip(textOf(event.payload), SHOWN)}`;
  const near = (event: Event | null, word: string): string =>
    event === null ? "" : `\n    ${word}, ${who(event)}: ${clip(textOf(event.payload), NEAR)}`;
  const message = ({ event, before, after }: Found): string =>
    `- ${stamp(event.at)}, ${who(event)}, conversation ${event.sessionId ?? "not started"}: ` +
    `${clip(textOf(event.payload), SHOWN)}${near(before, "before")}${near(after, "after")}`;
  const piece = (found: Piece): string =>
    `- in ${found.topic}: ${found.entry ? shown(found.entry).slice(2) : found.text}`;
  const listed = (): string => {
    const topics = stores.topics();
    if (topics.length === 0) return "You keep no topic yet. remember starts one when you name it as about.";
    return topics.map((topic) => topicLine(topic)).join("\n");
  };

  return {
    name: "recall",
    needs: "read",
    looks: true,
    description:
      "Look into what you keep outside what is before you: your topics, and everything ever said " +
      "in your conversations, including what you never saved. Give words to search both: results " +
      "come best match first, each with its day. A message comes with what was said just before " +
      "and after it, and names its conversation. The words need not all be there, and capitals " +
      "and accents do not matter: give the names, the thing and other ways to say it. Add since " +
      "or until to keep to some days. Give topic to read one topic whole, with its history. Give " +
      "conversation to read one from its start. With nothing, your topics are listed. Use it when " +
      "the person refers to something you do not have before you, and before you say that you " +
      "do not know something or were never told.",
    input: {
      type: "object",
      properties: {
        words: { type: "string", description: "Words to look for, separated by spaces." },
        since: { type: "string", description: "Only from this day on, as YYYY-MM-DD." },
        until: { type: "string", description: "Only up to this day, as YYYY-MM-DD." },
        skip: { type: "integer", description: "How many of the best results to pass over." },
        topic: { type: "string", description: "The name of a topic, to read it." },
        conversation: { type: "string", description: "The id of a conversation, to read it." },
      },
      required: [],
      additionalProperties: false,
    },
    async run(input) {
      if (agent.isolation && !sessionId) throw Error("Missing isolated session");
      const conversation = String(input.conversation ?? "").trim();
      if (conversation !== "") {
        if (sessionId && conversation !== sessionId) throw Error("Only the current conversation is available.");
        const events = log.events({ agentId: agent.id, sessionId: conversation });
        const said = events.filter((event) => event.kind !== "step");
        if (said.length === 0) {
          throw new Error("There is no conversation with that id. Search first: each result names one.");
        }
        return said.map(line).join("\n");
      }
      const topic = String(input.topic ?? "").trim();
      if (topic !== "") {
        const text = stores.topic(topic);
        if (text === null) throw new Error(`You keep no topic named "${topic}". Yours:\n${listed()}`);
        const rest = text.length - TOPIC;
        return rest <= 0 ? text
          : `${text.slice(0, TOPIC)}\n[${rest} more characters: search this topic's words with recall.]`;
      }
      const words = String(input.words ?? "").split(/\s+/).filter((word) => word !== "");
      if (words.length === 0) return listed();
      const since = dayOf(input.since, "since");
      const until = dayOf(input.until, "until");
      const skip = Math.max(0, Number(input.skip ?? 0) || 0);
      const inDays = (found: Piece): boolean => {
        const day = found.entry?.saved;
        if (day === undefined) return true;
        return (since === undefined || day >= since) && (until === undefined || day <= until);
      };
      const kept = ranked(stores.pieces().filter(inDays), words, skip + FOUND).slice(skip);
      const said = distinct(log.search({ agentId: agent.id, sessionId, words, limit: FOUND * 3, offset: skip,
        since: since === undefined ? undefined : momentOf(since, 0),
        until: until === undefined ? undefined : momentOf(until, 1) })).slice(0, FOUND);
      if (kept.length === 0 && said.length === 0) {
        return `Nothing in your topics or said in your conversations answers: ${words.join(" ")}. ` +
          "Try other words for the same thing.";
      }
      const parts = [
        kept.length === 0 ? "" : `In your topics:\n${kept.map(piece).join("\n")}`,
        said.length === 0 ? "" : `Said in your conversations:\n${said.map(message).join("\n")}`,
      ];
      return parts.filter((part) => part !== "").join("\n\n");
    },
  };
}

/** One topic as a line of the list the agent is shown. */
export function topicLine(topic: Topic): string {
  const holds = topic.holds === "" ? "" : ` ${clip(topic.holds, 90)}`;
  // A topic a person wrote as running text has no entries to count: its size is said instead.
  const entries = `${topic.entries} ${topic.entries === 1 ? "entry" : "entries"}`;
  const count = topic.entries > 0 ? entries : `${topic.size} bytes of text`;
  return `- ${topic.name}: ${count}, changed ${topic.changed}.${holds}`;
}

/** What a message says, whatever shape it was stored in. */
export function textOf(payload: unknown): string {
  if (typeof payload === "object" && payload !== null && "text" in payload) {
    return typeof payload.text === "string" ? payload.text : JSON.stringify(payload);
  }
  return typeof payload === "string" ? payload : JSON.stringify(payload);
}

/** A message on one line, cut to `max` characters. */
export function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

// The same words said again and again are shown once, where they rank best.
function distinct(found: readonly Found[]): Found[] {
  const seen = new Set<string>();
  return found.filter(({ event }) => {
    const text = textOf(event.payload);
    return seen.has(text) ? false : (seen.add(text), true);
  });
}

// A day given to narrow a search, or nothing. One that is not a day is refused, not guessed.
function dayOf(value: unknown, name: string): string | undefined {
  const day = String(value ?? "").trim();
  if (day === "") return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(new Date(`${day}T00:00:00`).getTime())) {
    throw new Error(`Give ${name} as a day, YYYY-MM-DD.`);
  }
  return day;
}

// The moment a day begins on the machine's clock, `later` days on, as the log writes a moment.
function momentOf(day: string, later: number): string {
  const date = new Date(`${day}T00:00:00`);
  date.setDate(date.getDate() + later);
  return date.toISOString();
}

// A moment as year-month-day and time, in the time of the machine Iris runs on.
function stamp(iso: string): string {
  const date = new Date(iso);
  const two = (value: number): string => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  return `${day} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
