/** Edit a wake-up as a schedule, a local time or delay, and a task. Save is the only write. */
import { Box, Text, useWindowSize } from "ink";
import { type ReactElement, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent, Timer } from "../../../src/runtime/types.ts";
import { messageOf } from "./errors.ts";
import { timerDestination } from "./history.ts";
import { LineText } from "./input.tsx";
import { edited, lineOf, rowsOf } from "./keys.ts";
import { EDGE, Heading, Lane, Status } from "./layout.tsx";
import { useScreenInput, useScreenPaste } from "./shortcuts.tsx";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MODES = ["After", "Once at", "Interval", "Daily", "Weekdays", ...DAYS];

export function localTime(iso: string): string {
  return new Date(iso).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" });
}

type Schedule = { mode: string; value: string };

function initial(timer?: Timer): Schedule {
  if (!timer) return { mode: "After", value: "30m" };
  const repeat = timer.again;
  if (!repeat) return { mode: "Once at", value: localTime(timer.dueAt) };
  if ("everyMs" in repeat) {
    for (const [unit, ms] of [["d", 86400000], ["h", 3600000], ["m", 60000], ["s", 1000]] as const) {
      if (repeat.everyMs % ms === 0) return { mode: "Interval", value: repeat.everyMs / ms + unit };
    }
    return { mode: "Interval", value: repeat.everyMs / 1000 + "s" };
  }
  if (repeat.days.length === 7) return { mode: "Daily", value: repeat.at };
  if (repeat.days.length === 5) return { mode: "Weekdays", value: repeat.at };
  return { mode: DAYS[repeat.days[0]!]!, value: repeat.at };
}

function isDuration(mode: string): boolean {
  return mode === "After" || mode === "Interval";
}

function valueForMode(next: string, current: Schedule, start: Schedule, original?: Timer): string {
  if (next === start.mode) return start.value;
  if (isDuration(next)) return isDuration(current.mode) ? current.value : "30m";
  if (next === "Once at") return localTime(original?.dueAt ?? new Date(Date.now() + 3600000).toISOString());
  return current.value.match(/\d\d?:\d\d$/)?.[0] ?? "09:00";
}

function when(mode: string, value: string): string {
  switch (mode) {
    case "After": return "in " + value;
    case "Once at": return "at " + value;
    case "Interval": return "every " + value;
    case "Daily": return "every day at " + value;
    case "Weekdays": return "every weekday at " + value;
    default: return "every " + mode.toLowerCase() + " at " + value;
  }
}

type Props = { iris: Iris; agent: Agent; sessionId?: string; original?: Timer; close(timer?: Timer): void };

export function TimerForm({ iris, agent, sessionId, original, close }: Props): ReactElement {
  const { columns } = useWindowSize();
  const start = initial(original);
  const [mode, setMode] = useState(start.mode);
  const [value, setValue] = useState(lineOf(start.value));
  const [task, setTask] = useState(lineOf(original?.text ?? ""));
  const [at, setAt] = useState(0);
  const [error, setError] = useState("");
  const job = original?.id.startsWith("job:");
  let modes = MODES;
  if (original?.monitor) modes = MODES.slice(2);
  else if (job) modes = MODES.slice(0, 2);
  const fixedTask = !!(original?.monitor || job);
  const rows = fixedTask ? ["Schedule", "When", "Save"] : ["Schedule", "When", "Task", "Save"];
  const field = rows[at];
  let hint = fixedTask ? original?.text : " ";
  if (field === "When") {
    hint = mode === "Once at" ? "YYYY-MM-DD HH:MM or HH:MM" : "HH:MM";
    if (isDuration(mode)) hint = "e.g. 30m, 2h";
  }
  function save(): void {
    try {
      const timing = when(mode, value.text.trim());
      if (original) {
        const changed = mode !== start.mode || value.text.trim() !== start.value;
        close(iris.timers.edit(agent, original, { text: task.text, when: changed ? timing : undefined }));
      } else {
        close(iris.timers.set({ agent, text: task.text, when: timing, by: "person", sessionId }));
      }
    } catch (err) {
      setError(messageOf(err));
    }
  }
  useScreenPaste(text => {
    if (field !== "Task" && field !== "When") return;
    const update = field === "Task" ? setTask : setValue;
    update(line => edited(line, text, {}) ?? line);
  });
  useScreenInput((input, key) => {
    if (key.escape || (key.ctrl && input === "c")) return close();
    if ((key.ctrl && input === "s") || (key.return && field === "Save")) return save();
    setError("");
    if (key.upArrow || (key.tab && key.shift)) return setAt(Math.max(0, at - 1));
    if (key.downArrow || key.tab || key.return) return setAt(Math.min(rows.length - 1, at + 1));
    if (field === "Schedule" && (key.leftArrow || key.rightArrow)) {
      const next = modes[(modes.indexOf(mode) + (key.leftArrow ? -1 : 1) + modes.length) % modes.length]!;
      setMode(next);
      setValue(lineOf(valueForMode(next, { mode, value: value.text }, start, original)));
    } else if (field === "When" || field === "Task") {
      const put = field === "When" ? setValue : setTask;
      put(line => key.ctrl && input === "u" ? lineOf("") : edited(line, input, key) ?? line);
    }
  });
  const draft = field === "Task" ? task : value;
  const shown = rowsOf(draft.text, Math.max(1, columns - EDGE - 14)).findLast(row => row.start <= draft.cursor)!;
  const focused = { text: shown.text, cursor: draft.cursor - shown.start };
  function rowValue(name: string, active: boolean): string | ReactElement {
    if (name === "Schedule") return "‹ " + mode + " ›";
    if (name === "Save") return "Save timer";
    const line = name === "When" ? value : task;
    return <LineText active={active} line={active ? focused : line} />;
  }
  let destination = sessionId ? "This conversation" : "Agent general · " + agent.name;
  if (original) destination = timerDestination(iris, original).label;
  return <Box flexDirection="column" marginTop={1}>
    <Heading title={original ? "Edit timer" : "New timer"} legend={agent.name} />
    <Box paddingLeft={EDGE}><Text wrap="truncate-end">Destination   {destination}</Text></Box>
    {rows.map((name, i) => <Lane key={name} at={at === i}>
      <Box width={11}><Text bold={i === at}>{name}</Text></Box>
      <Text wrap="truncate-end">{rowValue(name, i === at)}</Text>
    </Lane>)}
    <Box paddingLeft={EDGE} flexDirection="column">
      <Text dimColor>{hint}</Text>
      {error && <Text color="red">{error}</Text>}
    </Box>
    <Status editing={field === "When" || field === "Task"} hint={[["↑↓", "field"], field === "Schedule" ? ["←→", "type"] : ["ctrl-u", "clear"],
      ["ctrl-s", "save"], ["esc", "back"]]} />
  </Box>;
}
