/**
 * What the foot of a conversation says about it besides the work in hand: the branch of the
 * folder, how full the conversation is, whether Iris is up, and the title a person gave it. Read
 * here once a second, so that drawing the screen reads no file and asks the log nothing.
 */
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent } from "../../../src/runtime/types.ts";
import { branchOf } from "./branch.ts";
import { titleOf } from "./session_names.ts";
import { fullOf } from "./status.ts";
import type { Seen } from "./status.ts";

/** The facts of a conversation at one moment, and its title; null when it has none. */
export type Glance = Seen & { named: string | null };

/** What `glanceOf` asks of Iris. */
type Source = Pick<Iris, "awake" | "events" | "contextOf" | "sessionMarks">;

/**
 * The glance at one conversation now. `cwd` is the folder the terminal was opened in, as a shell
 * prompt has it; outside a repository the agent's workspace is asked. When nothing has changed it
 * is `was` itself, so that the screen has nothing to draw again.
 */
export function glanceOf(
  was: Glance | null,
  iris: Source,
  agent: Agent,
  sessionId: string,
  cwd: string,
): Glance {
  const step = { agentId: agent.id, sessionId, kind: "step", last: 1 } as const;
  const [read] = iris.events({ ...step, type: "model" });
  const [summed] = iris.events({ ...step, type: "summary" });
  // The length at which the loop sums the conversation up: the agent's own, within what its model takes.
  const limit = Math.min(agent.context, iris.contextOf(agent).most);
  const now: Glance = {
    branch: branchOf(cwd, agent.workspace),
    full: fullOf(read, summed, limit),
    up: iris.awake(),
    named: titleOf(iris, agent.id, sessionId),
  };
  const same = was !== null && was.branch === now.branch && was.full === now.full;
  return same && was.up === now.up && was.named === now.named ? was : now;
}
