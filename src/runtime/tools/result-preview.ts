/**
 * How much of a long result the model is shown. All of it, as long as the model has room. One that
 * does not fit in what a small model can still read is shown in part, with a tool that reads the
 * rest, and so is every long one from an Iris that knew no other way. Which it is, is settled as
 * the result is recorded: nothing the model has read may change under it.
 */
import type { Event, ModelReply, Tool, ToolResult } from '../types.ts';

import { SHOWN } from "./tool.ts";

const LIMIT = 2000;
export const RESULT_READER = 'read_result';
// Nearly all text takes at least this many bytes a token: what is taken to fit, fits.
const BYTES_A_TOKEN = 3;

/** Whether the model is shown a result in part. `page` is true for one `read_result` returned. */
export function inPart(result: ToolResult, page = false): boolean {
  return result.output.length > LIMIT && !(result.whole ?? page);
}

/** True when a conversation holds, since it was last summed up, a result that was shown in part. */
export function shownInPart(events: readonly Event[]): boolean {
  return resultsIn(sinceSummary(events)).some((result) => inPart(result));
}

/**
 * How many bytes of a result there is still room for, in a conversation that may grow to `most`
 * tokens: what the model last read and wrote is taken from them, and what its tools gave since.
 */
export function roomIn(events: readonly Event[], most: number): number {
  const here = sinceSummary(events);
  const at = here.findLastIndex((event) => event.kind === "step" && event.type === "model");
  const used = (here[at]?.payload as ModelReply | undefined)?.usage;
  const tokens = used === undefined ? 0 : used.input + used.output + used.cacheRead + used.cacheWrite;
  // A provider that does not count its tokens is taken at what the log holds.
  const held = tokens > 0 ? tokens * BYTES_A_TOKEN : Buffer.byteLength(JSON.stringify(here));
  const taken = resultsIn(here.slice(at + 1)).reduce((sum, each) => {
    return sum + (inPart(each) ? LIMIT : Buffer.byteLength(each.output));
  }, held);
  return most * BYTES_A_TOKEN - taken;
}

function resultsIn(events: readonly Event[]): ToolResult[] {
  const found = events.filter((event) => event.kind === "step" && event.type === "tool_result");
  return found.map((event) => event.payload as ToolResult);
}

function sinceSummary(events: readonly Event[]): Event[] {
  const summed = events.findLastIndex((event) => event.kind === "step" && event.type === "summary");
  return events.slice(summed + 1);
}

// Only transform the model-facing copy. Keep the tail too: it often holds the error.
export function preview(result: ToolResult, seq: number, limit = LIMIT): ToolResult {
  if (result.output.length <= limit) return result;
  // Plain text usually needs no conversion from code points to string offsets.
  const chars = /[\uD800-\uDBFF]/.test(result.output) ? Array.from(result.output) : result.output;
  if (chars.length <= limit) return result;
  const note = `\n[Preview of ${chars.length} characters; for omitted content use read_result with ref ${seq}.]\n`;
  const room = limit - note.length;
  const head = Math.ceil(room / 2);
  const tail = Math.floor(room / 2);
  const output = typeof chars === "string"
    ? chars.slice(0, head) + note + chars.slice(-tail)
    : chars.slice(0, head).join("") + note + chars.slice(-tail).join("");
  return { ...result, output };
}

/** The tool that reads the rest of a result shown in part. `room` is how many bytes still fit. */
export function resultReader(history: () => readonly Event[], room = (): number => SHOWN): Tool {
  return {
    name: RESULT_READER, needs: 'read', looks: true, assignment: 'read',
    description: 'Read a saved tool result from this conversation without repeating the action. Use the preview ref. Optional offset is zero-based.',
    input: { type: 'object', properties: {
      ref: { type: 'integer', description: 'Result reference in the preview.' },
      offset: { type: 'integer', description: 'First character, default 0.' },
    }, required: ['ref'], additionalProperties: false },
    async run({ref, offset = 0}) {
      const events = sinceSummary(history());
      const event = events.find(e => e.seq === ref && e.kind === 'step' && e.type === 'tool_result');
      if (!event) throw new Error('No such result in this conversation.');
      const result = event.payload as ToolResult;
      const chars = Array.from(result.output);
      if (chars.length <= LIMIT) throw new Error("This result has no omitted content.");
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > chars.length) throw new Error('Invalid offset.');
      // A page is shown whole, with its notes. Where no room is left it is as long as what always is.
      const page = Math.min(SHOWN, Math.max(LIMIT, room()) - 100);
      let end = offset;
      for (let size = 0; end < chars.length; end++) {
        size += Buffer.byteLength(chars[end]!);
        if (size > page) break;
      }
      return (result.isError ? 'Original tool error:\n' : '') + chars.slice(offset,end).join('') +
        (end < chars.length ? `\n[More: read_result ref ${ref}, offset ${end}]` : '');
    },
  };
}
