// What is worked out from the operations: which run each belongs to and how that run went, what
// failed and for which reason, what is waiting for the person, and what passes the filters.
// Everything here is a reading of what the log holds; where it is an estimate, the page says so.
import { DAY, HOUR, firstLine, plain } from "./format.js";
import { now, state } from "./store.js";

/** The periods a person can pick, in milliseconds. */
export const RANGES = { "1h": HOUR, "6h": 6 * HOUR, "24h": DAY, "7d": 7 * DAY };

/** Which group a kind of operation is filtered and coloured by. */
export const GROUP = {
  shell: "cmd", tool: "tool", message_in: "msg", message_out: "msg", mail_in: "msg", question: "ask",
  timer: "timer", news: "news", said: "note", summary: "note", failure: "fail", stop: "fail",
};

const INCOMING = new Set(["message_in", "mail_in", "timer", "news"]);
const TALK = new Set(["message_in", "message_out", "question"]);

/** The run an operation is shown under: its run, or itself while no run has taken it up. */
export const runKey = (op) => op.run || `alone:${op.id}`;

/** Whether an operation went wrong: a run that failed, a tool that errored, an event not worked. */
export function failed(op) {
  if (op.kind === "failure") return true;
  if (op.kind === "shell" || op.kind === "tool") return op.error === true;
  return INCOMING.has(op.kind) && op.state === "failed";
}

/** The reason a failed operation is counted under: the same words for the same trouble. */
export function causeOf(op) {
  if (!failed(op)) return "";
  if (op.kind === "shell") return `Comando fallito: ${op.text.split(/\s+/).slice(0, 2).join(" ")}`;
  if (op.kind === "tool") return `Tool fallito: ${op.text}`;
  if (op.kind === "news") return `Segnale non lavorato: ${op.from ?? "senza fonte"}`;
  if (op.kind === "timer") return "Timer non lavorato";
  if (INCOMING.has(op.kind)) return "Messaggio non lavorato";
  // Numbers change from one time to the next (a date, a count): they are not part of the reason.
  return firstLine(op.text, 120).replace(/\d+/g, "#") || "Run fallito senza un motivo scritto";
}

/** The reason as it is shown: the words of the latest time it happened, numbers and all. */
export const reasonOf = (op) =>
  (op.kind === "failure" ? firstLine(op.text, 120) || causeOf(op) : causeOf(op));

const TELLING = ["title", "subject", "summary", "message", "text", "event", "source", "name"];

/**
 * The words of an operation as a person would read them. A program often sends its news as JSON:
 * the field that says what happened is shown, never the braces.
 */
export function gist(text, most = 140) {
  const trimmed = (text ?? "").trimStart();
  if (trimmed[0] !== "{") return firstLine(plain(text), most);
  try {
    const value = JSON.parse(trimmed);
    const key = TELLING.find((each) => typeof value[each] === "string" && value[each] !== "");
    const said = key === undefined ? `dati con ${Object.keys(value).slice(0, 5).join(", ")}` : value[key];
    return firstLine(said, most);
  } catch {
    // Cut before its end, or not JSON after all: it is shown as it is.
    return firstLine(text, most);
  }
}

/** What an operation is, in a few words, for a title or a search. */
export function titleOf(op) {
  if (op.kind === "stop") return "Fermato dalla persona";
  if (op.kind === "summary") return "Conversazione riassunta";
  const words = gist(op.text) || "(senza testo)";
  return op.kind === "news" && op.from ? `${op.from}: ${words}` : words;
}

let kept = { version: -1, base: null };

/** What does not depend on the filters, worked out once for each change of the data. */
function base() {
  if (kept.version === state.version) return kept.base;
  const ops = [...state.ops.values()].sort((a, b) => b.seq - a.seq || (a.id < b.id ? 1 : -1));
  const runs = new Map();
  const retried = new Map();
  const lastTalk = new Map();
  for (const op of ops) {
    const key = runKey(op);
    const run = runs.get(key) ?? { key, agent: op.agent, ops: [] };
    run.ops.push(op);
    runs.set(key, run);
    for (const other of op.woke ?? []) if (other !== op.run) retried.set(other, op);
    if (TALK.has(op.kind) && op.session !== null && !lastTalk.has(op.session)) lastTalk.set(op.session, op);
  }
  // A question waits for the person while nothing was said after it in its conversation.
  const asking = new Set([...lastTalk.values()].filter((op) => op.kind === "question").map((op) => op.id));
  for (const run of runs.values()) finish(run, retried, asking);
  kept = { version: state.version, base: { ops, runs, asking } };
  return kept.base;
}

function finish(run, retried, asking) {
  const row = state.runs.get(run.key);
  const first = run.ops.at(-1);
  const woke = run.ops.findLast((op) => INCOMING.has(op.kind)) ?? retried.get(run.key);
  run.woke = woke ?? first;
  run.retry = woke !== undefined && runKey(woke) !== run.key;
  run.title = titleOf(run.woke);
  run.start = row?.start ?? first.t;
  run.end = row === undefined ? (run.ops[0].ended ?? run.ops[0].t) : row.end;
  run.open = row !== undefined && row.end === null;
  run.outcome = row?.outcome ?? null;
  run.cmds = run.ops.filter((op) => op.kind === "shell").length;
  run.tools = run.ops.filter((op) => op.kind === "tool").length;
  run.toolErrors = run.ops.filter((op) => (op.kind === "shell" || op.kind === "tool") && op.error).length;
  const spoke = run.ops.some((op) => op.kind === "message_out" || op.kind === "question");
  const whole = (op) => op.kind !== "shell" && op.kind !== "tool" && failed(op);
  const broke = row?.outcome === "error" || run.ops.some(whole);
  const queued = row === undefined && (first.state === "pending" || first.state === "claimed");
  if (run.open) run.status = "on";
  else if (run.ops.some((op) => asking.has(op.id))) run.status = "wait";
  else if (broke) run.status = "ko";
  else if (queued) run.status = "queued";
  // Quiet: a timer or a program woke the agent, and it found nothing to say.
  else if (!spoke && (run.woke.kind === "timer" || run.woke.kind === "news")) run.status = "quiet";
  else run.status = "ok";
}

/** The period shown, as two moments. */
export function span() {
  const { range, from, to } = state.filter;
  if (range === "custom") return [from, to];
  const end = now();
  return [end - RANGES[range], end];
}

function haystack(op) {
  if (op.hay === undefined) {
    const input = op.input === undefined ? "" : JSON.stringify(op.input);
    op.hay = `${op.text} ${input} ${op.output ?? ""} ${op.from ?? ""}`.toLowerCase();
  }
  return op.hay;
}

/** Whether an operation passes the filters. `skip` leaves one filter out, to count what it would add. */
export function matches(op, view, skip = "") {
  const f = state.filter;
  const run = view.runs.get(runKey(op));
  if (op.kind === "said" && op.sent) return false;
  if (f.agents.size > 0 && !f.agents.has(op.agent)) return false;
  if (skip !== "kinds" && f.kinds.size > 0 && !f.kinds.has(GROUP[op.kind])) return false;
  if (f.status === "ko" && !failed(op)) return false;
  if (f.status === "wait" && run.status !== "wait") return false;
  if (f.status === "on" && run.status !== "on" && run.status !== "queued") return false;
  if (f.cause !== "" && causeOf(op) !== f.cause) return false;
  if (f.run !== "" && run.key !== f.run) return false;
  if (f.q !== "" && !haystack(op).includes(f.q.toLowerCase())) return false;
  // Quiet runs are left out until asked for, or until the person looks for something in particular.
  const asked = f.quiet || f.q !== "" || f.run !== "" || f.cause !== "" || f.status !== "";
  return asked || run.status !== "quiet";
}

/** Everything the widgets draw from, for the data and filters of this moment. */
export function derive() {
  const { ops, runs, asking } = base();
  const [from, to] = span();
  const view = { ops, runs, asking, from, to, now: now() };
  view.scope = ops.filter((op) => op.t >= from && op.t <= to);
  view.before = ops.filter((op) => op.t >= from - (to - from) && op.t < from);
  // Nothing to compare with when the period before reaches back past what was read.
  view.comparable = from - (to - from) >= state.since;
  view.rows = view.scope.filter((op) => matches(op, view));
  view.running = ops.filter((op) => isRunning(op, runs));
  view.waiting = ops.filter((op) => asking.has(op.id));
  view.queued = ops.filter((op) => runs.get(runKey(op)).status === "queued");
  view.causes = causes(view.scope.filter(failed));
  view.runsIn = [...runs.values()].filter((run) => run.end === null || (run.end >= from && run.start <= to));
  return view;
}

/** A tool call whose result is not in the log yet, in a run that is still going. */
export function isRunning(op, runs) {
  const call = op.kind === "shell" || op.kind === "tool";
  return call && op.output === undefined && runs.get(runKey(op)).open;
}

/** Failed operations grouped by reason, the most frequent first. */
export function causes(bad) {
  const found = new Map();
  for (const op of bad) {
    const cause = causeOf(op);
    const entry = found.get(cause) ?? { cause, n: 0, last: op, first: op };
    entry.n += 1;
    entry.first = op;
    found.set(cause, entry);
  }
  return [...found.values()].sort((a, b) => b.n - a.n);
}

/** Tokens of a list of operations: new (input and output), and input read again from the cache. */
export function tokensOf(list) {
  let fresh = 0;
  let cached = 0;
  for (const op of list) {
    if (op.tokens === undefined) continue;
    fresh += op.tokens[0] + op.tokens[1];
    cached += op.tokens[2];
  }
  return { fresh, cached };
}

/** How long the agents were awake inside a period: the runs' own times, cut to the period. */
export function awake(view, from = view.from, to = view.to) {
  let total = 0;
  for (const run of view.runs.values()) {
    if (!state.runs.has(run.key)) continue;
    const end = run.end ?? view.now;
    if (end < from || run.start > to) continue;
    total += Math.min(to, end) - Math.max(from, run.start);
  }
  return total;
}
