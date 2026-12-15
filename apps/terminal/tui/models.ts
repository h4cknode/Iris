/**
 * The models an agent can be given, in words for a person, and the /model command of a
 * conversation.
 */
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent, Offered } from "../../../src/runtime/types.ts";
import type { Controls } from "./actions.ts";
import { messageOf } from "./errors.ts";
import { counted } from "./status.ts";
import { note } from "./transcript.ts";

/** How much a model reads at once, as a person reads it at a glance: 64k, 1M. */
export function readsOf(tokens: number): string {
  if (tokens >= 1_000_000 && tokens % 100_000 === 0) {
    return `${tokens / 1_000_000}M`;
  }
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens);
}

/** A model in a few words: what it is, then how much it reads at once when that is known. */
export function aboutOf(model: Offered): string {
  const reads = model.window === undefined ? "" : `${readsOf(model.window)} tokens at once`;
  const capabilities = model.unavailable ?? (model.tools === false ? "Text only" : "");
  return [model.free ? "Free" : "", capabilities, model.about, reads].filter((part) => part !== "").join(" · ");
}

/**
 * What to give an agent for a model typed by name: null for the one Iris was started with, the
 * name for another. Throws, naming the ones there are, when it is none of them.
 */
export function namedModel(offered: readonly Offered[], typed: string): string | null {
  const at = offered.findIndex((model) => model.name === typed.trim());
  if (at < 0) {
    if (offered.length > 15) throw new Error(`Unknown model "${typed.trim()}". Open /model to search the catalog.`);
    const names = offered.map((model) => model.name).join(", ");
    throw new Error(`"${typed.trim()}" is not a model there is. There are: ${names}`);
  }
  return at === 0 ? null : typed.trim();
}

/** Save a selection and report the context limit that will apply on the next run. */
export function applyModel(iris: Iris, agent: Agent, name: string | null): string {
  const now = iris.setModel(agent.id, name);
  const which = name ?? iris.models()[0]?.name;
  const { most } = iris.contextOf(now);
  const sooner = now.context > most ? ` A conversation is summed up past ${counted(most)} tokens.` : "";
  return `${agent.name} now works with ${which} from its next run.${sooner}`;
}

/** Select a fully qualified name, including a newly published model on first use. */
export async function model(means: Controls, typed: string): Promise<void> {
  const { iris, agent } = means;
  try {
    const name = typed.trim();
    const offered = iris.models();
    if (!offered.some(m => m.name === name)) {
      const provider = iris.extensions().find(e => e.catalog && name.startsWith(e.name + "/"));
      if (provider) await iris.refreshModels(provider.name);
    }
    means.say([note(applyModel(iris, agent, namedModel(iris.models(), name)), "quiet")]);
  } catch (error) {
    means.say([note(messageOf(error), "quiet")]);
  }
}
