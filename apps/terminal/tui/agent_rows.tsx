/**
 * The rows of the Agents screen: one agent on one line, in cells as wide as their columns, the
 * words over the columns, and how many more there are above or below. They only draw: what a row
 * says is worked out in status.ts, and how wide each column is too.
 */
import { Box, Text } from "ink";
import type { ReactNode } from "react";
import type { Agent } from "../../../src/runtime/types.ts";
import { LABEL, Lane } from "./layout.tsx";
import { MOODS } from "./palette.ts";
import { Spin } from "./rows.tsx";
import type { State, Widths } from "./status.ts";

// One cell of a row, as wide as its column. It keeps two spaces after its text, even when cut.
function Cell({ width, children }: { width: number; children: ReactNode }) {
  return (
    <Box width={width} flexShrink={0} paddingRight={2}>
      {children}
    </Box>
  );
}

/** The words over the columns, dim, in the same cells as the rows under them. */
export function Heads({ widths }: { widths: Widths }) {
  const head = (word: string) => <Text dimColor wrap="truncate-end">{word}</Text>;
  return (
    <Box paddingLeft={LABEL} overflowX="hidden">
      <Cell width={widths.name}>{head("AGENT")}</Cell>
      <Box width={widths.profile} flexShrink={0}>
        {head("PROFILE")}
      </Box>
      <Cell width={widths.state}>{head("STATE")}</Cell>
      {widths.waits === 0 ? null : <Cell width={widths.waits}>{head("WAITS")}</Cell>}
      {widths.place < 8 ? null : head("WORKSPACE")}
    </Box>
  );
}

/** What one agent's row shows: its state, what waits for it, and where it works. */
export type RowProps = {
  agent: Agent;
  state: State;
  waits: string;
  at: boolean;
  widths: Widths;
  place: string;
};

/** One agent on one line. What is alive or wrong is in the terminal's colour, the rest is dim. */
export function AgentRow({ agent, state, waits, at, widths, place }: RowProps) {
  const mood = MOODS[state.mood];
  const quiet = state.mood === "idle" || state.mood === "new";
  const mark = { mark: state.mood === "working" ? <Spin /> : mood.mark, color: mood.color, dim: quiet };
  return (
    <Lane at={at} mark={mark}>
      <Cell width={widths.name}>
        <Text bold={at} wrap="truncate-end">
          {agent.name}
        </Text>
      </Cell>
      <Box width={widths.profile} flexShrink={0}>
        <Text dimColor>{agent.profile}</Text>
      </Box>
      <Cell width={widths.state}>
        <Text color={state.mood === "failed" ? mood.color : undefined} dimColor={quiet} wrap="truncate-end">
          {state.text}
        </Text>
      </Cell>
      {widths.waits === 0 ? null : (
        <Cell width={widths.waits}>
          <Text dimColor wrap="truncate-end">
            {waits}
          </Text>
        </Cell>
      )}
      <Text dimColor wrap="truncate-end">
        {place}
      </Text>
    </Lane>
  );
}

/** How many agents the list has above or below the part that fits on the screen. */
export function More({ count, up }: { count: number; up?: boolean }) {
  return (
    <Box paddingLeft={LABEL}>
      <Text dimColor>{`${up === true ? "↑" : "↓"} ${count} more`}</Text>
    </Box>
  );
}
