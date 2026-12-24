// How one operation looks in a list. Each kind has its own shape, so that a command, a message, a
// timer and an error are told apart before a word is read.
import { GROUP, failed, gist, isRunning, runKey, titleOf } from "./derive.js";
import { clock, firstLine, h, icon, lasted, plain, rhythmOf } from "./format.js";
import { state } from "./store.js";

/** The groups of kinds: what they are called, and the colour each is drawn in. */
export const KINDS = {
  cmd: { label: "Commands", one: "Command" },
  tool: { label: "Tools", one: "Tool" },
  msg: { label: "Messages", one: "Message" },
  ask: { label: "Questions", one: "Question" },
  timer: { label: "Timers", one: "Timer" },
  news: { label: "Signals", one: "Signal" },
  note: { label: "Notes", one: "Agent note" },
  fail: { label: "Failed runs", one: "Failed run" },
};

/** How a run went, in words and in a tone the stylesheet colours. */
export const STATUS = {
  on: ["Running", "live"],
  wait: ["Needs you", "warn"],
  ko: ["Failed", "bad"],
  queued: ["Queued", "warn"],
  quiet: ["Silent", "mute"],
  paused: ["Paused", "mute"],
  ok: ["Succeeded", "good"],
};

/** How one operation ended: going, wait, ko, none (no result in the log) or ok. */
export function stateOf(op, view) {
  if (isRunning(op, view.runs)) return "going";
  if (view.asking.has(op.id)) return "wait";
  if (failed(op)) return "ko";
  const call = op.kind === "shell" || op.kind === "tool";
  if (call && op.output === undefined) return "none";
  return "ok";
}

/** How long a tool call took: from the call to its result, as the log recorded them. */
export const tookOf = (op) => (op.ended === undefined ? undefined : Math.max(0, op.ended - op.t));

const short = (value, most = 36) => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > most ? `${text.slice(0, most - 1)}…` : text;
};

function command(text) {
  // The program is what a person looks for first: it is set apart from its arguments.
  const line = firstLine(text, 220);
  const at = line.search(/\s/);
  const program = at === -1 ? line : line.slice(0, at);
  return h(
    "span",
    { class: "cmdline" },
    h("i", {}, "$ "),
    h("b", {}, program),
    at === -1 ? "" : line.slice(at),
  );
}

function toolCall(op) {
  const args = Object.entries(op.input ?? {}).slice(0, 3);
  const chips = args.map(([key, value]) => h("span", { class: "arg" }, h("i", {}, key), short(value)));
  return h("span", { class: "toolline" }, h("b", {}, op.text), chips);
}

const tag = (text, tone = "") => h("span", { class: `tag ${tone}` }, text);

/** The words of an operation, in the shape of its kind. */
export function words(op) {
  const line = firstLine(plain(op.text), 220);
  if (op.kind === "shell") return command(op.text);
  if (op.kind === "tool") return toolCall(op);
  if (op.kind === "message_in") return h(
    "span",
    { class: "prose" },
    tag(op.via ? `You · ${op.via}` : "You", "me"),
    line,
  );
  if (op.kind === "mail_in") return h("span", { class: "prose" }, tag("from another agent"), line);
  if (op.kind === "message_out") {
    const own = op.unasked ? tag("proactive") : "";
    return h("span", { class: "prose" }, tag(op.agent, "it"), own, line);
  }
  if (op.kind === "question") return h("span", { class: "prose" }, tag("asks you", "warn"), line);
  if (op.kind === "notice") return h("span", { class: "prose" }, tag("Iris told you", "warn"), line);
  if (op.kind === "timer") return h(
    "span",
    { class: "prose" },
    line,
    op.again ? tag(rhythmOf(op.again)) : "",
  );
  if (op.kind === "news") return h("span", { class: "prose" }, tag(op.from ?? "signal"), gist(op.text, 220));
  if (op.kind === "said") return h("span", { class: "prose note" }, line);
  if (op.kind === "failure") return h("span", { class: "errline" }, line || "Failed run");
  if (op.kind === "stop" || op.kind === "pause") return h("span", { class: "prose" }, titleOf(op));
  return h("span", { class: "prose note" }, "Conversation summarized. The agent continues from here.");
}

function tail(op, status, longest) {
  if (status === "going") return h("span", { class: "tail live" }, h("i", { class: "spin" }), "running");
  if (status === "wait") return h("span", { class: "tail warn" }, "needs you");
  if (status === "none") return h("span", { class: "tail" }, "no result");
  const took = tookOf(op);
  const wrong = took === undefined ? "failed" : `error · ${lasted(took)}`;
  const text = status === "ko" ? wrong : lasted(took);
  // The bar says how this call compares with the slowest one beside it.
  const width = took === undefined || longest <= 0 ? 0 : Math.max(3, Math.round((took / longest) * 64));
  const bar = width === 0 ? "" : h("i", { class: "bar", style: `width:${width}px` });
  return h("span", { class: `tail ${status === "ko" ? "bad" : ""}` }, text, bar);
}

/** One operation as a row that opens its detail. */
export function opRow(op, view, pick, longest = 0) {
  const status = stateOf(op, view);
  const group = GROUP[op.kind];
  const cls = [
    "op", `k-${group}`, `is-${status}`,
    state.picked === op.id ? "picked" : "", state.fresh.has(op.id) ? "fresh" : "",
  ];
  return h(
    "button",
    { class: cls.join(" "), "data-op": op.id, title: KINDS[group].one, onclick: () => pick(op.id) },
    h("span", { class: "node" }, icon(group)),
    h("span", { class: "time" }, clock(op.t)),
    h("span", { class: "words" }, words(op)),
    tail(op, status, longest),
  );
}

/** The steps of a run that pass the filters, oldest first, with the slowest call among them. */
export function stepsOf(run, view, keep) {
  const steps = run.ops.filter(keep).reverse();
  const longest = Math.max(0, ...steps.map((op) => tookOf(op) ?? 0));
  return { steps, longest };
}

/** The run an operation belongs to, as the view knows it. */
export const runOf = (op, view) => view.runs.get(runKey(op));
