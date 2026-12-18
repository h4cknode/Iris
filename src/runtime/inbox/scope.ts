import { createHash } from "node:crypto";
import type { Agent, IncomingEvent, News, RunInput, SessionScope, ToolScope } from "../types.ts";

type ScopedNews = News & { scope: SessionScope };
function digest(values: string[]): string {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

/** Only the adapter supplies these identifiers. A heading in message text has no routing authority. */
export function scopedNews(agent: Agent, news: ScopedNews): IncomingEvent {
  if (agent.isolation !== "session" || !news?.scope ||
      typeof news.from !== "string" || !/^[\w-]{1,80}$/.test(news.from) ||
      typeof news.text !== "string" || !news.text.trim()) throw Error("Expected a scoped notification");
  const { customerId, ticketId, requestId } = news.scope;
  for (const value of [customerId, ticketId, requestId]) {
    if (typeof value !== "string" || !value.trim() || value.length > 256 || value.includes("\0")) {
      throw Error("Missing or invalid customer, ticket or request ID");
    }
  }
  const sessionId = "scope-" + digest([agent.id, news.from, customerId, ticketId]);
  return {
    agentId: agent.id, sessionId, type: "news", id: "request-" + digest([sessionId, requestId]),
    payload: { text: news.text, from: news.from, scope: { customerId, ticketId, requestId } },
  };
}

/** Check at admission and again on delivery, including when another keeper resumes a claim. */
export function verifyScope(agent: Agent, input: IncomingEvent): SessionScope {
  const news = input.payload as ScopedNews;
  const expected = scopedNews(agent, news);
  if (input.type !== "news" || input.id !== expected.id || input.sessionId !== expected.sessionId ||
      input.replyTo || input.monitorId) throw Error("The notification does not match this isolated session");
  return news.scope;
}

export function runScope(input: RunInput): ToolScope {
  const { agent, events, run } = input;
  const [event] = events;
  if (events.length !== 1 || !event || event.sessionId !== run.sessionId || event.agentId !== agent.id ||
      event.runId !== run.id) throw Error("Expected a single isolated request");
  const scope = verifyScope(agent, { id: event.id, agentId: agent.id, type: event.type,
    payload: event.payload, sessionId: run.sessionId });
  return { ...scope, agentId: agent.id, sessionId: run.sessionId, runId: run.id };
}
