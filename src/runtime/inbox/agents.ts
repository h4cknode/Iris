/** Tools for working with another agent. The run supplies the sender; the model supplies the work. */
import { createHash } from "node:crypto";
import type { AgentLetter, Assignment, Event, Inbox, Log, MailOrder } from "../types.ts";
import type { Permissions, RunInput, Tool, ToolSchema, ToolSpec } from "../types.ts";
import { assigned, deliver, deliveredIn, privateSession, report } from "./letters.ts";
import { flowActive, mailOrder } from "./mail.ts";
import { heardIn, heldUp, stateOf, wordsUnder } from "./peers.ts";
import type { PeerParts } from "./peers.ts";
import { reviewAvailable } from "./reviews.ts";

type CanDelegate = Permissions["canDelegate"];

function fields(descriptions: Record<string, string>, required: string[]): ToolSchema {
  const properties: ToolSchema["properties"] = {};
  for (const [key, description] of Object.entries(descriptions)) {
    properties[key] = { type: "string", description };
  }
  return { type: "object", properties, required, additionalProperties: false };
}

export const mailSpecs = {
  list_sessions: {
    name: "list_sessions", needs: "read", looks: true,
    description: "List your own sessions with id, title and last activity, newest first. Pages of 30.",
    input: {
      type: "object", properties: { offset: { type: "integer", description: "Rows to skip (default 0)." } },
      required: [], additionalProperties: false,
    },
  },
  list_agents: {
    name: "list_agents", needs: "read", looks: true,
    description: "Find peers by name, mission, profile and workspace, and see whether each can take work " +
      "up now: free, at work, unable to work and why, or waiting for the person. Eligibility only " +
      "describes scope.",
    input: fields({}, []),
  },
  message_agent: {
    name: "message_agent", needs: "read",
    description: "Hand private work to another agent, or report on work handed to you. A receipt " +
      "means queued, not done. With no fields: the agents you may write to and this conversation's " +
      "open assignments. With task alone: that assignment's status or final report. With to and " +
      "text: new work for that agent. When the person's message asks, in any words, for that agent " +
      "to be told, asked or given something, send it at once: they have asked, and need no question " +
      "first. Iris reads your text against what they wrote, so decide nothing in it that they did " +
      "not. With their standing leave you choose to and text yourself. When the letter is your own " +
      "idea, propose it with ask: make the whole question 'Send to NAME: TEXT', or for a flow " +
      "'When I say «PHRASE», send to NAME: TEXT', with nothing before or after it. Their yes " +
      "authorizes exactly that question. 'Send to' and 'When I say' stay in English, as they " +
      "are matched: NAME, PHRASE and TEXT are in whatever language fits. A letter they gave the " +
      "words of, by writing one of the two themselves or by that yes, goes as it stands: give to " +
      "alone. Write TEXT for a reader who saw nothing of this conversation: the result wanted, what " +
      "is known, what to bring back. Iris puts under it, word for word, what the person had just " +
      "written to you. With task and text: a follow-up on an open assignment, by the same leave. " +
      "In a job you were given, your final answer returns by itself. Before " +
      "it, give mode and text for an update, a question, a result or a block. After queuing, end " +
      "your turn. The result wakes you in the conversation the work was asked in.",
    input: fields({ to: "Agent name for new work.", task: "Existing job id for a follow-up.",
      monitor: "For new work on a bounded monitor, its id. Timed checks inherit it automatically.",
      mode: "update, question, result or blocked.", text: "Request, evidence, question or result." }, []),
  },
} satisfies Record<string, ToolSpec>;

/** A repeat of an operation on the same incoming work is one delivery, including after a restart. */
function key(input: RunInput, ...parts: string[]): string {
  const operation = [input.agent.id, input.events[0]?.id, ...parts];
  return createHash("sha256").update(JSON.stringify(operation)).digest("hex").slice(0, 32);
}

/** Surface a change of permissions or a deleted origin before any model or tool runs on a queued request. */
export function unavailable(log: Log, input: RunInput, canDelegate: CanDelegate): string | null {
  let task = assigned(log, input.run);
  if (task === null) return "The originating conversation was removed.";
  while (task !== null) {
    if (log.event("final:" + task.id) !== null) return "This assignment has already closed.";
    const sender = log.agent(task.agentId);
    const { to, review, flow } = task.payload as Assignment;
    if (flow && !flowActive(log, flow)) return "The person changed or revoked this message flow.";
    const worker = log.agent(to);
    if (!sender || !worker || !canDelegate(sender, worker)) {
      return "The assignment is outside the current permissions.";
    }
    if (review) {
      const request = log.event(review.request);
      if (request?.kind !== "in" || request.type !== "message" || request.agentId !== sender.id ||
          request.sessionId !== task.sessionId || worker.profile !== "ask" || !reviewAvailable(review)) {
        return "The authorized repository is no longer accessible for this review.";
      }
    }
    const sessionId: string | null = task.sessionId;
    if (!sessionId) break;
    const origin = { agentId: task.agentId, sessionId };
    if (!privateSession(log, origin)) break;
    task = log.event(sessionId);
    if (task?.type !== "assignment") return "The originating conversation was removed.";
  }
  return null;
}

/** Build mail tools for exactly this run, so a stale run cannot impersonate the run that replaced it. */
export function agentTools(
  log: Log, inbox: Inbox, input: RunInput, parts: PeerParts,
): Tool[] {
  const { agent, run } = input;
  const { canDelegate } = parts;
  const own = assigned(log, run);
  return [{
    ...mailSpecs.list_sessions,
    async run({ offset = 0 }) {
      if (Number(offset) < 0) throw new Error("Choose a nonnegative offset.");
      return JSON.stringify(log.sessions(agent.id, Number(offset)));
    },
  }, {
    ...mailSpecs.list_agents,
    async run() {
      return JSON.stringify(log.agents().filter(a => a.id !== agent.id).map(a => ({
        name: a.name, mission: a.mission, profile: a.profile, workspace: a.workspace,
        eligible: canDelegate(agent, a), ...(!a.isolation && { now: stateOf(log, a, parts) }),
      })));
    },
  }, {
    ...mailSpecs.message_agent,
    async run(args) {
      if (!Object.keys(args).length) {
        const jobs = log.assignments(agent.id, "sent", run.sessionId);
        const names = log.agents().filter(a => a.id !== agent.id && canDelegate(agent, a)).map(a => a.name);
        const pending = jobs.map(job => describe(job));
        return `Available: ${names.join(", ") || "(none)"}. Open here:\n${pending.join("\n") || "(none)"}`;
      }
      if (args.task && Object.keys(args).length === 1) {
        const job = log.event(String(args.task));
        if (job?.type !== "assignment" || job.agentId !== agent.id || job.sessionId !== run.sessionId) {
          throw new Error("Choose an assignment you sent from this conversation.");
        }
        return describe(job, true);
      }
      const text = String(args.text ?? "").trim();
      if (args.text !== undefined && !text) throw new Error("Give the message text.");
      return log.tx(() => {
        const to = args.to === undefined ? undefined : String(args.to);
        const current = args.task ? log.event(String(args.task)) : own;
        const inherited = input.events[0]?.monitorId;
        if (args.monitor && (!to || (inherited && args.monitor !== inherited))) {
          throw new Error("A delegated check stays with its original monitor.");
        }
        if (args.task && to) throw new Error("Use task alone for a follow-up, or to alone for new work.");
        if (current?.type === "assignment" && (!to || to === log.agent(current.agentId)?.name)) {
          if (inherited && current.monitorId !== inherited) throw new Error("This is another monitor's job.");
          if (current.monitorId && !log.activeMonitor(current.monitorId)) throw new Error("Monitor closed.");
          if (!text) throw new Error("Give the message text.");
          return follow(current, args.mode === undefined ? undefined : String(args.mode), text);
        }
        if (args.task || args.mode || !to) throw new Error("Give to for new work, or a valid open task.");
        const target = log.agent(to);
        if (!target || !canDelegate(agent, target)) {
          throw new Error("That agent is unavailable in your scope.");
        }
        let ancestor: Event | null = own;
        while (ancestor?.type === "assignment") {
          if (ancestor.agentId === target.id) throw new Error("Use the existing assignment to reply.");
          ancestor = ancestor.sessionId ? log.event(ancestor.sessionId) : null;
        }
        if (target.id === agent.id) throw new Error("Address another agent.");
        const monitorId = inherited ?? (args.monitor as string | undefined);
        const monitor = monitorId ? log.activeMonitor(monitorId) : null;
        if (monitorId && (!monitor || (!inherited &&
          (monitor.agentId !== agent.id || monitor.sessionId !== run.sessionId)))) {
          throw new Error("Choose an active monitor in this conversation.");
        }
        const given = args.text === undefined ? undefined : text;
        const permit = mailOrder(log, input, heardIn(log, input), target.id, given);
        const order = permit.payload as MailOrder;
        const id = "job:" + permit.id;
        const previous = log.event("used:" + permit.id);
        if (previous) return previousDelivery(previous, id);
        const origin = log.event(permit.replyTo!);
        const via = monitor?.monitor?.via ?? (origin?.payload as { via?: string } | undefined)?.via;
        const work = { to: target.id, name: target.name, text: order.text, via, flow: order.flow };
        enqueue(id, work, wordsUnder(log, input, order.text), monitorId);
        input.emit({ id: "used:" + permit.id, kind: "step", type: "mail_sent", payload: { task: id } });
        const held = heldUp(log, target, parts);
        const late = held === null ? "" : `${target.name} ${held} `;
        return `Queued for ${target.name}: ${id}. ${late}Completion or failure wakes you here. ` +
          "End your turn. For a deadline or a check on silence, set a one-time timer with this task id.";
      });
    },
  }];

  function previousDelivery(receipt: Event, task: string): string {
    if ((receipt.payload as { task: string }).task !== task) {
      throw new Error("This message has already been sent.");
    }
    return `Already queued: ${task}.`;
  }

  function enqueue(
    id: string, work: Assignment, person: AgentLetter["person"], monitorId: string | undefined,
  ): void {
    if (log.assignments(work.to, "received").length >= 64) throw new Error("Recipient busy. Try later.");
    input.emit({ id, kind: "step", type: "assignment", payload: work, monitorId });
    // The job joins the one conversation its worker has with their person: what it learns there
    // stays in that context, and it has its timers and its way to them. A worker nobody wrote to
    // has no such conversation yet, and works in a session of the job's own.
    const sessionId = log.general(work.to) ?? id;
    deliver(inbox.add, agent, { agentId: work.to, sessionId }, "in:" + id, id, "request", work.text,
      undefined, monitorId, undefined, true, person);
  }

  function describe(job: Event, readReport = false): string {
    const { to, name, text } = job.payload as Assignment;
    const final = log.event("final:" + job.id);
    if (final) {
      const report = final.payload as AgentLetter;
      if (readReport || final.state === "failed") {
        return `${job.id} · ${name} (${report.mode}): ${report.text}`;
      }
      return `${job.id} · ${name} (report queued for this conversation)`;
    }
    const delivery = log.event("in:" + job.id);
    let state = "waiting for a follow-up";
    if (log.openRun(to)?.sessionId === deliveredIn(log, job).sessionId) state = "running";
    else if (delivery?.state === "pending") {
      const worker = log.agent(to);
      const held = worker && heldUp(log, worker, parts);
      state = (delivery.attempts ? "waiting for retry" : "queued") + (held ? `, ${name} ${held}` : "");
    }
    return `${job.id} · ${name} (${state}): ${text}`;
  }

  function follow(task: Event, requested: string | undefined, text: string): string {
    const work = task.payload as Assignment;
    const worker = own?.id === task.id && work.to === agent.id;
    const owner = task.agentId === agent.id && task.sessionId === run.sessionId;
    if ((!worker && !owner) || !task.sessionId) throw new Error("This job belongs to another conversation.");
    if (log.event("final:" + task.id)) return "This assignment is already closed.";
    const mode = requested ?? (worker ? "result" : "update");
    let person: AgentLetter["person"];
    if (!["update", "question", "result", "blocked"].includes(mode)) throw new Error("Unknown message mode.");
    if (!worker && mode !== "update") throw new Error("Send a follow-up as an update.");
    if (work.flow && !flowActive(log, work.flow)) throw new Error("This flow has been changed or revoked.");
    if (owner) {
      const target = log.agent(work.to);
      if (!target || !canDelegate(agent, target)) throw new Error("The recipient is outside your scope.");
      const permit = mailOrder(log, input, heardIn(log, input), target.id, text);
      const prior = log.event("used:" + permit.id);
      if (prior) return previousDelivery(prior, task.id);
      person = wordsUnder(log, input, text);
      input.emit({ id: "used:" + permit.id, kind: "step", type: "mail_sent", payload: { task: task.id } });
    }
    const id = "letter:" + key(input, task.id, mode, text);
    input.emit({ id: "sent:" + id, kind: "step", type: mode === "question" ? "agent_wait" : "agent_sent",
      payload: { task: task.id, mode, text } });
    if (mode === "result" || mode === "blocked") {
      report(log, inbox.add, task, mode, text);
    } else {
      const dest = owner ? { agentId: work.to, sessionId: deliveredIn(log, task).sessionId }
        : { agentId: task.agentId, sessionId: task.sessionId };
      const via = worker ? work.via : undefined;
      const kind = mode as AgentLetter["mode"];
      const job = owner ? true : undefined;
      deliver(inbox.add, agent, dest, id, task.id, kind, text, via, task.monitorId, undefined, job, person);
    }
    return `Delivered to the other agent's inbox for ${task.id} (${mode}).`;
  }
}
