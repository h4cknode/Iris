/**
 * The keys the status row under a conversation names: the few that matter at this moment, and the
 * ones it adds when asked for more. Pure, so that an example can say what each moment shows.
 */
import type { Hint } from "./layout.tsx";

/** What is going on under a conversation, as far as its keys depend on it. */
export type Moment = { choosing: boolean; sliding: boolean; working: boolean; typing: boolean };

/**
 * The status line: the keys that matter at this moment. `elsewhere` is true while the line sent
 * waits behind another conversation of the agent, which is not this screen's to stop.
 */
export function hintOf(now: Moment, elsewhere = false): Hint {
  if (now.choosing) {
    return [["↑↓", "choose"], ["enter", "pick"], ["esc", "close"]];
  }
  if (now.sliding) {
    return [["←→", "move"], ["enter", "keep"], ["esc", "close"]];
  }
  if (now.working) {
    const first = elsewhere ? ["", "your line waits its turn"] as const : ["esc", "stop"] as const;
    return [first, ["/agents", "leave it working"]];
  }
  // The empty line says how to reach the commands, and that enter sends: the status line need not.
  return now.typing ? [["esc", "clear"]] : [["esc", "agents"]];
}

/** The keys said only when the row is asked for more: those that hold whatever the moment. */
export function moreOf(working: boolean, resumed: boolean): Hint {
  const keys = [["ctrl-g", "keys"], ["ctrl-p", "compass"], ["shift-tab", "cycle profile"]] as const;
  const past = [["pgup/pgdn", "scroll"], ["end", "latest"], ["ctrl-r/s", "recall input"]] as const;
  return [["enter", working ? "send more" : "send"], ...keys, ...(resumed ? past : [])];
}
