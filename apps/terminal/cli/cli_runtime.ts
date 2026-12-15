/** Persist startup defaults for all Iris clients using this home, including its keeper. */
import type { Iris } from "../../../src/runtime/iris.ts";
import { startupDefaults } from "../../../src/runtime/iris.ts";
import type { StartupModel } from "../../../src/runtime/types.ts";
import type { Flags } from "./cli_args.ts";

function positive(name: string, value: string, minimum: number): number {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < minimum) {
    throw new Error("--" + name + " needs an integer of at least " + minimum + ".");
  }
  return n;
}

export function runtime(iris: Iris, flags: Flags, fallback?: string): number {
  const changes: StartupModel = {};
  if (flags["startup-model"]) changes.model = flags["startup-model"].trim();
  if (flags.effort) {
    const effort = flags.effort;
    if (effort !== "low" && effort !== "medium" && effort !== "high" && effort !== "xhigh" && effort !== "max") {
      throw new Error("Choose low, medium, high, xhigh or max for effort.");
    }
    changes.effort = effort;
  }
  if (flags["max-tokens"]) changes.maxTokens = positive("max-tokens", flags["max-tokens"], 1);
  if (flags.window) changes.window = positive("window", flags.window, 2);
  const stored = flags.reset || Object.keys(changes).length ? iris.configureStartup(changes, flags.reset) : iris.startup();
  console.log(JSON.stringify({ stored, effective: startupDefaults({ model: fallback, ...stored }) }, null, 2));
  return 0;
}
