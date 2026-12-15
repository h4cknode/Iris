/**
 * The permissions: what stands between an agent and its tools. One rule decides, from the agent's
 * profile and from what the tool reaches. A call runs because the agent may make it by itself. Or
 * it is put off, because the agent may make it only with the person's yes: the loop then asks, and
 * runs that very call once they have said so. Or it is refused.
 *
 * A tool the agent may not use at all is hidden from the model, and a call to it is refused all
 * the same: a model can ask for what it was not shown, and its history can hold calls from a time
 * when it was allowed more.
 */
import type { Permissions, Profile, Reach, ToolAccess } from "../types.ts";

/** Every profile, from the least an agent may do to the most. */
export const PROFILES: readonly Profile[] = ["ask", "build", "full-access"];

// How far each profile reaches when the agent acts by itself, and with the person's yes.
const MAY: Record<Profile, { alone: Reach; withYes: Reach }> = {
  ask: { alone: "read", withYes: "shell" },
  build: { alone: "write", withYes: "shell" },
  "full-access": { alone: "shell", withYes: "shell" },
};

const REACHES: readonly Reach[] = ["read", "write", "shell"];

/** True when reaching as far as `most` is enough for a tool that needs `needs`. */
export function reaches(most: Reach, needs: Reach): boolean {
  const needed = REACHES.indexOf(needs);
  // An unknown need is refused: a tool must not get through because of a spelling.
  return needed >= 0 && REACHES.indexOf(most) >= needed;
}

export function accessFor(profile: Profile, needs: Reach): ToolAccess {
  const may = MAY[profile];
  if (reaches(may.alone, needs)) return "allowed";
  return reaches(may.withYes, needs) ? "ask first" : "blocked";
}

/** Build the permissions block. */
export function createPermissions(): Permissions {
  return {
    canDelegate(sender, worker) {
      return PROFILES.indexOf(worker.profile) <= PROFILES.indexOf(sender.profile);
    },
    guard(agent, tools, draft = false) {
      return {
        specs: () => tools.specs().filter((spec) => accessFor(agent.profile, spec.needs) !== "blocked"),
        async execute(call, signal, approved = false) {
          const spec = tools.specs().find((candidate) => candidate.name === call.name);
          // A name the tools do not know is theirs to answer.
          if (!spec) return tools.execute(call, signal);
          if (!draft && spec.draftAction === "submit") {
            return { callId: call.id, isError: true, output: "Start a /draft assignment to review this submission." };
          }
          const access = accessFor(agent.profile, spec.needs);
          if (access !== "blocked") {
            const preview = spec.name === "shell" && Object.hasOwn(call.input ?? {}, "preview");
            const submission = draft && spec.draftAction === "submit";
            if (submission) {
              const args = call.input as Record<string, unknown> | null;
              if (![args?.recipient, args?.content].every(v => typeof v === "string" && v.trim())) {
                return { callId: call.id, isError: true, output: "A submission requires recipient and exact content." };
              }
            }
            if (!approved && (access === "ask first" || preview || submission)) {
              return { callId: call.id, deferred: true };
            }
            return tools.execute(call, signal);
          }
          const output =
            `Not allowed. "${call.name}" requires "${spec.needs}" access and your profile is ` +
            `"${agent.profile}". Only the person you work for can change that: tell them what ` +
            "you would have done.";
          return { callId: call.id, output, isError: true };
        },
      };
    },
  };
}
