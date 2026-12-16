import { expect, test } from "bun:test";
import { hintOf, moreOf } from "./chat_hint.ts";

const calm = { choosing: false, sliding: false, working: false, typing: false };

test("the status line names the keys of the moment", () => {
  expect(hintOf(calm)).toEqual([["esc", "agents"]]);
  expect(hintOf({ ...calm, typing: true })).toEqual([["esc", "clear"]]);
  expect(hintOf({ ...calm, working: true })[0]).toEqual(["esc", "stop"]);
  // A line that waits behind another conversation is not this screen's to stop.
  expect(hintOf({ ...calm, working: true }, true)[0]).toEqual(["", "your line waits its turn"]);
  expect(hintOf({ ...calm, choosing: true, working: true })[1]).toEqual(["enter", "pick"]);
});

test("asked for more, it adds what enter does now and the keys of a reopened conversation", () => {
  expect(moreOf(false, false).map(([key]) => key)).toEqual(["enter", "ctrl-g", "ctrl-p", "shift-tab"]);
  expect(moreOf(true, false)[0]).toEqual(["enter", "send more"]);
  expect(moreOf(false, true).map(([key]) => key)).toContain("pgup/pgdn");
});
