// The page: the bar with the search and the period, the filters, the board and the detail panel.
// It draws again after every change of the data or of what the person chose to see.
import { drawBoard, isEditing, mountBoard, toggleEditing } from "./board.js";
import { GROUP, RANGES, derive, failed, matches } from "./derive.js";
import { drawDetail, step } from "./detail.js";
import { ago, h, hm, icon, stamp } from "./format.js";
import { KINDS } from "./rows.js";
import { changed, clearFilter, connect, onChange, setFilter, state } from "./store.js";

const RANGE_NAMES = { "1h": "1 ora", "6h": "6 ore", "24h": "24 ore", "7d": "7 giorni" };
const THEMES = ["auto", "light", "dark"];
const THEME_NAMES = { auto: "Tema: come il sistema", light: "Tema: chiaro", dark: "Tema: scuro" };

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
  type: "search", id: "q", placeholder: "Cerca un comando, un tool, una parola…",
  "aria-label": "Cerca nelle operazioni",
  oninput: (event) => setFilter({ q: event.target.value }),
});
const live = h("span", { class: "linked" });
const ranges = h("span", { class: "seg", role: "group", "aria-label": "Periodo" });
const editButton = h(
  "button",
  { class: "ghost", onclick: () => toggleEditing() },
  icon("board"),
  "Personalizza",
);
const themeButton = h("button", { class: "ghost", onclick: () => {
  const next = THEMES[(THEMES.indexOf(theme()) + 1) % THEMES.length];
  themeButton.textContent = THEME_NAMES[theme(next)];
} }, THEME_NAMES[theme()]);

function mount() {
  $("top").append(
    h("div", { class: "brand" }, h("b", {}, "Iris"), h("span", {}, "osservatore")),
    live,
    h("label", { class: "search" }, icon("search"), search),
    ranges, themeButton, editButton);
  mountBoard($("board"), $("tray"));
}

function drawLive() {
  const heard = state.heard === 0 ? "" : `ultimo dato ${ago(Date.now() - state.heard)} fa`;
  const words = {
    connecting: ["Mi collego al log…", "mute"],
    live: [`Dal vivo · ${heard}`, "good"],
    lost: [`Collegamento perso: ciò che vedi è delle ${hm(state.heard)}. Riprovo da solo.`, "bad"],
    trouble: [`Il log non si legge: ${state.trouble}`, "bad"],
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
    custom ? h("button", { "aria-pressed": "true", title: "Scelto trascinando sulla striscia" },
      `${stamp(view.from)} → ${hm(view.to)}`) : "");
  if (search.value !== state.filter.q) search.value = state.filter.q;
  editButton.setAttribute("aria-pressed", String(isEditing()));
}

function chip(label, n, on, onclick, cls = "") {
  return h(
    "button",
    { class: `chip ${cls}`, "aria-pressed": String(on), onclick },
    label,
    h("em", {}, String(n)),
  );
}

function toggleKind(kind) {
  const next = new Set(state.filter.kinds);
  if (!next.delete(kind)) next.add(kind);
  setFilter({ kinds: next });
}

function drawFilters(view) {
  const f = state.filter;
  const status = (key) => () => setFilter({ status: f.status === key ? "" : key });
  const mine = (op) => f.agents.size === 0 || f.agents.has(op.agent);
  const active = view.running.filter(mine).length + view.queued.filter(mine).length;
  const quick = [
    chip(
      "Falliti",
      view.scope.filter((op) => mine(op) && failed(op)).length,
      f.status === "ko",
      status("ko"),
      "t-bad",
    ),
    chip("Aspetta te", view.waiting.filter(mine).length, f.status === "wait", status("wait"), "t-warn"),
    chip("In corso", active, f.status === "on", status("on"), "t-live"),
  ];
  const base = view.scope.filter((op) => matches(op, view, "kinds"));
  const kinds = Object.entries(KINDS).map(([key, kind]) => {
    const n = base.filter((op) => GROUP[op.kind] === key).length;
    return h("button", {
      class: `chip k-${key}`,
      "aria-pressed": String(f.kinds.has(key)),
      onclick: () => toggleKind(key),
    },
      icon(key), kind.label, h("em", {}, String(n)));
  });
  const quiet = view.runsIn.filter((run) => run.status === "quiet" && mine(run)).length;
  const silent = chip("Run silenziosi", quiet, f.quiet, () => setFilter({ quiet: !f.quiet }));
  const tokens = [];
  const token = (text, undo) => tokens.push(h(
    "button",
    { class: "token", title: "Togli questo filtro", onclick: undo },
    text,
    icon("x"),
  ));
  for (const name of f.agents) {
    token(
      `agente: ${name}`,
      () => setFilter({ agents: new Set([...f.agents].filter((each) => each !== name)) }),
    );
  }
  if (f.cause !== "") token(`causa: ${f.cause.replaceAll("#", "…")}`, () => setFilter({ cause: "" }));
  if (f.run !== "") token(
    `un solo run: ${view.runs.get(f.run)?.title ?? f.run}`,
    () => setFilter({ run: "" }),
  );
  if (f.q !== "") token(`testo: ${f.q}`, () => setFilter({ q: "" }));
  if (f.range === "custom") token("periodo scelto a mano", () => setFilter({ range: "24h" }));
  const any = tokens.length > 0 || f.kinds.size > 0 || f.status !== "" || f.quiet;
  const clear = any ? h("button", { class: "link", onclick: clearFilter }, "Azzera i filtri") : "";
  $("filters").replaceChildren(
    h(
      "div",
      { class: "frow" },
      quick,
      h("span", { class: "sep" }),
      kinds,
      h("span", { class: "sep" }),
      silent,
    ),
    tokens.length > 0 || any ? h("div", { class: "frow" }, tokens, clear) : "");
}

function draw() {
  const view = derive();
  drawTop(view);
  drawFilters(view);
  drawBoard({ view, pick });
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
  if (event.key === "/") {
    event.preventDefault();
    search.focus();
  } else if (event.key === "j" || event.key === "k") {
    step(derive(), event.key === "j" ? 1 : -1);
  }
}

function tick() {
  // Words like "3 min fa" are kept true between two changes of the data.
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
