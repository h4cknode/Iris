/**
 * A letter to another agent that the person asked for in words of their own: "tell Work that the rate is
 * settled", in any language. They need not know the words that send one (`mail.ts`), nor say yes to what
 * they have just asked. What they wrote is read by the model against the letter as it would go
 * (`loop/errand.ts`). Read as asking for it, that letter is allowed, once, and no other.
 */
import type { Agent, Assignment, Errand, Log, Permissions } from "../types.ts";
import type { Proposal, RunInput, ToolCall } from "../types.ts";
import { mayAnswerMore } from "./letters.ts";
import { askedId, givenWords, goneAlready, mayDelegate, proposes, recordMail } from "./mail.ts";
import { asOne, heardIn } from "./peers.ts";

/** The leave a letter needs, as the run `input` can have it. */
export function leaveIn(log: Log, input: RunInput, parts: Pick<Permissions, "canDelegate">): Proposal {
  const { agent, run } = input;
  return {
    is: proposes,
    agreed(reply, question) {
      if (question.sessionId !== null && reply.sessionId === question.sessionId) {
        recordMail(log, reply, question.sessionId, question);
      }
    },
    errand(call) {
      const sent = letterOf(log, input, call);
      if (sent === null) return null;
      const { target, text } = sent;
      if (target.id === agent.id || !parts.canDelegate(agent, target)) return null;
      // With leave of another kind there is nothing to read. Words given to be sent are not put otherwise.
      if (mayDelegate(log, agent.id) || givenWords(log, input, target.id)) return null;
      const read = heardIn(log, input);
      const words = asOne(log, read);
      // A leave holds for as long as nothing was written since: the last thing they wrote is what gave it.
      const said = read.at(-1);
      // It is all read as one, and any of it may have been for a question of something else.
      if (!said || !words || read.some((event) => mayAnswerMore(log, event))) return null;
      // Asked for once, it goes once, also when the work went on with a yes since.
      if (goneAlready(log, read, target.id, text)) return null;
      return { said, words, letter: { to: target.id, name: target.name, text }, does: target.mission };
    },
    asked({ said, letter }: Errand) {
      const id = askedId(said.id, letter.to, letter.text);
      const here = { agentId: agent.id, sessionId: run.sessionId, replyTo: said.id };
      log.append({ id, ...here, kind: "step", type: "mail_order", payload: letter });
    },
  };
}

// New work for another agent, or a word more on a job it was given from this conversation.
function letterOf(
  log: Log, { agent, run }: RunInput, call: ToolCall,
): { target: Agent; text: string } | null {
  const { to, text, task } = (call.input ?? {}) as Record<string, unknown>;
  if (call.name !== "message_agent" || typeof text !== "string" || text.trim() === "") return null;
  const job = task === undefined ? null : log.event(String(task));
  const mine = job?.type === "assignment" && job.agentId === agent.id && job.sessionId === run.sessionId;
  const target = mine ? log.agent((job.payload as Assignment).to)
    : task === undefined && typeof to === "string" ? log.agent(to) : null;
  return target && { target, text: text.trim() };
}
