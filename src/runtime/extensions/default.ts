/**
 * The model a home works with when nobody chose one: named by the folder of the models Iris comes
 * with, in `default.json`, so that no model's name is written in Iris's code.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The model `folder` calls its default, as `<source>/<model>`, or null when it names none. */
export function shippedDefault(folder: string): string | null {
  const file = join(folder, "default.json");
  if (!existsSync(file)) return null;
  try {
    const { model } = JSON.parse(readFileSync(file, "utf8")) as { model?: unknown };
    return typeof model === "string" && /^[\w-]+\/.+$/.test(model) ? model : null;
  } catch {
    // A default that cannot be read is no default: the person is told to choose a model.
    return null;
  }
}

/** A model's whole name. One given with no source before it is of the default's own source. */
export function namedIn(named: string | null, shipped: string | null): string | null {
  if (named === null || named.includes("/") || shipped === null) return named;
  return `${shipped.slice(0, shipped.indexOf("/"))}/${named}`;
}
