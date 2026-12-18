/** Render a portable snapshot. All data is text, including model-authored fields and tool results. */
import type { Operation } from "../../apps/observer/operations.ts";
import type { Block } from "./view.ts";

type Cell = string | number;
export type Evidence = {
  title: string;
  source: unknown;
  rows: Cell[][];
};
export type Page = {
  label: string;
  blocks: Block[];
  selected: boolean;
  evidence: Record<string, Evidence>;
};
export type Report = {
  name: string;
  title: string;
  subtitle: string;
  status: string;
  steps: [number, string, string][];
  pages: Page[];
  ops: Operation[];
  check?: Evidence;
};

const esc = (value: unknown) => Bun.escapeHTML(String(value));
const json = (value: unknown) => `<pre>${esc(JSON.stringify(value, null, 2))}</pre>`;
const clock = (t: number) => new Date(t).toISOString().slice(11, 19);
const paired = (rows: Cell[][]) => rows.map(([name, value]) =>
  `<p><b>${esc(name)}</b>${esc(value)}</p>`).join("");
function table(rows: Cell[][]) {
  return `<div class="scroll"><table>${rows.map(row =>
    `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("")}</table></div>`;
}

const render: Record<Block[0], (rows: Cell[][]) => string> = {
  table, checks: table, decision: paired,
  diff: rows => rows.map(([a, b]) =>
    `<pre class="minus">− ${esc(a)}</pre><pre class="plus">+ ${esc(b)}</pre>`).join(""),
  matrix: rows => `<div class="matrix">${rows.map(([id, status]) =>
    `<span class="${status === 200 ? "good" : "bad"}" title="${esc(id)}">${esc(status)}</span>`).join("")}</div>`,
  comparison: rows => `<div class="compare">${rows.map(([name, value]) =>
    `<div><small>${esc(name)}</small><strong>${esc(value)}</strong></div>`).join("")}</div>`,
  topology: rows => `<div class="nodes">${rows.map(([name, status, n]) =>
    `<div><i>${esc(status)}</i><b>${esc(name)}</b><small>${esc(n)} responses</small></div>`).join("")}</div>`,
};

function panels(page: Page, index: number) {
  const panels = page.blocks.map(([type, query]) => {
    const data = page.evidence[query]!;
    return `<article><h2>${esc(data.title)}</h2>${render[type](data.rows)}
      <details><summary>Source · ${esc(query)}</summary>${json(data.source)}</details></article>`;
  });
  return `<section class="page p${index}"><div class="kicker">
    ${page.selected ? "View composed by Iris" : "Default view · missing or invalid selection"} · ${panels.length} panels</div>
    ${panels.join("")}</section>`;
}

function operation(op: Operation) {
  const failed = op.error || op.kind === "failure";
  const name = op.kind === "tool" ? op.text : op.kind;
  const detail = op.kind === "tool" ? op.input?.path ?? "" : op.text;
  return `<details class="operation ${failed ? "error" : ""}"><summary><time>${clock(op.t)}</time>
    <b>${esc(name)}</b><span>${esc(detail)}</span>${failed ? "Error" : "+"}</summary>${json(op)}</details>`;
}

const logo = `<svg viewBox="0 0 60 60" width="37" height="37" aria-hidden="true">
  ${Array.from({ length: 24 }, (_, i) => `<path d="M30,3 Q47,13 39,26" fill="none"
    stroke="currentColor" stroke-width="2" transform="rotate(${i * 15} 30 30)"/>`).join("")}</svg>`;

export function report(data: Report, css: string) {
  const calls = data.ops.filter(op => op.kind === "tool");
  const errors = data.ops.filter(op => op.error || op.kind === "failure");
  const first = data.steps[0]![0];
  const seconds = ((data.steps.at(-1)![0] - first) / 1000).toFixed(1);
  const timeline = data.steps.map(([at, action, actor]) =>
    `<li><time>${clock(at)}</time><b>${esc(action)}</b><small>${esc(actor)}</small></li>`).join("");
  const tabs = data.pages.map(({ label }, i) =>
    `<input id="t${i}" type="radio" name="page" ${i === 0 ? "checked" : ""}>
    <label for="t${i}">0${i + 1} &nbsp; ${esc(label)}</label>`).join("");
  const selectors = data.pages.map((_, i) => `#t${i}:checked ~ .p${i}{display:block}`).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Iris · ${esc(data.name)}</title><style>${css}${selectors}</style>
<header><div>${logo}<b>Iris</b> Observer <span> / &nbsp; ${esc(data.name)}</span></div>
<a href="#log">Operation log ↓</a></header>
<main><div class="kicker">Docker lab &nbsp; / &nbsp; Recorded run &nbsp; / &nbsp; Synthetic data</div>
<h1>${esc(data.title)}</h1><div class="subtitle">${esc(data.subtitle)}</div>
<nav><strong>✓ ${esc(data.status)}</strong><span>${seconds}s</span>
<span>${calls.length} tool calls</span><a href="#log" class="${errors.length ? "error" : ""}">
${errors.length} ${errors.length === 1 ? "operation failed" : "operations failed"}</a></nav>
${data.check ? `<article><h2>${esc(data.check.title)}</h2>${paired(data.check.rows)}
<details><summary>Calculation inputs</summary>${json(data.check.source)}</details></article>` : ""}
<div class="layout"><div class="tabs">${tabs}${data.pages.map(panels).join("")}</div>
<aside><div class="kicker">Activity · UTC &nbsp; / &nbsp; ${new Date(first).toISOString().slice(0, 10)}</div>
<ol>${timeline}</ol></aside></div>
<footer id="log"><h2>Operation log · ${data.ops.length}</h2>
<p>Recorded inputs and results. Long entries may be clipped in the snapshot.</p>
${data.ops.map(operation).join("")}</footer></main></html>`;
}
