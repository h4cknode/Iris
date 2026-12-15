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
  type: "problems", title: "Problemi per causa", w: 4, h: 4,
  about: "Ciò che è fallito, raggruppato per motivo: quante volte, da quando, l'ultima volta.",
  draw(body, { view }) {
    const causes = view.causes.filter((entry) => inAgents(entry.last));
    if (causes.length === 0) {
      body.replaceChildren(empty("Nessun problema", "Niente è fallito in questo periodo."));
      return;
    }
    const most = causes[0].n;
    body.replaceChildren(h("div", { class: "ranks" }, causes.map((entry) => {
      const note = `da ${stamp(entry.first.t)} · ultima ${ago(view.now - entry.last.t)} fa`;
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
  type: "tools", title: "Tool più usati", w: 4, h: 4,
  about: "I tool chiamati nel periodo: quante volte, quanti errori, la durata tipica.",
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
      body.replaceChildren(empty("Nessun tool", "Nessun tool è stato chiamato in questo periodo."));
      return;
    }
    body.replaceChildren(h("div", { class: "ranks" }, list.map((entry) => {
      const typical = median(entry.took);
      const errors = entry.bad === 0 ? "nessun errore" : many(entry.bad, "errore", "errori");
      const note = `${errors}${typical === undefined ? "" : ` · di solito ${lasted(typical)}`}`;
      const kinds = new Set([entry.shell ? "cmd" : "tool"]);
      const show = () => setFilter({ kinds, q: entry.shell ? "" : entry.name, status: "", cause: "" });
      return ranked(entry.name, entry.n, list[0].n, note, show, entry.bad > 0 ? "warn" : "");
    })));
  },
};

/** The commands run in a shell, newest first, whatever the kinds chosen above. */
export const commands = {
  type: "commands", title: "Comandi eseguiti", w: 6, h: 4,
  about: "Gli ultimi comandi di shell, con esito e durata. Un clic apre comando e risultato.",
  draw(body, { view, pick }) {
    const q = state.filter.q.toLowerCase();
    const has = (op) => q === "" || op.text.toLowerCase().includes(q);
    const list = view.scope.filter((op) => op.kind === "shell" && inAgents(op) && has(op));
    if (list.length === 0) {
      body.replaceChildren(empty("Nessun comando", "Nessun comando di shell in questo periodo."));
      return;
    }
    const first = list.slice(0, 80);
    const longest = Math.max(0, ...first.map((op) => tookOf(op) ?? 0));
    const cut = `Mostrati gli ultimi 80 di ${list.length}: restringi il periodo o cerca.`;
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
  type: "tokens", title: "Token nel tempo", w: 6, h: 3,
  about: "I token nuovi spesi nel periodo, a intervalli uguali. Quelli riletti dalla cache sono a parte.",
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
      const title = `${stamp(from)} – ${hm(from + width / steps)}: ${big(n)} token nuovi`;
      return h("i", { title, style: `height:${n === 0 ? 0 : Math.max(3, Math.round((n / most) * 100))}%` });
    });
    const total = tokensOf(scope);
    const sum = `${big(total.fresh)} nuovi · ${big(total.cached)} riletti dalla cache`;
    const said = `${sum} · il picco è ${big(most)} per intervallo`;
    body.replaceChildren(h("div", { class: "chart" }, h("div", { class: "bars" }, bars),
      h("div", { class: "axis" }, h("span", {}, stamp(view.from)), h("span", {}, stamp(view.to))),
      h("small", {}, said)));
  },
};

/** The timers that are still due, the next first. They are read from the log, not from the period. */
export const timers = {
  type: "timers", title: "Prossimi timer", w: 4, h: 4,
  about: "I timer ancora in programma, dal più vicino: quando scattano e se si ripetono.",
  draw(body, { view }) {
    const list = state.timers.filter(inAgents);
    if (list.length === 0) {
      body.replaceChildren(empty("Nessun timer", "Nessun timer è in programma."));
      return;
    }
    body.replaceChildren(h("div", { class: "timers" }, list.map((timer) => {
      const late = !timer.paused && timer.due < view.now;
      const when = timer.paused ? "in pausa"
        : late ? `in ritardo di ${ago(view.now - timer.due)}` : until(timer.due - view.now);
      return h("div", { class: `timer ${late ? "late" : ""}`, title: timer.text },
        h("b", {}, when), h("small", {}, stamp(timer.due)),
        h("span", { class: "ttext" }, firstLine(timer.text, 160)),
        h("span", { class: "tags" }, timer.again ? h("span", { class: "tag" }, rhythmOf(timer.again)) : h(
          "span",
          { class: "tag" },
          "una volta",
        ),
          state.agents.length > 1 ? h("span", { class: "tag" }, timer.agent) : ""));
    })));
  },
};

/** The programs that send signals: how often each woke an agent, and how often for nothing. */
export const sources = {
  type: "sources", title: "Segnali per fonte", w: 4, h: 4,
  about: "I programmi che svegliano l'agente: quante volte, e quante senza che avesse niente da dire.",
  draw(body, { view }) {
    const found = new Map();
    for (const op of view.scope) {
      if (op.kind !== "news" || !inAgents(op)) continue;
      const name = op.from ?? "senza fonte";
      const entry = found.get(name) ?? { name, n: 0, quiet: 0, bad: 0 };
      entry.n += 1;
      if (view.runs.get(op.run || `alone:${op.id}`).status === "quiet") entry.quiet += 1;
      if (failed(op)) entry.bad += 1;
      found.set(name, entry);
    }
    const list = [...found.values()].sort((a, b) => b.n - a.n);
    if (list.length === 0) {
      body.replaceChildren(empty("Nessun segnale", "Nessun programma ha mandato segnali in questo periodo."));
      return;
    }
    body.replaceChildren(h("div", { class: "ranks" }, list.map((entry) => {
      const note = `${entry.quiet} senza seguito${entry.bad > 0 ? ` · ${entry.bad} non lavorati` : ""}`;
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
