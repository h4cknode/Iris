/**
 * What a person types and chooses with: a line with a cursor, a list to choose from, a picker
 * that holds the keys until something is picked, a bar to set a value along, and the chat's line to
 * write on, with the lines sent before and the list of commands that opens when a line starts
 * with a slash. The line to write on has a heading over it, which says whom it goes to, and the
 * status line under it, which says the keys of the moment.
 */
import { Box, Text, useStdin, useWindowSize } from "ink";
import { useScreenInput } from "./shortcuts.tsx";
import type { Key } from "ink";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { menuOf, usageOf } from "./commands.ts";
import { edited, lineOf, moved, outOf, paged, slid, windowOf } from "./keys.ts";
import type { Choice, Line, Option, Slide } from "./keys.ts";
import { CHAT_DRAFT_ROWS, CHAT_FOOTER_ROWS, EDGE, Edge, Heading, LABEL, Lane, MARGIN, Status } from "./layout.tsx";
import type { HeadingProps, Hint } from "./layout.tsx";
import { ACCENT, MOODS } from "./palette.ts";
import { scrollHistory } from "./mouse.ts";

// How many options of a list are shown at once, and how many columns a bar is drawn on.
const ROWS = 8;
const BAR = 40;
const MENU_HINT: Hint = [["↑↓", "choose"], ["tab", "complete"], ["enter", "run"], ["esc", "close"]];

/**
 * A line of text with the cursor drawn on it, or plain when nobody is typing there. An empty line
 * shows `placeholder`, dim, with the cursor on its first letter.
 */
export function LineText(props: { line: Line; active: boolean; placeholder?: string }) {
  const { line, active, placeholder } = props;
  if (line.text === "" && placeholder !== undefined && placeholder !== "") {
    return (
      <Text dimColor>
        <Text inverse={active}>{placeholder.slice(0, 1)}</Text>
        {placeholder.slice(1)}
      </Text>
    );
  }
  if (!active) {
    return <Text>{line.text}</Text>;
  }
  const under = line.text.slice(line.cursor, line.cursor + 1);
  return (
    <Text>
      {line.text.slice(0, line.cursor)}
      <Text inverse>{under === "" ? " " : under}</Text>
      {line.text.slice(line.cursor + 1)}
    </Text>
  );
}

/** A list to choose from with the chosen option marked. A long list shows the part around it. */
export function Menu({ options, chosen, size = ROWS }: { options: readonly Option[]; chosen: number; size?: number }) {
  const { start, end } = windowOf(options.length, chosen, size);
  // Wide enough for a model's full name, such as anthropic/claude-opus-5-5.
  const width = Math.min(32, Math.max(...options.map((option) => option.label.length)) + 2);
  return (
    <Box flexDirection="column">
      {options.slice(start, end).map((option, offset) => {
        const at = start + offset === chosen;
        return (
          <Lane key={start + offset} at={at}>
            <Box width={width} flexShrink={0}>
              <Text bold={at} wrap="truncate-end">{option.label}</Text>
            </Box>
            <Text dimColor wrap="truncate-end">{option.detail}</Text>
          </Lane>
        );
      })}
    </Box>
  );
}

/** A question with its options. It holds the keys until an option is picked or it is closed. */
export function Picker({ choice, onClose, mark = MOODS.asks.mark }: { choice: Choice; mark?: string; onClose(): void }) {
  const [cursor, setChosen] = useState<number | null>(null);
  const [query, filter] = useState(lineOf(""));
  const [freeOnly, setFreeOnly] = useState(false);
  // What tab last gave back, in place of the options the choice came with.
  const [given, give] = useState<Option[] | null>(null);
  // The option being renamed and its new name, while ctrl-r is at work.
  const [naming, setNaming] = useState<{ option: Option; line: Line } | null>(null);
  const all = given ?? choice.options;
  const needle = query.text.trim().toLowerCase();
  const size = choice.size ?? ROWS;
  const shown = (list: Option[]): Option[] => needle || freeOnly ? list.filter(option => {
    if (freeOnly && !option.free) return false;
    const words = [option.label, option.detail, option.terms].join(" ").toLowerCase();
    return words.includes(needle);
  }) : list;
  const options = shown(all);
  const chosen = Math.max(0, Math.min(cursor ?? choice.chosen ?? 0, options.length - 1));
  const moveTo = (next: { options: Option[]; at: number }): void => {
    give(next.options);
    // The cursor stays on the same option, wherever it went.
    const moved = next.options[next.at];
    setChosen(Math.max(0, moved ? shown(next.options).indexOf(moved) : 0));
  };
  useScreenInput((input, key) => {
    if (naming && choice.rename) {
      if (key.escape || (key.ctrl && input === "c")) setNaming(null);
      else if (key.return) {
        moveTo(choice.rename.save(all.indexOf(naming.option), naming.line.text.trim()));
        setNaming(null);
      } else {
        const next = key.ctrl && input === "u" ? lineOf("") : edited(naming.line, input, key);
        if (next) setNaming({ ...naming, line: next });
      }
      return;
    }
    if (choice.rename && key.ctrl && input === "r") {
      const option = options[chosen];
      if (option) setNaming({ option, line: lineOf(choice.rename.start(all.indexOf(option))) });
    } else if (key.return) {
      const option = options[chosen];
      if (option) choice.pick(all.indexOf(option));
    } else if (choice.tab && key.tab) {
      const option = options[chosen];
      if (!option) return;
      moveTo(choice.tab(all.indexOf(option)));
    } else if (choice.freeFilter && key.tab) {
      setFreeOnly(!freeOnly);
      setChosen(0);
    } else if (key.escape || (key.ctrl && input === "c")) {
      onClose();
    } else {
      const next = choice.searchable && edited(query, input, key);
      if (next) { filter(next); setChosen(0); }
      else setChosen(paged(chosen, options.length, size, key));
    }
  });
  return (
    <Box flexDirection="column">
      <Heading mark={mark} title={choice.title} legend={outOf(options.length, size)} />
      {choice.freeFilter && <Box paddingLeft={EDGE}>
        <Text>Free only {freeOnly ? "● on" : "○ off"}  <Text dimColor>Tab to toggle</Text></Text>
      </Box>}
      {naming ? <Box paddingLeft={EDGE}><Text>Title  </Text>
        <LineText line={naming.line} active placeholder="Empty goes back to its first line" /></Box> :
        choice.searchable && <Box paddingLeft={EDGE}><Text>Find  </Text>
        <LineText line={query} active placeholder="Type to filter" /></Box>}
      {choice.note === undefined ? null : (
        <Box paddingLeft={EDGE}>
          <Edge>
            <Text dimColor>{choice.note}</Text>
          </Edge>
        </Box>
      )}
      {choice.freeFilter && options[chosen] && <Box paddingLeft={EDGE}><Text>{options[chosen].label}</Text></Box>}
      {options.length ? <Menu options={options} chosen={chosen} size={size} /> :
        <Box paddingLeft={EDGE}><Text dimColor>{choice.empty ??
          (needle ? "No matching sessions." : "No sessions yet.")}</Text></Box>}
    </Box>
  );
}

/**
 * A bar with a knob on one of its stops, the least on the left and the most on the right. It
 * holds the keys until a stop is kept or it is closed.
 */
export function Slider({ slide, onClose }: { slide: Slide; onClose(): void }) {
  const { columns } = useWindowSize();
  const [at, setAt] = useState(slide.at);
  const last = slide.stops.length - 1;
  const least = `${slide.said(slide.stops[0] ?? 0)} `;
  const most = ` ${slide.said(slide.stops[last] ?? 0)}`;
  // Forty wide, or what a narrower screen leaves between its two ends: the bar keeps to one row.
  const bar = Math.max(10, Math.min(BAR, columns - EDGE - MARGIN - least.length - most.length));
  useScreenInput((input, key) => {
    if (key.return) {
      slide.keep(slide.stops[at] ?? 0);
    } else if (key.escape || (key.ctrl && input === "c")) {
      onClose();
    } else {
      setAt(slid(at, slide.stops.length, input, key));
    }
  });
  // The knob stands where the stop is among the stops, not where its number is among the numbers:
  // each press moves it the same way, however far apart two stops are.
  const knob = last <= 0 ? 0 : Math.round((at / last) * (bar - 1));
  return (
    <Box flexDirection="column">
      <Heading mark={MOODS.asks.mark} title={slide.title} />
      {slide.note === undefined ? null : (
        <Box paddingLeft={EDGE}>
          <Edge>
            <Text dimColor>{slide.note}</Text>
          </Edge>
        </Box>
      )}
      <Box marginTop={1} paddingLeft={EDGE}>
        <Text dimColor>{least}</Text>
        <Text color={ACCENT}>{"━".repeat(knob)}</Text>
        <Text bold color={ACCENT}>
          ●
        </Text>
        <Text dimColor>{"─".repeat(bar - 1 - knob)}</Text>
        <Text dimColor>{most}</Text>
      </Box>
      <Box paddingLeft={LABEL}>
        <Text bold>{slide.said(slide.stops[at] ?? 0)}</Text>
        <Text dimColor>{at === slide.at ? " · as it is now" : ""}</Text>
      </Box>
    </Box>
  );
}

/** What the chat's line to write on is given. The keys it does not use itself go to the handlers. */
export type InputProps = {
  rows: number;
  line: Line;
  onLine(line: Line): void;
  /** The lines sent before, oldest first. */
  sent: readonly string[];
  /** False while something else holds the keys. */
  active: boolean;
  searching?: boolean;
  /** The heading over the line: whom it goes to. */
  heading: HeadingProps;
  /** What the agent is doing, for the row over the heading; null while it does nothing. */
  doing: ReactNode;
  /** The keys of the moment, for the status line under the line. */
  hint: Hint;
  /** Keys the status line leaves out: only the list of keys shows them. */
  more?: Hint;
  /** What the status line says on its right. */
  facts: ReactNode;
  /** What the empty line says. */
  placeholder: string;
  onComplete?(): void;
  onSubmit(text: string): void;
  onCompass(): void;
  onCycleProfile(): void;
  onEscape(): void;
  onInterrupt(): void;
};

/**
 * The line to write on, under its heading, with the status line under it, the lines sent before
 * on Up and Down, and the list of commands. The row over the heading is always there, empty or
 * saying what the agent does, so that nothing moves when work starts or ends.
 */
export function Input(props: InputProps) {
  const { line, sent } = props;
  const { stdin } = useStdin();
  // Several keys can arrive between draws, including text on either side of a wheel event.
  const draft = useRef(line);
  useLayoutEffect(() => { draft.current = line; }, [line]);
  const onLine = (next: Line) => {
    draft.current = next;
    props.onLine(next);
  };
  // The text for which Esc closed the menu: typing opens it again.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0);
  // How far back Up has gone in the lines sent before, and what was typed before it did.
  const [back, setBack] = useState<{ index: number; draft: string } | null>(null);
  const found = !props.active || back !== null || closedFor === line.text ? null : menuOf(line.text);
  const menu = found !== null && found.length > 0 ? found : null;
  const menuRows = Math.max(1, Math.min(ROWS, props.rows - CHAT_FOOTER_ROWS - 2));
  const command = menu?.[Math.min(chosen, menu.length - 1)];

  const change = (next: Line): void => {
    if (next.text !== draft.current.text) {
      setChosen(0);
      setBack(null);
    }
    onLine(next);
  };

  const recall = (previous: boolean): void => {
    if (previous && sent.length > 0) {
      const index = back === null ? sent.length - 1 : Math.max(0, back.index - 1);
      setBack({ index, draft: back?.draft ?? draft.current.text });
      onLine(lineOf(sent[index] ?? ""));
    } else if (!previous && back !== null) {
      const index = back.index + 1;
      setBack(index < sent.length ? { index, draft: back.draft } : null);
      onLine(lineOf(index < sent.length ? (sent[index] ?? "") : back.draft));
    }
  };

  const onKey = (input: string, key: Key): void => {
    if (key.eventType === "release") return;
    if (key.tab && key.shift) {
      props.onCycleProfile();
    } else if (key.ctrl && input === "p") {
      props.onCompass();
    } else if (key.ctrl && input === "c") {
      props.onInterrupt();
    } else if (key.ctrl && (input === "r" || input === "s")) {
      recall(input === "r");
    } else if (command !== undefined && menu !== null && (key.upArrow || key.downArrow)) {
      setChosen(moved(chosen, menu.length, key));
    } else if (command !== undefined && key.escape) {
      setClosedFor(draft.current.text);
    } else if (command !== undefined && key.tab) {
      change(lineOf(command.takes === "" ? `/${command.name}` : `/${command.name} `));
    } else if (key.tab && props.onComplete && !draft.current.text) {
      props.onComplete();
    } else if (key.escape) {
      props.onEscape();
    } else if (key.return) {
      const text = command && line.text === draft.current.text ? `/${command.name}` : draft.current.text;
      draft.current = lineOf("");
      setBack(null);
      props.onSubmit(text);
    } else if (key.upArrow || key.downArrow) {
      // In the history reader the terminal sends wheel movement as ordinary cursor keys.
      const plain = !key.meta && !key.shift && !key.ctrl;
      if (plain && stdin.emit(scrollHistory, key.upArrow ? 1 : -1)) return;
      recall(key.upArrow);
    } else {
      const next = edited(draft.current, input, key);
      if (next !== null) {
        change(next);
      }
    }
  };
  useScreenInput(onKey, { isActive: props.active });

  const options = menu?.map((each) => ({ label: usageOf(each), detail: each.about })) ?? [];
  return (
    <Box flexDirection="column">
      {menu === null ? null : (
        <Box flexDirection="column" marginTop={1}>
          <Heading title="commands" legend={outOf(menu.length, menuRows)} />
          <Menu options={options} chosen={Math.min(chosen, menu.length - 1)} size={menuRows} />
        </Box>
      )}
      <Box height={1} paddingLeft={EDGE}>
        {props.doing}
      </Box>
      <Heading {...props.heading} />
      <Box minHeight={CHAT_DRAFT_ROWS} paddingLeft={EDGE} paddingRight={MARGIN}>
        <LineText line={line} active={props.active} placeholder={props.placeholder} />
      </Box>
      <Status editing={props.active || props.searching} hint={menu === null ? props.hint : MENU_HINT}
        more={menu === null ? props.more : undefined} facts={props.facts} quiet={menu === null} />
    </Box>
  );
}
