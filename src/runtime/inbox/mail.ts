/**
 * A person's words can authorize one exact letter, the same letter on a named trigger, or, as a
 * standing leave, whatever the agent they said it to decides to send until they take it back. A letter
 * they asked for in words of their own is allowed once those were read (`errand.ts`).
 */
import { createHash } from "node:crypto";
import type { Event, Log, MailFlow, MailOrder, Message, Question, RunInput } from "../types.ts";

const send = /^(?:send to|write to)\s+([\w-]+)\s*:\s*([\s\S]+)$/i;
const onWords = /^when I say\s+[«"]([^»"\n]+)[»"]\s*,\s*(.+)$/is;
const onTimer = /^when timer fires\s+([\w-]+)\s*,\s*(.+)$/is;
const revoke = /^revoke flow\s+(?:[«"]([^»"\n]+)[»"]|timer\s+([\w-]+))[.!]?$/i;
// The standing leave, given and taken back. Whole messages, so that neither is said by accident.
const leave = /^delegate on your own[.!]?$/i;
const noLeave = /^stop delegating[.!]?$/i;

/** True while the person's standing leave to write to other agents holds for this agent. */
export function mayDelegate(log: Log, agentId: string): boolean {
  const said = log.events({ agentId, kind: "step", type: "mail_leave", last: 1 })[0];
  return (said?.payload as { on?: boolean } | undefined)?.on === true;
}

/** The letter that is all of what was written, with the name it goes to. */
export function direction(words: string): { name: string; text: string } | undefined {
  const letter = send.exec(words);
  if (letter) return { name: letter[1]!, text: letter[2]!.trim() };
}

export function flowActive(log: Log, id: string): boolean {
  const edit = log.event(id);
  return !!edit?.sessionId && edit.kind === "step" && edit.type === "mail_flow" &&
    log.mailFlow(edit.agentId, edit.sessionId, (edit.payload as MailFlow).trigger)?.id === id;
}

// What the agent asked, without the fields and options a card adds after it.
function wordsOf(question: Event): string {
  const asked = question.payload as Question | null;
  return (asked?.card?.says ?? asked?.text ?? "").trim();
}

/** True when what the agent asked is a send or a flow it proposes: the words a yes would authorize. */
export function proposes(question: Event): boolean {
  const words = wordsOf(question);
  const flow = onWords.exec(words) ?? onTimer.exec(words);
  return direction(flow ? flow[2]! : words) !== undefined;
}

/**
 * Record once, in the incoming transaction. An agent's letter, memory or suggested flow grants
 * nothing. With `proposal`, the person's message is their yes to that question of the agent, as
 * the run that took it up read it: what the question proposed is recorded as they had written it.
 */
export function recordMail(log: Log, event: Event, sessionId: string, proposal?: Event): void {
  if (event.kind !== "in" || (event.type !== "message" && event.type !== "timer")) return;
  const { agentId } = event;
  const id = "mail:" + event.id;
  const save = (type: string, payload: object) =>
    log.append({ id, agentId, sessionId, kind: "step", type, payload, replyTo: event.id });
  const fromPerson = event.type === "message";
  const message = event.payload as Message;
  if (typeof message?.text !== "string") return;
  if (message.approves !== undefined || message.suggested) return;
  // The words of an option are the agent's: tapped, they answer it and authorize nothing else.
  if (message.chosen && proposal === undefined) return;
  let words = message.text.trim();
  const confirmation = fromPerson && proposal?.kind === "out" && proposal.type === "question" &&
    proposal.agentId === agentId && proposal.sessionId === sessionId &&
    !(proposal.payload as Question).calls;
  if (proposal !== undefined) {
    // Read once: what the message itself said was recorded when it arrived.
    if (!confirmation || log.event(id) !== null) return;
    words = wordsOf(proposal);
  }
  const timer = (event.payload as { timer?: string }).timer;
  const trigger = fromPerson ? "message:" + words : "timer:" + timer;
  if (fromPerson && (leave.test(words) || noLeave.test(words))) {
    save("mail_leave", { on: leave.test(words) });
    return;
  }
  const remove = fromPerson && revoke.exec(words);
  if (remove) {
    save("mail_flow", { trigger: remove[1] ? "message:" + remove[1] : "timer:" + remove[2], order: null });
    return;
  }
  const phrase = fromPerson && onWords.exec(words);
  const clock = fromPerson && onTimer.exec(words);
  const edit = phrase || clock;
  const target = fromPerson ? direction(edit ? edit[2]! : words) : undefined;
  if (target?.text) {
    const recipient = log.agent(target.name);
    if (!recipient || recipient.id === agentId || recipient.name !== target.name) {
      save("mail_notice", { text: "Choose another existing agent by name." });
      return;
    }
    const order: MailOrder = { to: recipient.id, name: recipient.name, text: target.text };
    if (edit) {
      if (clock) {
        const t = log.timer(clock[1]!);
        if (!t || t.agentId !== agentId || t.sessionId !== sessionId || t.monitor?.closed) {
          save("mail_notice", { text: "Choose an active timer belonging to this conversation." });
          return;
        }
        if (t.says) {
          save("mail_notice", { text: "That timer only tells its words and wakes nobody: choose another." });
          return;
        }
      }
      save("mail_flow", { trigger: (clock ? "timer:" : "message:") + edit[1], order });
    } else save("mail_order", order);
    return;
  }
  if (edit) {
    save("mail_notice", { text: "A flow needs an existing recipient and the exact message to send." });
    return;
  }
  if (confirmation) return;
  const rule = log.mailFlow(agentId, sessionId, trigger);
  const order = (rule?.payload as MailFlow | undefined)?.order;
  if (rule && order && rule.replyTo && (log.event(rule.replyTo)?.seq ?? Infinity) < event.seq) {
    save("mail_order", { ...order, flow: rule.id });
  }
}

/** Where the leave for a letter the person asked for in their own words is kept: for it and no other. */
export const askedId = (saidId: string, to: string, text: string): string =>
  "mail:asked:" + marked([saidId, to, text]);

const marked = (what: readonly string[]): string =>
  createHash("sha256").update(JSON.stringify(what)).digest("hex").slice(0, 32);

/** What allowed this letter, when it went already by the leave of one of these messages of the person. */
export const goneAlready = (
  log: Log, heard: readonly Event[], to: string, text: string,
): Event | undefined =>
  heard.flatMap(({ id }) => [askedId(id, to, text), "mail:" + id]).flatMap((id) => log.event(id) ?? [])
    .find(({ id, type, payload }) => type === "mail_order" && (payload as MailOrder).to === to &&
      (payload as MailOrder).text === text && log.event("used:" + id) !== null);

/** Whether this wake brought words to send `to` as they stand: the person's own, or a flow of theirs. */
export const givenWords = (log: Log, input: RunInput, to: string): boolean =>
  input.events.some((event) => {
    const permit = log.event("mail:" + event.id);
    return permit?.type === "mail_order" && (permit.payload as MailOrder).to === to;
  });

/**
 * What allows a letter in this run. The unique receipt binds it to one dispatch across retries. Words given
 * to be sent, and a flow, count only in the run they woke. A letter asked for in other words is allowed by
 * all that was `heard` of the person for this work, up to the last of it.
 */
export function mailOrder(
  log: Log, input: RunInput, heard: readonly Event[], to: string, text?: string,
): Event {
  let alreadySent: Event | undefined;
  for (const event of input.events) {
    const permit = log.event("mail:" + event.id);
    if (event.type !== "message" && event.type !== "timer") continue;
    if (permit?.kind !== "step" || permit.type !== "mail_order" ||
        permit.agentId !== input.agent.id || permit.sessionId !== input.run.sessionId || permit.replyTo !== event.id) continue;
    const order = permit.payload as MailOrder;
    if (order.to === to && (text === undefined || text === order.text) &&
        (!order.flow || flowActive(log, order.flow))) {
      if (!log.event("used:" + permit.id)) return permit;
      alreadySent = permit;
    }
  }
  const last = heard.at(-1);
  const asked = text === undefined || last === undefined ? undefined
    : goneAlready(log, heard, to, text) ?? log.event(askedId(last.id, to, text)) ?? undefined;
  if (asked ?? alreadySent) return (asked ?? alreadySent)!;
  const woke = input.events[0];
  if (woke && text !== undefined && mayDelegate(log, input.agent.id)) {
    // The person left the choice to this agent. Each letter still gets a permit of its own, so
    // that it is delivered once and the log says what was sent on whose leave.
    const recipient = log.agent(to);
    const id = "mail:leave:" + marked([woke.id, to, text]);
    const order: MailOrder = { to, name: recipient?.name ?? to, text };
    const here = { id, agentId: input.agent.id, sessionId: input.run.sessionId, replyTo: woke.id };
    return log.event(id) ?? log.append({ ...here, kind: "step", type: "mail_order", payload: order });
  }
  throw new Error(givenWords(log, input, to)
    ? "The words to send were given to you: they go as they stand. Give to alone, with no text."
    : "Nothing the person wrote to you now asks for this letter, and no flow of theirs covers it. " +
      "Propose the exact send with ask.");
}
