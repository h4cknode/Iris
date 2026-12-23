/**
 * A window on the log that cannot write: what an observer reads of it, and nothing else.
 *
 * The connection refuses every write, so nothing here can create the log, upgrade its schema or
 * take the write lock from the process that keeps the agents awake. It reads rows as they are stored:
 * whoever watches decides what they mean.
 */
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";

/** An agent as an observer needs it: who it is and what it runs with. */
export type WatchAgent = { id: string; name: string; profile: string; model: string | null };

/** One row of the log, with its payload still as stored text. */
export type WatchRow = {
  seq: number;
  id: string;
  agent_id: string;
  session_id: string | null;
  run_id: string | null;
  kind: "in" | "out" | "step";
  type: string;
  payload: string;
  state: string | null;
  at: string;
};

/** One run: when it began, when it ended (null while it lasts) and how. */
export type WatchRun = {
  id: string;
  agent_id: string;
  session_id: string;
  started_at: string;
  ended_at: string | null;
  outcome: string | null;
  error: string | null;
};

/** A timer that is still due, or held by its person since `paused_at`. */
export type WatchTimer = {
  id: string; agent_id: string; text: string; due_at: string; again: string | null; paused_at: string | null;
};

/** Whether an incoming event was taken up, or a question answered, by its place in the log. */
export type WatchState = { seq: number; state: string | null };

/** The read-only window: every method is a reading, and `close` gives the file back. */
export type Watch = {
  agents(): WatchAgent[];
  /** The place just before the first row written at or after `since`, to start reading from. */
  before(since: string): number;
  /** Up to `limit` rows after place `after`, oldest first. */
  rows(after: number, limit: number): WatchRow[];
  /** The row at one place, with its payload whole, or null. */
  row(seq: number): WatchRow | null;
  /** The state of every incoming event and every question after place `after`. */
  states(after: number): WatchState[];
  /** Every run started at or after `since`, and every run still open. */
  runs(since: string): WatchRun[];
  timers(): WatchTimer[];
  /** A count that moves whenever another process writes to the log. */
  version(): number;
  close(): void;
};

/**
 * A connection that only reads. SQLite cannot read a log in WAL mode read-only while no other
 * process has it open, because the file readers share is not there. The connection is then opened
 * the ordinary way and told to refuse every write: it still never creates the log or changes it.
 */
function reader(path: string): Database {
  if (!existsSync(path)) throw new Error(`there is no log at ${path}`);
  const strict = new Database(path, { readonly: true, strict: true });
  try {
    strict.query("SELECT 1 FROM agents LIMIT 1").get();
    return strict;
  } catch {
    strict.close();
  }
  const db = new Database(path, { readwrite: true, strict: true });
  db.run("PRAGMA query_only = ON");
  return db;
}

const ROW = "seq, id, agent_id, session_id, run_id, kind, type, payload, state, at";

/** Open the log at `path` for reading only. It fails if the file is not there. */
export function openWatch(path: string): Watch {
  const db = reader(path);
  // A writer may hold the file for a moment: wait for it instead of failing the reading.
  db.run("PRAGMA busy_timeout = 2000");
  const agents = db.query<WatchAgent, []>("SELECT id, name, profile, model FROM agents ORDER BY created_at");
  const first = db.query<{ seq: number | null }, [string]>(
    "SELECT MIN(seq) AS seq FROM events WHERE at >= ?",
  );
  const last = db.query<{ seq: number | null }, []>("SELECT MAX(seq) AS seq FROM events");
  const rows = db.query<WatchRow, [number, number]>(
    `SELECT ${ROW} FROM events WHERE seq > ? ORDER BY seq LIMIT ?`,
  );
  const row = db.query<WatchRow, [number]>(`SELECT ${ROW} FROM events WHERE seq = ?`);
  const states = db.query<WatchState, [number]>(
    "SELECT seq, state FROM events WHERE seq > ? AND (kind = 'in' OR (kind = 'out' AND type = 'question'))",
  );
  const runs = db.query<WatchRun, [string]>(
    "SELECT id, agent_id, session_id, started_at, ended_at, outcome, error FROM runs "
      + "WHERE started_at >= ? OR ended_at IS NULL ORDER BY started_at",
  );
  const timers = db.query<WatchTimer, []>(
    "SELECT id, agent_id, text, due_at, again, paused_at FROM timers "
      + "WHERE json_extract(monitor, '$.closed') IS NULL ORDER BY due_at",
  );
  const version = db.query<{ data_version: number }, []>("PRAGMA data_version");
  return {
    agents: () => agents.all(),
    before(since) {
      const found = first.get(since)?.seq;
      // Nothing that recent: start after the last row, so that only what comes next is read.
      return typeof found === "number" ? found - 1 : (last.get()?.seq ?? 0);
    },
    rows: (after, limit) => rows.all(after, limit),
    row: (seq) => row.get(seq),
    states: (after) => states.all(after),
    runs: (since) => runs.all(since),
    timers: () => timers.all(),
    version: () => version.get()?.data_version ?? 0,
    close: () => db.close(),
  };
}
