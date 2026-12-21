import { setTimeout as sleep } from "node:timers/promises";
import type { Iris, Shown, Terminal } from "../src/runtime/iris.ts";
import type { Agent, Event, EventQuery, Message, ModelReply, RequestOptions, Run } from "../src/runtime/types.ts";

/** Live output and optional composer suggestions for one open conversation. */
export type SessionOptions = {
  onEvent?: (event: Shown) => void;
  onSuggestion?: (text: string | null) => void;
  afterSeq?: number;
};

/** Runs observed while following a turn, their outgoing messages and the last message text. */
export type Turn = { runs: Run[]; messages: Event[]; text: string; pending: Event[] };

/** A conversation handle. Its ID can be reopened by another process after the first message. */
export class IrisSession {
  readonly id: string;
  readonly agentId: string;
  readonly #iris: Iris;
  readonly #channel: Terminal;
  readonly #lifetime = new AbortController();
  readonly #closed: AbortSignal;

  /** Construct through createSession, continueSession or resumeSession on the client. */
  constructor(iris: Iris, agent: Agent, id: string, channel: Terminal, clientClosed: AbortSignal) {
    this.#closed = AbortSignal.any([clientClosed, this.#lifetime.signal]);
    this.#iris = iris;
    this.#channel = channel;
    this.agentId = agent.id;
    this.id = id;
  }

  /** Read this session's durable events. Use afterSeq as a replay cursor. */
  history(filter: Omit<EventQuery, "agentId" | "sessionId"> = {}): Event[] {
    return this.#iris.events({ ...filter, agentId: this.agentId, sessionId: this.id });
  }

  /** Usage recorded per model response. A response may request several tools.
   * No prompts, tool arguments or results are returned. */
  modelUsage(filter: Pick<EventQuery, "runId" | "afterSeq"> = {}) {
    return this.history({ runId: filter.runId, afterSeq: filter.afterSeq, kind: "step" }).flatMap(event => {
      if (event.type !== "model" && event.type !== "summary" && event.type !== "coding_check") return [];
      const payload = event.payload as Pick<ModelReply, "model" | "usage"> & Partial<Pick<ModelReply, "calls">>;
      if (!payload.usage) return [];
      return [{
        seq: event.seq, runId: event.runId, type: event.type, model: payload.model,
        tools: payload.calls?.map(call => call.name) ?? [], usage: payload.usage,
      }];
    });
  }

  /** Replay recorded events in order, then follow new ones. The cursor is exclusive. */
  async *events(options: { afterSeq?: number; signal?: AbortSignal } = {}): AsyncGenerator<Event> {
    const signal = options.signal ? AbortSignal.any([options.signal, this.#closed]) : this.#closed;
    let cursor = options.afterSeq ?? 0;
    while (!signal.aborted) {
      const page = this.history({ afterSeq: cursor, limit: 100 });
      for (const event of page) {
        if (signal.aborted) return;
        cursor = event.seq;
        yield event;
      }
      if (page.length === 100) continue;
      try {
        await sleep(100, undefined, { signal });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    }
  }

  /** Outstanding questions, with the IDs needed for a targeted answer or tool decision. */
  pending(): Event[] {
    return this.#iris.asked(this.agentId).filter(q => q.sessionId === this.id);
  }

  /** Submit a message and follow the run until the agent replies, asks, stops or fails. */
  send(text: string, options?: RequestOptions): Promise<Turn> {
    if (!text.trim()) throw new Error("Give a nonempty message, or use retry().");
    return this.#turn(this.#channel.send(text, false, options));
  }

  /** Submit durably and return immediately. A running keeper survives the closing of the application. */
  post(text: string, options?: RequestOptions): Event { return this.#channel.post(text, options); }

  /** Retry already queued input without posting it a second time. */
  retry(): Promise<Turn> {
    return this.#turn(this.#channel.send(""));
  }

  /** Answer the identified pending question in words. */
  answer(questionId: string, text: string): Promise<Turn> {
    return this.#turn(this.#channel.answer(questionId, text));
  }

  /**
   * Answer on a card the agent showed, by its question or message: the values of the options chosen,
   * and the editable fields by their label. What does not fit the card is refused.
   */
  choose(cardId: string, chosen: Parameters<Terminal["choose"]>[1]): Promise<Turn> {
    return this.#turn(this.#channel.choose(cardId, chosen));
  }

  /** Approve exactly the pending tool calls shown to the person. */
  approve(questionId: string): Promise<Turn> {
    return this.#turn(this.#channel.answer(questionId, "Yes", true));
  }

  /** Decline the specified tool request without asking the model to interpret the decision. */
  deny(questionId: string): Promise<Turn> {
    return this.#turn(this.#channel.answer(questionId, "No", false));
  }

  /** Deliver new events (including work started by other clients) to onEvent. */
  watch(): boolean { return this.#channel.watch(); }

  /** Request cancellation of the run currently working on this conversation. */
  stop(): boolean { return this.#channel.stop(); }

  /** Release this observer and any pending suggestion. */
  close(): void {
    this.#lifetime.abort();
    this.#channel.close();
  }

  async #turn(work: Promise<Run[]>): Promise<Turn> {
    const runs = await work;
    const messages = runs.flatMap(run => this.history({ kind: "out", type: "message", runId: run.id }));
    const last = messages.at(-1)?.payload as Message | undefined;
    return { runs, messages, text: last?.text ?? "", pending: this.pending() };
  }
}
