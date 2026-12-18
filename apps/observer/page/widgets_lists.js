// Widgets that rank and list: problems by reason, tools by use, recent commands, tokens over time,
// the timers still due, and the programs that send signals.
import { failed, reasonOf, tokensOf } from "./derive.js";
import { ago, big, firstLine, h, hm, lasted, many, rhythmOf, stamp, until } from "./format.js";
import { opRow, tookOf } from "./rows.js";
import { setFilter, state } from "./store.js";

const inAgents = (op) => state.filter.agents.size === 0 || state.filter.agents.has(op.agent);
const empty = (title, text) => h("p", { class: "empty" }, h("b", {}, title), text);

/** One ranked row: a name, a bar as long as its share of the largest, a count and a note. */
function ranked(name, n, most, note, onclick, tone = "") {
  const width = `width:${Math.max(2, Math.round((n / Math.max(1, most)) * 100))}%`;
  return h("button", { class: `rank ${tone}`, onclick, title: name },
    h("span", { class: "rname" }, name),
    h("span", { class: "rbar" }, h("i", { style: width })),
    h("b", {}, big(n)),
    h("small", {}, note));
}

/** What failed in the period, grouped by reason, the most frequent first. */
export const problems = {
  type: "problems", title: "Issues by cause", w: 4, h: 4,
  about: "Failures grouped by reason, with frequency and first and last occurrence.",
  draw(body, { view }) {
    const causes = view.causes.filter((entry) => inAgents(entry.last));
    if (causes.length === 0) {
      body.replaceChildren(empty("No issues", "Nothing failed in this period."));
      return;
    }
    const most = causes[0].n;
    body.replaceChildren(h("div", { class: "ranks" }, causes.map((entry) => {
      const note = `since ${stamp(entry.first.t)} · last ${ago(view.now - entry.last.t)} ago`;
      const show = () => setFilter({ cause: entry.cause, kinds: new Set(), status: "" });
      return ranked(reasonOf(entry.last), entry.n, most, note, show, "bad");
    })));
  },
};

function median(values) {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Which tools were used most, how often each failed, and how long one usually takes. */
export const tools = {
  type: "tools", title: "Top tools", w: 4, h: 4,
  about: "Tool calls, errors and typical duration in this period.",
  draw(body, { view }) {
    const found = new Map();
    for (const op of view.scope) {
      if ((op.kind !== "shell" && op.kind !== "tool") || !inAgents(op)) continue;
      const name = op.kind === "shell" ? "shell" : op.text;
      const entry = found.get(name) ?? { name, n: 0, bad: 0, took: [], shell: op.kind === "shell" };
      entry.n += 1;
      if (failed(op)) entry.bad += 1;
      const took = tookOf(op);
      if (took !== undefined) entry.took.push(took);
      found.set(name, entry);
    }
    const list = [...found.values()].sort((a, b) => b.n - a.n);
    if (list.length === 0) {
      body.replaceChildren(empty("No tools", "No tools were called in this period."));
      return;
    }
    body.replaceChildren(h("div", { class: "ranks" }, list.map((entry) => {
      const typical = median(entry.took);
      const errors = entry.bad === 0 ? "no errors" : many(entry.bad, "error", "errors");
      const note = `${errors}${typical === undefined ? "" : ` · typically ${lasted(typical)}`}`;
      const kinds = new Set([entry.shell ? "cmd" : "tool"]);
      const show = () => setFilter({ kinds, q: entry.shell ? "" : entry.name, status: "", cause: "" });
      return ranked(entry.name, entry.n, list[0].n, note, show, entry.bad > 0 ? "warn" : "");
    })));
  },
};

/** The commands run in a shell, newest first, whatever the kinds chosen above. */
export const commands = {
  type: "commands", title: "Commands executed", w: 6, h: 4,
  about: "Recent shell commands with status and duration. Click to see the command and result.",
  draw(body, { view, pick }) {
    const q = state.filter.q.toLowerCase();
    const has = (op) => q === "" || op.text.toLowerCase().includes(q);
    const list = view.scope.filter((op) => op.kind === "shell" && inAgents(op) && has(op));
    if (list.length === 0) {
      body.replaceChildren(empty("No commands", "No shell commands in this period."));
      return;
    }
    const first = list.slice(0, 80);
    const longest = Math.max(0, ...first.map((op) => tookOf(op) ?? 0));
    const cut = `Showing the last 80 of ${list.length}. Narrow the time range or search.`;
    const rest = list.length > first.length ? h("p", { class: "hint" }, cut) : "";
    body.replaceChildren(h(
      "div",
      { class: "steps flat" },
      first.map((op) => opRow(op, view, pick, longest)),
      rest,
    ));
  },
};

/** New tokens spent across the period, in equal steps of time. */
export const tokens = {
  type: "tokens", title: "Token usage", w: 6, h: 3,
  about: "New tokens per interval. Cached tokens are counted separately.",
  draw(body, { view }) {
    const steps = 32;
    const width = view.to - view.from;
    const buckets = Array.from({ length: steps }, () => []);
    const scope = view.scope.filter(inAgents);
    const at = (op) => Math.min(steps - 1, Math.floor(((op.t - view.from) / width) * steps));
    for (const op of scope) buckets[at(op)].push(op);
    const sums = buckets.map((list) => tokensOf(list).fresh);
    const most = Math.max(1, ...sums);
    const bars = sums.map((n, at) => {
      const from = view.from + (width / steps) * at;
      const title = `${stamp(from)} – ${hm(from + width / steps)}: ${big(n)} new tokens`;
      return h("i", { title, style: `height:${n === 0 ? 0 : Math.max(3, Math.round((n / most) * 100))}%` });
    });
    const total = tokensOf(scope);
    const sum = `${big(total.fresh)} new · ${big(total.cached)} cached`;
    const said = `${sum} · peak of ${big(most)} per interval`;
    body.replaceChildren(h("div", { class: "chart" }, h("div", { class: "bars" }, bars),
      h("div", { class: "axis" }, h("span", {}, stamp(view.from)), h("span", {}, stamp(view.to))),
      h("small", {}, said)));
  },
};

/** The timers that are still due, the next first. They are read from the log, not from the period. */
export const timers = {
  type: "timers", title: "Upcoming timers", w: 4, h: 4,
  about: "Scheduled timers, next due first, with repeat intervals.",
  draw(body, { view }) {
    const list = state.timers.filter(inAgents);
    if (list.length === 0) {
      body.replaceChildren(empty("No timers", "No timers scheduled."));
      return;
    }
    body.replaceChildren(h("div", { class: "timers" }, list.map((timer) => {
      const late = !timer.paused && timer.due < view.now;
      const when = timer.paused ? "paused"
        : late ? `overdue by ${ago(view.now - timer.due)}` : until(timer.due - view.now);
      return h("div", { class: `timer ${late ? "late" : ""}`, title: timer.text },
        h("b", {}, when), h("small", {}, stamp(timer.due)),
        h("span", { class: "ttext" }, firstLine(timer.text, 160)),
        h("span", { class: "tags" }, timer.again ? h("span", { class: "tag" }, rhythmOf(timer.again)) : h(
          "span",
          { class: "tag" },
          "once",
        ),
          state.agents.length > 1 ? h("span", { class: "tag" }, timer.agent) : ""));
    })));
  },
};

/** The programs that send signals: how often each woke an agent, and how often for nothing. */
export const sources = {
  type: "sources", title: "Signals by source", w: 4, h: 4,
  about: "How often each program woke an agent and how many runs ended without a reply.",
  draw(body, { view }) {
    const found = new Map();
    for (const op of view.scope) {
      if (op.kind !== "news" || !inAgents(op)) continue;
      const name = op.from ?? "unknown source";
      const entry = found.get(name) ?? { name, n: 0, quiet: 0, bad: 0 };
      entry.n += 1;
      if (view.runs.get(op.run || `alone:${op.id}`).status === "quiet") entry.quiet += 1;
      if (failed(op)) entry.bad += 1;
      found.set(name, entry);
    }
    const list = [...found.values()].sort((a, b) => b.n - a.n);
    if (list.length === 0) {
      body.replaceChildren(empty("No signals", "No signals received in this period."));
      return;
    }
    body.replaceChildren(h("div", { class: "ranks" }, list.map((entry) => {
      const note = `${entry.quiet} silent${entry.bad > 0 ? ` · ${entry.bad} unprocessed` : ""}`;
      const show = () => setFilter({
        kinds: new Set(["news"]),
        q: entry.name,
        quiet: true,
        status: "",
        cause: "",
      });
      return ranked(entry.name, entry.n, list[0].n, note, show, entry.bad > 0 ? "bad" : "");
    })));
  },
};
