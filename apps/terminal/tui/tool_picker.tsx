import { Box, Text, useWindowSize } from "ink";
import { type ReactElement, useState } from "react";
import type { ToolChoice } from "../../../src/runtime/types.ts";
import { messageOf } from "./errors.ts";
import { paged, windowOf } from "./keys.ts";
import { EDGE, Heading, Lane, Status } from "./layout.tsx";
import { useScreenInput } from "./shortcuts.tsx";

type Props = {
  name: string;
  choices: readonly ToolChoice[];
  initial: readonly string[];
  focused?: string;
  confirm: "create" | "save";
  notice?: string | null;
  onConfirm(ids: readonly string[]): void;
  onBack(ids: readonly string[], focused?: string): void;
  onInterrupt?(): void;
};

/** Edit a draft selection. Only Enter asks the caller to save it. */
export function ToolPicker(props: Props): ReactElement {
  const { name, choices, initial, focused, confirm, notice, onConfirm, onBack, onInterrupt } = props;
  const [selected, setSelected] = useState(initial);
  const [cursor, setCursor] = useState(() => Math.max(0, choices.findIndex(choice => choice.id === focused)));
  const [error, setError] = useState(notice);
  const { rows } = useWindowSize();
  const capacity = Math.max(1, rows - 8);
  const { start, end } = windowOf(choices.length, cursor, capacity);
  useScreenInput((input, key) => {
    const id = choices[cursor]?.id;
    if (key.escape || (key.tab && key.shift)) onBack(selected, id);
    else if (key.ctrl && input === "c") {
      if (onInterrupt) onInterrupt();
      else onBack(selected);
    } else if (key.return) {
      try {
        onConfirm(selected);
      } catch (err) {
        setError(messageOf(err));
      }
    } else if (input === " ") {
      if (id !== undefined) {
        setSelected(ids => ids.includes(id) ? ids.filter(selectedId => selectedId !== id) : [...ids, id]);
      }
    } else setCursor(index => paged(index, choices.length, capacity, key));
  });
  return <Box flexDirection="column" marginTop={1}>
    <Heading title="Assign tools" aside={`  ${name}`}
      legend={`${selected.length} selected · ${cursor + 1}/${choices.length}`} />
    {choices.slice(start, end).map((choice, offset) => (
      <Lane key={choice.id} at={start + offset === cursor}>
        <Text wrap="truncate-end">
          {selected.includes(choice.id) ? "[x] " : "[ ] "}{choice.label}
          <Text dimColor>{"  "}{choice.about.replace(/\s+/g, " ")}</Text>
        </Text>
      </Lane>
    ))}
    {error && <Box paddingLeft={EDGE}><Text color="red">{error}</Text></Box>}
    <Box marginTop={1}><Status hint={[["↑↓", "move"], ["space", "toggle"], ["enter", confirm], ["esc", "back"]]} /></Box>
  </Box>;
}
