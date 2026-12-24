/**
 * The terminal channel: a person types, the agent wakes, and what it does is shown.
 *
 * It is all an interface talks to. A typed line becomes an incoming event, and then the channel
 * only watches: it shows what the log holds of the conversation, as it appears. It never needs to
 * be the one that set the agent to work. Whoever keeps the agents awake does that, in this process
 * or in another, and closing the interface or leaving the conversation does not touch the work.
 *
 * The channel says what there is to show, piece by piece. How a piece looks is the interface's
 * business: plain.ts prints it as a command line does, and a full-screen interface draws its own.
 * contract.ts holds what an interface is given: the terminal, and the pieces it is shown.
 */
import type { AgentLetter, Event, Failed, Message, ModelReply, Notice, Question } from "../types.ts";
import type { Run, Summary, ToolResult } from "../types.ts";
import { currentAnswer, predict } from "./suggestions.ts";
import { lineOf } from "./answer.ts";
import { choose } from "./card.ts";
import { admitRequest } from "./request.ts";
import type { RequestOptions } from "../types.ts";
import type { Terminal, TerminalParts } from "./contract.ts";

// How often a conversation that is being waited on is looked at.
const LOOK_EVERY_MS = 40;
// How long to wait before asking again for an agent to be woken, when what was sent still waits.
const ASK_AGAIN_MS = 300;

/** Open a terminal on one thread of one agent. */
export function createTerminal(parts: TerminalParts): Terminal {
  const { agent, sessionId, inbox, outbox, log, show } = parts;
  const after = (seq: number): Event[] => log.events({ agentId: agent.id, sessionId, afterSeq: seq });
  // The agent's run in flight, whichever conversation it is on. One whose lease ran out is dead.
  const flight = (): Run | null => {
    const run = log.openRun(agent.id);
    return run !== null && Date.parse(run.leaseUntil) > Date.now() ? run : null;
  };
  // True while something that arrived for this conversation still waits to be worked on.
  const waits = (): boolean => log.nextInput(agent.id, sessionId) !== null;
  // True while the run in flight is one that nothing woke: left alone, the agent sums up what was said.
  const alone = (): boolean => {
    const run = flight();
    const woke = run && log.events({ agentId: agent.id, runId: run.id, kind: "in", limit: 1 });
    return woke?.length === 0;
  };
  // The channel outside the terminal that an outgoing event is for, if it is for one.
  const viaOf = (event: Event): string | undefined => (event.payload as Message | null)?.via;
  // The last event of the conversation that was shown.
  let seen = parts.seen ?? after(0).at(-1)?.seq ?? 0;
  // What has been shown of the reply the model is on, and the text of its last recorded reply:
  // the message that follows repeats that text, and is not shown twice.
  let typed = "";
  let thought = "";
  let spoken = "";
  // The lines this terminal sent: they are on screen already when they come back from the log.
  const mine = new Set<string>();
  // The questions shown here. One stays in the outbox until it is answered, and is shown once.
  const questions = new Set<string>();
  // The run last looked at, and whether a message of a person woke it. What an agent writes in
  // any other run is an aside: a reply answers a person, and there was nobody to answer.
  let woken = { runId: "", byPerson: true };
  // Show a piece of what the run `runId` writes, marked when it is an aside.
  const type = (text: string, runId: string | null): void => {
    if (runId !== null && runId !== woken.runId) {
      const byPerson = log.wokenBy(runId).some((event) => {
        if (event.type !== "agent") return event.type === "message";
        const letter = event.payload as AgentLetter;
        return !event.monitorId && sessionId !== letter.task &&
          ["result", "blocked", "question"].includes(letter.mode);
      });
      woken = { runId, byPerson };
    }
    const aside = runId !== null && !woken.byPerson;
    show(aside ? { kind: "typing", text, aside } : { kind: "typing", text });
  };
  const worked = new Set<string>();
  // True once a run of this conversation failed or was stopped since the last line: the person
  // is told, and the waiting ends there.
  let ended = false;
  let closed = false;

  // Only an open composer asks for predictions. Reading the CLI or running the keeper does not.
  const scope = { agentId: agent.id, sessionId };
  let candidate = parts.onSuggestion ? log.events({ ...scope, kind: "out", last: 1 })[0] : undefined;
  let offered: { answer: Event; text: string } | undefined;
  let predicting: AbortController | undefined;
  function discardSuggestion() {
    predicting?.abort();
    predicting = undefined;
    if (offered) parts.onSuggestion?.(null);
    offered = undefined;
  }
  async function suggest(answer: Event) {
    if (!parts.predictionModel || !answer.runId || log.run(answer.runId)?.outcome !== "message" ||
        !currentAnswer(log, outbox, answer, undefined)) return;
    const cancel = new AbortController();
    predicting = cancel;
    const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(15_000)]);
    try {
      const text = await predict(log, answer, parts.predictionModel(), signal);
      if (text && !signal.aborted && currentAnswer(log, outbox, answer, undefined)) {
        offered = { answer, text };
        parts.onSuggestion?.(text);
      }
    } catch {
      // A failed prediction leaves the ordinary composer available.
    }
  }

  const closeTyping = (): void => {
    if (typed !== "" || thought !== "") {
      show({ kind: "typed" });
    }
    typed = "";
    thought = "";
  };

  const deliver = (event: Event): void => {
    const text = textOf(event.payload);
    if (event.type === "question") {
      if (!questions.has(event.id)) {
        questions.add(event.id);
        const yes = (event.payload as Question).calls !== undefined;
        show({ kind: "question", id: event.id, sessionId: event.sessionId, text: text.trim(),
          here: event.sessionId === sessionId, yes, explicit: (event.payload as Question).explicit });
      }
      return;
    }
    if (event.type === "notice") {
      const over = (event.payload as Notice).over !== undefined;
      show({ kind: "notice", text, ...(over && { over }) });
    } else {
      const rest = spoken !== "" && text.startsWith(spoken) ? text.slice(spoken.length) : text;
      spoken = "";
      if (rest.trim() !== "") {
        show({ kind: "message", text: rest.trim() });
      }
    }
    if (event.state === "pending" && viaOf(event) === undefined) {
      outbox.delivered([event]);
    }
  };

  const reply = (event: Event): void => {
    const said = (event.payload as ModelReply).text;
    // What was typed so far is the start of this reply. The rest of it is shown now.
    const rest = said.startsWith(typed) ? said.slice(typed.length) : said;
    if (rest !== "") {
      type(rest, event.runId);
      typed = said;
    }
    closeTyping();
    // Only a last reply is repeated by the message that follows. What came before tool calls is not.
    spoken = (event.payload as ModelReply).stop === "tools" ? "" : said;
    for (const call of (event.payload as ModelReply).calls) {
      show({ kind: "tool", name: call.name, input: call.input });
    }
  };

  const fell = (failed: Partial<Failed> | null): void => {
    const { error: reason = "no reason was recorded", again, yours } = failed ?? {};
    show({ kind: "failed", reason, again, ...(yours && { yours }) });
  };

  const handle = (event: Event): void => {
    if (parts.onSuggestion && (event.kind === "in" || event.kind === "out")) {
      discardSuggestion();
      candidate = event.kind === "out" && event.type === "message" ? event : undefined;
    }
    if (event.runId !== null && event.kind !== "in") {
      worked.add(event.runId);
    }
    if (event.kind === "in") {
      if (event.type === "agent" && sessionId !== (event.payload as AgentLetter).task) return;
      if (!mine.delete(event.id)) {
        show({ kind: "arrived", type: event.type, text: textOf(event.payload) });
      }
    } else if (event.kind === "out") {
      deliver(event);
    } else if (event.type === "model") {
      reply(event);
    } else if (event.type === "approved") {
      // The person said yes, and the calls that waited are being run now.
      for (const call of (event.payload as Question).calls ?? []) {
        show({ kind: "tool", name: call.name, input: call.input });
      }
    } else if (event.type === "tool_result") {
      const result = event.payload as ToolResult;
      if (result.isError) show({ kind: "tool_failed", output: result.output });
    } else if (event.type !== "memory" && event.type !== "where") {
      // Any other step ends what was being typed. Two of them end the waiting too.
      const broke = typed !== "";
      closeTyping();
      spoken = "";
      if (event.type === "again") {
        show({ kind: "again", reason: (event.payload as { error: string }).error, broke });
      } else if (event.type === "summary") {
        show({ kind: "summed", tokens: (event.payload as Summary).tokens });
      } else if (event.type === "summary_failed") {
        const reason = (event.payload as { error?: string } | null)?.error;
        show({ kind: "unsummed", reason: reason ?? "no reason was recorded" });
      } else if (event.type === "gave_way") {
        show({ kind: "paused" });
      } else if (event.type === "stopped") {
        ended = true;
        const { work } = (event.payload as { work?: true } | null) ?? {};
        show(work ? { kind: "stopped", work } : { kind: "stopped" });
      } else if (event.type === "failed") {
        ended = true;
        const failed = event.payload as Partial<Failed> | null;
        if (failed?.told !== true) fell(failed);
      }
    }
  };

  // The agent was asked at `since` and could not work, for a trouble that passes by itself: asking
  // it again at once is no use. What waits here waits with the rest, and is told so. True then.
  const troubled = (since: number): boolean => {
    const [step] = log.events({ agentId: agent.id, kind: "step", type: "failed", last: 1 });
    const failed = step?.payload as Failed | undefined;
    if (failed?.again === undefined || Date.parse(step!.at) < since) return false;
    ended = true;
    worked.add(step!.runId!);
    fell(failed);
    return true;
  };

  const watch = (): boolean => {
    if (closed) {
      return false;
    }
    for (const event of after(seen)) {
      seen = event.seq;
      handle(event);
    }
    // Asked in this order. Whoever works the agent takes what waits and starts its run in one
    // stroke, in another process: asked the other way round, a look that fell across that stroke
    // would find no run yet and nothing waiting any more, and take the conversation for quiet.
    const waiting = waits();
    const run = flight();
    const ours = run !== null && run.sessionId === sessionId;
    // Shorter than what is shown means its reply was just recorded: the next look brings it.
    if (ours && run.thinking.length > thought.length && run.thinking.startsWith(thought)) {
      show({ kind: "thinking", text: run.thinking.slice(thought.length) });
      thought = run.thinking;
    }
    if (ours && run.typing.length > typed.length && run.typing.startsWith(typed)) {
      type(run.typing.slice(typed.length), run.id);
      typed = run.typing;
    }
    // After a failure what was sent waits for the next try, and nobody has it in hand until then.
    if (candidate && !ours && !waiting) {
      void suggest(candidate);
      candidate = undefined;
    }
    return ours || (waiting && !ended);
  };

  const flush = (): void => {
    // What the agent still asks, and what it said that no channel has taken to the person: each
    // once, in the order it was said.
    const waiting = closed ? [] : [...outbox.asked(agent.id), ...outbox.pending(agent.id)];
    const each = [...new Map(waiting.map((event) => [event.id, event])).values()];
    for (const event of each.sort((one, other) => one.seq - other.seq)) {
      const asks = event.type === "question";
      if (viaOf(event) !== undefined && !asks) {
        // On its way to the person through another channel, which is the one to deliver it.
        continue;
      }
      if (event.sessionId !== sessionId) {
        if (event.monitorId || (event.payload as Message | null)?.task) continue;
        deliver(event);
      } else if (event.seq <= seen && parts.seen === undefined) {
        // Said in this conversation before the terminal opened, to nobody. The rest is followed.
        deliver(event);
      } else if (event.seq <= seen && !asks) {
        // The interface showed it with the rest of the past: it is delivered, not shown again.
        outbox.delivered([event]);
      }
    }
  };

  // Have the agent woken, then follow the log until it has nothing left of this conversation.
  // A second call while the first is following joins it: there is one conversation to wait for.
  let following: Promise<Run[]> | null = null;
  const settle = (): Promise<Run[]> => {
    if (following !== null && !ended) {
      return following;
    }
    // A following that saw its run fail or be stopped is over, though it may not have returned
    // yet. What is asked now, "try again" say, is asked anew, once that one has returned.
    const begun = following === null ? quiet() : following.then(quiet, quiet);
    const next: Promise<Run[]> = begun.finally(() => {
      following = following === next ? null : following;
    });
    following = next;
    return next;
  };

  const quiet = async (): Promise<Run[]> => {
    ended = false;
    worked.clear();
    let waking = false;
    let asked = 0;
    let failure: unknown = null;
    const rouse = (): void => {
      waking = true;
      asked = Date.now();
      const done = parts.wake(agent.id).catch((error: unknown) => {
        failure = error;
      });
      void done.finally(() => {
        waking = false;
      });
    };
    rouse();
    while ((watch() || waking) && !ended && !closed && failure === null) {
      // Something waits and nobody is at it: whoever was asked had the agent busy. Ask again.
      if (!waking && flight() === null && Date.now() - asked > ASK_AGAIN_MS && !troubled(asked)) {
        rouse();
      }
      await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
    }
    watch();
    if (failure !== null) {
      throw failure;
    }
    return [...worked].flatMap((id) => log.run(id) ?? []);
  };

  const post = (line: string, options: RequestOptions = {}, approves = false): Event => {
    const text = line.trim();
    if (!text || closed) throw new Error("An open conversation and a nonempty message are required.");
    const event = admitRequest(log, inbox, outbox, scope, text, options,
      { approves, remote: parts.remote }, parts.draftConnectors);
    if (event.state === "pending") mine.add(event.id);
    return event;
  };
  const send = async (line: string, approves = false, options: RequestOptions = {}): Promise<Run[]> => {
    if (line.trim()) {
      const receipt = post(line, options, approves);
      if (options.requestId && receipt.state === "failed") throw new Error("The original request exhausted its retries.");
      if (options.requestId && receipt.state === "done" && receipt.runId) {
        const run = log.run(receipt.runId);
        if (run) return [run];
      }
    }
    return settle();
  };

  const open = (): Promise<Run[]> => {
    flush();
    return settle();
  };

  return {
    open,
    send,
    post,
    async answer(id, line, decision) {
      const text = line.trim();
      if (!text || closed) throw new Error("An open conversation and a nonempty answer are required.");
      // Bind a UI decision to the question the person saw, even if another client just answered it.
      log.tx(() => {
        const question = outbox.asked(agent.id).find(e => e.id === id && e.sessionId === sessionId);
        if (!question) throw new Error("This question is no longer pending in this conversation.");
        if (decision !== undefined && !(question.payload as Question).calls?.length) {
          throw new Error("This question requires a written answer.");
        }
        const { payload } = lineOf(text, [question], sessionId);
        if (decision !== undefined) payload.approves = decision;
        if (parts.remote) payload.remote = true;
        mine.add(inbox.add({ ...scope, type: "message", payload, replyTo: id }).id);
      });
      return settle();
    },
    async choose(id, tapped) {
      if (closed) throw new Error("An open conversation is required.");
      mine.add(choose(parts, id, tapped).id);
      return settle();
    },
    sendSuggestion(text) {
      const offer = offered;
      if (!offer || offer.text !== text || closed) return null;
      const sent = log.tx(() => {
        if (flight() || !currentAnswer(log, outbox, offer.answer, undefined)) return false;
        mine.add(inbox.add({ ...scope, id: "tap:" + offer.answer.id, type: "message",
          payload: { text, suggested: "selected" } }).id);
        return true;
      });
      discardSuggestion();
      return sent ? settle() : null;
    },
    watch,
    flush,
    stop: () => log.askStop(agent.id, sessionId),
    close(): void {
      closed = true;
      discardSuggestion();
    },

    async chat(lines): Promise<Run[]> {
      flush();
      // Waiting for the summary to end would keep back the very line it gives way to.
      const runs = alone() ? [] : await settle();
      for await (const line of lines) {
        runs.push(...(await send(line)));
      }
      return runs;
    },
  };
}

// How the content of an event reads to a person.
function textOf(payload: unknown): string {
  if (typeof payload === "string") {
    return payload;
  }
  if (typeof payload === "object" && payload !== null && "text" in payload) {
    return typeof payload.text === "string" ? payload.text : JSON.stringify(payload);
  }
  return JSON.stringify(payload);
}
