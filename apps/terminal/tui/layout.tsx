/**
 * The pieces every screen is drawn with, and the columns they keep. A screen or a list opens with a
 * heading: a mark, a title, a rule across what is left and a few dim words at the end. Under it,
 * every row keeps to the same columns:
 *
 *   ⌂ Agents ──────────────────────────────────── 2 agents · up
 *    ▸ ● reader  read    answered 2m ago
 *   ›  what the person wrote, from column 3
 *      what the agent wrote, from column 3
 *
 * Column 1 holds the cursor of a list, column 3 a row's mark and the start of all text, column 5
 * the label after a mark. What the person and the agent say starts at column 3, with the
 * speaker's mark at column 0. Words set to the right end two columns short of the edge.
 */
import { Box, Text, Transform, useInput, useWindowSize } from "ink";
import { useState } from "react";
import { useShortcutHelp } from "./shortcuts.tsx";
import type { ReactNode } from "react";
import { ACCENT, CURSOR, MARK, TONES } from "./palette.ts";
import type { Fact } from "./status.ts";

// One space at the start of a row, after the codes that style it, and then text: a row indented on
// purpose, as the lines of /help are, starts with more than one.
const LEADING_SPACE = /^((?:\u001B\[[0-9;]*m)*) (?! )/;

/** The column all text starts at: past the cursor of a list and the mark of a row. */
export const EDGE = 3;

/** The column a label starts at, past the cursor and a mark. */
export const LABEL = 5;

/** The columns kept free at the right edge, after the last words of a row. */
export const MARGIN = 2;

/** Minimum writing space in a chat, including when the draft is empty. */
export const CHAT_DRAFT_ROWS = 2;

/** The draft plus one row each for activity, the agent heading and shortcuts. */
export const CHAT_FOOTER_ROWS = CHAT_DRAFT_ROWS + 3;

/** The columns a heading takes beyond its title, " · " and its last words: its mark, a rule of three. */
export const HEADING_EXTRA = 6;

/** Keys and what each does, as a hint says them: `enter send   esc agents`. A key may be empty. */
export type Hint = readonly (readonly [key: string, does: string])[];

/** What a mark is drawn with: its glyph, or a component such as a spinner, and how it looks. */
export type MarkProps = { mark: ReactNode; bold?: boolean; dim?: boolean; color?: string; width?: number };

/** A mark in the columns before a line, two wide unless told. Ink trims a bare space: the box keeps it. */
export function Mark({ mark, bold, dim, color, width = 2 }: MarkProps) {
  return (
    <Box width={width} flexShrink={0}>
      <Text bold={bold} dimColor={dim} color={color}>
        {mark}
      </Text>
    </Box>
  );
}

/**
 * Text wrapped by Ink that keeps each of its rows at the same edge. When a word fills a row
 * exactly, Ink carries the space after it over to start the next row, one column in: a row that
 * starts with that one space loses it.
 */
export function Edge({ children }: { children: ReactNode }) {
  const kept = (row: string, index: number): string => (index === 0 ? row : row.replace(LEADING_SPACE, "$1"));
  return <Transform transform={kept}>{children}</Transform>;
}

/** A row of a list: the cursor at column 1 when it is the chosen one, then a mark at column 3 if any. */
export function Lane({ at, mark, children }: { at: boolean; mark?: MarkProps; children: ReactNode }) {
  // A row wider than the screen would wrap, and the terminal would then hold a row more than Ink
  // counts: whatever does not fit is cut at the edge.
  return (
    <Box paddingLeft={EDGE - 2} overflowX="hidden">
      <Mark mark={at ? CURSOR : ""} bold color={ACCENT} />
      {mark === undefined ? null : <Mark {...mark} />}
      {children}
    </Box>
  );
}

/** What a heading says: its title, dim words right after it, its last words, and its mark. */
export type HeadingProps = { title: string; aside?: string; legend?: string; mark?: string };

/**
 * A heading on one row. Short of room the last words are cut first, then the title: it never takes
 * two rows. The rule is a box with only its top border, so that it fills what is left by itself.
 */
export function Heading({ title, aside, legend, mark = MARK }: HeadingProps) {
  const last = legend !== undefined && legend !== "";
  return (
    <Box paddingRight={MARGIN}>
      <Mark mark={mark} bold color={ACCENT} />
      <Box flexShrink={1}>
        <Text wrap="truncate-end">
          <Text bold>{title}</Text>
          {aside === undefined ? null : <Text dimColor>{aside}</Text>}
        </Text>
      </Box>
      <Box
        flexGrow={1}
        minWidth={1}
        marginLeft={1}
        marginRight={last ? 1 : 0}
        borderStyle="single"
        borderBottom={false}
        borderLeft={false}
        borderRight={false}
        borderDimColor
      />
      {!last ? null : (
        // It gives way long before the title does.
        <Box flexShrink={1000}>
          <Text dimColor wrap="truncate-end">
            {legend}
          </Text>
        </Box>
      )}
    </Box>
  );
}

/** A hint on one row, cut at the edge: each key plain, what it does dim, three spaces apart. */
export function Keys({ hint }: { hint: Hint }) {
  return (
    <Text wrap="truncate-end">
      {hint.map(([key, does], index) => (
        <Text key={index}>
          {index === 0 ? "" : "   "}
          {key}
          <Text dimColor>{key === "" ? does : ` ${does}`}</Text>
        </Text>
      ))}
    </Text>
  );
}

/** Facts on one row, a dim dot between them: each plain, dim, or in the colour of its tone. */
export function Facts({ facts }: { facts: readonly Fact[] }) {
  return (
    <Text>
      {facts.map((fact, index) => (
        <Text key={index}>
          {index === 0 ? null : <Text dimColor> · </Text>}
          <Text dimColor={fact.dim} color={fact.tone === undefined ? undefined : TONES[fact.tone]}>
            {fact.text}
          </Text>
        </Text>
      ))}
    </Text>
  );
}

/** What a status row is given. */
export type StatusProps = {
  hint: Hint;
  extra?: Hint;
  /** Keys the row leaves out to stay short: only the list of keys shows them. */
  more?: Hint;
  facts?: ReactNode;
  editing?: boolean;
  /** Leaves the key to the list of keys off the row: the list still opens with it. */
  quiet?: boolean;
};

/** The last row of a screen: its hint from column 3, and `facts` set to the right when there are some. */
export function Status({ hint, extra = [], more = [], facts, editing = false, quiet = false }: StatusProps) {
  const { columns, rows } = useWindowSize();
  const { open, setOpen } = useShortcutHelp();
  const [offset, scroll] = useState(0);
  const all = [...hint, ...extra, ...more];
  const size = Math.max(1, rows - 5);
  const last = Math.max(0, all.length - size);
  const top = Math.min(last, offset);
  const help = [editing ? "ctrl-g" : "?", "keys"] as const;
  useInput((input, key) => {
    const toggle = (input === "?" && (!editing || open)) || (key.ctrl && input === "g");
    if (toggle || (open && (key.escape || (key.ctrl && input === "c")))) {
      scroll(0);
      setOpen(!open);
    } else if (open && (key.upArrow || key.downArrow)) {
      scroll(Math.max(0, Math.min(last, top + (key.upArrow ? -1 : 1))));
    }
  });
  if (open) return <Box flexDirection="column" paddingLeft={EDGE}>
    <Text bold>Keyboard shortcuts</Text>
    {all.slice(top, top + size).map(([key, action]) =>
      <Text key={key} wrap="truncate-end">{key}  <Text dimColor>{action}</Text></Text>)}
    <Keys hint={last ? [["↑↓", "scroll"], ["esc", "back"]] : [["esc", "back"]]} />
  </Box>;
  const compact = columns < 65;
  const primary = hint.find(([key]) => key.includes("enter") || key === "ctrl-s") ?? hint[0];
  const back = hint.find(([key]) => key === "esc" || key === "q");
  const shown = [primary, back === primary ? undefined : back, quiet ? undefined : help];
  const brief = shown.filter(pair => pair !== undefined);
  const keys = compact ? brief : quiet ? hint : [...hint, help];
  return <Box flexDirection="column">
    {extra.length > 0 && <Box paddingLeft={EDGE}><Keys hint={columns < 48 ? extra.slice(0, 1) : extra} /></Box>}
    <Box paddingLeft={EDGE} paddingRight={MARGIN}>
      <Box flexGrow={1} flexShrink={1}><Keys hint={keys} /></Box>
      {facts && columns >= 46 ? <Box flexShrink={0} marginLeft={2}>{facts}</Box> : null}
    </Box>
  </Box>;
}
