/** The rules of an agent as a table, one per row, with the conventions of its workspace after them. */
import { basename } from "node:path";
import { Box, Text, useWindowSize } from "ink";
import { type ReactElement, useEffect, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent } from "../../../src/runtime/types.ts";
import { messageOf } from "./errors.ts";
import { LineText, Picker } from "./input.tsx";
import { instructionKeys, instructionsOf, ruleEdited, ruleRemoved, ruleWords } from "./instructions.ts";
import { confirmation, edited, lineOf, paged, rowsOf, windowOf } from "./keys.ts";
import type { Line } from "./keys.ts";
import { EDGE, Heading, Lane, Status } from "./layout.tsx";
import { WRONG } from "./palette.ts";
import { useScreenInput, useScreenPaste } from "./shortcuts.tsx";

type Props = { iris: Iris; agent: Agent; close(): void };

// The rule being written: `at` is its row, null for a new one.
type Form = { at: number | null; line: Line };

/** The panel /instructions opens: the rules as rows, one opened to read, a form to add or reword. */
export function InstructionPanel({ iris, agent, close }: Props): ReactElement {
  const { rows, columns } = useWindowSize();
  const [state, setState] = useState(() => instructionsOf(null, iris, agent));
  const [index, setIndex] = useState(0);
  const [detail, setDetail] = useState<number | null>(null);
  const [scroll, setScroll] = useState(0);
  const [form, setForm] = useState<Form | null>(null);
  const [remove, setRemove] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const reload = (): void => setState((was) => instructionsOf(was, iris, agent));
  // Asked again a little later too: /instruct elsewhere, or the agent itself, may add a rule.
  useEffect(() => {
    const reading = setInterval(reload, 1500);
    return () => clearInterval(reading);
  }, [iris, agent.id]);
  const { original, rules, local, unread } = state;
  // The rows: each rule, then the workspace file when there is one.
  const count = rules.length + (local ? 1 : 0);
  const at = Math.min(index, Math.max(0, count - 1));
  const capacity = Math.max(1, rows - 9);
  const visible = windowOf(count, at, capacity);
  const isLocal = (row: number): boolean => row === rules.length;
  const shown = detail === null ? "" : isLocal(detail) ? local : rules[detail]?.text ?? "";
  const lines = detail === null ? [] : rowsOf(shown, Math.max(10, columns - EDGE - 2));
  const end = Math.max(0, lines.length - capacity);
  const top = Math.min(end, scroll);

  // Does one change and says so; what failed is said in its place, and nothing else moves.
  const change = (act: () => void, said: string): boolean => {
    try {
      act();
      setNotice(said);
      reload();
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    }
  };
  const rewrite = (next: string): void => iris.memory.saveInstructionFile(agent, "rules", original, next);
  const save = (): void => {
    if (!form) return;
    const words = ruleWords(form.line.text);
    const rule = form.at === null ? undefined : rules[form.at];
    if (!words) {
      setError("A rule needs words.");
    } else if (rule === undefined) {
      // A new rule goes the way /instruct adds one.
      if (change(() => iris.memory.instruct(agent, words), "Rule added.")) {
        setIndex(rules.length);
        setForm(null);
      }
    } else if (change(() => rewrite(ruleEdited(original, rule, words)), "Rule saved.")) {
      setForm(null);
    }
  };

  useScreenPaste(text => {
    if (form) setForm({ ...form, line: edited(form.line, text.replace(/\s+/g, " "), {}) ?? form.line });
  });
  useScreenInput((input, key) => {
    const leaving = key.escape || (key.ctrl && input === "c");
    if (form) {
      setError("");
      if (leaving) return setForm(null);
      if (key.return || (key.ctrl && input === "s")) return save();
      const line = key.ctrl && input === "u" ? lineOf("") : edited(form.line, input, key);
      if (line) setForm({ ...form, line });
      return;
    }
    if (leaving) return detail !== null ? setDetail(null) : close();
    setNotice("");
    setError("");
    const letter = key.ctrl || key.meta ? "" : input;
    const row = detail ?? at;
    const rule = rules[row];
    if (letter === "n" || (rule !== undefined && letter === "e")) {
      setForm(letter === "n" ? { at: null, line: lineOf("") } : { at: row, line: lineOf(rule?.text ?? "") });
      return setDetail(null);
    }
    if (rule !== undefined && letter === "d") return setRemove(row);
    if (detail !== null) {
      if (key.upArrow || key.pageUp) setScroll(Math.max(0, top - (key.pageUp ? capacity : 1)));
      if (key.downArrow || key.pageDown) setScroll(Math.min(end, top + (key.pageDown ? capacity : 1)));
    } else if (key.return && count > 0) {
      setDetail(at);
      setScroll(0);
    } else {
      setIndex(paged(at, count, capacity, key));
    }
  }, { isActive: remove === null });

  const doomed = remove === null ? undefined : rules[remove];
  if (remove !== null && doomed !== undefined) {
    const choice = confirmation(`Delete rule ${remove + 1}?`, () => {
      change(() => rewrite(ruleRemoved(original, doomed)), "Rule deleted.");
      setDetail(null);
      setIndex(Math.max(0, remove - 1));
    }, { note: doomed.text, detail: "from the next run" });
    const pick = (chosen: number): void => {
      setRemove(null);
      choice.pick(chosen);
    };
    return <Box flexDirection="column">
      <Picker choice={{ ...choice, pick }} onClose={() => setRemove(null)} />
      <Status hint={[["↑↓", "choose"], ["enter", "confirm"], ["esc", "back"]]} />
    </Box>;
  }

  if (form) {
    const typed = rowsOf(form.line.text, Math.max(1, columns - EDGE - 10));
    const row = typed.findLast(r => r.start <= form.line.cursor) ?? { text: "", start: 0 };
    const line = { text: row.text, cursor: form.line.cursor - row.start };
    const heading = form.at === null ? "New rule" : `Edit rule ${form.at + 1}`;
    return <Box flexDirection="column" marginTop={1}>
      <Heading title={heading} aside={" · " + agent.name} />
      <Lane at>
        <Box width={8} flexShrink={0}><Text bold>Rule</Text></Box>
        <Text wrap="truncate-end">
          <LineText active placeholder="What the agent is to keep to" line={line} />
        </Text>
      </Lane>
      <Box paddingLeft={EDGE} flexDirection="column">
        <Text dimColor>It counts from the agent's next run.</Text>
        {error && <Text color={WRONG}>{error}</Text>}
      </Box>
      <Status editing quiet hint={[["enter", "save"], ["ctrl-u", "clear"], ["esc", "back"]]} />
    </Box>;
  }

  const number = String(Math.max(1, rules.length)).length + 2;
  const conventions = basename(iris.memory.conventionsFile(agent));
  const ofWorkspace = detail !== null && isLocal(detail);
  const opened = ofWorkspace ? "Workspace " + conventions : `Rule ${(detail ?? 0) + 1}`;
  const file = ofWorkspace ? agent.workspace : iris.memory.rulesFile(agent);
  const counted = `${rules.length} ${rules.length === 1 ? "rule" : "rules"}`;
  return <Box flexDirection="column" marginTop={1}>
    <Heading title={detail === null ? "Instructions" : opened} aside={" · " + agent.name}
      legend={detail === null ? counted : file} />
    {detail !== null ? <Box flexDirection="column" paddingLeft={EDGE}>
      {lines.slice(top, top + capacity).map((r, i) => <Text key={i}>{r.text || " "}</Text>)}
    </Box> : <>
      {count > 0 && <Box paddingLeft={EDGE}><Text dimColor>{"#".padEnd(number)}RULE</Text></Box>}
      {rules.slice(visible.start, Math.min(visible.end, rules.length)).map((rule, i) => {
        const n = visible.start + i;
        return <Lane key={n} at={n === at}>
          <Box width={number} flexShrink={0}><Text dimColor={n !== at}>{n + 1}</Text></Box>
          <Text wrap="truncate-end">{rule.text}</Text>
        </Lane>;
      })}
      {local && visible.end > rules.length && <Lane at={at === rules.length}>
        <Box width={number} flexShrink={0}><Text dimColor>·</Text></Box>
        <Text wrap="truncate-end">
          <Text dimColor>{conventions} · </Text>{local.split("\n").find(l => l.trim())?.trim()}
        </Text>
      </Lane>}
      {count === 0 && <Box paddingLeft={EDGE}><Text>No rules. Press n to add one.</Text></Box>}
    </>}
    {notice && <Box paddingLeft={EDGE}><Text>{notice}</Text></Box>}
    {(error || unread) && <Box paddingLeft={EDGE}><Text color={WRONG}>{error || unread}</Text></Box>}
    <Status hint={instructionKeys(detail !== null, rules[detail ?? at] !== undefined)} />
  </Box>;
}
