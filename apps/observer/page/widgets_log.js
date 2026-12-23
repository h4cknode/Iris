// Widgets that answer "what did it do": the log run by run with its steps, and the conversation
// between the person and the agent.
import { causeOf, failed, matches, reasonOf } from "./derive.js";
import { dayName, h, hm, icon, lasted, many } from "./format.js";
import { draw as drawData, kindOf } from "./render.js";
import { STATUS, opRow, stepsOf } from "./rows.js";
import { changed, setFilter, state } from "./store.js";

/** How many rows a list draws before the person asks for more. */
const PAGE = 40;
// How far each list was opened, by widget: it outlives a redraw, not a reload.
const shown = new Map();
const more = (id, list) => {
  const grow = () => {
    shown.set(id, (shown.get(id) ?? PAGE) + PAGE);
    changed();
  };
  const left = list.length - (shown.get(id) ?? PAGE);
  const label = `Show ${Math.min(PAGE, left)} more rows`;
  return left > 0 ? h("button", { class: "ghost", onclick: grow }, label) : "";
};

function narrowed() {
  const f = state.filter;
  return f.kinds.size > 0 || f.status !== "" || f.q !== "" || f.run !== "";
}

/** The reason a run failed for, or "" when it did not fail as a whole. */
function whyOf(run) {
  if (run.status !== "ko") return "";
  const bad = badOf(run);
  return bad ? causeOf(bad) : "";
}
const badOf = (run) => run.ops.find((op) => failed(op) && op.kind !== "shell" && op.kind !== "tool");

function count(n, glyph, cls, title) {
  return n === 0 ? "" : h("span", { class: cls, title }, icon(glyph), String(n));
}

function runHead(run, open) {
  const [label, tone] = STATUS[run.status];
  const took = run.status === "on" ? "running" : lasted((run.end ?? run.start) - run.start);
  const toggle = () => {
    const exceptions = narrowed() ? state.collapsed : state.open;
    if (!exceptions.delete(run.key)) exceptions.add(run.key);
    changed();
  };
  const who = state.agents.length > 1 ? h("b", { class: "runwho" }, run.agent) : "";
  const again = run.again ? h("span", { class: "tag" }, run.again) : "";
  return h("button", { class: "runhead", title: run.title, "aria-expanded": String(open), onclick: toggle },
    h("i", { class: `dot t-${tone}` }),
    h("span", { class: "time" }, hm(run.start)),
    h("span", { class: "runtitle" }, who, again, run.title),
    h("span", { class: "runmeta" },
      count(run.cmds, "cmd", "k-cmd", "commands"),
      count(run.tools, "tool", "k-tool", "tool calls"),
      h("span", {}, took)),
    h("span", { class: "outcome" },
      count(run.toolErrors, "fail", "t-warn", "failed commands or tools"),
      h("span", { class: `pill t-${tone}` }, label)),
    h("span", { class: "chev" }, icon("chev")));
}

function streak(entry) {
  const show = () => setFilter({ cause: entry.why, kinds: new Set(), status: "" });
  const times = `${entry.n} consecutive runs`;
  return h("article", { class: "run s-ko" },
    h("button", { class: "runhead", onclick: show, title: "Show individual runs" },
      h("i", { class: "dot t-bad" }),
      h("span", { class: "time" }, hm(entry.to)),
      h("span", { class: "runtitle" }, reasonOf(badOf(entry.run))),
      h("span", { class: "runmeta" }, h("span", {}, `since ${hm(entry.from)}`)),
      h("span", { class: "pill t-bad" }, times),
      h("span", { class: "chev" }, icon("chev"))));
}

/** Everything the agents did, run by run. Runs that fail in a row for one reason are one row. */
export const activity = {
  type: "activity", title: "Activity", w: 8, h: 6,
  about: "Open a run to see its steps. Select any step for details.",
  draw(body, { view, pick }, opt, setOpt, id) {
    const keys = [];
    const seen = new Set();
    for (const op of view.rows) {
      const key = op.run || `alone:${op.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
    const narrow = narrowed();
    const list = [];
    for (const key of keys) {
      const run = view.runs.get(key);
      // One by one once the person asked for a reason or a kind: then each run is what they came for.
      const why = narrow || state.filter.cause !== "" ? "" : whyOf(run);
      const last = list.at(-1);
      if (why !== "" && last && last.why === why) {
        last.n += 1;
        last.from = run.start;
        continue;
      }
      list.push({ run, why, n: 1, to: run.start, from: run.start });
    }
    const out = [];
    let day = "";
    for (const entry of list.slice(0, shown.get(id) ?? PAGE)) {
      const name = dayName(entry.to);
      if (name !== day) out.push(h("div", { class: "day" }, name));
      day = name;
      if (entry.n > 1) {
        out.push(streak(entry));
        continue;
      }
      const run = entry.run;
      const open = narrow ? !state.collapsed.has(run.key) : state.open.has(run.key);
      const article = h(
        "article",
        { class: `run s-${run.status} ${open ? "open" : ""}` },
        runHead(run, open),
      );
      if (open) {
        const { steps, longest } = stepsOf(run, view, (op) => matches(op, view));
        const hidden = run.ops.length - steps.length;
        const left = `${many(hidden, "step hidden", "steps hidden")} by filters.`;
        const note = hidden > 0 && narrow ? h("p", { class: "hint" }, left) : "";
        const rows = steps.map((op) => opRow(op, view, pick, longest));
        article.append(h("div", { class: "steps" }, rows, note));
      }
      out.push(article);
    }
    if (out.length === 0) out.push(h(
      "p",
      { class: "empty" },
      h("b", {}, "Nothing to show"),
      "No operations match the filters in this period.",
    ));
    body.replaceChildren(h("div", { class: "log" }, out, more(id, list)));
  },
};

const TALK = new Set(["message_in", "message_out", "question", "mail_in"]);

function bubble(op, view, pick) {
  const mine = op.kind === "message_in";
  const run = view.runs.get(op.run || `alone:${op.id}`);
  const work = run.cmds + run.tools;
  const link = mine ? "" : h("button", {
    class: "link", onclick: () => setFilter({ run: run.key, kinds: new Set(), status: "", cause: "" }),
  }, work === 0 ? "view run" : `${many(work, "operation", "operations")} before this reply`);
  const who = mine ? `You${op.via ? ` · ${op.via}` : ""}` : op.agent;
  const notes = [
    who,
    hm(op.t),
    op.unasked ? "proactive" : "",
    op.kind === "question" ? "asks you" : "",
  ];
  const waits = view.asking.has(op.id) ? h("span", { class: "tag warn" }, "waiting for reply") : "";
  const state_ = op.state === "failed" ? h("span", { class: "tag bad" }, "unprocessed") : "";
  return h("div", { class: `said ${mine ? "me" : "it"} ${op.kind === "question" ? "ask" : ""}` },
    h("div", { class: "bubble", role: "button", tabindex: "0", onclick: () => pick(op.id) },
      drawData(op.text || "(no text)", kindOf(op.text, true)),
      op.more > 0 ? h("p", { class: "hint" }, "Open to read the full message.") : ""),
    h("div", { class: "under" },
      notes.filter(Boolean).join(" · "), waits, state_, link ? " · " : "", link));
}

/** What the person and the agent wrote to each other, oldest first, each with the run behind it. */
export const conversation = {
  type: "conversation", title: "Conversation", w: 6, h: 6,
  about: "Your messages and replies in order, including the work behind each reply.",
  draw(body, { view, pick }, opt, setOpt, id) {
    const f = state.filter;
    const q = f.q.toLowerCase();
    const mine = (op) => f.agents.size === 0 || f.agents.has(op.agent);
    const has = (op) => q === "" || op.text.toLowerCase().includes(q);
    const inRun = (op) => f.run === "" || (op.run || `alone:${op.id}`) === f.run;
    const said = view.scope.filter((op) => TALK.has(op.kind) && mine(op) && has(op) && inRun(op));
    if (said.length === 0) {
      body.replaceChildren(h(
        "p",
        { class: "empty" },
        h("b", {}, "No messages"),
        "No messages exchanged in this period.",
      ));
      return;
    }
    const out = [more(id, said)];
    let day = "";
    for (const op of said.slice(0, shown.get(id) ?? PAGE).reverse()) {
      const name = dayName(op.t);
      if (name !== day) out.push(h("div", { class: "day" }, name));
      day = name;
      out.push(bubble(op, view, pick));
    }
    // A chat is read from its end: it stays at the newest unless the person scrolled up to read.
    const fromEnd = body.scrollHeight - body.scrollTop - body.clientHeight;
    const atEnd = fromEnd < 60 || body.dataset.drawn === undefined;
    body.replaceChildren(h("div", { class: "chat" }, out));
    body.dataset.drawn = "yes";
    // The board puts every widget back where it was scrolled, unless the widget asks for its end.
    body.dataset.stick = atEnd ? "end" : "";
  },
};
