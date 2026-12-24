/**
 * The shape of the log on disk: the migrations, the rows they produce, and the mapping from those rows
 * to the vocabulary in types.ts. Kept apart from index.ts so that file reads as behaviour only.
 */
import type { Agent, Event, EventKind, EventState, Profile, Reach, Run, RunOutcome } from "../types.ts";
import type { Timer } from "../types.ts";

/** How long a new agent's conversations may grow, in tokens: the usual one, which the loop names too. */
export const NEW_CONTEXT = 90_000;

/**
 * Every schema change, in order. Never edit a shipped entry: append a new one. The log stores the
 * number it has applied in `PRAGMA user_version`.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE agents (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, mission TEXT NOT NULL,
    workspace TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    agent_id TEXT NOT NULL REFERENCES agents(id),
    session_id TEXT, run_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('in','step','out')),
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    reply_to TEXT,
    state TEXT CHECK (state IN ('pending','claimed','done','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL
  );
  CREATE INDEX events_by_state ON events(agent_id, kind, state, seq);
  CREATE INDEX events_by_session ON events(agent_id, session_id, seq);
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents(id),
    session_id TEXT NOT NULL,
    started_at TEXT NOT NULL, lease_until TEXT NOT NULL,
    ended_at TEXT, outcome TEXT, error TEXT
  );
  CREATE UNIQUE INDEX runs_one_open ON runs(agent_id) WHERE ended_at IS NULL;
  `,
  // Agents that existed before profiles keep doing what they did: reading.
  `
  ALTER TABLE agents ADD COLUMN profile TEXT NOT NULL DEFAULT 'read'
    CHECK (profile IN ('read','write','shell'));
  `,
  // Wake-ups that wait. Apart from the events: the inbox holds only what is ready to be worked on.
  `
  CREATE TABLE timers (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents(id),
    text TEXT NOT NULL,
    due_at TEXT NOT NULL,
    again TEXT,
    session_id TEXT,
    set_by TEXT NOT NULL CHECK (set_by IN ('person','agent')),
    created_at TEXT NOT NULL
  );
  CREATE INDEX timers_by_due ON timers(due_at);
  `,
  // A run can be asked to stop, and watched as it writes, from a process that does not hold it.
  `
  ALTER TABLE runs ADD COLUMN stop_asked INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE runs ADD COLUMN typing TEXT NOT NULL DEFAULT '';
  `,
  // A person can ask, from any process, for an agent that just failed to be tried again at once.
  `
  ALTER TABLE runs ADD COLUMN again_asked INTEGER NOT NULL DEFAULT 0;
  `,
  // What a run recorded is asked for at its every start and end. Without this the log read through
  // everything its agent ever said to find it, and a run cost more the longer the agent had lived.
  `
  CREATE INDEX events_by_run ON events(agent_id, run_id, seq);
  `,
  // The profile between write and shell: commands run only after the person's yes. It is kept as
  // "shell" with this mark beside it, because the check on `profile` cannot be changed in place.
  `
  ALTER TABLE agents ADD COLUMN ask_first INTEGER NOT NULL DEFAULT 0;
  `,
  // How long an agent's conversations may grow before they are summed up, in tokens. Agents that
  // lived before it get 80,000; a new one is given NEW_CONTEXT when it is made.
  `
  ALTER TABLE agents ADD COLUMN context INTEGER NOT NULL DEFAULT 80000;
  `,
  // The model an agent works with, by name. Empty for the one Iris was started with.
  `
  ALTER TABLE agents ADD COLUMN model TEXT;
  `,
  // What a home does once and never again, such as making its assistant: when its person undoes
  // it, it is not done a second time.
  `
  CREATE TABLE once (what TEXT PRIMARY KEY, at TEXT NOT NULL);
  `,
  // Claims include orderly shutdowns. Recover recorded errors for work still outstanding in older homes.
  `
  ALTER TABLE events ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
  UPDATE events AS i SET failures = (
    SELECT COUNT(*) FROM events w JOIN runs r ON r.id = w.run_id
    WHERE w.agent_id = i.agent_id AND w.session_id = i.session_id AND w.type = 'woke' AND r.outcome = 'error'
      AND EXISTS (SELECT 1 FROM json_each(w.payload, '$.events') WHERE value = i.id)
  ) WHERE i.kind = 'in' AND i.state IN ('pending','claimed') AND i.attempts > 0;
  UPDATE events AS i SET session_id = (
    SELECT q.session_id FROM events q WHERE q.id = i.reply_to AND q.agent_id = i.agent_id
  ) WHERE i.kind = 'in' AND i.state = 'pending' AND i.session_id IS NULL AND i.reply_to IS NOT NULL;
  `,
  `
  ALTER TABLE timers ADD COLUMN monitor TEXT;
  ALTER TABLE events ADD COLUMN monitor_id TEXT;
  CREATE INDEX events_by_monitor ON events(monitor_id, kind, state) WHERE monitor_id IS NOT NULL;
  CREATE INDEX timers_active_due ON timers(due_at) WHERE json_extract(monitor, '$.closed') IS NULL;
  CREATE INDEX timers_closed ON timers(agent_id, json_extract(monitor, '$.closedAt') DESC)
    WHERE json_extract(monitor, '$.closedAt') IS NOT NULL;
  `,
  `CREATE INDEX events_mail_flow ON events(agent_id, session_id, json_extract(payload, '$.trigger'), seq)
    WHERE kind = 'step' AND type = 'mail_flow';`,
  `ALTER TABLE agents ADD COLUMN tool_assignments TEXT;`,
  "CREATE TABLE startup_model (id INTEGER PRIMARY KEY CHECK(id = 1), settings TEXT NOT NULL);",
  // Since when a person holds a timer.
  "ALTER TABLE timers ADD COLUMN paused_at TEXT;",
  // What a timer is called, where somebody named it.
  "ALTER TABLE timers ADD COLUMN title TEXT;",
  "ALTER TABLE agents ADD COLUMN isolated INTEGER NOT NULL DEFAULT 0 CHECK(isolated IN (0,1));",
  // What a model thinks before it answers can be watched as it comes, like what it writes.
  "ALTER TABLE runs ADD COLUMN thinking TEXT NOT NULL DEFAULT '';",
  // What Iris itself told the person is asked for at the end of every run, and is a handful of events.
  "CREATE INDEX events_notices ON events(seq) WHERE kind = 'out' AND type = 'notice';",
  // A timer that tells the person its words and wakes nobody, and the channel it was given for them.
  "ALTER TABLE timers ADD COLUMN says TEXT;",
];

/** A row of `agents`, as SQLite returns it. `profile` is narrowed because a CHECK guards it. */
export type AgentRow = {
  id: string;
  name: string;
  mission: string;
  workspace: string;
  profile: Reach;
  ask_first: number;
  tool_assignments: string | null;
  isolated: number;
  context: number;
  model: string | null;
  created_at: string;
};

/** Keep the existing storage encoding so older databases open without rewriting their rows. */
export function kept(profile: Profile): { profile: Reach; askFirst: number } {
  if (profile === "ask") return { profile: "read", askFirst: 0 };
  return { profile: "shell", askFirst: profile === "build" ? 1 : 0 };
}

function storedProfile(row: AgentRow): Profile {
  if (row.profile === "read") return "ask";
  if (row.profile === "shell" && row.ask_first === 0) return "full-access";
  return "build";
}

/** A row of `timers`. `again` is the recurrence as JSON, or null for a follow-up. */
export type TimerRow = {
  monitor: string | null;
  id: string;
  agent_id: string;
  text: string;
  due_at: string;
  again: string | null;
  session_id: string | null;
  set_by: "person" | "agent";
  created_at: string;
  paused_at: string | null;
  title: string | null;
  says: string | null;
};

/** Map a `timers` row to a Timer, parsing its recurrence. */
export function toTimer(row: TimerRow): Timer {
  return {
    ...(row.monitor === null ? {} : { monitor: JSON.parse(row.monitor) }),
    ...(row.paused_at === null ? {} : { pausedAt: row.paused_at }),
    ...(row.title === null ? {} : { title: row.title }),
    ...(row.says === null ? {} : { says: JSON.parse(row.says) }),
    id: row.id,
    agentId: row.agent_id,
    text: row.text,
    dueAt: row.due_at,
    again: row.again === null ? null : JSON.parse(row.again),
    sessionId: row.session_id,
    by: row.set_by,
    createdAt: row.created_at,
  };
}

/** A row of `events`. `kind` and `state` are narrowed because CHECK constraints guard those columns. */
export type EventRow = {
  monitor_id: string | null;
  seq: number;
  id: string;
  agent_id: string;
  session_id: string | null;
  run_id: string | null;
  kind: EventKind;
  type: string;
  payload: string;
  reply_to: string | null;
  state: EventState | null;
  attempts: number;
  at: string;
};

/** A row of `runs`. `outcome` has no CHECK constraint, so it stays a string until `toRun` checks it. */
export type RunRow = {
  id: string;
  agent_id: string;
  session_id: string;
  started_at: string;
  lease_until: string;
  ended_at: string | null;
  outcome: string | null;
  error: string | null;
  stop_asked: number;
  typing: string;
  again_asked: number;
  thinking: string;
};

const OUTCOMES: readonly RunOutcome[] = ["message", "question", "silent", "stopped", "error", "interrupted"];

/** Map an `agents` row to an Agent. */
export function toAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    name: row.name,
    mission: row.mission,
    workspace: row.workspace,
    profile: storedProfile(row),
    ...(row.isolated === 1 ? { isolation: "session" as const } : {}),
    context: row.context,
    model: row.model,
    toolAssignments: row.tool_assignments === null ? null : JSON.parse(row.tool_assignments),
    createdAt: row.created_at,
  };
}

/** Map an `events` row to an Event, parsing the JSON payload. */
export function toEvent(row: EventRow): Event {
  return {
    ...(row.monitor_id === null ? {} : { monitorId: row.monitor_id }),
    seq: row.seq,
    id: row.id,
    agentId: row.agent_id,
    sessionId: row.session_id,
    runId: row.run_id,
    kind: row.kind,
    type: row.type,
    payload: JSON.parse(row.payload),
    replyTo: row.reply_to,
    state: row.state,
    attempts: row.attempts,
    at: row.at,
  };
}

/** Map a `runs` row to a Run. Throws on an outcome this code does not know, rather than pass it on. */
export function toRun(row: RunRow): Run {
  return {
    id: row.id,
    agentId: row.agent_id,
    sessionId: row.session_id,
    startedAt: row.started_at,
    leaseUntil: row.lease_until,
    endedAt: row.ended_at,
    outcome: toOutcome(row.outcome),
    error: row.error,
    stopAsked: row.stop_asked !== 0,
    typing: row.typing,
    thinking: row.thinking,
    againAsked: row.again_asked !== 0,
    mended: row.again_asked === 2,
  };
}

function toOutcome(value: string | null): RunOutcome | null {
  if (value === null) {
    return null;
  }
  const outcome = OUTCOMES.find((known) => known === value);
  if (outcome === undefined) {
    throw new Error(`the log holds a run outcome this version does not know: "${value}"`);
  }
  return outcome;
}
