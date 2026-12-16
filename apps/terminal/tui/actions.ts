/**
 * What the slash commands do. Each asks the facade and then says what happened as a note in the
 * conversation, opens a choice, or moves to another screen. The chat screen lends it the means.
 */
import { timerLine } from "../../../src/runtime/iris.ts";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent, Profile } from "../../../src/runtime/types.ts";
import { contextStops } from "../../configuration.ts";
import { PROFILE_ABOUT, helpText, tokensOf } from "./commands.ts";
import type { Asked } from "./commands.ts";
import { messageOf } from "./errors.ts";
import { logLines, sessionChoice } from "./history.ts";
import { confirmation } from "./keys.ts";
import type { Choice, Slide } from "./keys.ts";
import { model } from "./models.ts";
import { setTitle } from "./session_names.ts";
import { counted, lengthOf } from "./status.ts";
import { note } from "./transcript.ts";
import type { Item } from "./transcript.ts";

const WORKING = "the agent is working on this conversation: wait, or press esc to stop it";

/**
 * Where a conversation goes when it is left: the agents, a new or an earlier one, or out. `wiped`
 * is for a conversation that was deleted: nothing of it stays on the terminal, scrollback included.
 */
export type Leave =
  | { to: "agents" }
  | { to: "new"; wiped?: boolean }
  | { to: "resume"; agentId?: string; sessionId: string }
  | { to: "quit" };

/** What a command may use and do, lent by the chat screen. */
export type Panel = "tools" | "calls" | "timers" | "newTimer" | "settings" | "models" | "instructions";

export type Means = {
  panel(screen: Panel): void;
  iris: Iris;
  agent: Agent;
  sessionId: string;
  /** True while a run is in flight. */
  working: boolean;
  /** How wide a note's lines may be: the terminal, less the column they start at. */
  columns: number;
  say(items: Item[]): void;
  choose(choice: Choice): void;
  slide(slide: Slide): void;
  leave(to: Leave): void;
};

/** Fields shared by the settings screen and the corresponding chat commands. */
export type Controls = Pick<Means, "agent" | "iris" | "choose" | "slide" | "say"> & { sessionId?: string };

/** Do what a slash command asks. */
export function perform(asked: Asked, means: Means): void {
  const { iris, agent, sessionId } = means;
  switch (asked.name) {
    case "new":
      return means.leave({ to: "new" });
    case "resume":
      return resume(means);
    case "rename":
      return rename(means, asked.rest);
    case "clear":
      return clear(means);
    case "memory":
      return plain(means, `${iris.memory.folder(agent)}\n\n${iris.memory.recall(agent)}`);
    case "instruct":
      return instruct(means, asked.rest);
    case "instructions":
      return means.panel("instructions");
    case "tools":
      return means.panel("tools");
    case "profile":
      return profile(means, asked.rest);
    case "model":
      if (asked.rest) void model(means, asked.rest);
      else means.panel("models");
      return;
    case "context":
      return context(means, asked.rest);
    case "settings":
      return means.panel("settings");
    case "timer":
      return asked.rest ? timer(means, asked.rest) : means.panel("newTimer");
    case "timers":
      return asked.rest ? timers(means, asked.rest) : means.panel("timers");
    case "log": {
      const events = iris.events({ agentId: agent.id, sessionId });
      if (events.length === 0) {
        return quiet(means, "nothing in this conversation yet");
      }
      return plain(means, logLines(sessionId, events, iris.runs(agent.id), means.columns).join("\n"));
    }
    case "agents":
      return means.leave({ to: "agents" });
    case "help":
      return plain(means, helpText());
    case "quit":
      return means.leave({ to: "quit" });
    default:
      return quiet(means, "unknown command. /help lists them.");
  }
}

// Names this conversation; with no words, takes its name away.
function rename(means: Means, typed: string): void {
  try {
    const title = setTitle(means.iris, means.agent.id, means.sessionId, typed);
    const said = title === null ? "this conversation has no name now" : `this conversation is now "${title}"`;
    quiet(means, said);
  } catch (error) {
    quiet(means, `could not rename it: ${messageOf(error)}`);
  }
}

// How long a conversation of this agent may grow before it is summed up: set along a bar, or by
// a number typed after the command.
export function context(means: Controls, typed: string): void {
  const { iris, agent, sessionId } = means;
  const { least, most } = iris.contextOf(agent);
  const set = (tokens: number): void => {
    iris.setContext(agent.id, tokens);
    const when = `once it passes ${counted(tokens)} tokens`;
    quiet(means, `${agent.name} now sums a conversation up ${when}. It counts from its next reply.`);
  };
  if (typed !== "") {
    const tokens = tokensOf(typed);
    if (tokens === null || tokens < least || tokens > most) {
      quiet(means, `a context is a number of tokens between ${counted(least)} and ${counted(most)}`);
      return;
    }
    set(tokens);
    return;
  }
  const stops = contextStops({ least, most }, agent.context);
  const [read] = iris.events({ agentId: agent.id, sessionId, kind: "step", type: "model", last: 1 });
  const here = read === undefined ? "" : ` This one is at ${counted(lengthOf(read))} now.`;
  means.slide({
    title: `How long may a conversation with ${agent.name} grow before it is summed up?`,
    note: `Lower costs less at each message; higher keeps more of it word for word.${here}`,
    stops,
    at: Math.max(0, stops.indexOf(Math.min(most, Math.max(least, agent.context)))),
    said: (stop) => `${counted(stop)} tokens`,
    keep: set,
  });
}

function resume(means: Means): void {
  const { iris, agent } = means;
  const choice = sessionChoice(iris, agent, id => means.leave({ to: "resume", sessionId: id }), means.sessionId);
  if (!choice.options.length) {
    quiet(means, `there is no earlier conversation with ${agent.name}`);
    return;
  }
  means.choose(choice);
}

// Delete this conversation, after asking, and start a new one on a wiped terminal. One the log
// holds nothing of has nothing to lose: it is cleared without a question.
function clear(means: Means): void {
  const { iris, agent, sessionId } = means;
  if (means.working) {
    quiet(means, WORKING);
    return;
  }
  if (!iris.events({ agentId: agent.id, sessionId, limit: 1 }).length &&
      !iris.timers.waiting(agent).some(timer => timer.sessionId === sessionId)) {
    means.leave({ to: "new", wiped: true });
    return;
  }
  const yes = (): void => {
    try {
      iris.deleteConversation(agent, sessionId);
    } catch (error) {
      failed(means, error);
      return;
    }
    means.leave({ to: "new", wiped: true });
  };
  const detail = "it cannot be undone; what the agent kept in its memory stays";
  means.choose(confirmation("Delete this conversation for good?", yes, { detail }));
}

function instruct(means: Means, text: string): void {
  if (text === "") {
    quiet(means, "an instruction needs words: /instruct <text>");
    return;
  }
  try {
    means.iris.memory.instruct(means.agent, text);
    quiet(means, `Added to the rules of ${means.agent.name}, from its next run.`);
  } catch (error) {
    failed(means, error);
  }
}

export function profile(means: Controls, named: string): void {
  const { iris, agent } = means;
  const set = (chosen: Profile): void => {
    iris.setProfile(agent.id, chosen);
    quiet(means, `${agent.name} now has the ${chosen} profile. It counts from its next run.`);
  };
  if (named === "") {
    const options = iris.profiles.map((each) => ({ label: each, detail: PROFILE_ABOUT[each] }));
    const chosen = Math.max(0, iris.profiles.indexOf(agent.profile));
    const pick = (index: number): void => {
      const picked = iris.profiles[index];
      if (picked !== undefined) {
        set(picked);
      }
    };
    means.choose({ title: `What may ${agent.name} do? Now: ${agent.profile}`, options, chosen, pick });
    return;
  }
  const found = iris.profiles.find((each) => each === named);
  if (found === undefined) {
    quiet(means, `"${named}" is not a profile. There are: ${iris.profiles.join(", ")}`);
    return;
  }
  set(found);
}

// Set a wake-up from "when, what": the comma is where the time ends and the task begins.
function timer(means: Means, rest: string): void {
  const comma = rest.indexOf(",");
  if (comma < 0) {
    quiet(means, "say when, a comma, then what to do: /timer every day at 9:00, check the build");
    return;
  }
  const { agent, sessionId } = means;
  const asked = { agent, sessionId, when: rest.slice(0, comma), text: rest.slice(comma + 1) };
  try {
    const set = means.iris.timers.set({ ...asked, by: "person" });
    quiet(means, `Set ${timerLine(set)} · this conversation${whenDown(means.iris)}`);
  } catch (error) {
    failed(means, error);
  }
}

// The timers of this agent that wait, or the cancelling of one.
function timers(means: Means, rest: string): void {
  const { iris, agent } = means;
  const cancel = /^cancel\s+(\S+)$/.exec(rest)?.[1];
  if (cancel !== undefined) {
    const done = iris.timers.cancel(agent, cancel);
    quiet(means, done ? `Cancelled ${cancel}.` : `${agent.name} has no timer "${cancel}"`);
    return;
  }
  const stored = iris.timers.status(agent, rest.trim());
  quiet(means, stored ? timerLine(stored) : `${agent.name} has no timer "${rest.trim()}"`);
}

// A timer that nothing will fire is worse than none: said while it can still be put right.
function whenDown(iris: Iris): string {
  return iris.awake() ? "" : "\nIris is down, so no timer fires. Keep it up with: iris up";
}

function quiet(means: Pick<Means, "say">, text: string): void {
  means.say([note(text, "quiet")]);
}

function plain(means: Means, text: string): void {
  means.say([note(text, "plain")]);
}

function failed(means: Means, error: unknown): void {
  means.say([note(messageOf(error), "failed")]);
}
