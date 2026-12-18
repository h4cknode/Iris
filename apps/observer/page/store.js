// What the page knows: the operations and runs the server sent, and what the person chose to see.
// It asks for everything once, then listens; each time the connection opens again it asks again,
// so that nothing changed while it was away is missed.

/** Everything the page holds. Widgets read it through `derive`, never change it directly. */
export const state = {
  agents: [],
  ops: new Map(),
  runs: new Map(),
  timers: [],
  since: 0,
  /** Server time minus this machine's time, so that "now" is the log's now. */
  skew: 0,
  /** connecting, live, lost, or trouble (the server could not read the log). */
  live: "connecting",
  trouble: "",
  /** When the last change arrived, by this machine's clock. */
  heard: 0,
  /** Counts every change to the data, so that what is worked out from it can be kept. */
  version: 0,
  /** Operations that arrived with the last change: they are drawn entering. */
  fresh: new Set(),
  filter: {
    range: "24h", from: 0, to: 0, agents: new Set(), kinds: new Set(),
    status: "", q: "", run: "", cause: "", quiet: false,
  },
  /** Runs shown with their steps. */
  open: new Set(),
  /** Runs collapsed while looking at search matches. */
  collapsed: new Set(),
  /** The operation shown in the detail panel, by id. */
  picked: null,
};

const listeners = new Set();
let waiting = false;

/** Call `draw` after every change, once per frame however many changes arrive. */
export function onChange(draw) {
  listeners.add(draw);
}

/** Say that something changed and the page must be drawn again. */
export function changed() {
  if (waiting) return;
  waiting = true;
  requestAnimationFrame(() => {
    waiting = false;
    for (const draw of listeners) draw();
  });
}

/** Change what the person chose to see. */
export function setFilter(patch) {
  state.collapsed.clear();
  Object.assign(state.filter, patch);
  changed();
}

/** Put every choice back to showing everything, keeping the period. */
export function clearFilter() {
  const { range, from, to } = state.filter;
  const none = { agents: new Set(), kinds: new Set(), status: "", q: "", run: "", cause: "", quiet: false };
  state.collapsed.clear();
  state.filter = { range, from, to, ...none };
  changed();
}

/** The log's own now. */
export const now = () => Date.now() + state.skew;

function take(change, whole) {
  if (whole) {
    state.ops = new Map();
    state.runs = new Map();
  }
  state.fresh = new Set();
  for (const op of change.ops) {
    if (!whole && !state.ops.has(op.id)) state.fresh.add(op.id);
    state.ops.set(op.id, op);
  }
  for (const run of change.runs) state.runs.set(run.id, run);
  state.timers = change.timers;
  state.skew = change.now - Date.now();
  state.heard = Date.now();
  state.version += 1;
}

async function all() {
  const answer = await fetch("/api/all");
  if (!answer.ok) throw new Error(`the server answered ${answer.status}`);
  const body = await answer.json();
  state.agents = body.agents;
  state.since = body.since;
  take(body, true);
}

/** Load everything and keep listening for what changes. */
export function connect() {
  const stream = new EventSource("/api/stream");
  stream.addEventListener("open", async () => {
    try {
      await all();
      state.live = "live";
      state.trouble = "";
    } catch (error) {
      state.live = "trouble";
      state.trouble = String(error.message ?? error);
    }
    changed();
  });
  stream.addEventListener("change", (event) => {
    take(JSON.parse(event.data), false);
    state.live = "live";
    changed();
  });
  stream.addEventListener("beat", () => {
    state.heard = Date.now();
  });
  stream.addEventListener("trouble", (event) => {
    state.live = "trouble";
    state.trouble = JSON.parse(event.data).why;
    changed();
  });
  stream.addEventListener("error", () => {
    // The browser tries again by itself; until it succeeds the page says the picture is old.
    state.live = "lost";
    changed();
  });
}

/** The whole words of one operation, which travel cut when they are long. */
export async function whole(id) {
  const answer = await fetch(`/api/whole?id=${encodeURIComponent(id)}`);
  if (!answer.ok) throw new Error("This entry is no longer in the Observer log.");
  return answer.json();
}
