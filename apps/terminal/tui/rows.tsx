/**
 * How a conversation looks: each finished item, a reply laid out from its Markdown, and the line
 * that says what the agent is doing. Calm on purpose: the terminal's own colour for what is said,
 * dim for the rest, the accent for marks, and red only for a failure. It keeps the columns that
 * layout.tsx sets out: what is said at the edge, the mark of who said it before it.
 */
import { Box, Text, useAnimation, useWindowSize } from "ink";
import { memo } from "react";
import { Diagram } from "./diagram.tsx";
import { laidOut, tableWidths } from "./markdown.ts";
import type { Block, Span, TableRows } from "./markdown.ts";
import { EDGE, Edge, Heading, MARGIN, Mark } from "./layout.tsx";
import { ACCENT, CODE, MOODS, SPIN_MS, SPINNER } from "./palette.ts";
import { clip, span } from "./status.ts";
import type { Work } from "./status.ts";
import type { Entry } from "./transcript.ts";

// The columns of the row that says what the agent does, besides what it does: its mark and the time.
const DOING_OWN = EDGE + 2 + " · 59m".length + MARGIN;

/** One finished item of a conversation. It never changes, so it is worked out again only for a new width. */
export const Row = memo(function Row({ entry, columns }: { entry: Entry; columns: number }) {
  const top = entry.gap ? 1 : 0;
  switch (entry.kind) {
    case "header":
      // Set apart from the top of the screen, which is cleared for each conversation.
      return (
        <Box marginTop={1} flexDirection="column">
          <Heading title={entry.name} legend={entry.detail} />
        </Box>
      );
    case "person":
      return (
        <Box marginTop={top}>
          <Mark mark="›" color={ACCENT} width={EDGE} />
          <Edge>
            <Text bold>{entry.text}</Text>
          </Edge>
        </Box>
      );
    case "agent":
      return (
        <Box marginTop={top} paddingLeft={EDGE}>
          <Reply text={entry.text} fence={entry.fence ?? null} dim={entry.aside} width={columns - EDGE} />
        </Box>
      );
    case "asked": {
      // In the accent, like everything the person acts on: it is their turn. What a yes would run
      // is shown character for character, not laid out: it must be read as it will run.
      const [first = "", ...rest] = entry.text.split("\n");
      return (
        <Box marginTop={top}>
          <Mark mark={MOODS.asks.mark} bold color={ACCENT} width={EDGE} />
          {entry.yes !== true ? (
            <Reply text={entry.text} fence={null} width={columns - EDGE} />
          ) : (
            <Box flexDirection="column">
              <Edge>
                <Text>{first}</Text>
              </Edge>
              {rest.map((call, index) => (
                <Box key={index}>
                  <Mark mark="│" dim />
                  <Text color={CODE}>{call}</Text>
                </Box>
              ))}
            </Box>
          )}
        </Box>
      );
    }
    case "tool":
      return (
        <Box marginTop={top} paddingLeft={EDGE}>
          <Mark mark="·" dim />
          <Text dimColor wrap="truncate-end">
            {entry.line}
          </Text>
        </Box>
      );
    case "arrived":
      return (
        <Box marginTop={top}>
          <Mark mark="›" dim width={EDGE} />
          <Edge>
            <Text dimColor>
              <Text italic>{entry.from}</Text>
              {` · ${entry.text}`}
            </Text>
          </Edge>
        </Box>
      );
    case "note":
      if (entry.tone === "failed") {
        // What went wrong in red, then what to do about it, quietly.
        const [first = "", ...rest] = entry.text.split("\n");
        return (
          <Box marginTop={top}>
            <Mark mark={MOODS.failed.mark} color={MOODS.failed.color} width={EDGE} />
            <Box flexDirection="column">
              <Edge>
                <Text color={MOODS.failed.color}>{first}</Text>
              </Edge>
              {rest.length === 0 ? null : (
                <Edge>
                  <Text dimColor>{rest.join("\n")}</Text>
                </Edge>
              )}
            </Box>
          </Box>
        );
      }
      return (
        <Box marginTop={top} paddingLeft={EDGE}>
          <Edge>
            <Text dimColor={entry.tone === "quiet"}>{entry.text}</Text>
          </Edge>
        </Box>
      );
  }
});

type ReplyProps = { text: string; fence: string | null; width: number; live?: boolean; dim?: boolean };

/**
 * A reply, or a part of one, laid out from its Markdown. `live` is for the part still being typed,
 * and `dim` for what the agent wrote for itself, which nobody was sent.
 *
 * The frame supplies the width, including when it reprints a slice at its original size.
 */
export function Reply({ text, fence, width, live, dim }: ReplyProps) {
  const { blocks } = laidOut(text, fence, live);
  return (
    <Box flexDirection="column">
      {blocks.map((block, index) => (
        <Line key={index} block={block} width={width} dim={dim === true} />
      ))}
    </Box>
  );
}

/** The spinner's glyph, turning: the one thing on screen that moves, and only while an agent works. */
export function Spin() {
  const { frame } = useAnimation({ interval: SPIN_MS });
  return <Text color={MOODS.working.color}>{SPINNER[frame % SPINNER.length]}</Text>;
}

/** What the agent is doing with the conversation in hand, and for how long, on one row. */
export function Spinner({ work }: { work: Work }) {
  const { columns } = useWindowSize();
  // Drawn again with every turn of the glyph, so that the time goes on with it.
  const { frame } = useAnimation({ interval: SPIN_MS });
  // What it does is cut before the time is: a long command must not hide how long it has run.
  const doing = clip(work.doing, Math.max(10, columns - DOING_OWN));
  return (
    <Box>
      <Mark mark={SPINNER[frame % SPINNER.length]} color={MOODS.working.color} />
      <Text dimColor wrap="truncate-end">{`${doing} · ${span(Date.now() - work.since)}`}</Text>
    </Box>
  );
}

function Line({ block, width, dim }: { block: Block; width: number; dim: boolean }) {
  switch (block.kind) {
    case "blank":
      return <Box height={1} />;
    case "text":
      return (
        <Box paddingLeft={block.indent}>
          <Spans spans={block.spans} dim={dim} />
        </Box>
      );
    case "heading":
      return <Spans spans={block.spans} bold dim={dim} />;
    case "table":
      return <Table rows={block.rows} width={width} dim={dim} />;
    case "diagram":
      return <Diagram source={block.source} width={width} dim={dim} />;
    case "item":
      // The text hangs past the mark: a long item wraps under its own first word.
      return (
        <Box paddingLeft={block.indent}>
          <Box width={block.mark.length + 1} flexShrink={0}>
            <Text dimColor>{block.mark}</Text>
          </Box>
          <Spans spans={block.spans} dim={dim} />
        </Box>
      );
    case "quote":
      return (
        <Box>
          <Mark mark="│" dim />
          <Spans spans={block.spans} italic dim={dim} />
        </Box>
      );
    case "code":
      // Under a dim bar, like what a yes would run: code is read as it is written.
      return (
        <Box minHeight={1}>
          <Mark mark="│" dim />
          <Text color={CODE} dimColor={dim}>
            {block.text}
          </Text>
        </Box>
      );
    case "rule":
      // Forty wide, or as wide as the screen when that is less.
      return (
        <Text dimColor wrap="truncate-end">
          {"─".repeat(40)}
        </Text>
      );
  }
}

function Table({ rows, width, dim }: { rows: TableRows; width: number; dim: boolean }) {
  const widths = tableWidths(rows, width);
  if (widths === null) {
    const header = rows[1] === null && rows.length > 2 ? rows[0] : null;
    const records = header ? rows.slice(2) : rows;
    return <Box flexDirection="column">
      {records.map((row, index) => row && <Box key={index} flexDirection="column" marginTop={index ? 1 : 0}>
        {row.map((cell, column) => {
          const label = header?.[column];
          const spans = label?.length
            ? [...label.map(span => ({ ...span, bold: true })), { text: ": " }, ...cell]
            : cell;
          return <Spans key={column} spans={spans} dim={dim} />;
        })}
      </Box>)}
    </Box>;
  }
  const divider = "├" + widths.map(width => "─".repeat(width + 2)).join("┼") + "┤";
  return <Box flexDirection="column">
    {rows.map((row, index) => {
      if (row === null) return <Text key={index} dimColor>{divider}</Text>;
      return <Box key={index}>
        {widths.map((cellWidth, column) => {
          const last = column === widths.length - 1;
          return <Box key={column} width={cellWidth + (last ? 4 : 3)} paddingX={1} minHeight={1}
            borderStyle="single" borderDimColor borderRight={last} borderTop={false} borderBottom={false}>
            <Spans spans={row[column] ?? []} bold={rows[index + 1] === null} dim={dim} />
          </Box>;
        })}
      </Box>;
    })}
  </Box>;
}

type SpansProps = { spans: readonly Span[]; bold?: boolean; italic?: boolean; dim?: boolean };

// One line of a reply: it may wrap, and each of its rows starts at the same edge.
function Spans({ spans, bold, italic, dim }: SpansProps) {
  return (
    <Edge>
      <Text bold={bold} italic={italic}>
        {spans.map((each, index) => (
          <Text
            key={index}
            bold={each.bold}
            italic={each.italic}
            strikethrough={each.strike}
            dimColor={dim === true || each.dim}
            color={each.code === true ? CODE : undefined}
          >
            {each.text}
          </Text>
        ))}
      </Text>
    </Edge>
  );
}
