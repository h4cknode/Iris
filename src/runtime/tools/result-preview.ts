import type { Event, Tool, ToolResult } from '../types.ts';

import { SHOWN } from "./tool.ts";

const LIMIT = 2000;
export const RESULT_READER = 'read_result';

// Only transform the model-facing copy. Keep the tail too: it often holds the error.
export function preview(result: ToolResult, seq: number): ToolResult {
  if (result.output.length <= LIMIT) return result;
  const chars = Array.from(result.output);
  if (chars.length <= LIMIT) return result;
  const note = `\n[Preview of ${chars.length} characters; for omitted content use read_result with ref ${seq}.]\n`;
  const room = LIMIT - note.length;
  return { ...result, output: chars.slice(0, Math.ceil(room/2)).join('') + note + chars.slice(-Math.floor(room/2)).join('') };
}

export function resultReader(history: () => readonly Event[]): Tool {
  return {
    name: RESULT_READER, needs: 'read', looks: true, assignment: 'read',
    description: 'Read a saved tool result from this conversation without repeating the action. Use the preview ref. Optional offset is zero-based.',
    input: { type: 'object', properties: {
      ref: { type: 'integer', description: 'Result reference in the preview.' },
      offset: { type: 'integer', description: 'First character, default 0.' },
    }, required: ['ref'], additionalProperties: false },
    async run({ref, offset = 0}) {
      const events = history();
      const start = events.findLastIndex(e => e.kind === "step" && e.type === "summary") + 1;
      const event = events.find((e, index) => index >= start && e.seq === ref && e.kind === 'step' && e.type === 'tool_result');
      if (!event) throw new Error('No such result in this conversation.');
      const result = event.payload as ToolResult;
      const chars = Array.from(result.output);
      if (chars.length <= LIMIT) throw new Error("This result has no omitted content.");
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > chars.length) throw new Error('Invalid offset.');
      let end = offset, size = 0;
      while (end < chars.length && size + chars[end]!.length <= SHOWN) size += chars[end++]!.length;
      return (result.isError ? 'Original tool error:\n' : '') + chars.slice(offset,end).join('') +
        (end < chars.length ? `\n[More: read_result ref ${ref}, offset ${end}]` : '');
    },
  };
}
