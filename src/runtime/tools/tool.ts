/**
 * What the files of this block share when they define a tool.
 */
import type { Tool, ToolSchema } from "../types.ts";

export type { Tool };

/** The longest result a tool hands back, in characters. A longer one loses its middle, with a note. */
export const MAX_OUTPUT = 30_000;

/**
 * How much a tool may show at once, in characters. It stays under MAX_OUTPUT with room for the
 * tool's own notes, so that a tool stops where it can say how to read on and is never cut blind.
 */
export const SHOWN = MAX_OUTPUT - 1_000;

type Kind = "string" | "integer" | "boolean";

/** The input of a tool, from a short table: field name to its type and description. */
export function schema(fields: Record<string, [Kind, string]>, required: string[]): ToolSchema {
  const properties: ToolSchema["properties"] = {};
  for (const [name, [type, description]] of Object.entries(fields)) {
    properties[name] = { type, description };
  }
  return { type: "object", properties, required, additionalProperties: false };
}
