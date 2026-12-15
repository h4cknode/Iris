/**
 * What the person does on a card, made into their message. An interface sends what was tapped and
 * typed; it is held here against the card the log keeps, so that only what the agent offered can
 * be chosen and only what was theirs to fill in can change.
 */
import type { Agent, Card, CardField, Chosen, Event } from "../types.ts";
import type { Inbox, Log, Message, Outbox, Question } from "../types.ts";
import { lineOf } from "./answer.ts";

/** What an interface says was done on a card: the values of the options, the fields by their label. */
export type Tapped = { options: readonly string[]; fields?: Readonly<Record<string, string>> };

// The start of a card is enough for the agent to know which one it was.
const ASKED = 160;

/** The conversation a card is answered in. */
type Here = {
  agent: Agent; sessionId: string; remote?: true;
  inbox: Inbox; outbox: Outbox; log: Pick<Log, "events" | "event" | "tx">;
};

/** Put what was done on the card `id` in the inbox, as the person's answer to it. */
export function choose(here: Here, id: string, tapped: Tapped): Event {
  const { agent, sessionId, inbox, outbox, log, remote } = here;
  const scope = { agentId: agent.id, sessionId };
  return log.tx(() => {
    const shown = log.event(id);
    const { card } = (shown?.payload ?? {}) as Message;
    if (!shown || !card || shown.agentId !== agent.id || shown.sessionId !== sessionId) {
      throw new Error("There is nothing to choose there in this conversation.");
    }
    const asked = outbox.asked(agent.id).filter((each) => each.sessionId === sessionId);
    if (shown.type === "question" && !asked.some((each) => each.id === id)) {
      throw new Error("This question is no longer pending in this conversation.");
    }
    const after = log.events({ ...scope, kind: "in", type: "message", afterSeq: shown.seq });
    if (after.some((event) => (event.payload as Message | null)?.chosen?.card === id)) {
      throw new Error("This was chosen already.");
    }
    // A message of theirs would leave what waits for a yes unrun, and they did not answer that.
    if (shown.type !== "question" && asked.some((each) => (each.payload as Question).calls)) {
      throw new Error("Something here waits for your yes or no: answer that first.");
    }
    const { text, chosen } = chosenOn(id, card, tapped);
    // The words of an option are the agent's: they are never read as a command of the person.
    const { payload } = lineOf("", [], sessionId);
    const said = { ...payload, text, chosen, ...(remote && { remote }) };
    return inbox.add({ ...scope, type: "message", payload: said, replyTo: id });
  });
}

// The person's message and what they chose, or an error that says what does not fit the card.
function chosenOn(id: string, card: Card, tapped: Tapped): { text: string; chosen: Chosen } {
  const options = (card.options ?? []).filter((option) => tapped.options.includes(option.value));
  const own = (card.fields ?? []).filter((field) => field.editable);
  if (options.length < new Set(tapped.options).size) throw new Error("This is not one of the options.");
  if (card.options ? options.length === 0 : own.length === 0) throw new Error("Nothing was chosen.");
  if (options.length > 1 && !card.several) throw new Error("Only one of these can be chosen.");
  const fields: Record<string, string> = {};
  const changed: string[] = [];
  for (const field of own) {
    const value = (tapped.fields?.[field.label] ?? field.value ?? "").trim();
    if (value !== "" && !fits(field, value)) {
      throw new Error(`${field.label}: "${value}" is not a ${field.kind}.`);
    }
    fields[field.label] = value;
    if (value !== (field.value ?? "").trim()) changed.push(`${field.label}: ${value}`);
  }
  const text = [options.map((option) => option.label).join(", "), ...changed].filter((line) => line !== "");
  const chosen: Chosen = {
    card: id, asked: card.says.slice(0, ASKED), options: options.map((option) => option.value),
    ...(own.length === 0 ? {} : { fields }),
  };
  // Sent as it was, with nothing to choose: what it holds is the answer.
  return { text: text.join("\n") || own.map(({ label }) => `${label}: ${fields[label]}`).join("\n"), chosen };
}

function fits(field: CardField, value: string): boolean {
  if (field.kind === "number") return Number.isFinite(Number(value.replace(",", ".")));
  if (field.kind === "date") return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  return true;
}
