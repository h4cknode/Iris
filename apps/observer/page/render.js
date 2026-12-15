// How a piece of data is shown, by what it is: a JSON value opens as a tree, a list of alike
// objects as a table, a diff in its colours, a program's output line by line with failures marked,
// and a message as the formatted text it was written as. Any of them can be read as plain text.
import { h } from "./format.js";

/** The most lines of a long text drawn before the person asks for the rest. */
const LINES = 60;
/** The most rows of a table drawn at once. */
const ROWS = 100;

function parsed(text) {
  const start = text.trimStart()[0];
  if (start !== "{" && start !== "[") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const flat = (value) => value === null || typeof value !== "object";

function isTable(value) {
  if (!Array.isArray(value) || value.length < 2) return false;
  const keys = value[0] !== null && typeof value[0] === "object" ? Object.keys(value[0]) : [];
  if (keys.length === 0 || keys.length > 8) return false;
  return value.every((row) => row !== null && typeof row === "object" && !Array.isArray(row)
    && Object.keys(row).every((key) => keys.includes(key)) && Object.values(row).every(flat));
}

/** What a text is: json, table, diff, markdown, log or text. `prose` says a person or model wrote it. */
export function kindOf(text, prose = false) {
  const value = parsed(text);
  const holds = value !== undefined && typeof value === "object" && value !== null;
  if (holds) return isTable(value) ? "table" : "json";
  if (/^(diff --git |@@ -\d|--- a\/|\+\+\+ b\/)/m.test(text)) return "diff";
  // Words a person or a model wrote are set as writing, whether or not they use any formatting.
  if (prose) return "markdown";
  return text.includes("\n") ? "log" : "text";
}

/** What each way of showing is called, for the switch above a piece of data. */
export const NAMES = {
  json: "Albero", table: "Tabella", diff: "Diff", markdown: "Formattato", log: "Righe", text: "Testo",
};

function scalar(value) {
  if (value === null) return h("span", { class: "j-null" }, "null");
  if (typeof value === "string") {
    const long = value.length > 300 || value.includes("\n");
    return h("span", { class: `j-str ${long ? "long" : ""}` }, value);
  }
  return h("span", { class: `j-${typeof value}` }, String(value));
}

function tree(value, depth) {
  if (flat(value)) return scalar(value);
  const entries = Array.isArray(value) ? value.map((item, at) => [at, item]) : Object.entries(value);
  const what = Array.isArray(value) ? `${entries.length} elementi` : `${entries.length} campi`;
  if (entries.length === 0) return h("span", { class: "j-null" }, Array.isArray(value) ? "[]" : "{}");
  const rows = entries.map(([key, item]) =>
    h("div", { class: "j-row" }, h("span", { class: "j-key" }, String(key)), tree(item, depth + 1)));
  // Two levels are open at first: deeper ones wait for a click, so a large value stays readable.
  return h("details", { class: "j-node", open: depth < 2 }, h("summary", {}, what), rows);
}

function table(rows) {
  const keys = Object.keys(rows[0]);
  const head = h("tr", {}, keys.map((key) => h("th", {}, key)));
  const body = rows.slice(0, ROWS).map((row) => h(
    "tr",
    {},
    keys.map((key) => h("td", {}, scalar(row[key] ?? null))),
  ));
  const cut = `Mostrate le prime ${ROWS} righe di ${rows.length}.`;
  const rest = rows.length > ROWS ? h("p", { class: "hint" }, cut) : "";
  return h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, head), h("tbody", {}, body)), rest);
}

function diffLine(line) {
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("diff --git") || line.startsWith("+++") || line.startsWith("---")) return "file";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "";
}

function logLine(line) {
  // Words a program uses for trouble and for success, as whole words, so "0 fail" is not an alarm.
  const trouble = /\b(error|errore|exception|traceback|fatal|denied|refused)\b|✗/i;
  const counted = /\b[1-9]\d* (fail|failed|errors?)\b/i;
  if (trouble.test(line) || counted.test(line)) return "bad";
  if (/\bwarn(ing)?\b/i.test(line)) return "warn";
  if (/✓|\b\d+ pass(ed)?\b|\bsuccess(ful)?\b|\bok\b/i.test(line)) return "good";
  return "";
}

function lines(text, classOf) {
  const all = text.split("\n");
  const box = h("div", { class: "lines" });
  const draw = (list) => list.map((line) => h("div", { class: `ln ${classOf(line)}` }, line || " "));
  box.append(...draw(all.slice(0, LINES)));
  if (all.length > LINES) {
    const more = h("button", { class: "link" }, `Mostra le altre ${all.length - LINES} righe`);
    more.addEventListener("click", () => more.replaceWith(...draw(all.slice(LINES))));
    box.append(more);
  }
  return box;
}

function inline(text) {
  // Bold and code only: a link is left as written, so nothing here can be clicked to another site.
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return h("b", {}, part.slice(2, -2));
    const code = part.startsWith("`") && part.endsWith("`") && part.length > 2;
    if (code) return h("code", {}, part.slice(1, -1));
    return part;
  });
}

function markdown(text) {
  const box = h("div", { class: "md" });
  const blocks = text.split(/```/);
  blocks.forEach((block, at) => {
    if (at % 2 === 1) {
      // Inside a fence: the first line may name a language, the rest is code as written.
      const code = block.replace(/^[a-z0-9_-]*\n/i, "");
      box.append(h("pre", {}, code.replace(/\n$/, "")));
      return;
    }
    let list = null;
    for (const line of block.split("\n")) {
      const item = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
      const head = /^#{1,4}\s+(.*)$/.exec(line);
      if (item) {
        list ??= box.appendChild(h("ul", {}));
        list.append(h("li", {}, inline(item[1])));
        continue;
      }
      list = null;
      if (head) box.append(h("h4", {}, inline(head[1])));
      else if (line.trim() !== "") box.append(h("p", {}, inline(line)));
    }
  });
  return box;
}

/** Draw `text` as `kind`. An unknown kind, or data that no longer parses, is drawn as plain text. */
export function draw(text, kind) {
  const value = kind === "json" || kind === "table" ? parsed(text) : undefined;
  if (kind === "table" && isTable(value)) return table(value);
  if (kind === "json" && value !== undefined) return h("div", { class: "json" }, tree(value, 0));
  if (kind === "diff") return lines(text, diffLine);
  if (kind === "log") return lines(text, logLine);
  if (kind === "markdown") return markdown(text);
  return lines(text, () => "");
}

/** The fields of a tool's input, each shown by what it holds. */
export function fields(input) {
  const entries = Object.entries(input ?? {});
  if (entries.length === 0) return h("p", { class: "hint" }, "Nessun parametro.");
  return h("dl", { class: "fields" }, entries.map(([key, value]) => {
    const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
    const kind = typeof value === "string" ? kindOf(value) : "json";
    const shown = text.includes("\n") || kind === "json" ? draw(text, kind) : h("code", {}, text);
    return [h("dt", {}, key), h("dd", {}, shown)];
  }));
}
