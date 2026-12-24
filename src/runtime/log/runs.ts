/**
 * The part of the log that keeps runs: who holds an agent, for how long, and how it ended. A run
 * is also where one process leaves word for another: stop, try again, what is being typed.
 */
import type { Database } from "bun:sqlite";
import type { Event, Log, Run, RunOutcome } from "../types.ts";
import { toEvent, toRun } from "./schema.ts";
import type { EventRow, RunRow } from "./schema.ts";

type Tx = <T>(work: () => T) => T;
type Asked = "openRun" | "startRun" | "renewRun" | "endRun" | "askStop" | "typing" | "thinking" | "askAgain";
type RunStore = Pick<Log, Asked | "run" | "runs" | "wokenBy">;

/** What the log does with runs, over its database. */
export function runStore(db: Database, tx: Tx): RunStore {
  const find = (id: string): Run | null => {
    const row = db.query<RunRow, [string]>("SELECT * FROM runs WHERE id = ?").get(id);
    return row === null ? null : toRun(row);
  };
  const openRun = (agentId: string): Run | null => {
    const sql = "SELECT * FROM runs WHERE agent_id = ? AND ended_at IS NULL";
    const row = db.query<RunRow, [string]>(sql).get(agentId);
    return row === null ? null : toRun(row);
  };

  return {
    openRun,
    startRun(input: { agentId: string; sessionId: string; leaseMs: number }): Run {
      return tx(() => {
        const open = openRun(input.agentId);
        if (open !== null) {
          throw new Error(`agent ${input.agentId} already has a run that has not ended: ${open.id}`);
        }
        const id = crypto.randomUUID();
        const startedAt = Date.now();
        const leaseUntil = startedAt + input.leaseMs;
        const sql = `INSERT INTO runs (id, agent_id, session_id, started_at, lease_until)
                     VALUES (?, ?, ?, ?, ?)`;
        db.query(sql).run(id, input.agentId, input.sessionId, iso(startedAt), iso(leaseUntil));
        const stored = find(id);
        if (stored === null) {
          throw new Error(`the log lost the run it just wrote: ${id}`);
        }
        return stored;
      });
    },
    renewRun(runId: string, leaseMs: number): boolean {
      const sql = "UPDATE runs SET lease_until = ? WHERE id = ? AND ended_at IS NULL";
      return db.query(sql).run(iso(Date.now() + leaseMs), runId).changes > 0;
    },
    endRun(runId: string, outcome: RunOutcome, error?: string): void {
      // The first end is the truth: a run another wake already closed as interrupted stays that way.
      const sql = `UPDATE runs SET ended_at = ?, outcome = ?, error = ?, typing = '', thinking = ''
                   WHERE id = ? AND ended_at IS NULL`;
      db.query(sql).run(iso(Date.now()), outcome, error ?? null, runId);
    },
    askStop(agentId: string, sessionId?: string): boolean {
      // Only a run that is alive: one whose process died has nobody left to stop.
      const sql = `UPDATE runs SET stop_asked = 1
                   WHERE agent_id = $agent AND ended_at IS NULL AND lease_until > $now
                     AND ($session IS NULL OR session_id = $session)`;
      const asked = { agent: agentId, now: iso(Date.now()), session: sessionId ?? null };
      return db.query(sql).run(asked).changes > 0;
    },
    typing(runId: string, text: string): void {
      db.query("UPDATE runs SET typing = ? WHERE id = ? AND ended_at IS NULL").run(text, runId);
    },
    thinking(runId: string, text: string): void {
      db.query("UPDATE runs SET thinking = ? WHERE id = ? AND ended_at IS NULL").run(text, runId);
    },
    askAgain(agentId: string, mended = false): void {
      // The agent's last run, and only if it failed. Asked once, it is not written again: 2 is with
      // something put right, and says more than 1.
      const sql = `UPDATE runs SET again_asked = $asked
                   WHERE outcome = 'error' AND again_asked < $asked
                     AND rowid = (SELECT max(rowid) FROM runs WHERE agent_id = $agent)`;
      db.query(sql).run({ asked: mended ? 2 : 1, agent: agentId });
    },
    run: find,
    wokenBy(runId: string): Event[] {
      // The run said it as it began, and work it then gave back can have woken others since.
      const sql = `SELECT i.* FROM runs r
          JOIN events w ON w.agent_id = r.agent_id AND w.run_id = r.id AND w.type = 'woke'
          JOIN json_each(w.payload, '$.events') named
          JOIN events i ON i.id = named.value
        WHERE r.id = ? ORDER BY i.seq`;
      return db.query<EventRow, [string]>(sql).all(runId).map(toEvent);
    },
    runs(agentId: string, last?: number): Run[] {
      // rowid is start order: runs of one agent are inserted one at a time, under the write lock.
      if (last !== undefined) {
        const sql = "SELECT * FROM runs WHERE agent_id = ? ORDER BY rowid DESC LIMIT ?";
        return db.query<RunRow, [string, number]>(sql).all(agentId, last).reverse().map(toRun);
      }
      const sql = "SELECT * FROM runs WHERE agent_id = ? ORDER BY rowid";
      return db.query<RunRow, [string]>(sql).all(agentId).map(toRun);
    },
  };
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}
