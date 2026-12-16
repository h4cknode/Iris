/**
 * The part of the log that knows an agent's conversations as a list: which there are, when each
 * was last at work, and what a person added to find one again. A title and a pin are steps of the
 * conversation they are about, written outside any run. The latest of each is the one that holds,
 * and the earlier ones stay as its history. No block reads them: the model never sees one.
 */
import type { Database } from "bun:sqlite";
import type { Log, SessionMark } from "../types.ts";

type Tx = <T>(work: () => T) => T;
type SessionStore = Pick<Log, "sessions" | "nameSession" | "pinSession" | "sessionMarks">;
type MarkRow = { id: string; type: "title" | "pin"; payload: string; at: string; seq: number };

/** How long a title may be, in characters: it is a row of a list, not a text. */
export const MAX_SESSION_TITLE = 120;

// The marks are a handful among everything an agent ever said, and are asked for with every list.
// The index over them is not part of the log's schema: it holds nothing the events do not, SQLite
// keeps it whoever writes, and an Iris that does not know it opens the file as before.
// SQLite uses it only where a query says these words as they are.
const MARK = "kind = 'step' AND type IN ('title','pin')";
const INDEX = `CREATE INDEX IF NOT EXISTS events_marks
  ON events(agent_id, session_id, type, seq) WHERE ${MARK}`;
// The same test in the order that costs least where every event of an agent is read.
const IS_MARK = "type IN ('title','pin') AND kind = 'step'";

/** What the log does with conversations as a list, over its database. */
export function sessionStore(db: Database, tx: Tx): SessionStore {
  // Made when first needed. Where it cannot be made, the answers are the same and come slower.
  let asked = false;
  const indexed = (): void => {
    if (asked) return;
    asked = true;
    try {
      db.run(INDEX);
    } catch {
      // A file that takes no write is still read.
    }
  };
  // The latest mark of one kind on the conversation of the row at hand, read from the index.
  const latest = (type: "title" | "pin", key: "title" | "pinned"): string =>
    `(SELECT json_extract(payload, '$.${key}') FROM events WHERE agent_id = ?1
       AND session_id = s.id AND ${MARK} AND type = '${type}' ORDER BY seq DESC LIMIT 1)`;
  // A mark is not work: a conversation renamed today is as old as what was last said in it. One
  // that holds nothing but marks, its timer gone, is listed at its last mark so it can be deleted.
  const SESSIONS = `SELECT id, lastActivity, COALESCE(${latest("title", "title")},
      (SELECT substr(json_extract(i.payload, '$.text'), 1, 100) FROM events i
        WHERE i.agent_id = ?1 AND i.session_id = s.id AND i.kind = 'in' ORDER BY i.seq LIMIT 1),
      id) AS title
    FROM (SELECT session_id AS id,
        COALESCE(MAX(CASE WHEN ${IS_MARK} THEN NULL ELSE at END), MAX(at)) AS lastActivity,
        COALESCE(MAX(CASE WHEN ${IS_MARK} THEN NULL ELSE seq END), MAX(seq)) AS lastSeq
      FROM events WHERE agent_id = ?1 AND session_id IS NOT NULL
      GROUP BY session_id ORDER BY lastActivity DESC, lastSeq DESC LIMIT 30 OFFSET ?2) s
    ORDER BY lastActivity DESC, lastSeq DESC`;

  const marks = (agentId: string, sessionId?: string): SessionMark[] => {
    const one = sessionId === undefined ? "" : " AND session_id = ?";
    const sql = `SELECT session_id AS id, type, payload, at, seq FROM events
      WHERE agent_id = ?${one} AND ${MARK} ORDER BY seq`;
    const args = sessionId === undefined ? [agentId] : [agentId, sessionId];
    indexed();
    const found = new Map<string, SessionMark & { seq: number }>();
    for (const row of db.query<MarkRow, string[]>(sql).all(...args)) {
      const mark = found.get(row.id) ?? { id: row.id, title: null, pinnedAt: null, seq: 0 };
      const said = JSON.parse(row.payload) as { title?: string | null; pinned?: boolean };
      if (row.type === "title") {
        mark.title = said.title ?? null;
      } else {
        mark.pinnedAt = said.pinned === true ? row.at : null;
        // Where two pins bear the same moment, the later in the log is the newer.
        mark.seq = row.seq;
      }
      found.set(row.id, mark);
    }
    const held = [...found.values()].filter((mark) => mark.title !== null || mark.pinnedAt !== null);
    const pinned = held.filter((mark) => mark.pinnedAt !== null).sort((a, b) => b.seq - a.seq);
    const named = held.filter((mark) => mark.pinnedAt === null);
    return [...pinned, ...named].map(({ id, title, pinnedAt }) => ({ id, title, pinnedAt }));
  };
  // Written like any step, with no run: a person did it, and nothing was at work.
  const write = (agentId: string, sessionId: string, type: "title" | "pin", payload: object): void => {
    db.query(`INSERT INTO events (id, agent_id, session_id, kind, type, payload, at)
              VALUES (?, ?, ?, 'step', ?, ?, ?)`)
      .run(crypto.randomUUID(), agentId, sessionId, type, JSON.stringify(payload), new Date().toISOString());
  };
  // A mark is put on a conversation that is there: one with an event, or with a timer set for it.
  const known = (agentId: string, sessionId: string): void => {
    const sql = `SELECT EXISTS (SELECT 1 FROM events WHERE agent_id = ?1 AND session_id = ?2)
      OR EXISTS (SELECT 1 FROM timers WHERE agent_id = ?1 AND session_id = ?2) AS found`;
    if (db.query<{ found: number }, [string, string]>(sql).get(agentId, sessionId)?.found !== 1) {
      throw new Error(`unknown conversation: ${sessionId}`);
    }
  };

  return {
    sessions(agentId, offset) {
      indexed();
      return db.query<{ id: string; title: string; lastActivity: string }, [string, number]>(SESSIONS)
        .all(agentId, offset);
    },
    sessionMarks: marks,
    nameSession(agentId, sessionId, title) {
      const given = titleGiven(title);
      return tx(() => {
        known(agentId, sessionId);
        // The same title again is not a second naming: the history holds what changed.
        if ((marks(agentId, sessionId)[0]?.title ?? null) !== given) {
          write(agentId, sessionId, "title", { title: given });
        }
        return given;
      });
    },
    pinSession(agentId, sessionId, pinned) {
      tx(() => {
        known(agentId, sessionId);
        if (((marks(agentId, sessionId)[0]?.pinnedAt ?? null) !== null) !== pinned) {
          write(agentId, sessionId, "pin", { pinned });
        }
      });
    },
  };
}

// A title as it is kept: on one line, or null where nothing is left of it.
function titleGiven(title: string | null): string | null {
  const line = (title ?? "").replace(/\s+/g, " ").trim();
  if (line.length > MAX_SESSION_TITLE) {
    throw new Error(`A title has at most ${MAX_SESSION_TITLE} characters.`);
  }
  return line === "" ? null : line;
}
