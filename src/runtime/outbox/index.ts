/**
 * The outbox: what an agent says to its person. It holds no state of its own; it is a view over
 * the "out" events of the log, and the two tools an agent speaks with.
 *
 * A run ends in one of three ways. The agent says something: its reply to a person's message, or
 * `send`. It has nothing to say, and nobody is disturbed. Or it asks with `ask`: the run ends
 * there and the answer wakes the agent later, in the same conversation.
 *
 * A message waits here until a channel has taken it to the person. A question waits until
 * the person answers in its conversation, so every interface that opens meanwhile can say the agent
 * is waiting. Either can name the channel it is for: left out, it is for the terminal.
 *
 * Nothing here limits how much an agent writes. It counts what the agent wrote without being
 * asked, so that the agent can be told, pace itself, and follow what its person says about it.
 */
import type {
  Agent, CardPicture, Event, Log, Message, Outbox, Tool, ToolSchema, Unasked,
} from "../types.ts";
import { checkCard, PIECES, TONE, USE } from "./card.ts";
import { checkPictures, partOf } from "./picture.ts";

// How far back what an agent wrote by itself is counted.
const DAY_MS = 24 * 60 * 60 * 1000;

/** Build the outbox over `log`. `now` is the clock, for an example to turn. */
export function createOutbox(log: Log, now: () => number = Date.now): Outbox {
  const waiting = (agentId: string, state: "pending" | "claimed"): Event[] =>
    log.events({ agentId, kind: "out", state });
  // What the person last wrote in one conversation. Asked of the log, not of what a run is shown:
  // a conversation that was summed up still knows where its person wrote.
  const lastOf = (agentId: string, sessionId: string): Event | undefined =>
    log.events({ agentId, sessionId, kind: "in", type: "message", last: 1 })[0];

  return {
    pending: (agentId) => waiting(agentId, "pending"),

    delivered(events: readonly Event[]): void {
      log.tx(() => {
        for (const given of events) {
          // Read again: a question answered meanwhile must not be made to wait once more.
          const event = log.event(given.id);
          if (event?.state === "pending") {
            log.mark([event.id], { state: event.type === "question" ? "claimed" : "done" });
          }
        }
      });
    },

    asked(agentId: string): Event[] {
      const open = [...waiting(agentId, "pending"), ...waiting(agentId, "claimed")];
      return open.filter((event) => event.type === "question").sort((one, other) => one.seq - other.seq);
    },

    tools: (channels) => [send, ask].map((tool) => (channels.length === 0 ? tool : reaching(tool, channels))),

    held(agentId: string, sessionId: string): string | null {
      const last = lastOf(agentId, sessionId);
      return last === undefined ? null : ((last.payload as Message | null)?.via ?? "terminal");
    },

    remote: (agentId, sessionId) => {
      const last = lastOf(agentId, sessionId)?.payload as Message | null | undefined;
      // `phone` is the mark as the log holds it from before any device could connect.
      return last?.remote === true || last?.phone === true;
    },

    unasked(agentId: string): Unasked {
      // Counted from the log each time it is asked: nothing is kept on the side to go stale.
      const since = new Date(now() - DAY_MS).toISOString();
      const said = log.events({ agentId, kind: "out", since }).filter((event) => messageOf(event).unasked);
      const by: Record<string, number> = {};
      // In the order of the names, so that the same count always reads the same.
      for (const way of said.map((event) => messageOf(event).via ?? "terminal").sort()) {
        by[way] = (by[way] ?? 0) + 1;
      }
      // One that still waits has not reached the person: unseen at the terminal, or not yet taken
      // by its channel.
      const waiting = said.filter((event) => event.state === "pending").length;
      return { by, waiting, last: said.at(-1)?.at ?? null };
    },

    // Only what the agent showed: whoever asks names a card of the log, never a file.
    picture(agent: Agent, card: string, at: number, from: number) {
      const shown = log.event(card);
      const mine = shown?.agentId === agent.id && shown.kind === "out" ? messageOf(shown).card : undefined;
      const picture = mine?.pictures?.[at];
      if (!shown || !picture) throw new Error("There is no such picture.");
      return partOf(agent.workspace, picture.path, from, shown.at);
    },
  };
}

function messageOf(event: Event): Message {
  return (event.payload ?? {}) as Message;
}

// The same tool, when there is more than one way to reach the person: the agent may say which.
function reaching(tool: Tool, channels: readonly string[]): Tool {
  const ways = ["terminal", ...channels];
  const via = {
    type: "string" as const,
    description:
      `Where it reaches them: ${ways.join(", ")}. The terminal is seen when they next open Iris; ` +
      "the others reach them now, wherever they are. Left out, it goes where this conversation " +
      "is held. Follow what they have told you about where they want to hear what.",
  };
  return {
    ...tool,
    input: { ...tool.input, properties: { ...tool.input.properties, via } },
    async run(input, root, signal) {
      if (input.via !== undefined && !ways.includes(String(input.via))) {
        const named = `There is no way to reach them named "${String(input.via)}".`;
        throw new Error(`${named} There are: ${ways.join(", ")}.`);
      }
      return tool.run(input, root, signal);
    },
  };
}

// What these two say is recorded by the loop, which knows the run they were called from. Here is
// only what the agent is told about them, and the check that there is something to say.
const send: Tool = {
  name: "send",
  needs: "read",
  says: "message",
  description:
    "Tell the person something now. When a message of theirs woke you, your reply reaches them " +
    "by itself: use this for progress, and before long work say in a line that you are on it. " +
    "Set final to true if this message is the full answer: your closing reply is delivered as " +
    "well unless a send was final, so do not use it to repeat or announce what you sent. " +
    "When anything else " +
    "woke you, a timer say, this is the only way to reach them: nothing else you write is " +
    "delivered, and what you write at the end stays in this conversation as your own note. " +
    "Their attention is scarce. A report they asked for at a rhythm is owed at that rhythm, " +
    "also when nothing changed: say so in a line, because silence would read as a failure. " +
    "Beyond that, send what changes a decision of theirs or needs them, in one message and " +
    "once, and send nothing otherwise. Do not take it that they have seen what you saw. " +
    "You are told then how often you wrote to them lately " +
    "without being asked: keep to what they have said about how much they want to hear, and " +
    "to little while they have said nothing. " + USE + " Nothing waits for a choice made here: it " +
    "reaches you as a message of theirs, if they make one. What you cannot go on without is a question.",
  input: {
    ...words("What to tell them, complete in itself: they were not watching you work."),
    properties: {
      text: { type: "string", description: "The message for the person." },
      final: { type: "boolean", description: "True if this delivers the complete answer for this turn." },
      ...TONE,
      ...PIECES,
    },
  },
  async run(input, root) {
    something(input.text);
    checkCard(input);
    checkPictures(root, input.pictures as CardPicture[] | undefined);
    return "Sent.";
  },
};

const ask: Tool = {
  name: "ask",
  needs: "read",
  says: "question",
  description:
    "Ask the person something you cannot go on without: a decision that is theirs, or a fact " +
    "only they know. This run ends here, and you are woken in this same conversation when they " +
    "answer. That may be much later, so first finish and save what does not depend on the answer. " +
    "Until they answer, the timers, news and letters of this conversation wait as well: a question " +
    "you could have settled yourself holds up everything that was to come back here. " + USE +
    " Ask once: a call that waits for their yes by itself needs no question before it.",
  input: words("The question, with what they need to know to answer it.", PIECES),
  async run(input, root) {
    something(input.text);
    checkCard(input);
    checkPictures(root, input.pictures as CardPicture[] | undefined);
    return "Asked. This run ends here: their answer will wake you in this conversation.";
  },
};

function words(description: string, more: ToolSchema["properties"] = {}): ToolSchema {
  return {
    type: "object",
    properties: { text: { type: "string", description }, ...more },
    required: ["text"],
    additionalProperties: false,
  };
}

// An empty message would reach the person as nothing at all, and tell the agent it had spoken.
function something(text: unknown): void {
  if (String(text ?? "").trim() === "") {
    throw new Error("There is nothing in it: say it in words.");
  }
}
