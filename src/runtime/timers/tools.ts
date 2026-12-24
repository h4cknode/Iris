/** The two native timer tools, and the same timer description the person sees in the terminal. */
import type { Agent, Log, RunInput, Timer, Timers, Tool } from "../types.ts";
import { endWords } from "./monitor.ts";
import { MAX_SAY } from "./say.ts";
import { MAX_TITLE } from "./title.ts";
import { againWords, spanWords } from "./when.ts";

/** How long what a timer says may be, in characters. The agent is told, so that it need not find out. */
export const MAX_TEXT = 500;

/** Build the tools with the author and scope of the current wake, and the `ways` to reach the person. */
export function timerTools(
  log: Log, timers: Timers, agent: Agent, run?: RunInput, ways: readonly string[] = [],
): Tool[] {
  const caller = () => {
    const active = run?.run ?? log.openRun(agent.id);
    const events = run?.events ?? (active ? log.events({ agentId: agent.id, runId: active.id,
      kind: "in", state: "claimed" }) : []);
    return { sessionId: active?.sessionId, events };
  };
  const waiting = (): string => {
    const lines = timers.waiting(agent).map((timer) => timerLine(timer));
    return lines.length === 0 ? "No timer of yours waits." : lines.join("\n");
  };
  return [
    {
      name: "set_timer",
      needs: "read",
      description:
        "Schedule a wake, once or again and again. It returns to this conversation each time, " +
        "with what was said here. Set what the person asked for or agreed to. Their request for " +
        "something at a time, or to watch something until a date, is already that leave: set it " +
        "without asking again. Propose any other later look before you set it. A timer is for " +
        "a later moment, not for a span of work: asked to give something time, do the work now. " +
        "Look at the timers you have first: one wake can carry several things. " +
        "For a person's time-limited monitoring request, give " +
        "until, source and a recurring cadence. Its checks return here until the fixed deadline, " +
        "and a later deadline needs their request. " +
        "Tell the person the id and deadline. A one-time check on a specialist's silence takes its " +
        "task id and needs no leave of its own. " +
        "A timer is a clock, and every wake is a run: to learn whether something happened, " +
        "a check made with make_tool watches with no run, and wakes you only when it has news. " +
        "With say in place of about it wakes nobody: at that time the person reads those words, also if " +
        "you cannot work then. That is for a reminder they asked for, and for what you know now that can " +
        "wait for a better hour: a note you keep to yourself never reaches them. When something must be " +
        "looked at first, use about.",
      input: {
        type: "object",
        properties: {
          when: {
            type: "string",
            description:
              'When, on the computer\'s clock. Once: "in 30m", "in 2h", "at 17:30", ' +
              '"at 2026-12-01 9:00". Again and again: "every 2h", "every day at 9:00", ' +
              '"every weekday at 9:00", "every monday at 9:00".',
          },
          about: {
            type: "string",
            description: "What to do then, complete in itself: you will not remember the details. " +
              `At most ${MAX_TEXT} characters: keep a longer briefing in a task and name it here.`,
          },
          say: {
            type: "string",
            description: "In place of about: the words the person reads then, complete in themselves and " +
              `still true at that time. At most ${MAX_SAY} characters.`,
          },
          ...(ways.length > 0 && { via: {
            type: "string" as const,
            description: `With say, how it reaches them: terminal, ${ways.join(", ")}. Left out, it goes ` +
              "where they last wrote in this conversation.",
          } }),
          title: {
            type: "string",
            description: "What your person reads in their calendar: two to five words that name it, in " +
              `their language, with no time and no day. At most ${MAX_TITLE} characters.`,
          },
          task: { type: "string", description: "Optional open assignment id for a one-time check." },
          until: { type: "string", description: "Person's deadline: YYYY-MM-DD or weekday (inclusive), " +
            "optionally followed by HH:MM (exact local time)." },
          source: { type: "string", description: "Exact resource and item to follow, e.g. returns.txt / R-418" },
          replaces: { type: "string", description: "The id of a timer of yours this takes the place of, " +
            "when what it does or its time is to change: it keeps its id. Give it whole, with what stays. " +
            "Also of a monitor, when the person changes its term." },
        },
        required: ["when", "title"],
        additionalProperties: false,
      },
      async run(input) {
        // The run that is asking is the agent's only open one: a follow-up joins its thread.
        const { sessionId, events } = caller();
        const title = input.title === undefined ? undefined : String(input.title);
        const { about, say } = input;
        if ((about === undefined) === (say === undefined)) {
          throw new Error("Give one: about, what you are to do then, or say, what the person reads then.");
        }
        const via = input.via === undefined ? undefined : String(input.via);
        if (via !== undefined && (say === undefined || !["terminal", ...ways].includes(via))) {
          throw new Error(`Give via with say only, and one of these: ${["terminal", ...ways].join(", ")}.`);
        }
        const says = say === undefined ? undefined : { ...(via !== undefined && { via }) };
        const asked = { agent, when: String(input.when), text: String(say ?? about), says, title, sessionId };
        const task = input.task === undefined ? undefined : String(input.task);
        const scope = events[0]?.monitorId;
        if (scope && (!task || log.event(task)?.monitorId !== scope)) {
          throw new Error("This check uses the existing monitor. A new schedule needs the person.");
        }
        const standing = input.replaces === undefined ? null : timers.status(agent, String(input.replaces));
        if (standing && !standing.monitor) {
          if ((standing.says === undefined) !== (says === undefined)) {
            throw new Error("Words for the person and a wake are two kinds: " +
              "cancel that one and set the other.");
          }
          if ((task ?? input.until ?? input.source) !== undefined) {
            throw new Error("To change a timer give when, title, and about or say.");
          }
          return `Changed: ${timerLine(timers.edit(agent, standing, { ...asked, by: "agent" }))}`;
        }
        if (!standing && input.replaces !== undefined && (input.until ?? input.source) === undefined) {
          throw new Error(`No timer of yours has the id ${String(input.replaces)} now. ` +
            "Leave replaces out to set a new one.");
        }
        const request = events.findLast(e => e.type === "message")?.id;
        const timer = timers.set({ ...asked, task, request, by: "agent",
          until: input.until as string | undefined,
          source: input.source as string | undefined, replaces: input.replaces as string | undefined });
        if (timer.monitor) return timerLine(timer);
        const wait = spanWords(Date.parse(timer.dueAt) - Date.now());
        const again = timer.again === null ? "" : `, and then ${againWords(timer.again)}`;
        const what = timer.says ? "the person is told this" : "you will be woken";
        return `Set: ${what} in ${wait}${again}. Its id is ${timer.id}.`;
      },
    },
    {
      name: "timers",
      needs: "read",
      description:
        "Your timers that wait, the ones you set and the ones your person set: each with its " +
        "id and due time. Give status to recall a monitor and its latest observation, including " +
        "after closure. Give cancel to stop one: when the person no longer wants it, or not for " +
        "some days, cancel it or set it anew instead of letting it wake you for nothing. Words left for " +
        "the person that no longer hold, or that they know by now, are cancelled too. " +
        "When the goal is verified, use finish and result " +
        "as the last action, after any update the person requested.",
      input: {
        type: "object",
        properties: {
          cancel: { type: "string", description: "The id of a timer to cancel." },
          status: { type: "string", description: "The timer id to look up." },
          finish: { type: "string", description: "The id of the monitor whose goal was verified." },
          result: { type: "string", description: "The final observation and its evidence, with finish." },
        },
        required: [],
        additionalProperties: false,
      },
      async run(input) {
        const { sessionId, events } = caller();
        if (!Object.keys(input).length) {
          const listed = timers.list(agent, sessionId).map(t => timerLine(t));
          return listed.join("\n") || "No timer of yours waits.";
        }
        const actions = [input.cancel, input.status, input.finish].filter(value => value !== undefined);
        if (actions.length !== 1 || (input.result !== undefined && !input.finish)) {
          throw new Error("Choose one timer action.");
        }
        const id = String(actions[0]).trim();
        const timer = timers.status(agent, id);
        if (!timer) throw new Error(`You have no timer with the id "${id}". Yours:\n${waiting()}`);
        if (input.status) return timerLine(timer);
        const scope = events[0]?.monitorId;
        if (scope && scope !== id) throw new Error("This check can only change its own monitor.");
        if (input.finish) {
          const result = String(input.result ?? "").trim();
          if (!result || !timer.monitor || timer.sessionId !== sessionId) {
            throw new Error("Finish a monitor in its original conversation with a verified result.");
          }
          if (!log.updateMonitor(id, { closed: "completed", result })) throw new Error("Already closed.");
          return `Completed ${id}.`;
        }
        if (!timers.cancel(agent, id)) throw new Error(`Timer "${id}" is already closed.`);
        return `Cancelled ${id}. What still waits:\n${waiting()}`;
      },
    },
  ];
}

/** A timer on one line, for a list: when it is due, how it repeats, and what it says. */
export function timerLine(timer: Timer, now: Date = new Date()): string {
  const wait = Date.parse(timer.dueAt) - now.getTime();
  const due = timer.pausedAt ? "paused by the person" : wait <= 0 ? "due now" : `in ${spanWords(wait)}`;
  const kind = timer.again === null ? "once" : againWords(timer.again);
  const m = timer.monitor;
  const says = timer.title ? `${timer.title}. ${timer.text}` : timer.text;
  if (m) {
    const next = timer.dueAt === m.until ? "awaiting deadline" : `${due}, ${kind}`;
    const last = m.last ? ` Last observation (${m.last.at}): ${m.last.text}` : "";
    return `${timer.id}  ${m.closed ?? next} · ${m.source} · until ${endWords(m)}. ${says}${last}`;
  }
  const told = timer.says ? ", told to the person as it is" : "";
  return `${timer.id}  ${due}, ${kind}, set by the ${timer.by}${told}: ${says}`;
}
