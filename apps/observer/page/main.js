// The page: the bar with the search and the period, the filters, the board and the detail panel.
// It draws again after every change of the data or of what the person chose to see.
import { drawBoard, isEditing, mountBoard, toggleEditing } from "./board.js";
import { GROUP, RANGES, derive, failed, matches, runKey } from "./derive.js";
import { drawDetail, step } from "./detail.js";
import { ago, h, hm, icon, stamp } from "./format.js";
import { drawLens, turnLens } from "./lens.js";
import { KINDS } from "./rows.js";
import { changed, clearFilter, connect, onChange, setFilter, state } from "./store.js";

const RANGE_NAMES = { "1h": "1h", "6h": "6h", "24h": "24h", "7d": "7d" };
const THEMES = ["auto", "light", "dark"];
const THEME_NAMES = { auto: "Theme: system", light: "Theme: light", dark: "Theme: dark" };

const $ = (id) => document.getElementById(id);
const pick = (id) => {
  state.picked = id;
  changed();
};

function theme(set) {
  let now = "auto";
  try {
    if (set) localStorage.setItem("iris.observer.theme", set);
    now = localStorage.getItem("iris.observer.theme") ?? "auto";
  } catch {
    now = set ?? "auto";
  }
  if (now === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = now;
  return now;
}

// The bar is built once: an input rebuilt at every change would lose what is being typed in it.
const search = h("input", {
  type: "search", id: "q", placeholder: "Search operations…",
  "aria-label": "Search operations",
  oninput: (event) => setFilter({ q: event.target.value }),
});
const live = h("span", { class: "linked" });
const ranges = h("span", { class: "seg", role: "group", "aria-label": "Time range" });
const editButton = h(
  "button",
  { class: "ghost", onclick: () => toggleEditing() },
  icon("board"),
  "Customize",
);
const themeButton = h("button", { class: "ghost", onclick: () => {
  const next = THEMES[(THEMES.indexOf(theme()) + 1) % THEMES.length];
  themeButton.title = THEME_NAMES[theme(next)];
  changed();
} }, icon("theme"));
themeButton.title = THEME_NAMES[theme()];
const totals = h("div", { class: "totals", role: "status" });

const lensMode = () => location.hash !== "#board";
const switcher = h("button", { class: "ghost", onclick: () => {
  location.hash = lensMode() ? "board" : "lens";
} });
addEventListener("hashchange", changed);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", changed);

function mount() {
  $("top").append(
    h("div", { class: "brand" }, icon("iris"), h("b", {}, "Iris"), h("span", {}, "Observer")),
    live,
    h("label", { class: "search" }, icon("search"), search, h("kbd", {}, "/")),
    ranges, themeButton, switcher, editButton);
  mountBoard($("board"), $("tray"));
}

function drawLive() {
  const heard = state.heard === 0 ? "" : `updated ${ago(Date.now() - state.heard)} ago`;
  const words = {
    connecting: ["Connecting to log…", "mute"],
    live: [`Live · ${heard}`, "good"],
    lost: [`Disconnected. Showing data as of ${hm(state.heard)}. Reconnecting…`, "bad"],
    trouble: [`Cannot read log: ${state.trouble}`, "bad"],
  }[state.live];
  live.className = `linked t-${words[1]}`;
  live.replaceChildren(h("i", { class: "dot" }), words[0]);
}

function drawTop(view) {
  drawLive();
  const custom = state.filter.range === "custom";
  ranges.replaceChildren(...Object.keys(RANGES).map((key) =>
    h("button", {
      "aria-pressed": String(state.filter.range === key),
      onclick: () => setFilter({ range: key }),
    },
      RANGE_NAMES[key])),
    custom ? h("button", { "aria-pressed": "true", title: "Selected on the timeline" },
      `${stamp(view.from)} → ${hm(view.to)}`) : "");
  if (search.value !== state.filter.q) search.value = state.filter.q;
  editButton.setAttribute("aria-pressed", String(isEditing()));
}

function chip(label, n, on, onclick, cls = "") {
  return h(
    "button",
    { class: `chip ${cls} ${n === 0 ? "zero" : ""}`, "aria-pressed": String(on), onclick },
    label,
    h("em", {}, String(n)),
  );
}

function toggleKind(kind) {
  const next = new Set(state.filter.kinds);
  if (!next.delete(kind)) next.add(kind);
  setFilter({ kinds: next });
}

// Keep the disclosure mounted across live updates, including while it has keyboard focus.
const more = h("button", { class: "more-filters", "aria-expanded": "false", onclick: () => {
  const open = $("filters").classList.toggle("expanded");
  more.setAttribute("aria-expanded", String(open));
  more.textContent = open ? "Fewer filters" : "All filters";
} }, "All filters");
const choices = h("div", { class: "frow choices" });
const applied = h("div", { class: "frow applied" });

function drawFilters(view) {
  const f = state.filter;
  const status = (key) => () => setFilter({ status: f.status === key ? "" : key });
  const mine = (op) => f.agents.size === 0 || f.agents.has(op.agent);
  const active = view.running.filter(mine).length + view.queued.filter(mine).length;
  const quick = [
    chip(
      "Failed",
      view.scope.filter((op) => mine(op) && failed(op)).length,
      f.status === "ko",
      status("ko"),
      "t-bad",
    ),
    chip("Needs you", view.waiting.filter(mine).length, f.status === "wait", status("wait"), "t-warn"),
    chip("Running", active, f.status === "on", status("on"), "t-live"),
  ];
  const base = view.scope.filter((op) => matches(op, view, "kinds"));
  const kinds = Object.entries(KINDS).map(([key, kind]) => {
    const n = base.filter((op) => GROUP[op.kind] === key).length;
    return h("button", {
      class: `chip k-${key} ${n === 0 ? "zero" : ""}`,
      "aria-pressed": String(f.kinds.has(key)),
      onclick: () => toggleKind(key),
    },
      icon(key), kind.label, h("em", {}, String(n)));
  });
  const quiet = view.runsIn.filter((run) => run.status === "quiet" && mine(run)).length;
  const silent = chip("Silent runs", quiet, f.quiet, () => setFilter({ quiet: !f.quiet }));
  const tokens = [];
  const token = (text, undo) => tokens.push(h(
    "button",
    { class: "token", title: "Remove filter", onclick: undo },
    text,
    icon("x"),
  ));
  for (const name of f.agents) {
    token(
      `Agent: ${name}`,
      () => setFilter({ agents: new Set([...f.agents].filter((each) => each !== name)) }),
    );
  }
  if (f.cause !== "") token(`Cause: ${f.cause.replaceAll("#", "…")}`, () => setFilter({ cause: "" }));
  if (f.run !== "") token(
    `Run: ${view.runs.get(f.run)?.title ?? f.run}`,
    () => setFilter({ run: "" }),
  );

  if (f.range === "custom") token("Custom range", () => setFilter({ range: "24h" }));
  const any = f.q !== "" || tokens.length > 0 || f.kinds.size > 0 || f.status !== "" || f.quiet;
  const clear = any ? h("button", { class: "link", onclick: clearFilter }, "Clear filters") : "";
  const runs = new Set(view.rows.map(runKey)).size;
  const count = (n, unit) => `${n.toLocaleString("en-US")} ${unit}${n === 1 ? "" : "s"}`;
  const result = `${count(runs, "run")} · ${count(view.rows.length, "operation")}`;
  if (totals.textContent !== result) totals.textContent = result;
  if (!more.isConnected) $("filters").append(more, choices, totals, applied);
  choices.replaceChildren(...quick, ...kinds, silent);
  applied.replaceChildren(...tokens);
  if (any) applied.append(clear);
}

function draw() {
  const view = derive();
  drawTop(view);
  drawFilters(view);
  const lens = lensMode();
  document.body.classList.toggle("lensing", lens);
  $("board").hidden = lens;
  $("lens").hidden = !lens;
  switcher.textContent = lens ? "Board ↗" : "Lens";
  editButton.hidden = lens;
  if (lens) {
    $("tray").hidden = true;
    drawLens($("lens"), view, pick);
  } else drawBoard({ view, pick });
  drawDetail($("detail"), view);
}

function keys(event) {
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
  if (event.key === "Escape") {
    if (typing) document.activeElement.blur();
    else if (state.picked !== null) pick(null);
    return;
  }
  if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
  if (lensMode() && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
    event.preventDefault();
    turnLens(event.key === "ArrowLeft" ? 1 : -1);
  } else if (event.key === "/") {
    event.preventDefault();
    search.focus();
  } else if (event.key === "j" || event.key === "k") {
    step(derive(), event.key === "j" ? 1 : -1);
  }
}

function tick() {
  // Words like "3 min ago" are kept true between two changes of the data.
  for (const el of document.querySelectorAll("[data-since]")) {
    el.textContent = ago(Math.max(0, Date.now() + state.skew - Number(el.dataset.since)));
  }
  drawLive();
}

mount();
onChange(draw);
addEventListener("keydown", keys);
setInterval(tick, 1000);
// A period that ends "now" moves on by itself: the board is drawn again every half minute.
setInterval(changed, 30_000);
draw();
connect();
