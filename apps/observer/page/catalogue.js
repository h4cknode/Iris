// The widgets a board can hold, and the boards to start from.
import { commands, problems, sources, timers, tokens, tools } from "./widgets_lists.js";
import { activity, conversation } from "./widgets_log.js";
import { agents, attention, number, rhythm } from "./widgets_now.js";

/** Every widget a board can hold. */
export const CATALOGUE = [
  attention, agents, rhythm, number, activity, conversation,
  problems, tools, commands, tokens, timers, sources,
];
/** The widget of each type, by its name. */
export const byType = Object.fromEntries(CATALOGUE.map((widget) => [widget.type, widget]));

let next = 0;

/** A new place on a board for a widget of `type`, at its usual size unless `change` says otherwise. */
export function item(type, change = {}) {
  const widget = byType[type];
  next += 1;
  const id = `${type}-${Date.now().toString(36)}-${next}`;
  return { id, type, w: widget.w, h: widget.h, opt: { ...(widget.options ?? {}) }, ...change };
}
const count = (metric) => item("number", { opt: { metric } });

/** Boards to start from. Picking one replaces the arrangement, and "Undo" brings it back. */
export const PRESETS = {
  panoramica: {
    label: "Overview",
    make: () => [
      item("attention"), item("activity"), item("agents"),
      item("number", { w: 2, opt: { metric: "awake" } }),
      item("number", { w: 2, opt: { metric: "tokens" } }),
      item("tools", { h: 2 }), item("rhythm"),
      item("problems", { w: 6, h: 3 }), item("commands", { h: 3 }),
    ],
  },
  analytics: {
    label: "Analytics",
    make: () => [
      item("attention"), count("runs"), count("cmds"), count("awake"), count("tokens"), item("rhythm"),
      item("activity"), item("problems", { h: 3 }), item("tools", { h: 3 }),
    ],
  },
  problemi: {
    label: "Issues",
    make: () => [
      item("attention"), count("fails"), count("success"), item("problems", { w: 6, h: 2 }),
      item("activity", { w: 8 }), item("sources", { h: 3 }), item("tools", { h: 3 }),
    ],
  },
  conversazione: {
    label: "Conversation",
    make: () => [
      item("conversation", { w: 7, h: 8 }), item("attention", { w: 5, h: 3 }),
      item("timers", { w: 5, h: 5 }),
      item("commands", { w: 12 }),
    ],
  },
};
