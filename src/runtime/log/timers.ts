/**
 * The part of the log that keeps timers: wake-ups that wait, in a table of their own. Kept apart
 * from index.ts so that file stays about agents, events and runs.
 */
import type { Database } from "bun:sqlite";
import type { Log, Monitor, NewTimer, Timer } from "../types.ts";
import { toTimer } from "./schema.ts";
import type { TimerRow } from "./schema.ts";

type Tx = <T>(work: () => T) => T;
type TimerStore = Pick<Log, "addTimer" | "timer" | "timers" | "moveTimer" | "editTimer" | "holdTimer" | "removeTimer"
  | "retireCheck" | "activeMonitor" | "updateMonitor" | "closedMonitors">;

/** What the log does with timers, over its database. */
export function timerStore(db: Database, tx: Tx): TimerStore {
  const find = (id: string): Timer | null => {
    const row = db.query<TimerRow, [string]>("SELECT * FROM timers WHERE id = ?").get(id);
    return row === null ? null : toTimer(row);
  };
  const save = (id: string, monitor: Monitor): void => {
    db.query("UPDATE timers SET monitor = ? WHERE id = ?").run(JSON.stringify(monitor), id);
    if (!monitor.closed) return;
    db.query(`UPDATE events SET state = 'done' WHERE monitor_id = ? AND state IN ('pending','claimed')
      AND (kind = 'in' OR (kind = 'out' AND type = 'question'))`).run(id);
    db.query(`DELETE FROM timers WHERE id IN
      (SELECT id FROM events WHERE monitor_id = ? AND type = 'assignment')`).run(id);
  };
  const updateMonitor: Log["updateMonitor"] = (id, change, now = new Date()) => tx(() => {
    const monitor = find(id)?.monitor;
    if (!monitor || monitor.closed) return false;
    const at = now.toISOString();
    if (at >= monitor.until) {
      save(id, { ...monitor, closed: "expired", closedAt: monitor.until });
      return false;
    }
    if (change.result) monitor.last = { at, text: change.result };
    if (change.closed) {
      monitor.closed = change.closed;
      monitor.closedAt = at;
    }
    save(id, monitor);
    return true;
  });

  return {
    timer: find,
    updateMonitor,
    closedMonitors(agentId, sessionId) {
      const thread = sessionId === undefined ? "" : " AND session_id = ?";
      const sql = `SELECT * FROM timers WHERE agent_id = ? AND json_extract(monitor, '$.closedAt') IS NOT NULL
        ${thread} ORDER BY json_extract(monitor, '$.closedAt') DESC, rowid DESC LIMIT 5`;
      const args = sessionId === undefined ? [agentId] : [agentId, sessionId];
      return db.query<TimerRow, string[]>(sql).all(...args).map(toTimer);
    },
    activeMonitor(id, now = new Date()) {
      const timer = find(id);
      if (!timer?.monitor || timer.monitor.closed) return null;
      if (now.toISOString() < timer.monitor.until) return timer;
      updateMonitor(id, { closed: "expired" }, now);
      return null;
    },
    addTimer(timer: NewTimer): Timer {
      return tx(() => {
        // Short enough to type. Tried again in the rare case it is taken.
        const existing = timer.id === undefined ? null : find(timer.id);
        if (existing !== null) return existing;
        let id = timer.id ?? crypto.randomUUID().slice(0, 6);
        while (timer.id === undefined && find(id) !== null) {
          id = crypto.randomUUID().slice(0, 6);
        }
        db.query(
          `INSERT INTO timers
             (id, agent_id, text, title, due_at, again, session_id, set_by, created_at, monitor, says)
           VALUES ($id, $agentId, $text, $title, $dueAt, $again, $sessionId, $by, $at, $monitor, $says)`,
        ).run({
          id,
          agentId: timer.agentId,
          text: timer.text,
          title: timer.title ?? null,
          dueAt: timer.dueAt,
          again: timer.again === null ? null : JSON.stringify(timer.again),
          sessionId: timer.sessionId,
          by: timer.by,
          monitor: timer.monitor ? JSON.stringify(timer.monitor) : null,
          says: timer.says ? JSON.stringify(timer.says) : null,
          at: new Date().toISOString(),
        });
        const stored = find(id);
        if (stored === null) {
          throw new Error(`the log lost the timer it just wrote: ${id}`);
        }
        return stored;
      });
    },

    timers(query: { agentId?: string; dueBy?: string } = {}): Timer[] {
      // Each filter is a fixed clause with a bound value.
      const filters: [string, string][] = [];
      if (query.agentId !== undefined) {
        filters.push(["agent_id = ?", query.agentId]);
      }
      if (query.dueBy !== undefined) {
        filters.push(["due_at <= ?", query.dueBy]);
      }
      const clauses = ["json_extract(monitor, '$.closed') IS NULL", ...filters.map(([clause]) => clause)];
      const where = " WHERE " + clauses.join(" AND ");
      const sql = `SELECT * FROM timers${where} ORDER BY due_at, created_at`;
      const values = filters.map(([, value]) => value);
      return db.query<TimerRow, string[]>(sql).all(...values).map(toTimer);
    },

    editTimer(id, { text, title, dueAt, again, says }) {
      db.query("UPDATE timers SET text = ?, title = ?, due_at = ?, again = ?, says = ? WHERE id = ?")
        .run(text, title ?? null, dueAt, again && JSON.stringify(again),
          says ? JSON.stringify(says) : null, id);
    },

    moveTimer(id: string, dueAt: string): void {
      db.query("UPDATE timers SET due_at = ? WHERE id = ?").run(dueAt, id);
    },

    holdTimer(id: string, since: string | null): void {
      db.query("UPDATE timers SET paused_at = ? WHERE id = ?").run(since, id);
    },

    removeTimer(id: string, dueAt?: string): boolean {
      if (dueAt !== undefined) {
        return db.query("DELETE FROM timers WHERE id = ? AND due_at = ?").run(id, dueAt).changes > 0;
      }
      return db.query("DELETE FROM timers WHERE id = ?").run(id).changes > 0;
    },
    retireCheck(taskId: string): void {
      tx(() => {
        db.query("DELETE FROM timers WHERE id = ?").run(taskId);
        // Use the event id index even when thousands of other tasks have pending mail.
        const prefix = "check:" + taskId;
        db.query("UPDATE events SET state = 'done' WHERE id >= ? AND id < ? AND state = 'pending'")
          .run(prefix + ":", prefix + ";");
      });
    },
  };
}
