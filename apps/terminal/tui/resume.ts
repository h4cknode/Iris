import type { Event, ModelReply } from "../../../src/runtime/types.ts";
import type { Iris } from "../../../src/runtime/iris.ts";
import { itemsOf } from "./transcript.ts";
import type { Item } from "./transcript.ts";

const BATCH = 48;

/** A piece of the display history. Its predecessor is only read when needed. */
export type HistoryPage = { items: Item[]; older?: () => HistoryPage };

/** Open at the tail and give the live terminal the exact position where that snapshot ends. */
export function resumeHistory(iris: Pick<Iris, "events">, agentId: string, sessionId: string, header: Item,
  rows: number): { seen: number; page: HistoryPage } {
  const scope = { agentId, sessionId };
  const tail = iris.events({ ...scope, last: BATCH + 1 });
  const seen = tail.at(-1)?.seq ?? 0;
  if (tail.length <= BATCH) return { seen, page: { items: [header, ...itemsOf(tail)] } };
  const beginning = iris.events({ ...scope, limit: 1 })[0]?.seq ?? Infinity;
  // Another client can clear the conversation between these two reads.
  if (beginning > seen) return { seen, page: { items: [header] } };

  // Sequence numbers are shared by all agents. A dense window usually takes one query.
  // Across a gap, bisect using the existing indexed forward cursor.
  function before(end: number): Event[] {
    let low = beginning;
    let high = end - 1;
    while (low <= high) {
      const start = Math.max(low, high - BATCH + 1);
      const batch = iris.events({ ...scope, afterSeq: start - 1, limit: high - start + 1 });
      const found = batch.filter(e => e.seq <= high);
      if (found.length) return found;
      high = start - 1;
      if (low > high) break;
      const mid = Math.ceil((low + high) / 2);
      const next = iris.events({ ...scope, afterSeq: mid - 1, limit: 1 })[0];
      if (next && next.seq <= high) low = mid;
      else high = mid - 1;
    }
    return [];
  }

  const speech = (e: Event) =>
    (e.kind === "step" && e.type === "model") || (e.kind === "out" && e.type !== "question");
  function page(events: Event[]): HistoryPage {
    const start = events[0]?.seq ?? beginning;
    const older = start > beginning ? () => page(before(start)) : undefined;
    // A slice can start between the model's reply and delivery of that same text.
    let prior: Event | undefined;
    if (events.find(speech)?.kind === "out") {
      for (let at = start; at > beginning && !prior;) {
        const batch = before(at);
        prior = batch.findLast(speech);
        at = batch[0]?.seq ?? beginning;
      }
    }
    const reply = prior?.kind === "step" ? prior.payload as ModelReply : undefined;
    const runs = new Set(events.flatMap(e => e.kind === "step" && e.type === "model" && e.runId ? [e.runId] : []));
    const inputs = [...runs].flatMap(runId => iris.events({ ...scope, runId, kind: "in" }));
    const items = itemsOf(events, inputs, reply?.stop === "tools" ? "" : reply?.text);
    if (!older) items.unshift(header);
    return { items, older };
  }

  let recent = page(tail.slice(1));
  while (recent.items.length < rows && recent.older) {
    const prev = recent.older();
    recent = { items: [...prev.items, ...recent.items], older: prev.older };
  }
  return { seen, page: recent };
}
