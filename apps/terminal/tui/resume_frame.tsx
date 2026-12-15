import { Box, renderToString, Text, useBoxMetrics, useStdin } from "ink";
import type { DOMElement } from "ink";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { FrameProps } from "./chat_frame.tsx";
import type { HistoryPage } from "./resume.ts";
import { scrollHistory } from "./mouse.ts";
import { CHAT_FOOTER_ROWS } from "./layout.tsx";
import { Row } from "./rows.tsx";
import { useScreenInput } from "./shortcuts.tsx";
import { spaced, transcriptOf } from "./transcript.ts";
import type { Entry } from "./transcript.ts";

// While reading, keep a snapshot: new replies must not move the paragraph under the cursor.
// Lines are indexed from the bottom. Only format another group when the reader reaches it.
function reader(entries: readonly Entry[], older: HistoryPage["older"], reply: ReactNode, columns: number) {
  let batch = entries;
  let end = batch.length;
  let previous = older;
  const lines: string[] = [];
  const append = (body: ReactNode) => {
    const text = renderToString(<Box width={columns} flexDirection="column">{body}</Box>, { columns });
    for (const line of text.split("\n").reverse()) lines.push(line);
  };
  if (reply) append(reply);
  return (requested: number, height: number) => {
    while (lines.length < requested + height && (end || previous)) {
      if (!end && previous) {
        const page = previous();
        previous = page.older;
        if (!page.items.length) continue;
        if (batch[0] && spaced(page.items.at(-1), batch[0])) lines.push("");
        batch = transcriptOf(page.items).entries;
        end = batch.length;
      }
      const start = Math.max(0, end - 8);
      append(batch.slice(start, end).map(entry => <Row key={entry.id} entry={entry} columns={columns} />));
      end = start;
    }
    const offset = Math.min(requested, Math.max(0, lines.length - height));
    return { offset, text: lines.slice(offset, offset + height).reverse().join("\n") };
  };
}

/** A reopened chat shows the latest messages. PgUp and the mouse wheel read earlier rows on demand. */
export function ResumeFrame(props: FrameProps & { older?: HistoryPage["older"]; browsing: boolean }) {
  const { entries, rows, columns, children, reply, panel, older } = props;
  const viewport = useRef<DOMElement>(null);
  const { height } = useBoxMetrics(viewport);
  const size = Math.max(1, height || rows - CHAT_FOOTER_ROWS);
  const { stdin } = useStdin();
  const frozen = useRef<{ entries: readonly Entry[]; reply: ReactNode; columns: number;
    read: ReturnType<typeof reader> } | null>(null);
  const offset = useRef(0);
  const [text, setText] = useState<string | null>(null);
  function live() {
    frozen.current = null;
    offset.current = 0;
    setText(null);
  }
  function scroll(by: number) {
    const wanted = Math.max(0, offset.current + by);
    if (!wanted) return live();
    const snapshot = frozen.current ??= {
      entries, reply, columns, read: reader(entries, older, reply, columns),
    };
    if (snapshot.columns !== columns) {
      snapshot.columns = columns;
      snapshot.read = reader(snapshot.entries, older, snapshot.reply, columns);
    }
    const page = snapshot.read(wanted, size);
    if (!page.offset) return live();
    offset.current = page.offset;
    setText(page.text);
  }
  useScreenInput((_input, key) => {
    if (key.eventType === "release") return;
    if (key.pageUp) scroll(Math.max(1, size - 1));
    else if (key.pageDown) scroll(-Math.max(1, size - 1));
    else if ((key.end || key.return) && offset.current) live();
  }, { isActive: props.browsing });
  const move = useRef(scroll);
  move.current = scroll;
  useEffect(() => {
    if (!props.browsing) return;
    const wheel = (steps: number) => move.current(steps);
    stdin.on(scrollHistory, wheel);
    return () => { stdin.off(scrollHistory, wheel); };
  }, [props.browsing, stdin]);
  useEffect(() => {
    if (!props.browsing) return live();
    if (!offset.current) return;
    // Rewrap the snapshot outside React's commit, at the same distance from its tail.
    const update = setImmediate(() => move.current(0));
    return () => clearImmediate(update);
  }, [columns, size, props.browsing]);
  useEffect(() => { props.onFlush?.(); }, [props.onFlush]);

  return <Box height={rows} flexDirection="column">
    {panel ? children : <>
      <Box ref={viewport} flexGrow={1} minHeight={0} overflowY="hidden" flexDirection="column">
        {text !== null ? <Text wrap="truncate-end">{text}</Text> :
          <Box position="absolute" bottom={0} minHeight="100%" width="100%" flexDirection="column">
            {entries.slice(-rows).map(entry => <Row key={entry.id} entry={entry} columns={columns} />)}
            {reply}
          </Box>}
      </Box>
      <Box flexShrink={0} maxHeight={rows} flexDirection="column"
        justifyContent="flex-end" overflowY="hidden">
        <Box flexShrink={0} flexDirection="column">{children}</Box>
      </Box>
    </>}
  </Box>;
}
