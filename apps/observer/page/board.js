// The board: the widgets the person chose, in the order and size they gave them. A widget is moved
// by dragging its handle, resized by its corner, added from the tray and removed with its cross.
// The arrangement is kept in this browser, so it is still there the next time the page opens.
import { h, icon } from "./format.js";
import { changed } from "./store.js";
import { CATALOGUE, PRESETS, byType, item } from "./catalogue.js";
import { METRICS } from "./widgets_now.js";

const KEY = "iris.observer.board.v1";
const COLUMNS = 12;
const TALLEST = 12;

function load() {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null");
    const good = (it) =>
      byType[it?.type] && Number.isInteger(it.w) && Number.isInteger(it.h) && typeof it.id === "string";
    if (Array.isArray(stored) && stored.length > 0 && stored.every(good)) {
      // One place per id: a stored board that names a widget twice would draw it once and move another.
      const seen = new Set();
      const once = stored.filter((it) => !seen.has(it.id) && seen.add(it.id));
      return once.map((it) => ({ ...it, opt: { ...(byType[it.type].options ?? {}), ...(it.opt ?? {}) } }));
    }
  } catch {
    // What was stored cannot be read: the board starts from the overview, and says nothing is lost.
  }
  return PRESETS.panoramica.make();
}

let layout = load();
let undo = null;
let editing = false;
let root;
let tray;
const shells = new Map();

function save(before) {
  if (before !== undefined) undo = before;
  try {
    localStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    // A browser that refuses storage keeps the board for this visit only.
  }
  changed();
}

const snapshot = () => JSON.stringify(layout);

// A widget's buttons outlive the arrangement they were made for: undoing a change or picking a board
// replaces every item, so each action finds its item again by id instead of holding the old one.
const live = (id) => layout.find((each) => each.id === id);

function titleOf(it) {
  if (it.type === "number") {
    const label = (METRICS[it.opt.metric] ?? METRICS.runs).label;
    return label[0].toUpperCase() + label.slice(1);
  }
  return byType[it.type].title;
}

/** Slide every widget from where it was to where it is now, so the eye can follow a move. */
function glide(change) {
  const was = new Map([...shells].map(([id, shell]) => [id, shell.el.getBoundingClientRect()]));
  change();
  for (const [id, shell] of shells) {
    const old = was.get(id);
    const now = shell.el.getBoundingClientRect();
    if (!old || (old.left === now.left && old.top === now.top)) continue;
    const from = `translate(${old.left - now.left}px, ${old.top - now.top}px)`;
    shell.el.animate(
      [{ transform: from }, { transform: "none" }],
      { duration: 200, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }
}

/** Put the widgets in the page in the order of the arrangement, keeping where each was scrolled. */
function place() {
  const order = layout.map((it) => it.id).join("|");
  if (root.dataset.order === order) return;
  const tops = new Map([...shells].map(([id, shell]) => [id, shell.body.scrollTop]));
  for (const it of layout) root.append(shells.get(it.id).el);
  for (const [id, shell] of shells) shell.body.scrollTop = tops.get(id) ?? 0;
  root.dataset.order = order;
}

function startDrag(event, id) {
  const it = live(id);
  if (event.button !== 0 || it === undefined) return;
  event.preventDefault();
  const before = snapshot();
  const el = shells.get(id).el;
  el.classList.add("dragging");
  document.body.classList.add("is-dragging");
  let rest = 0;
  const move = (ev, dropped = false) => {
    // After a swap the widgets are still gliding: wait, or the same two would swap back and forth.
    // Where the widget is let go always counts, however fast the hand was.
    if (performance.now() < rest && !dropped) return;
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".widget");
    if (!over || over === el) return;
    const from = layout.indexOf(it);
    const to = layout.findIndex((each) => each.id === over.dataset.id);
    if (from === -1 || to === -1) return;
    layout.splice(from, 1);
    layout.splice(to, 0, it);
    glide(place);
    rest = performance.now() + 220;
  };
  const up = (ev) => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    el.classList.remove("dragging");
    document.body.classList.remove("is-dragging");
    move(ev, true);
    if (snapshot() !== before) save(before);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
}

function startResize(event, id) {
  const it = live(id);
  if (it === undefined) return;
  event.preventDefault();
  const before = snapshot();
  const el = shells.get(id).el;
  const gap = Number.parseFloat(getComputedStyle(root).columnGap) || 0;
  const column = (root.clientWidth + gap) / COLUMNS;
  const row = (Number.parseFloat(getComputedStyle(root).gridAutoRows) || 84) + gap;
  const start = { x: event.clientX, y: event.clientY, w: it.w, h: it.h };
  el.classList.add("resizing");
  const move = (ev) => {
    it.w = Math.min(COLUMNS, Math.max(2, Math.round(start.w + (ev.clientX - start.x) / column)));
    it.h = Math.min(TALLEST, Math.max(1, Math.round(start.h + (ev.clientY - start.y) / row)));
    size(el, it);
  };
  const up = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    el.classList.remove("resizing");
    if (snapshot() !== before) save(before);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
}

function size(el, it) {
  el.style.gridColumn = `span ${it.w}`;
  el.style.gridRow = `span ${it.h}`;
}

function nudge(id, by) {
  const it = live(id);
  const from = layout.indexOf(it);
  const to = from + by;
  if (from === -1 || to < 0 || to >= layout.length) return;
  const before = snapshot();
  layout.splice(from, 1);
  layout.splice(to, 0, it);
  glide(place);
  save(before);
}

function remove(id) {
  const before = snapshot();
  layout = layout.filter((each) => each.id !== id);
  save(before);
}

function shell({ id, type }) {
  const body = h("div", { class: "wbody" });
  const title = h("h3", {});
  const setting = h("span", { class: "setting" });
  const el = h("section", { class: `widget w-${type}`, "data-id": id },
    h("header", { class: "whead" },
      h("button", { class: "grip", title: "Trascina per spostare", "aria-label": "Sposta il riquadro",
        onpointerdown: (event) => startDrag(event, id) }, icon("grip")),
      title, setting,
      h("span", { class: "edit" },
        h("button", { class: "iconbtn", title: "Sposta prima", onclick: () => nudge(id, -1) }, icon("left")),
        h("button", { class: "iconbtn", title: "Sposta dopo", onclick: () => nudge(id, 1) }, icon("right")),
        h("button", { class: "iconbtn", title: "Togli il riquadro", onclick: () => remove(id) }, icon("x")))),
    body,
    h("button", {
      class: "resize", title: "Trascina per ridimensionare", "aria-label": "Ridimensiona il riquadro",
      onpointerdown: (event) => startResize(event, id),
    }, icon("size")));
  return { el, body, title, setting, drawnSetting: "" };
}

function drawTray() {
  tray.hidden = !editing;
  if (!editing) return;
  const add = (event, widget) => {
    const before = snapshot();
    const it = item(widget.type);
    layout.push(it);
    undo = before;
    drawBoard(lastCtx);
    shells.get(it.id).el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    // The press that added it goes on as a drag, so a widget can be carried straight to its place.
    startDrag(event, it.id);
    save();
  };
  const cards = CATALOGUE.map((widget) =>
    h("button", { class: "card", onpointerdown: (event) => add(event, widget) },
      h("b", {}, icon("plus"), widget.title), h("small", {}, widget.about)));
  const start = (preset) => {
    const before = snapshot();
    layout = preset.make();
    save(before);
  };
  const presets = Object.values(PRESETS).map((preset) =>
    h("button", { class: "ghost", onclick: () => start(preset) }, preset.label));
  const back = h("button", { class: "ghost", disabled: undo === null, onclick: () => {
    layout = JSON.parse(undo);
    undo = null;
    save();
  } }, "Annulla l'ultima modifica");
  tray.replaceChildren(
    h("div", { class: "trayhead" }, h("b", {}, "Componi la tua dashboard"),
      h("small", {}, "Trascina un riquadro dalla lista o dalla sua maniglia, ridimensionalo dall'angolo."),
      h("span", { class: "grow" }), h("small", {}, "Parti da:"), presets, back),
    h("div", { class: "cards" }, cards));
}

let lastCtx;

/** Draw every widget of the arrangement with the data of this moment. */
export function drawBoard(ctx) {
  lastCtx = ctx;
  document.body.classList.toggle("editing", editing);
  for (const [id, old] of shells) {
    if (layout.some((it) => it.id === id)) continue;
    old.el.remove();
    shells.delete(id);
  }
  for (const it of layout) {
    if (!shells.has(it.id)) shells.set(it.id, shell(it));
    const one = shells.get(it.id);
    const widget = byType[it.type];
    size(one.el, it);
    one.title.textContent = titleOf(it);
    const setOpt = (patch) => {
      const now = live(it.id);
      if (now === undefined) return;
      const before = snapshot();
      Object.assign(now.opt, patch);
      save(before);
    };
    const wanted = editing && widget.setting ? JSON.stringify(it.opt) : "";
    if (one.drawnSetting !== wanted) {
      one.setting.replaceChildren(wanted === "" ? "" : widget.setting(it.opt, setOpt));
      one.drawnSetting = wanted;
    }
    const top = one.body.scrollTop;
    try {
      widget.draw(one.body, ctx, it.opt, setOpt, it.id);
    } catch (error) {
      // One widget that cannot be drawn says so in its own place, and the others go on.
      console.error(error);
      one.body.replaceChildren(h(
        "p",
        { class: "empty" },
        h("b", {}, "Questo riquadro non si è potuto disegnare"),
        String(error),
      ));
    }
    one.body.scrollTop = one.body.dataset.stick === "end" ? one.body.scrollHeight : top;
  }
  place();
  drawTray();
}

/** Tie the board to its place in the page and to the tray widgets are added from. */
export function mountBoard(boardEl, trayEl) {
  root = boardEl;
  tray = trayEl;
}

/** Turn the composing of the board on or off. */
export function toggleEditing() {
  editing = !editing;
  changed();
  return editing;
}

/** Whether the board is being composed. */
export const isEditing = () => editing;
