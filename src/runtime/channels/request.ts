/** Admit a person's request and its assignment limits in the same log transaction. */
import { createHash } from "node:crypto";
import type { Event, Inbox, Log, Message, Outbox, RequestOptions } from "../types.ts";
import { lineOf } from "./answer.ts";

type Store = Pick<Log, "tx" | "event" | "append" | "events" | "openRun" | "nextInput">;
type Source = {
  id?: string; via?: string; sentAt?: number; approves?: boolean; remote?: true; several?: true;
};

/** Use the explicit command, or recognize a direct request to ask before submitting a draft. */
function draftRequest(text: string, options: RequestOptions): string | true | undefined {
  const command = /^\/draft(?:\s|$)/i.test(text);
  if (command) {
    const args = /^\/draft\s+([\w-]+)\s+\S/is.exec(text);
    if (!args) throw new Error("Use /draft CONNECTOR followed by the assignment.");
    if (options.draftConnector && options.draftConnector !== args[1]) throw new Error("Conflicting draft connectors.");
    return args[1];
  }
  if (options.draftConnector !== undefined) {
    if (!/^[\w-]+$/.test(options.draftConnector)) throw new Error("Invalid draft connector name.");
    return options.draftConnector;
  }
  const form = /\b(?:bozza|pratica|portale|modulo|draft|portal|form|case)\b/iu.test(text);
  const review = /\b(?:chiedimi\s+(?:(?:la\s+)?conferma\s+)?prima\s+di\s+(?:inviar|inoltrar|spedirl)|ask\s+me\s+before\s+(?:send|submit))/iu;
  if (form && review.test(text)) return true;
}

/** Repeated requests return the original event, even after approval or completion. */
export function admitRequest(
  log: Store, inbox: Inbox, outbox: Outbox, scope: { agentId: string; sessionId: string },
  text: string, options: RequestOptions, source: Source, connectors: () => string[],
): Event {
  return log.tx(() => {
    const key = options.requestId;
    if (key !== undefined && (typeof key !== "string" || !key.trim() || key.length > 256)) {
      throw new Error("requestId must be a nonempty string of at most 256 characters.");
    }
    const id = key === undefined ? source.id : "request:" + createHash("sha256")
      .update(JSON.stringify([scope.agentId, scope.sessionId, key])).digest("hex");
    const prior = id && log.event(id);
    if (prior) {
      if (prior.agentId !== scope.agentId || prior.kind !== "in" || prior.type !== "message") {
        throw new Error("Request ID belongs to a different event.");
      }
      const saved = prior.payload as Message & { requestedConnector?: string };
      if (key !== undefined && (saved.text !== text || saved.requestedConnector !== options.draftConnector)) {
        throw new Error("requestId was already used for different input.");
      }
      return prior;
    }
    const requested = draftRequest(text, options);
    const choices = requested === undefined ? [] : connectors();
    const existing = requested === undefined ? undefined
      : log.events({ ...scope, kind: "step", type: "draft_scope", limit: 1 })[0];
    const current = (existing?.payload as { connector: string } | undefined)?.connector;
    // Taken for one by their words alone, where the agent has nowhere to submit a draft: "write a draft and
    // ask me before sending it" is said of any mail.
    const ordinary = requested === true && !current && choices.length === 0;
    if (requested !== undefined && !ordinary) {
      const connector = requested === true ? current ?? (choices.length === 1 ? choices[0] : undefined) : requested;
      if (!connector || !choices.includes(connector)) {
        throw new Error("Choose an assigned draft connector with /draft CONNECTOR. Available: " +
          (choices.join(", ") || "none") + ".");
      }
      if (current && current !== connector) throw new Error("Start a new conversation for a different connector.");
      if (!current) {
        if (log.openRun(scope.agentId)?.sessionId === scope.sessionId || log.nextInput(scope.agentId, scope.sessionId)
          || outbox.asked(scope.agentId).some(q => q.sessionId === scope.sessionId)) {
          throw new Error("Start a new conversation or finish the pending work before starting a draft assignment.");
        }
        log.append({ ...scope, kind: "step", type: "draft_scope", payload: { connector } });
      }
    }
    const said = lineOf(text, outbox.asked(scope.agentId), scope.sessionId, source.sentAt, source.approves);
    return inbox.add({ ...scope, ...said, id, payload: { ...said.payload,
      ...(source.via && { via: source.via }), ...(source.remote && { remote: true }),
      ...(source.several && { several: true }),
      ...(options.draftConnector && { requestedConnector: options.draftConnector }) } });
  });
}
