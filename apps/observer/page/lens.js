// A run is one spoke, not one minute. Pin the run, not its offset, when new work arrives.
import { GROUP, failed, runKey } from "./derive.js";
import { clock, dayName, firstLine, h, lasted, many, plain } from "./format.js";
import { KINDS, STATUS, opRow, stepsOf, tookOf } from "./rows.js";
import { changed, state } from "./store.js";

const SIZE = 72;
const arc = Math.PI * 5 / 3;
const start = -Math.PI / 6;
const point = (a, r) => [r * Math.cos(a), r * Math.sin(a)];
let pinned = null;
let keys = [];
let at = 0;
let dragging = false;
let focus = null;
let steps = [];
let index = 0;
let wasLive = false;
const wheel = h("canvas", { width: 1100, height: 1100, "aria-hidden": "true" });
const center = h("button", { class: "pupil", onclick: () => {
  if (focus === null) {
    wasLive = pinned === null;
    pinned = keys[at];
    focus = steps[0].id;
  } else {
    focus = null;
    if (wasLive && at === 0) pinned = null;
  }
  state.picked = null;
  changed();
} });
const dial = h("div", { class: "dial" }, wheel, center);
const page = h("article", { class: "folio" });
const cap = h("div", { class: "cap" });
dial.append(cap);
const number = (n) => String(n).padStart(2, "0");

function seek(index) {
  if (focus !== null) {
    if (!steps[index] || steps[index].id === focus) return;
    focus = steps[index].id;
  } else {
    if (!keys[index] || keys[index] === pinned) return;
    pinned = keys[index];
  }
  state.picked = null;
  changed();
}

function scrub(event) {
  const box = wheel.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width - .5;
  const y = (event.clientY - box.top) / box.height - .5;
  if (Math.hypot(x, y) < .19) return;
  const turn = (start - Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI);
  if (turn > arc + .04) return;
  const pos = focus === null ? at : index;
  const offset = pos - pos % SIZE;
  const count = Math.min(SIZE, (focus === null ? keys : steps).length - offset);
  const fraction = focus === null ? turn / arc : 1 - turn / arc;
  seek(offset + Math.max(0, Math.min(count - 1, Math.round(fraction * (count - 1)))));
}

wheel.onpointerdown = (event) => {
  wheel.setPointerCapture(event.pointerId);
  dragging = true;
  scrub(event);
};
wheel.onpointermove = (event) => {
  if (dragging) scrub(event);
};
wheel.onlostpointercapture = () => { dragging = false; };

function engrave(runs, selected, now) {
  const ctx = wheel.getContext("2d");
  ctx.setTransform(2, 0, 0, 2, 550, 550);
  ctx.clearRect(-275, -275, 550, 550);
  const color = (name) => getComputedStyle(wheel).getPropertyValue(`--${name}`).trim();
  const ink = color("ink");
  const accent = color("iris");
  const warn = color("warn");
  const bad = color("bad");
  function line(width, opacity, tone = ink) {
    ctx.lineWidth = width;
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = tone;
    ctx.stroke();
  }
  for (const radius of [106, 110, 180, 237, 257]) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, start - arc, start);
    line(.7, .28);
  }
  for (let i = 0; i <= 240; i++) {
    const angle = start - arc * i / 240;
    ctx.beginPath();
    ctx.moveTo(...point(angle, 246));
    ctx.lineTo(...point(angle, i % 10 ? 250 : 257));
    line(i % 10 ? .8 : 1.3, .65);
  }
  // The fine strands belong to the instrument. Only outer bars represent history.
  for (let i = 0; i <= 120; i++) {
    const a = start - arc * i / 120;
    ctx.beginPath();
    ctx.moveTo(...point(a, 176));
    ctx.quadraticCurveTo(...point(a - .08, 126), ...point(a - .39, 114));
    line(1, focus === null ? .24 : .1, accent);
  }
  const ms = runs.map((r) => Math.max(0, (r.end ?? now) - r.start));
  const longest = Math.max(...ms, 1);
  const spacing = arc / Math.max(1, runs.length - 1);
  runs.forEach((run, i) => {
    const a = start - spacing * (focus === null ? i : runs.length - 1 - i);
    const active = i === selected;
    const issue = run.status === "ko" || run.toolErrors;
    const normal = active ? accent : ink;
    const tone = issue ? bad : ["queued", "wait"].includes(run.status) ? warn : normal;
    if (focus !== null) {
      const half = spacing * .475;
      const left = Math.max(start - arc, a - half);
      const right = Math.min(start, a + half);
      ctx.beginPath();
      ctx.arc(0, 0, 145, left, right);
      line(active ? 54 : 32, active ? .28 : .09, tone);
      ctx.beginPath();
      ctx.arc(0, 0, 172, left, right);
      line(active ? 4 : 1, .9, tone);
    }
    const span = 5 + ms[i] / longest * 50;
    const width = Math.min(10, spacing * 120);
    ctx.beginPath();
    ctx.moveTo(...point(a, 181));
    ctx.lineTo(...point(a, 181 + span));
    line(width, active || tone !== ink ? 1 : .62, tone);
    // Each filament inside a spoke is one call, up to six.
    const calls = Math.min(6, run.cmds + run.tools);
    for (let k = 0; k <= calls; k++) {
      const b = a + k * Math.min(.01, spacing / 8);
      ctx.beginPath();
      ctx.moveTo(...point(b, 176));
      ctx.quadraticCurveTo(...point(b - .08, 126), ...point(b - .39, 114));
      line(k === 0 ? 1.6 : .8, active ? 1 : .46, tone);
    }
    if (!active) return;
    ctx.beginPath();
    ctx.moveTo(...point(a, 111));
    ctx.lineTo(...point(a, 264));
    line(2, 1, tone);
    ctx.beginPath();
    ctx.arc(...point(a, 264), 6, 0, Math.PI * 2);
    ctx.fillStyle = tone;
    ctx.fill();
  });
}

function control(text, action, disabled = false) {
  return h("button", { onclick: action, disabled }, text);
}

const older = control("← Older", () => turnLens(1));
const newer = control("Newer →", () => turnLens(-1));
const follow = control("Follow live", () => {
  focus = null;
  pinned = null;
  state.picked = null;
  changed();
});
const turn = h("div", { class: "turn" }, older, follow, newer);
const scale = h("div", { class: "scale" });
const instrument = h("section", { class: "instrument" }, dial, turn, scale);

/** Arrow keys move along the filtered runs without changing the time filter. */
export function turnLens(by) {
  seek(focus === null ? at + by : index - by);
}

function read(run, view, pick, visible) {
  const { steps, longest } = stepsOf(run, view, (op) => !(op.kind === "said" && op.sent));
  const [status, tone] = STATUS[run.status];
  const end = steps.at(-1);
  const lead = steps.find((op) => op.id === focus) ?? steps.findLast((op) => view.asking.has(op.id))
    ?? (run.open ? end : steps.findLast(failed))
    ?? steps.findLast((op) => op.kind === "message_out") ?? end;
  const reply = lead.kind === "message_out";
  const body = plain(lead.text).trim();
  const sentence = reply && body.match(/^.{15,100}?[.!?](?=\s)/)?.[0];
  const words = sentence || firstLine(body, 104) || run.title;
  const rest = sentence ? body.slice(sentence.length) : body.slice(body.indexOf("\n") + 1);
  const summary = reply && rest !== body ? firstLine(rest, 170) : "";
  const source = run.woke;
  const trigger = source.kind === "news" ? source.from || "Program event"
    : source.kind === "timer" ? "Timer" : source.kind === "message_in" ? "You" : KINDS[GROUP[source.kind]].one;
  const kind = KINDS[GROUP[lead.kind]].one;
  const tag = reply ? (lead.unasked ? "Proactive message" : "Reply") : failed(lead) ? "Failure" : kind;
  const label = visible.length < steps.length ? `${visible.length} of ${steps.length} steps` : "Steps";
  const trace = h("div", { class: "trace" }, visible.map((op) => opRow(op, view, pick, longest)));
  const top = page.dataset.key === run.key ? page.querySelector(".trace")?.scrollTop : null;
  page.dataset.key = run.key;
  const elapsed = lasted(Math.max(0, (run.end ?? view.now) - run.start));
  page.replaceChildren(
    h("div", { class: "byline" },
      h("span", { class: "source" }, trigger, " → ", run.agent),
      h("b", { class: `t-${tone}` }, run.status === "ok" ? "Run complete" : status)),
    h("button", { class: words.length > 62 ? "headline long" : "headline",
      onclick: () => pick(lead.id), title: `Open ${tag.toLowerCase()}` },
      h("small", {}, dayName(run.start), " · ", tag, " ↗"), words),
    summary ? h("p", { class: "origin" }, summary)
      : lead.id !== source.id ? h("p", { class: "origin" }, run.title) : "",
    h("div", { class: "byline" }, label, h("span", {}, elapsed)),
    trace,
  );
  trace.scrollTop = top ?? (run.open ? trace.scrollHeight : 0);
  if (focus !== null) {
    const row = trace.children[index];
    row.classList.add("reading");
    trace.scrollTop = row.offsetTop - (trace.clientHeight - row.offsetHeight) / 2;
  }
}

/** Draw the same filtered history as the board, with one run opened for reading. */
export function drawLens(root, view, pick) {
  keys = [...new Set(view.rows.map(runKey))];
  if (!keys.length) {
    pinned = null;
    focus = null;
    root.replaceChildren(h("p", { class: "empty" }, "No matching runs in this period."));
    return;
  }
  if (!instrument.isConnected) root.replaceChildren(instrument, page);
  at = pinned === null ? 0 : keys.indexOf(pinned);
  if (at < 0) {
    focus = null;
    pinned = null;
    at = 0;
  }
  steps = view.rows.filter((op) => runKey(op) === keys[at]).reverse();
  index = steps.findIndex((op) => op.id === focus);
  if (index < 0) focus = null;
  const zoom = focus !== null;
  const pos = zoom ? index : at;
  const total = zoom ? steps.length : keys.length;
  const from = pos - pos % SIZE;
  const run = view.runs.get(keys[at]);
  const marks = zoom ? steps.slice(from, from + SIZE).map((op) => ({
    start: op.t, end: op.ended ?? op.t, cmds: 0, tools: 0,
    status: failed(op) ? "ko" : view.asking.has(op.id) ? "wait" : "ok",
  })) : keys.slice(from, from + SIZE).map((key) => view.runs.get(key));
  engrave(marks, pos - from, view.now);
  const op = steps[index];
  const unit = zoom ? "Step" : "Run";
  center.replaceChildren(h("small", {}, `${unit} ${number(pos + 1)} / ${total}`),
    h("strong", {}, clock(zoom ? op.t : run.start)), h("small", {}, zoom ? "Back to run" : "Explore steps"));
  const errors = zoom ? Number(failed(op)) : run.toolErrors;
  cap.className = errors ? "cap t-bad" : "cap";
  const duration = zoom ? tookOf(op) : (run.end ?? view.now) - run.start;
  const text = duration === undefined ? KINDS[GROUP[op.kind]].one : lasted(Math.max(0, duration));
  cap.textContent = errors ? many(errors, "error", "errors") : text;
  older.textContent = zoom ? "← Previous" : "← Older";
  newer.textContent = zoom ? "Next →" : "Newer →";
  older.disabled = zoom ? pos === 0 : pos === total - 1;
  newer.disabled = zoom ? pos === total - 1 : pos === 0;
  follow.textContent = pinned === null ? "Following live" : "Follow live";
  follow.disabled = pinned === null;
  const end = from + marks.length;
  scale.replaceChildren(control("−72", () => seek(from - SIZE), from === 0),
    h("span", {}, `Drag along ${unit.toLowerCase()}s ${from + 1}–${end} · length shows duration`),
    control("+72", () => seek(end), end >= total));
  scale.querySelectorAll("button").forEach((button) => { button.hidden = total <= SIZE; });
  read(run, view, pick, steps);
}
