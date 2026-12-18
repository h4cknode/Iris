// Widgets that answer "how are things right now": what needs the person, each agent's state, when
// the agents were awake, and one number at a time.
import { awake, failed, reasonOf, runKey, tokensOf } from "./derive.js";
import { ago, big, firstLine, h, icon, lasted, many, plain, stamp } from "./format.js";
import { STATUS } from "./rows.js";
import { setFilter, state } from "./store.js";

const inAgents = (name) => state.filter.agents.size === 0 || state.filter.agents.has(name);
const since = (t) => h("span", { "data-since": t }, ago(Math.max(0, Date.now() + state.skew - t)));

function need(tone, glyph, title, under, onclick) {
  return h(
    "button",
    { class: `need ${tone}`, onclick },
    icon(glyph),
    h("span", {}, h("b", {}, title), h("small", {}, under)),
  );
}

/** What needs the person: a question waiting, work in progress, events queued, and what failed. */
export const attention = {
  type: "attention", title: "Priority", w: 12, h: 2,
  about: "Pending questions, active work and issues grouped by cause.",
  draw(body, { view, pick }) {
    const cards = [];
    for (const op of view.waiting.filter((each) => inAgents(each.agent))) {
      const under = [firstLine(plain(op.text), 110), " · waiting for ", since(op.t)];
      cards.push(need("warn", "ask", `${op.agent} needs your reply`, under, () => pick(op.id)));
    }
    for (const op of view.running.filter((each) => inAgents(each.agent))) {
      const under = [h("code", {}, firstLine(op.text, 90)), " · running for ", since(op.t)];
      cards.push(need(
        "live",
        op.kind === "shell" ? "cmd" : "tool",
        `${op.agent} is working`,
        under,
        () => pick(op.id),
      ));
    }
    const queued = view.queued.filter((op) => inAgents(op.agent));
    if (queued.length > 0) {
      const under = ["oldest waiting for ", since(queued.at(-1).t)];
      const show = () => setFilter({ status: "on", range: "7d" });
      cards.push(need("warn", "timer", many(queued.length, "queued event", "queued events"), under, show));
    }
    const causes = view.causes.filter((entry) => inAgents(entry.last.agent));
    for (const entry of causes.slice(0, 3)) {
      const times = entry.n === 1 ? "once" : `${entry.n} times since ${stamp(entry.first.t)}`;
      const under = [times, " · last ", since(entry.last.t), " ago"];
      cards.push(need(
        "bad",
        "fail",
        reasonOf(entry.last),
        under,
        () => setFilter({ cause: entry.cause, kinds: new Set(), status: "" }),
      ));
    }
    if (causes.length > 3) {
      const rest = causes.slice(3).reduce((sum, entry) => sum + entry.n, 0);
      const title = many(causes.length - 3, "other issue", "other issues");
      cards.push(need(
        "bad",
        "fail",
        title,
        many(rest, "failed operation", "failed operations"),
        () => setFilter({ status: "ko" }),
      ));
    }
    if (cards.length > 0) {
      body.replaceChildren(h("div", { class: "needs" }, cards));
      return;
    }
    const latest = view.rows.find((op) => op.kind === "message_out" && op.text?.trim());
    const calm = h("p", { class: "calm" }, "No pending questions or failures in this period.");
    if (!latest) {
      body.replaceChildren(calm);
      return;
    }
    body.replaceChildren(h("button", { class: "latest", onclick: () => pick(latest.id) },
      h("small", {}, `Latest reply · ${latest.agent} · ${stamp(latest.t)}`),
      h("strong", {}, firstLine(plain(latest.text), 160)),
      h("span", {}, "View reply", icon("chev"))), calm);
  },
};

function agentLine(name, view) {
  const going = view.running.find((op) => op.agent === name);
  if (going) return ["working: ", h("code", {}, firstLine(going.text, 40))];
  const open = [...view.runs.values()].find((run) => run.open && run.agent === name);
  if (open) return ["active for ", since(open.start)];
  if (view.waiting.some((op) => op.agent === name)) return "waiting for your reply";
  const last = view.ops.find((op) => op.agent === name);
  return last ? ["sleeping · last active ", since(last.t), " ago"] : "no activity in this log";
}

/** Each agent: asleep or at work, its model, and how busy it was across the period. */
export const agents = {
  type: "agents", title: "Agents", w: 4, h: 2,
  about: "Agent status, model and activity. Click to filter by agent.",
  draw(body, { view }) {
    const cards = state.agents.map((agent, at) => {
      const buckets = Array.from({ length: 20 }, () => 0);
      for (const op of view.scope) {
        if (op.agent !== agent.name) continue;
        buckets[Math.min(19, Math.floor(((op.t - view.from) / (view.to - view.from)) * 20))] += 1;
      }
      const most = Math.max(1, ...buckets);
      const spark = buckets.map((n) => h("i", { style: `height:${Math.round((n / most) * 100)}%` }));
      const awakeNow = view.running.some((op) => op.agent === agent.name)
        || [...view.runs.values()].some((run) => run.open && run.agent === agent.name);
      const toggle = () => {
        const next = new Set(state.filter.agents);
        if (!next.delete(agent.name)) next.add(agent.name);
        setFilter({ agents: next });
      };
      return h("button", {
          class: `agent a-${at % 4} ${awakeNow ? "awake" : ""}`, onclick: toggle,
          "aria-pressed": String(state.filter.agents.has(agent.name)),
        },
        h("span", { class: "av" }, agent.name[0].toUpperCase()),
        h("span", { class: "who" }, h("b", {}, agent.name), h("small", {}, agentLine(agent.name, view)),
          h("small", { class: "dim" }, agent.model ?? "default model")),
        h("span", { class: "spark" }, spark));
    });
    body.replaceChildren(h("div", { class: "agents" }, cards));
  },
};

let brushing = null;

/** When each agent was awake: one block per run, by its own start and end. Drag to pick a period. */
export const rhythm = {
  type: "rhythm", title: "Run timeline", w: 12, h: 2,
  about: "One row per agent, one block per run. Drag to select a time range.",
  draw(body, { view }) {
    // A redraw would take the strip from under the pointer: it waits for the drag to end.
    if (brushing) return;
    const width = view.to - view.from;
    const names = state.agents.map((agent) => agent.name).filter(inAgents);
    const tracks = names.map((name) => {
      const runs = view.runsIn.filter((run) => run.agent === name && state.runs.has(run.key));
      const blocks = runs.map((run) => {
        const left = Math.max(0, ((run.start - view.from) / width) * 100);
        const right = Math.min(100, (((run.end ?? view.now) - view.from) / width) * 100);
        const title = `${stamp(run.start)} · ${run.title} · ${lasted((run.end ?? view.now) - run.start)}`;
        const show = () => setFilter({ run: run.key, kinds: new Set(), status: "", cause: "" });
        const style = `left:${left.toFixed(2)}%;width:${Math.max(0, right - left).toFixed(2)}%`;
        return h(
          "button",
          { class: `block s-${run.status}`, style, title, "aria-label": title, onclick: show },
        );
      });
      return [h("span", { class: `tname a-${state.agents.findIndex((a) => a.name === name) % 4}` }, name),
        h("div", { class: "track", onpointerdown: (event) => startBrush(event, view) }, blocks)];
    });
    const marks = [0, 0.25, 0.5, 0.75].map((part) => h("span", {}, stamp(view.from + width * part)));
    const end = h("span", {}, state.filter.range === "custom" ? stamp(view.to) : "now");
    const keys = ["on", "ok", "ko", "wait", "quiet"].map((key) => h(
      "span",
      { class: "key" },
      h("i", { class: `block s-${key}` }),
      STATUS[key][0],
    ));
    body.replaceChildren(h(
      "div",
      { class: "rhythm" },
      tracks,
      h("span", {}),
      h("div", { class: "axis" }, marks, end),
    ),
      h("div", { class: "legend" }, keys));
  },
};

function startBrush(event, view) {
  if (event.target.closest(".block")) return;
  const track = event.currentTarget;
  const box = track.getBoundingClientRect();
  const band = h("i", { class: "brush" });
  brushing = { x0: event.clientX };
  const at = (x) => Math.min(box.right, Math.max(box.left, x));
  const move = (ev) => {
    const a = Math.min(at(brushing.x0), at(ev.clientX));
    const b = Math.max(at(brushing.x0), at(ev.clientX));
    if (b - a < 6) return;
    if (!band.isConnected) track.append(band);
    band.style.cssText = `left:${a - box.left}px;width:${b - a}px`;
    brushing.a = a;
    brushing.b = b;
  };
  const up = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    const { a, b } = brushing;
    brushing = null;
    band.remove();
    if (a === undefined || b - a < 8) return;
    const moment = (x) => view.from + ((x - box.left) / box.width) * (view.to - view.from);
    setFilter({ range: "custom", from: moment(a), to: moment(b) });
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
}

const calls = (list) => list.filter((op) => op.kind === "shell" || op.kind === "tool");
const share = (list) =>
  (calls(list).length === 0 ? null : 1 - calls(list).filter(failed).length / calls(list).length);

/** What one number can count. `of` takes the operations of a period and the period itself. */
export const METRICS = {
  runs: {
    label: "runs",
    of: (list) => new Set(list.filter((op) => op.run !== "").map(runKey)).size,
    say: big,
  },
  cmds: {
    label: "commands executed",
    of: (list) => list.filter((op) => op.kind === "shell").length,
    say: big,
  },
  tools: {
    label: "tool calls",
    of: (list) => list.filter((op) => op.kind === "tool").length,
    say: big,
  },
  msgs: {
    label: "messages exchanged",
    of: (list) => list.filter((op) => op.kind.startsWith("message")).length,
    say: big,
  },
  fails: { label: "failed operations", of: (list) => list.filter(failed).length, say: big, bad: true },
  success: {
    label: "successful commands and tools",
    of: share,
    say: (n) => (n === null ? "—" : `${Math.round(n * 100)}%`),
  },
  tokens: { label: "new tokens", of: (list) => tokensOf(list).fresh, say: big },
  awake: {
    label: "active time",
    of: (list, view, from, to) => awake(view, from, to),
    say: (n) => lasted(n) || "0",
  },
};

/** One number for the period, with the period before beside it and how it moved inside it. */
export const number = {
  type: "number", title: "Metric", w: 3, h: 2, options: { metric: "runs" },
  about: "Compare a metric with the previous period.",
  setting(opt, setOpt) {
    const pick = h("select", {
      "aria-label": "Choose a metric",
      onchange: (event) => setOpt({ metric: event.target.value }),
    },
      Object.entries(METRICS).map(([key, metric]) => h(
        "option",
        { value: key, selected: key === opt.metric },
        metric.label,
      )));
    return pick;
  },
  draw(body, { view }, opt) {
    const metric = METRICS[opt.metric] ?? METRICS.runs;
    const mine = (op) => inAgents(op.agent);
    const scope = view.scope.filter(mine);
    const value = metric.of(scope, view, view.from, view.to);
    const width = view.to - view.from;
    const steps = 16;
    const buckets = Array.from({ length: steps }, () => []);
    const at = (op) => Math.min(steps - 1, Math.floor(((op.t - view.from) / width) * steps));
    for (const op of scope) buckets[at(op)].push(op);
    const points = buckets.map((list, at) => {
      const from = view.from + (width / steps) * at;
      return metric.of(list, view, from, from + width / steps) ?? 0;
    });
    const most = Math.max(...points, 1e-9);
    const spark = points.map((n) => h(
      "i",
      { style: `height:${Math.max(4, Math.round((n / most) * 100))}%` },
    ));
    const before = metric.of(view.before.filter(mine), view, view.from - width, view.from);
    const cached = opt.metric === "tokens" ? `plus ${big(tokensOf(scope).cached)} cached` : "";
    const compare = view.comparable && before !== null ? `previous period: ${metric.say(before)}` : "";
    const bad = metric.bad && value > 0 ? "bad" : "";
    body.replaceChildren(h("div", { class: "number" },
      h("strong", { class: bad }, metric.say(value)),
      h("span", { class: "nlabel" }, metric.label),
      h("small", {}, [cached, compare].filter(Boolean).join(" · ")),
      h("span", { class: "spark wide" }, spark)));
  },
};
