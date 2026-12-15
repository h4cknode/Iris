/** Edit one agent's Markdown in the terminal, with a draft until the person saves. */
import { Box, Text, useWindowSize } from "ink";
import { type ReactElement, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent } from "../../../src/runtime/types.ts";
import { messageOf } from "./errors.ts";
import { LineText } from "./input.tsx";
import { edited, rowsOf, windowOf } from "./keys.ts";
import { EDGE, Heading, Status } from "./layout.tsx";
import { useScreenInput, useScreenPaste } from "./shortcuts.tsx";

type Props = { iris: Iris; agent: Agent; original: string; close(saved: boolean): void };

/** Enter inserts a line, Ctrl+S saves the whole document, and Esc discards the draft. */
export function IdentityEditor({ iris, agent, original, close }: Props): ReactElement {
  return <MarkdownEditor title={`Identity · ${agent.name}`} file="identity.md" original={original}
    save={text => iris.memory.saveIdentity(agent, original, text)} close={close} />;
}

type EditorProps = { title: string; file: string; original: string; save(text: string): void; close(saved: boolean): void };

export function MarkdownEditor({ title, file, original, save, close }: EditorProps): ReactElement {
  const [draft, setDraft] = useState({ text: original.replace(/\r\n/g, "\n"), cursor: 0 });
  const [error, setError] = useState("");
  const { rows, columns } = useWindowSize();
  const { text, cursor } = draft;
  const lines = rowsOf(text, Math.max(1, columns - EDGE - 1));
  const row = lines.findLastIndex(line => line.start <= cursor);
  const { start, text: current } = lines[row]!;
  const column = cursor - start;
  const visible = windowOf(lines.length, row, Math.max(1, rows - 7));
  const insert = (value: string): void => {
    setDraft(last => ({
      text: last.text.slice(0, last.cursor) + value + last.text.slice(last.cursor),
      cursor: last.cursor + value.length,
    }));
  };
  useScreenPaste(value => insert(value.replace(/\r\n?/g, "\n")));
  useScreenInput((input, key) => {
    if (key.escape || (key.ctrl && input === "c")) return close(false);
    if (key.ctrl && input === "s") {
      try {
        save(text);
        close(true);
      } catch (err) {
        setError(messageOf(err));
      }
    } else if (key.return) {
      insert("\n");
    } else if (key.upArrow || key.downArrow) {
      const next = lines[row + (key.upArrow ? -1 : 1)];
      if (next === undefined) return;
      setDraft({ text, cursor: next.start + Math.min(column, next.text.length) });
    } else if (key.ctrl && input === "u") {
      setDraft({ text: "", cursor: 0 });
    } else if (key.home || (key.ctrl && input === "a")) {
      setDraft({ text, cursor: start });
    } else if (key.end || (key.ctrl && input === "e")) {
      setDraft({ text, cursor: start + current.length });
    } else {
      const next = edited(draft, input, key);
      if (next !== null) setDraft(next);
    }
  });
  return (
    <Box flexDirection="column" marginTop={1}>
      <Heading title={title} legend={file} />
      <Box flexDirection="column" paddingLeft={EDGE}>
        {lines.slice(visible.start, visible.end).map((line, index) => {
          const active = visible.start + index === row;
          return (
            <Text key={visible.start + index} wrap="truncate-end">
              <LineText active={active} line={{ text: line.text || (active ? "" : " "), cursor: column }} />
            </Text>
          );
        })}
        {error && <Text color="red">{error}</Text>}
      </Box>
      <Status editing hint={[["ctrl-s", "save"], ["ctrl-u", "clear draft"], ["enter", "new line"], ["esc", "cancel"]]} />
    </Box>
  );
}
