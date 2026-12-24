/**
 * The log: the only durable store and the only code that touches the database.
 *
 * One SQLite file in WAL mode, shared by every process that works on the same agents. Writes that
 * must not interleave across processes go through `tx`, which takes the write lock before it reads.
 * This file is agents, events and what a home does once; runs, timers and the list of an agent's
 * conversations each have a file of their own beside it.
 */
import { Database, SQLiteError } from "bun:sqlite";
import type { Agent, Event, EventChange, EventQuery, Log, NewEvent } from "../types.ts";
import type { Profile, Run, StartupModel } from "../types.ts";
import { runStore } from "./runs.ts";
import { MIGRATIONS, NEW_CONTEXT, kept, toAgent, toEvent } from "./schema.ts";
import type { AgentRow, EventRow } from "./schema.ts";
import { searcher } from "./search.ts";
import { sessionStore } from "./sessions.ts";
import { timerStore } from "./timers.ts";

type Tx = <T>(work: () => T) => T;
type First = { id: string; seq: number };

/** Open the log at `path`, creating the file or upgrading its schema when needed. */
export function openLog(path: string): Log {
  const db = new Database(path, { create: true, strict: true });
  // The timeout comes first, so that what follows waits for another process instead of failing.
  db.run("PRAGMA busy_timeout = 5000");
  toWal(db);
  // A commit is safe against a crash of the process without waiting for the disk each time. Only
  // a power cut can lose the last moments, and never leaves the file broken. Many agents write
  // at once, and each write holds everyone else for as long as it takes.
  db.run("PRAGMA synchronous = NORMAL");
  db.run("PRAGMA foreign_keys = ON");
  // IMMEDIATE takes the write lock up front: two processes cannot both read "no open run" and start one.
  // Called inside another tx, bun:sqlite turns it into a savepoint, so nesting is safe.
  const tx: Tx = (work) => db.transaction(() => synchronous(work())).immediate();
  migrate(db, tx, path);
  const said = searcher(db, tx);
  // SQLite counts the commits of every other connection to this file. Reading the count is how
  // this one notices that another process wrote, without asking what.
  const version = db.query<{ data_version: number }, []>("PRAGMA data_version");
  let known = version.get()?.data_version;

  const findAgent = (idOrName: string): Agent | null => {
    // Prefer an id match, so a name can never shadow another agent's id.
    const sql = "SELECT * FROM agents WHERE id = $key OR name = $key ORDER BY id = $key DESC LIMIT 1";
    const row = db.query<AgentRow, { key: string }>(sql).get({ key: idOrName });
    return row === null ? null : toAgent(row);
  };
  const findEvent = (id: string): Event | null => {
    const row = db.query<EventRow, [string]>("SELECT * FROM events WHERE id = ?").get(id);
    return row === null ? null : toEvent(row);
  };
  function updatedAgent(id: string, changes: number): Agent {
    if (changes === 0) throw new Error(`unknown agent: ${id}`);
    return required(findAgent(id), "agent", id);
  }
  const runs = runStore(db, tx);
  const firsts = new Map<string, number>();
  function startup(): StartupModel {
    const row = db.query<{ settings: string }, []>("SELECT settings FROM startup_model WHERE id = 1").get();
    return row ? JSON.parse(row.settings) as StartupModel : {};
  }

  return {
    tx,
    startup,
    configureStartup(changes, reset = false) {
      return tx(() => {
        const settings = { ...(reset ? {} : startup()), ...changes };
        db.query("INSERT OR REPLACE INTO startup_model (id, settings) VALUES (1, ?)").run(JSON.stringify(settings));
        return settings;
      });
    },

    createAgent(input): Agent {
      return tx(() => {
        // A name is typed on a command line and names the agent's folder: nothing else gets in.
        if (!/^[\w-]+$/.test(input.name)) {
          throw new Error("an agent's name is letters, digits, - and _ only");
        }
        if (findAgent(input.name) !== null) {
          throw new Error(`an agent named "${input.name}" already exists`);
        }
        const id = crypto.randomUUID();
        const sql = `INSERT INTO agents
                       (id, name, mission, workspace, profile, ask_first, context, created_at, tool_assignments, isolated)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
        // The least an agent can do is the default: more is something a person decides.
        const { profile, askFirst } = kept(input.profile ?? "ask");
        const { name, mission, workspace } = input;
        db.query(sql).run(id, name, mission, workspace, profile, askFirst, NEW_CONTEXT, now(),
          JSON.stringify(input.toolAssignments), input.isolation === "session" ? 1 : 0);
        return required(findAgent(id), "agent", id);
      });
    },
    setToolAssignments(agentId, ids): Agent {
      const changed = db.query("UPDATE agents SET tool_assignments = ? WHERE id = ?")
        .run(JSON.stringify(ids), agentId);
      return updatedAgent(agentId, changed.changes);
    },
    setProfile(agentId: string, profile: Profile): Agent {
      const as = kept(profile);
      const sql = "UPDATE agents SET profile = ?, ask_first = ? WHERE id = ?";
      const changed = db.query(sql).run(as.profile, as.askFirst, agentId);
      return updatedAgent(agentId, changed.changes);
    },
    setContext(agentId: string, tokens: number): Agent {
      if (!Number.isInteger(tokens) || tokens <= 0) {
        throw new Error("a context is a whole number of tokens, above zero");
      }
      const changed = db.query("UPDATE agents SET context = ? WHERE id = ?").run(tokens, agentId);
      return updatedAgent(agentId, changed.changes);
    },
    setModel(agentId: string, model: string | null): Agent {
      const changed = db.query("UPDATE agents SET model = ? WHERE id = ?").run(model, agentId);
      return updatedAgent(agentId, changed.changes);
    },
    setWorkspace(agentId: string, workspace: string): Agent {
      const changed = db.query("UPDATE agents SET workspace = ? WHERE id = ?").run(workspace, agentId);
      return updatedAgent(agentId, changed.changes);
    },
    deleteAgent(agentId: string): void {
      tx(() => {
        refuseWhileAlive(runs.openRun(agentId));
        // Its events, runs and timers first: they point at the agent.
        said.forget("agent_id = ?", [agentId]);
        db.query("DELETE FROM events WHERE agent_id = ?").run(agentId);
        db.query("DELETE FROM runs WHERE agent_id = ?").run(agentId);
        db.query("DELETE FROM timers WHERE agent_id = ?").run(agentId);
        db.query("DELETE FROM agents WHERE id = ?").run(agentId);
      });
    },
    deleteSession(agentId: string, sessionId: string): void {
      tx(() => {
        const open = runs.openRun(agentId);
        refuseWhileAlive(open !== null && open.sessionId === sessionId ? open : null);
        said.forget("agent_id = ? AND session_id = ?", [agentId, sessionId]);
        db.query("DELETE FROM events WHERE agent_id = ? AND session_id = ?").run(agentId, sessionId);
        db.query("DELETE FROM runs WHERE agent_id = ? AND session_id = ?").run(agentId, sessionId);
        // A follow-up belongs to its conversation: with that gone, it would wake nobody's thread.
        db.query("DELETE FROM timers WHERE agent_id = ? AND session_id = ?").run(agentId, sessionId);
      });
    },
    agent: findAgent,
    general(agentId) {
      // Asked all the time, and the first message stays the first for as long as it is there: once found,
      // only that row is looked at again.
      const seq = firsts.get(agentId) ?? 0;
      const there = db.query<First, [number, string]>(STILL).get(seq, agentId);
      const first = there ?? db.query<First, [string]>(FIRST).get(agentId);
      if (first) firsts.set(agentId, first.seq);
      return first?.id ?? null;
    },
    common(agentId) {
      return this.general(agentId) ?? UNTIL_THEY_WRITE;
    },
    mailFlow(agentId, sessionId, trigger) {
      const sql = `SELECT * FROM events WHERE agent_id = ? AND session_id = ? AND kind = 'step'
        AND type = 'mail_flow' AND json_extract(payload, '$.trigger') = ? ORDER BY seq DESC LIMIT 1`;
      const row = db.query<EventRow, [string, string, string]>(sql).get(agentId, sessionId, trigger);
      return row ? toEvent(row) : null;
    },
    agents(): Agent[] {
      return db.query<AgentRow, []>("SELECT * FROM agents ORDER BY rowid").all().map(toAgent);
    },
    once(what: string): boolean {
      // The row is the memory of it: whoever writes it first is the one that goes on.
      const written = db.query("INSERT OR IGNORE INTO once (what, at) VALUES (?, ?)").run(what, now());
      return written.changes === 1;
    },

    append(event: NewEvent): Event {
      const id = event.id ?? crypto.randomUUID();
      const runId = event.runId ?? null;
      const insert = db.query(
        `INSERT INTO events (id, agent_id, session_id, run_id, kind, type, payload, reply_to, state, at, monitor_id)
         VALUES ($id, $agentId, $sessionId, $runId, $kind, $type, $payload, $replyTo, $state, $at, $monitor)
         ON CONFLICT(id) DO NOTHING`,
      );
      return tx(() => {
        insert.run({
          id,
          monitor: event.monitorId ?? null,
          agentId: event.agentId,
          sessionId: event.sessionId ?? null,
          runId,
          kind: event.kind,
          type: event.type,
          // An undefined payload is stored as null: JSON has no undefined.
          payload: JSON.stringify(event.payload ?? null),
          replyTo: event.replyTo ?? null,
          state: event.kind === "step" ? null : "pending",
          at: now(),
        });
        if (event.kind === "step" && runId !== null) {
          // A recorded step ends what its run was typing, in the same commit: whoever watches from
          // another process never finds a reply together with the typed text of it.
          const clear = "UPDATE runs SET typing = '', thinking = '' WHERE id = ?";
          db.query(clear).run(runId);
        }
        // Read back rather than build: on a duplicate id this is the first event, unchanged.
        const stored = required(findEvent(id), "event", id);
        if (stored.agentId !== event.agentId) {
          throw new Error(`event id ${id} already belongs to another agent; ids are unique across agents`);
        }
        return stored;
      });
    },
    event: findEvent,
    nextInput(agentId, sessionId) {
      const thread = sessionId === undefined ? "" : " AND i.session_id = ?";
      // Open questions are few, and are looked for by their state. The plus keeps SQLite from going
      // through the whole conversation for them instead, once for each event that waits.
      const sql = `SELECT i.* FROM events i WHERE i.agent_id = ? AND i.kind = 'in' AND i.state = 'pending'
        ${thread} AND (${SPEAKS} OR NOT EXISTS (
          SELECT 1 FROM events q WHERE q.agent_id = i.agent_id AND q.kind = 'out' AND q.type = 'question'
          AND q.state IN ('pending','claimed') AND +q.session_id = i.session_id
          AND (i.type = 'agent' OR json_extract(q.payload, '$.calls') IS NOT NULL)))
        ORDER BY ${SPEAKS} DESC, ${GAVE} DESC, CASE WHEN ${GAVE} THEN -i.seq ELSE i.seq END LIMIT 1`;
      const args = sessionId === undefined ? [agentId] : [agentId, sessionId];
      const row = db.query<EventRow, string[]>(sql).get(...args);
      return row === null ? null : toEvent(row);
    },
    assignments(agentId, side, sessionId) {
      // Only the assignment step owns the return address. The keyed final delivery closes it.
      // Received: by the first delivery, wherever it landed. A job may join its worker's own conversation.
      const source = side === "sent" ? "events a" : "events r JOIN events a ON r.id = 'in:' || a.id";
      const owner = side === "sent" ? "a.agent_id = ?" : "r.agent_id = ? AND r.kind = 'in'";
      const thread = sessionId === undefined ? "" : " AND a.session_id = ?";
      const closed = side === "sent" ? " AND f.state IN ('claimed','done')" : "";
      const sql = `SELECT a.* FROM ${source} WHERE ${owner} AND a.kind = 'step' AND a.type = 'assignment'
                   ${thread} AND (a.monitor_id IS NULL OR EXISTS (SELECT 1 FROM timers t WHERE
                     t.id = a.monitor_id AND json_extract(t.monitor, '$.closed') IS NULL))
                   AND NOT EXISTS (SELECT 1 FROM events f WHERE f.id = 'final:' || a.id${closed})
                   ORDER BY a.seq`;
      const args = sessionId === undefined ? [agentId] : [agentId, sessionId];
      return db.query<EventRow, string[]>(sql).all(...args).map(toEvent);
    },
    search: said.search,
    events(query: EventQuery): Event[] {
      // Each filter is a fixed clause with a bound value. agent_id is not optional, so it is not a filter.
      const filters: [string, string | number | undefined][] = [
        ["monitor_id = ?", query.monitorId],
        ["session_id = ?", query.sessionId],
        ["run_id = ?", query.runId],
        ["kind = ?", query.kind],
        ["type = ?", query.type],
        ["state = ?", query.state],
        ["seq > ?", query.afterSeq],
        // A moment is written the same way every time, so the later one is the greater text.
        ["at >= ?", query.since],
      ];
      for (const word of query.words ?? []) {
        // Matched against the stored content. A wildcard in the word is taken as the character it is.
        filters.push(["payload LIKE ? ESCAPE '\\'", `%${word.replace(/[\\%_]/g, "\\$&")}%`]);
      }
      const used = filters.filter((filter): filter is [string, string | number] => filter[1] !== undefined);
      const where = ["agent_id = ?", ...used.map(([clause]) => clause)].join(" AND ");
      const values = [query.agentId, ...used.map(([, value]) => value)];
      if (query.last !== undefined) {
        // The newest ones are found from the end, then handed back in log order like any other.
        const sql = `SELECT * FROM events WHERE ${where} ORDER BY seq DESC LIMIT ?`;
        const rows = db.query<EventRow, (string | number)[]>(sql).all(...values, query.last);
        return rows.reverse().map(toEvent);
      }
      const limit = query.limit === undefined ? "" : " LIMIT ?";
      if (query.limit !== undefined) {
        values.push(query.limit);
      }
      const sql = `SELECT * FROM events WHERE ${where} ORDER BY seq${limit}`;
      return db.query<EventRow, (string | number)[]>(sql).all(...values).map(toEvent);
    },
    notices(last) {
      const sql = `SELECT * FROM events WHERE kind = 'out' AND type = 'notice' ORDER BY seq DESC LIMIT ?`;
      return db.query<EventRow, [number]>(sql).all(last).reverse().map(toEvent);
    },
    mark(ids: readonly string[], change: EventChange): void {
      // A "step" has no state; the kind guard keeps a wrong id from giving it one.
      const update = db.query(
        `UPDATE events SET state = $state,
           run_id = COALESCE($runId, run_id),
           session_id = COALESCE($sessionId, session_id),
           attempts = attempts + $added
         WHERE id = $id AND kind != 'step'`,
      );
      tx(() => {
        for (const id of ids) {
          update.run({
            id,
            state: change.state,
            runId: change.runId ?? null,
            sessionId: change.sessionId ?? null,
            added: change.countAttempt === true ? 1 : 0,
          });
        }
      });
    },

    releaseInput(event, maxFailures) {
      // A second release of the same claim changes nothing. Total claims still fence a replayed approval.
      const sql = `UPDATE events SET failures = failures + $count,
        state = CASE WHEN $limit IS NOT NULL AND failures + 1 >= $limit THEN 'failed' ELSE 'pending' END
        WHERE id = $id AND kind = 'in' AND state = 'claimed' AND ($run IS NULL OR run_id = $run)
        RETURNING state, run_id`;
      const args = { id: event.id, run: event.runId, count: maxFailures === null ? 0 : 1, limit: maxFailures };
      const row = db.query<Pick<EventRow, "state" | "run_id">, typeof args>(sql).get(args);
      return row?.state === "failed" ? row.run_id : null;
    },

    ...runs,
    ...sessionStore(db, tx),
    ...timerStore(db, tx),

    changed(): boolean {
      const now = version.get()?.data_version;
      const moved = now !== known;
      known = now;
      return moved;
    },

    close(): void {
      db.close();
    },
  };
}

// The conversation of an agent its person has not written to yet. Its first words go there too.
const UNTIL_THEY_WRITE = "first";
// The first message an agent had from its person. The index is named: left to choose, SQLite reads all
// that the agent ever did to find it.
const FIRST = `SELECT session_id AS id, seq FROM events INDEXED BY events_by_state WHERE agent_id = ?
  AND kind = 'in' AND type = 'message' AND session_id IS NOT NULL ORDER BY seq LIMIT 1`;
const STILL = "SELECT session_id AS id, seq FROM events WHERE seq = ? AND agent_id = ?";
// True of an input `i` whose last run gave way to the person: it waits to be taken up again.
const GAVE = `EXISTS (SELECT 1 FROM events g WHERE g.agent_id = i.agent_id AND g.run_id = i.run_id
  AND g.kind = 'step' AND g.type = 'gave_way')`;
// True of what the person wrote and nobody has answered yet.
const SPEAKS = `(i.type IN ('message','answer') AND NOT ${GAVE})`;

// Switch the file to WAL, where every process reads while one writes. Two processes that open a
// new file at the same moment both ask for it, and SQLite sends one of them away at once, timeout
// or not, because each would wait for the other. That one asks again, and finds it done.
function toWal(db: Database): void {
  for (let left = 50; ; left -= 1) {
    try {
      db.run("PRAGMA journal_mode = WAL");
      return;
    } catch (error) {
      if (left === 0 || !(error instanceof SQLiteError) || error.code !== "SQLITE_BUSY") {
        throw error;
      }
      Bun.sleepSync(20);
    }
  }
}

/** Bring the schema up to MIGRATIONS.length in one transaction, or refuse a newer file. */
function migrate(db: Database, tx: Tx, path: string): void {
  tx(() => {
    // Read the version under the write lock, so two processes opening a new file cannot both migrate.
    const row = db.query<{ user_version: number }, []>("PRAGMA user_version").get();
    const current = row?.user_version ?? 0;
    if (current > MIGRATIONS.length) {
      throw new Error(`${path} has schema version ${current}; this Iris knows up to ${MIGRATIONS.length}`);
    }
    if (current === MIGRATIONS.length) {
      return;
    }
    for (const sql of MIGRATIONS.slice(current)) {
      db.run(sql);
    }
    // A PRAGMA takes no bound parameter. The value is a count from this file, never input.
    db.run(`PRAGMA user_version = ${MIGRATIONS.length}`);
  });
}

// Deleting under a run that is at work would pull the log from under it. A run whose lease ran
// out is dead already, and goes with the rest.
function refuseWhileAlive(open: Run | null): void {
  if (open !== null && Date.parse(open.leaseUntil) > Date.now()) {
    throw new Error("the agent is working: stop its run first, then delete");
  }
}

// An async `work` would commit at its first await and run the rest outside the transaction.
// Throwing here, inside the transaction, rolls back what it wrote before that await.
function synchronous<T>(result: T): T {
  const thenable = typeof result === "object" || typeof result === "function";
  if (thenable && result !== null && "then" in result && typeof result.then === "function") {
    throw new Error("log.tx needs synchronous work: an async function would commit at its first await");
  }
  return result;
}

function now(): string {
  return new Date().toISOString();
}

function required<T>(value: T | null, what: string, id: string): T {
  if (value === null) {
    throw new Error(`the log lost the ${what} it just wrote: ${id}`);
  }
  return value;
}
