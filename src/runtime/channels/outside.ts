/**
 * The channels that live outside Iris's code. A program that an extension brings talks to the
 * world; this is the adapter between that program and the two queues, the job terminal.ts does
 * for an interface. What the program hears becomes an incoming message, and what waits for it in
 * the outbox is handed over until the program says it has arrived.
 */
import { currentAnswer, predict } from "./suggestions.ts";
import type { Agent, Model, Event, Extensions, Heard, Inbox, Log, Message, Outbox, Outside, Question } from "../types.ts";
import { admitRequest } from "./request.ts";

// How long a channel that could not take something is left alone before it is tried again.
const RETRY_MS = 30_000;
// How often a channel is told again that an agent is at work: such a sign lasts a few seconds there.
const SHOW_EVERY_MS = 4_000;
// Among how many of the last messages the last one of a channel is looked for.
const LATELY = 50;

/** What the adapter is given: the programs, the two queues, and who the agents are. */
export type OutsideParts = {
  extensions: Pick<Extensions, "channels" | "showing" | "listen" | "deliver" | "watch">;
  inbox: Inbox;
  outbox: Outbox;
  log: Pick<Log, "agent" | "agents" | "openRun" | "nextInput" | "events" | "askStop" | "common" | "event" | "tx" | "append">;
  draftConnectors: (agent: Agent) => string[];
  suggestionModel?: (channel: string, agent: Agent) => Model | undefined;
  /** How long a channel that could not take something is left alone. Half a minute when left out. */
  retryMs?: number;
  /** How often a channel is told again that an agent is at work. Four seconds when left out. */
  showEveryMs?: number;
};

/** Build the adapter for the channels the extensions bring. */
export function createOutside(parts: OutsideParts): Outside {
  const { extensions, inbox, outbox, log } = parts;
  const viaOf = (event: Event): string | undefined => (event.payload as Message | null)?.via;

  // The conversation news is heard in. A check's is the one it was made in, while that is still
  // there: what its person said of it is there. A channel's is the channel's own, and a source
  // that names a thread keeps it. Anything else joins the agent's general conversation.
  const newsGoesTo = (agentId: string, channel: string, line: Heard, own: string): string => {
    const made = line.madeIn;
    if (made !== undefined && log.events({ agentId, sessionId: made, limit: 1 }).length > 0) {
      return made;
    }
    const named = line.thread !== undefined || extensions.channels().includes(channel);
    return named ? own : log.common(agentId);
  };

  const hear = (channel: string, line: Heard, tell?: (line: string) => void): void => {
    const agent = log.agent(line.agent);
    const text = line.text.trim();
    const answerId = line.suggestionFor;
    if (answerId !== undefined) {
      if (!agent || !extensions.channels().includes(channel) || !parts.suggestionModel?.(channel, agent)) return;
      log.tx(() => {
        const answer = log.event(answerId);
        if (!answer || answer.agentId !== agent.id || log.openRun(agent.id) || !currentAnswer(log, outbox, answer, channel)) return;
        const saved = log.event("suggest:" + answer.id);
        if (!saved || saved.type !== "suggestion" || saved.replyTo !== answer.id) return;
        const label = (saved.payload as { text: string }).text;
        inbox.add({ id: "tap:" + answer.id, agentId: agent.id, sessionId: answer.sessionId, type: "message",
          payload: { text: label, suggested: "selected", via: channel } });
      });
      return;
    }
    if (text === "" && line.stop !== true) {
      return;
    }
    if (agent === null) {
      // Not left unanswered: the person is told, where they wrote, that nobody has that name.
      const names = log.agents().map((each) => each.name);
      const there = names.length === 0 ? "There are no agents yet." : `There are: ${names.join(", ")}.`;
      const nobody = `There is no agent named "${line.agent}". ${there}`;
      tell?.(`${channel}: ${nobody}`);
      const notice = { id: "", agent: line.agent, type: "notice", text: nobody };
      void extensions.deliver(channel, notice).catch(() => {});
      return;
    }
    if (line.stop === true) {
      // Not something said: the person wants what the agent is doing now to end. Only they may
      // ask it, so a program that is no channel is not heard on this.
      if (extensions.channels().includes(channel)) {
        log.askStop(agent.id);
      }
      return;
    }
    const own = line.thread === undefined ? channel : `${channel}:${line.thread}`;
    // The source's own id makes a line heard twice one event.
    const id = line.id === undefined ? undefined : `${channel}:${line.id}`;
    if (line.news === true || !extensions.channels().includes(channel)) {
      // Not the person speaking: something happened, and a program says so. It answers no
      // question and nobody waits for a reply. It is heard where it was asked for.
      const sessionId = newsGoesTo(agent.id, channel, line, own);
      inbox.add({ agentId: agent.id, type: "news", sessionId, id, payload: { text, from: channel } });
      return;
    }
    // What the agent asked through this channel is answered by what comes back through it: the last thing
    // that reached the person, which is what they have just read. Anything else goes on with the channel's
    // own conversation.
    const asked = line.thread !== undefined ? [] : outbox.asked(agent.id).filter((event) =>
      event.state === "claimed" && viaOf(event) === channel && !event.sessionId?.startsWith(channel + ":"));
    const sessionId = asked.at(-1)?.sessionId ?? own;
    // What more than one conversation says stands there one under the other. With something else that is new
    // to them too, nothing tells which of it their words are for.
    const lately = { agentId: agent.id, last: LATELY };
    const here = (event: Event): boolean => viaOf(event) === channel;
    const wrote = log.events({ ...lately, kind: "in", type: "message" }).findLast(here)?.seq ?? 0;
    const read = log.events({ ...lately, kind: "out" }).filter((event) =>
      here(event) && event.state !== "pending" && event.seq > wrote);
    const several = asked.length > 0 && read.some((event) => event.sessionId !== sessionId);
    try {
      admitRequest(log, inbox, outbox, { agentId: agent.id, sessionId }, text, {},
        { id, via: channel, sentAt: line.sentAt, ...(several && { several }) },
        () => parts.draftConnectors(agent));
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      tell?.(`${channel}: ${why}`);
      void extensions.deliver(channel, { id: "", agent: agent.name, type: "notice", text: why })
        .catch(reason => tell?.(`${channel}: ${String(reason)}`));
    }
  };

  let listener: AbortSignal | undefined;
  async function offer(channel: string, agent: Agent, answer: Event): Promise<void> {
    const model = parts.suggestionModel?.(channel, agent);
    if (!model || !currentAnswer(log, outbox, answer, channel)) return;
    const timeout = AbortSignal.timeout(15_000);
    const signal = listener ? AbortSignal.any([timeout, listener]) : timeout;
    const label = await predict(log, answer, model, signal);
    if (!label || signal.aborted || !currentAnswer(log, outbox, answer, channel)) return;
    log.append({ id: "suggest:" + answer.id, agentId: agent.id, sessionId: answer.sessionId, kind: "step",
      type: "suggestion", replyTo: answer.id, payload: { text: label } });
    await extensions.deliver(channel, { id: answer.id, agent: agent.name, type: "suggestion", text: label });
  }

  // One delivery at a time: a slow channel must not be handed the same thing twice.
  let delivering = false;
  const restAfter = new Map<string, number>();
  // Why each channel last failed. It is said when it changes, not at every try of a long outage.
  const failing = new Map<string, string>();
  const deliver = async (tell?: (line: string) => void): Promise<void> => {
    const channels = new Set(extensions.channels());
    for (const agent of log.agents()) {
      for (const event of outbox.pending(agent.id)) {
        const via = viaOf(event);
        if (via === undefined || !channels.has(via) || Date.now() < (restAfter.get(via) ?? 0)) {
          continue;
        }
        const { text: asked, calls, why } = event.payload as Question;
        // A question that asks for a yes is said to be one: the channel tells how to give it. What an
        // agent writes between two tools reaches no channel, so what the calls are for goes with them.
        const type = calls === undefined ? event.type : "request";
        const text = why === undefined ? asked : `${why}\n\n${asked}`;
        const outgoing = { id: event.id, agent: agent.name, type, text };
        try {
          await extensions.deliver(via, outgoing);
          outbox.delivered([event]);
          failing.delete(via);
          if ((event.payload as Message).final && parts.suggestionModel) {
            void offer(via, agent, event).catch(() => tell?.(via + ": suggestion unavailable"));
          }
        } catch (error) {
          // It stays in the outbox, and the channel is given time before the next try.
          restAfter.set(via, Date.now() + (parts.retryMs ?? RETRY_MS));
          // On one line, and not all of it: a program may have said a great deal as it failed.
          const why = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ");
          const what = `what ${agent.name} said did not reach the person, and is tried again`;
          if (failing.get(via) !== why) {
            failing.set(via, why);
            tell?.(`${via}: ${what}: ${why.slice(0, 300)}`);
          }
        }
      }
    }
  };

  // When each channel was last told that an agent is at work.
  const shown = new Map<string, number>();
  // The channels through which the person wrote what a run has in hand, or what waits behind it.
  // Taken from the log, so the sign is true: nothing is shown for a timer, or with no run open.
  const atWork = (agentId: string): Set<string> => {
    const run = log.openRun(agentId);
    if (run === null) {
      return new Set();
    }
    const written = { agentId, kind: "in", type: "message" } as const;
    const taken = log.events({ ...written, runId: run.id });
    const waiting = log.events({ ...written, state: "pending" });
    return new Set([...taken, ...waiting].flatMap((event) => viaOf(event) ?? []));
  };
  const show = (): void => {
    const able = extensions.showing();
    if (able.length === 0) {
      return;
    }
    for (const agent of log.agents()) {
      for (const via of atWork(agent.id)) {
        const again = (shown.get(via) ?? 0) + (parts.showEveryMs ?? SHOW_EVERY_MS);
        if (!able.includes(via) || Date.now() < again) {
          continue;
        }
        shown.set(via, Date.now());
        const sign = { id: "", agent: agent.name, type: "working", text: "" };
        void extensions.deliver(via, sign).catch(() => {});
      }
    }
  };
  // A sign of life, not something said: one that cannot be given is not tried again, and must
  // never stop whoever keeps the agents awake.
  const working = (): void => {
    try {
      show();
    } catch {
      // Nothing to do: the next pass asks again.
    }
  };

  return {
    working,

    async listen(signal, tell): Promise<void> {
      listener = signal;
      const heard = (from: string, line: Heard): void => hear(from, line, tell);
      // The checks agents made are run for as long as the channels are heard: both bring lines in.
      const watching = extensions.watch(log.agents, heard, signal, tell);
      await Promise.all([extensions.listen(heard, signal, tell), watching]);
    },

    news(from, line, tell): void {
      // The name is shown to the agent: a plain one, like an extension's.
      if (!/^[\w-]+$/.test(from) || extensions.channels().includes(from)) {
        throw new Error(`news comes from a name in letters, digits, - and _ that is no channel's: "${from}"`);
      }
      hear(from, { ...line, news: true }, tell);
    },

    async deliver(tell): Promise<void> {
      if (delivering) {
        return;
      }
      delivering = true;
      try {
        await deliver(tell);
      } finally {
        delivering = false;
      }
    },
  };
}
