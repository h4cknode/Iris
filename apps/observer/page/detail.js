// The panel that opens beside the board with everything the log holds about one operation.
import { GROUP, causeOf, failed, runKey } from "./derive.js";
import { big, clock, dayName, h, icon, lasted, rhythmOf } from "./format.js";
import { NAMES, draw, fields, kindOf } from "./render.js";
import { KINDS, STATUS, stateOf, tookOf, words } from "./rows.js";
import { changed, setFilter, state, whole } from "./store.js";

// Which way of showing the person chose for a piece of data, and which were read whole: both
// outlive a redraw, so that a change arriving from the log does not undo what they opened.
const chosen = new Map();
const wholes = new Map();

const OUTCOME = {
  going: "running: no result in the log yet", wait: "waiting for your reply", ko: "failed",
  none: "no result in the log", ok: "succeeded",
};

function copy(button, text) {
  const done = (word) => {
    button.textContent = word;
    setTimeout(() => button.replaceChildren(icon("copy"), "Copy"), 1400);
  };
  navigator.clipboard.writeText(text).then(() => done("Copied"), () => done("Copy failed"));
}

/** One piece of data with its title, a switch between ways of showing it, and a copy button. */
function section(op, name, title, text, more, prose) {
  const key = `${op.id}:${name}`;
  const full = wholes.get(key);
  const shown = full ?? text;
  const natural = kindOf(shown, prose);
  const kind = chosen.get(key) ?? natural;
  const ways = natural === "text" ? [] : [natural, "text"];
  const pick = (way) => {
    chosen.set(key, way);
    changed();
  };
  const tabs = ways.map((way) =>
    h(
      "button",
      { class: "way", "aria-pressed": String(way === kind), onclick: () => pick(way) },
      NAMES[way],
    ));
  const copier = h("button", { class: "way" }, icon("copy"), "Copy");
  copier.addEventListener("click", () => copy(copier, shown));
  const box = h(
    "section",
    { class: "data" },
    h("header", {}, h("h4", {}, title), tabs, copier),
    draw(shown, kind),
  );
  if (more > 0 && full === undefined) box.append(rest(op, name, key, shown.length, more));
  return box;
}

function rest(op, name, key, have, more) {
  const button = h("button", { class: "link" }, `Read full log entry (${big(more)} characters)`);
  button.addEventListener("click", async () => {
    button.textContent = "Reading log…";
    try {
      const all = await whole(op.id);
      const value = all[name];
      wholes.set(key, typeof value === "string" ? value : JSON.stringify(value, null, 2));
      changed();
    } catch (error) {
      button.textContent = String(error.message ?? error);
    }
  });
  return h("p", { class: "hint" }, `Showing the first ${big(have)} of ${big(more)} characters. `, button);
}

function tokens(op) {
  if (op.tokens === undefined) return null;
  const [input, output, cached] = op.tokens;
  const total = Math.max(1, input + output + cached);
  const part = (n, cls) => h("i", { class: cls, style: `width:${(n / total) * 100}%` });
  const bar = h("span", { class: "tokbar" }, part(cached, "cache"), part(input, "in"), part(output, "out"));
  const fresh = `${big(input)} new input · ${big(output)} output`;
  const said = `${fresh} · ${big(cached)} cached`;
  return h("span", {}, bar, h("small", {}, said));
}

function facts(op, view, run) {
  const status = stateOf(op, view);
  const took = tookOf(op);
  const when = `${dayName(op.t)} ${clock(op.t)}`;
  const openRun = () => setFilter({ run: run.key, kinds: new Set(), status: "", cause: "" });
  const rows = [
    ["Agent", op.agent],
    ["Time", when],
    took === undefined ? null : ["Duration", `${lasted(took)} (call to result)`],
    ["Status", OUTCOME[status]],
    failed(op) ? ["Reason", causeOf(op)] : null,
    op.via ? ["Channel", op.via] : null,
    op.from ? ["Source", op.from] : null,
    op.again ? ["Repeats", rhythmOf(op.again)] : null,
    op.state ? ["Log entry", op.state] : null,
    op.model ? ["Model", op.model] : null,
    op.tokens ? ["Tokens", tokens(op)] : null,
    ["Run", h("button", { class: "link", onclick: openRun }, `${run.title} · ${STATUS[run.status][0]}`)],
  ];
  return h(
    "dl",
    { class: "facts" },
    rows.filter(Boolean).map(([key, value]) => [h("dt", {}, key), h("dd", {}, value)]),
  );
}

function body(op) {
  const out = [];
  if (op.kind === "shell" && (op.text.length > 220 || op.text.includes("\n"))) {
    out.push(h("section", { class: "data" }, h("pre", { class: "command" }, op.text)));
  }
  if (op.kind === "tool") out.push(h(
    "section",
    { class: "data" },
    h("header", {}, h("h4", {}, "Parameters")),
    fields(op.input),
  ));
  if (op.kind === "shell" || op.kind === "tool") {
    if (op.output !== undefined) out.unshift(section(
      op,
      "output",
      "Result",
      op.output,
      op.outputMore ?? 0,
      false,
    ));
    return out;
  }
  if (op.text !== "") out.push(section(
    op,
    "text",
    op.kind === "failure" ? "Error" : "Text",
    op.text,
    op.more,
    true,
  ));
  return out;
}

/** The operations of the picked one's run, oldest first, to step through with the keyboard. */
export function neighbours(view) {
  const op = state.ops.get(state.picked);
  if (op === undefined) return [];
  return view.runs.get(runKey(op)).ops.filter((each) => !(each.kind === "said" && each.sent)).reverse();
}

/** Move the detail to the operation before or after, inside the same run. */
export function step(view, by) {
  const list = neighbours(view);
  const at = list.findIndex((op) => op.id === state.picked);
  const next = list[at + by];
  if (next === undefined) return;
  state.picked = next.id;
  changed();
}

/** Draw the panel for the picked operation, or hide it. */
export function drawDetail(panel, view) {
  const op = state.ops.get(state.picked);
  document.body.classList.toggle("with-detail", op !== undefined);
  if (op === undefined) {
    delete panel.dataset.op;
    panel.replaceChildren();
    return;
  }
  const group = GROUP[op.kind];
  const run = view.runs.get(runKey(op));
  const close = () => {
    state.picked = null;
    changed();
  };
  const top = panel.scrollTop;
  const same = panel.dataset.op === op.id;
  const nodes = same ? [...panel.querySelectorAll(".j-node")].map((node) => node.open) : [];
  const list = neighbours(view);
  const at = list.findIndex((each) => each.id === op.id);
  panel.dataset.op = op.id;
  panel.replaceChildren(
    h("header", { class: "dhead" },
      h("span", { class: `kind k-${group}` }, icon(group), KINDS[group].one),
      h("span", { class: "grow" }),
      at < 0 ? "" : h("small", {}, `Step ${at + 1} of ${list.length}`),
      h(
        "button",
        { class: "iconbtn", disabled: at <= 0, title: "Previous step (k)", onclick: () => step(view, -1) },
        icon("left"),
      ),
      h(
        "button",
        { class: "iconbtn", disabled: at === list.length - 1, title: "Next step (j)",
          onclick: () => step(view, 1) },
        icon("right"),
      ),
      h("button", { class: "iconbtn", title: "Close (Esc)", onclick: close }, icon("x"))),
    h("div", { class: `dtitle k-${group}` }, words(op)),
    ...body(op),
    facts(op, view, run),
  );
  // The same operation redrawn stays where the person was reading; a new one starts from the top.
  panel.querySelectorAll(".j-node").forEach((node, i) => {
    if (i < nodes.length) node.open = nodes[i];
  });
  panel.scrollTop = same ? top : 0;
}
