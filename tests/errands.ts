/** An agent, another one it may write to, and what went between them: what the checks of a letter share. */
import type { Scripted } from "../src/runtime/models/index.ts";
import type { Agent, AgentLetter } from "../src/runtime/types.ts";
import { at, call } from "./playing.ts";

export const TOOLS = { toolAssignments: ["ask", "message_agent"] };
export const RATE = "The rate for the Rossi quote is 480 euros a day.";
export type One = ReturnType<typeof at>;

/** How the model reads whether they asked for a letter. */
export const reads = (asked: boolean): Scripted => call("decide", { asked });

/** Another agent of the same person. */
export const peer = (one: One, name: string): Agent => {
  const { workspace, profile } = one.agent;
  const mission = "Write the quotes";
  return one.iris.createAgent({ name, mission, workspace, profile, toolAssignments: ["ask"] });
};

export const lettersTo = (one: One, to: Agent): AgentLetter[] =>
  one.iris.events({ agentId: to.id, kind: "in", type: "agent" }).map(({ payload }) => payload as AgentLetter);

/** What the tools handed back, in order. */
export const results = (one: One): string[] =>
  one.events({ type: "tool_result" }).map(({ payload }) => (payload as { output: string }).output);
