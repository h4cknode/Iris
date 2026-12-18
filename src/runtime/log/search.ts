/**
 * Finding what was said: the messages of an agent's conversations that best answer the words
 * asked for, best first. The index it uses is not part of the log's schema. It holds nothing
 * the events do not, it is built from them when it is missing or behind, and an Iris that does
 * not know it never sees it. Where the database cannot keep one, the search falls back to
 * messages that hold every word, newest first.
 */
import type { Database } from "bun:sqlite";
import type { Event, Found, SaidQuery } from "../types.ts";
import { toEvent } from "./schema.ts";
import type { EventRow } from "./schema.ts";

type Tx = <T>(work: () => T) => T;

// What a search looks at: what was written to the agent and by it, and what programs and other
// agents brought. Not what a timer said: it is the agent's own instruction, said again each time.
const SAID = "kind IN ('in','out') AND type != 'timer' AND json_valid(payload)";

/** The search over `db`, and what a deletion has to tell it. */
export function searcher(db: Database, tx: Tx) {
  // Made when first needed, and only then known to be possible here.
  let ranked: boolean | undefined;
  const ready = (): boolean => {
    if (ranked === undefined) {
      try {
        const plain = '"unicode61 remove_diacritics 2"';
        db.run(`CREATE VIRTUAL TABLE IF NOT EXISTS said USING fts5(text, tokenize = ${plain})`);
        ranked = true;
      } catch {
        ranked = false;
      }
    }
    return ranked;
  };
  // Another process, or an older Iris, may have written since: take in what the index lacks.
  // Under the write lock, so that two processes cannot both take in the same message.
  const catchUp = (): void => tx(() => {
    db.run(`INSERT INTO said(rowid, text) SELECT seq, json_extract(payload, '$.text') FROM events
            WHERE seq > (SELECT coalesce(max(rowid), 0) FROM said) AND ${SAID}
              AND json_type(payload, '$.text') = 'text' AND json_extract(payload, '$.text') != ''`);
  });
  const near = (event: Event, side: "<" | ">"): Event | null => {
    const order = side === "<" ? "DESC" : "ASC";
    const sql = `SELECT * FROM events WHERE agent_id = ? AND session_id IS ? AND ${SAID}
                 AND seq ${side} ? ORDER BY seq ${order} LIMIT 1`;
    const values = [event.agentId, event.sessionId, event.seq];
    const row = db.query<EventRow, (string | number | null)[]>(sql).get(...values);
    return row === null ? null : toEvent(row);
  };
  const within = (query: SaidQuery): { clause: string; values: string[] } => {
    const bounds: [string, string | undefined][] = [["e.session_id = ?", query.sessionId], ["e.at >= ?", query.since], ["e.at < ?", query.until]];
    const used = bounds.filter((bound): bound is [string, string] => bound[1] !== undefined);
    const clause = used.map(([each]) => ` AND ${each}`).join("");
    return { clause, values: used.map(([, value]) => value) };
  };

  return {
    search(query: SaidQuery): Found[] {
      const words = query.words.map((word) => word.replace(/"/g, "")).filter((word) => word !== "");
      if (words.length === 0) return [];
      const { clause, values } = within(query);
      const page = [query.limit, query.offset ?? 0];
      let rows: EventRow[];
      if (ready()) {
        catchUp();
        // Any of the words finds a message; the more of them it holds, and the rarer, the higher it comes.
        const asked = words.map((word) => `"${word}"*`).join(" OR ");
        const sql = `SELECT e.* FROM said JOIN events e ON e.seq = said.rowid
                     WHERE said MATCH ? AND e.agent_id = ?${clause}
                     ORDER BY bm25(said), e.seq DESC LIMIT ? OFFSET ?`;
        rows = db.query<EventRow, (string | number)[]>(sql).all(asked, query.agentId, ...values, ...page);
      } else {
        const holds = words.map(() => " AND json_extract(e.payload, '$.text') LIKE ? ESCAPE '\\'").join("");
        const like = words.map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`);
        const sql = `SELECT e.* FROM events e WHERE e.agent_id = ? AND e.${SAID}${holds}${clause}
                     ORDER BY e.seq DESC LIMIT ? OFFSET ?`;
        rows = db.query<EventRow, (string | number)[]>(sql).all(query.agentId, ...like, ...values, ...page);
      }
      const found = rows.map(toEvent);
      return found.map((event) => ({ event, before: near(event, "<"), after: near(event, ">") }));
    },

    /** Take out of the index what is about to be deleted from the events. Called under the write lock. */
    forget(where: string, values: readonly string[]): void {
      if (ready()) {
        db.query(`DELETE FROM said WHERE rowid IN (SELECT seq FROM events WHERE ${where})`).run(...values);
      }
    },
  };
}
