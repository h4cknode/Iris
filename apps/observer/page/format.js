// Small pieces every part of the page uses: building elements, icons, and saying times and sizes.

export const MIN = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

/**
 * Build an element. Text always goes in as text, never as markup, so nothing the log holds can
 * become part of the page. `on…` attributes are listeners; false, null and undefined are skipped.
 */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (key === "style") el.style.cssText = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === false || kid === null || kid === undefined || kid === "") continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// Drawn here, by hand, on a 20 by 20 grid: these strings are the only markup set from a string.
const ICONS = {
  iris: '<path d="M17.36 5.75a8.5 8.5 0 1 0 0 8.5M10 10h8"/>'
    + Array.from({ length: 11 }, (_, i) =>
      `<path transform="rotate(${i * 30 + 30} 10 10)" d="M17 10Q14 9 13 8" stroke-width="1.15"/>`).join(""),
  theme: '<circle cx="10" cy="10" r="7"/><path fill="currentColor" d="M10 3a7 7 0 010 14Z"/>',
  cmd: '<path d="M4 6l4 4-4 4M10.5 14H16"/>',
  tool: '<path d="M12.5 3.5a4 4 0 00-3.8 5.3L3.5 14 6 16.5l5.2-5.2a4 4 0 005.3-3.8'
    + 'l-2.3 2.3-2.2-.6-.6-2.2z"/>',
  msg: '<path d="M4 5h12v8H9.5l-3 3v-3H4z"/>',
  ask: '<path d="M4 5h12v8H9.5l-3 3v-3H4z"/>'
    + '<path d="M8.6 7.6a1.5 1.5 0 112.2 1.3c-.5.3-.8.6-.8 1.1M10 11.6v.1"/>',
  timer: '<circle cx="10" cy="10.5" r="6"/><path d="M10 7v3.5l2.3 1.4M8 2.8h4"/>',
  news: '<path d="M4 13a6 6 0 0112 0M7 13a3 3 0 016 0M10 13v.2M3 16h14"/>',
  note: '<path d="M5 4h10v12H5zM7.5 8h5M7.5 11h5"/>',
  fail: '<path d="M10 3.5l7 12.5H3zM10 8.5v3.5M10 14.3v.2"/>',
  chev: '<path d="M7.5 5l5 5-5 5"/>',
  x: '<path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/>',
  plus: '<path d="M10 4.5v11M4.5 10h11"/>',
  grip: '<path d="M7 5v.1M13 5v.1M7 10v.1M13 10v.1M7 15v.1M13 15v.1" stroke-width="2.4"/>',
  size: '<path d="M16 9v7H9M16 16L5 5"/>',
  search: '<circle cx="9" cy="9" r="5.5"/><path d="M13.5 13.5L17 17"/>',
  board: '<path d="M3.5 4h6v6h-6zM11.5 4h5v3.5h-5zM11.5 9.5h5V16h-5zM3.5 12h6v4h-6z"/>',
  copy: '<path d="M7 7h9v9H7zM4 13V4h9"/>',
  left: '<path d="M12.5 5l-5 5 5 5"/>',
  right: '<path d="M7.5 5l5 5-5 5"/>',
};

/** An icon by name, as an element that takes the colour of the text around it. */
export function icon(name) {
  const box = document.createElement("span");
  box.className = "ic";
  box.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;
  return box;
}

const two = (n) => String(n).padStart(2, "0");

/** Hours and minutes, e.g. 09:41. */
export function hm(t) {
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Hours, minutes and seconds. */
export function clock(t) {
  return `${hm(t)}:${two(new Date(t).getSeconds())}`;
}

/** The day in words: "Today", "Yesterday", or the weekday and date. */
export function dayName(t) {
  const d = new Date(t);
  const today = new Date();
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / DAY);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" });
}

/** Day and time together. */
export const stamp = (t) => `${dayName(t)} ${hm(t)}`;

/** How long something took, in the unit a person would say it in. */
export function lasted(ms) {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < MIN) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < HOUR) return `${Math.round(ms / MIN)} min`;
  return `${(ms / HOUR).toFixed(1)} h`;
}

/** How long ago, without "ago": the caller says it. */
export function ago(ms) {
  if (ms < MIN) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (ms < HOUR) return `${Math.round(ms / MIN)} min`;
  if (ms < DAY) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / DAY)} d`;
}

/** How long until, for a timer. */
export const until = (ms) => (ms <= 0 ? "now" : `in ${ago(ms)}`);

/** A count in a few characters: 950, 1,201, 12 k, 3.4 M. */
export function big(n) {
  if (n < 10_000) return Math.round(n).toLocaleString("en-US");
  if (n < 1_000_000) return `${Math.round(n / 1000)} k`;
  return `${(n / 1_000_000).toFixed(1)} M`;
}

/** The first line of a text, cut to `most` characters. */
export function firstLine(text, most = 140) {
  const line = (text ?? "").trim().split("\n")[0] ?? "";
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
}

/** Writing without its formatting marks, for a place that shows one plain line of it. */
export const plain = (text) => (text ?? "").replace(/\*\*|`/g, "").replace(/^#{1,4}\s+/gm, "");

/** How a timer repeats, in words: the log keeps some rhythms as data. */
export function rhythmOf(again) {
  try {
    const value = JSON.parse(again);
    if (typeof value?.everyMs === "number") return `every ${lasted(value.everyMs)}`;
  } catch {
    // Already words, such as "every day at 20:30".
  }
  return again;
}

/** One word in the singular or the plural, with its count. */
export const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
