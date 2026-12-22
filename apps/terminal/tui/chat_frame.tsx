import { Box, Static, measureElement, useBoxMetrics } from "ink";
import type { DOMElement } from "ink";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Row } from "./rows.tsx";
import type { Entry } from "./transcript.ts";
import type { HistoryPage } from "./resume.ts";
import { ResumeFrame } from "./resume_frame.tsx";

type Slice = { entry: Entry; from: number; height: number; width: number };

/** The transcript viewport and the composer, shared by fresh and resumed conversations. */
export type FrameProps = {
  entries: readonly Entry[]; rows: number; columns: number; reply: ReactNode;
  panel: boolean; archive: boolean; onFlush?: () => void; children: ReactNode;
};

/** The composer owns the foot of the window. Reopened conversations browse their saved history. */
export function ChatFrame(props: FrameProps & { history?: HistoryPage; browsing: boolean }) {
  return props.history ? <ResumeFrame {...props} older={props.history.older} /> : <LiveFrame {...props} />;
}

// In a fresh chat finished lines leaving the top go to native scrollback once.
function LiveFrame({ entries, rows, columns, reply, panel, archive, onFlush, children }: FrameProps) {
  const [past, setPast] = useState({ slices: [] as Slice[], first: 0, skip: 0, width: columns });
  const boxes = useRef(new Map<number, DOMElement>());
  // The rows each entry took, and at what width.
  const sizes = useRef(new Map<number, { width: number; height: number }>());
  const viewport = useRef<DOMElement>(null);
  const content = useRef<DOMElement>(null);
  const { height: available } = useBoxMetrics(viewport);
  const { height } = useBoxMetrics(content);
  // Widening a partly printed paragraph must not rewrap its unread tail into rows already archived.
  const headWidth = past.skip ? Math.min(columns, past.width) : columns;

  useLayoutEffect(() => {
    entries.slice(past.first).forEach((entry, index) => {
      const box = boxes.current.get(entry.id);
      const width = index === 0 ? headWidth : columns;
      if (box) sizes.current.set(entry.id, { width, height: measureElement(box).height });
    });
  }, [entries, past, columns, headWidth]);
  // Nothing goes to scrollback while the person writes or the agent does, and what waits grows. An
  // entry with a window of rows under it is out of sight: only its place is kept, or each key
  // would wait for all of it to be laid out and drawn again.
  let inSight = entries.length;
  for (let below = 0; inSight > past.first && below < rows; ) {
    inSight--;
    below += sizes.current.get(entries[inSight]!.id)?.height ?? 0;
  }

  useLayoutEffect(() => {
    if ((!archive && !onFlush) || !viewport.current || !content.current) return;
    const space = measureElement(viewport.current).height;
    let excess = onFlush ? Infinity : measureElement(content.current).height - past.skip - space;
    if (excess <= 0 && headWidth === past.width) return;
    const slices: Slice[] = [];
    let { first, skip } = past;
    for (const entry of entries.slice(first)) {
      const box = boxes.current.get(entry.id);
      if (!box || excess <= 0) break;
      const size = measureElement(box).height;
      const count = Math.min(excess, Math.max(0, size - skip));
      const width = first === past.first ? headWidth : columns;
      if (count) slices.push({ entry, from: skip, height: count, width });
      excess -= count;
      skip += count;
      if (skip < size) break;
      first++;
      skip = 0;
    }
    if (first !== past.first || skip !== past.skip || headWidth !== past.width) {
      const width = first === past.first ? headWidth : columns;
      setPast({ slices: past.slices.concat(slices), first, skip, width });
    }
  }, [entries, past, available, height, columns, rows, archive, onFlush, headWidth]);
  useEffect(() => {
    if (onFlush && past.first === entries.length) onFlush();
  }, [onFlush, past.first, entries.length]);

  return <Box height={rows} flexDirection="column">
    <Static items={past.slices} style={{ width: "100%" }}>{(slice, i) =>
      <Box key={i} height={slice.height} flexDirection="column" overflowY="hidden" contentOffsetY={slice.from}>
        <Box width={slice.width} flexDirection="column" flexShrink={0}>
          <Row entry={slice.entry} columns={slice.width} />
        </Box>
      </Box>}
    </Static>
    {panel ? children : <>
      <Box ref={viewport} flexGrow={1} minHeight={0} flexDirection="column" overflowY="hidden"
        contentOffsetY={Math.max(past.skip, height - available)}>
        <Box ref={content} flexDirection="column" flexShrink={0}>
          {entries.slice(past.first).map((entry, index) => {
            const width = index === 0 ? headWidth : columns;
            const size = sizes.current.get(entry.id);
            const away = past.first + index < inSight && size?.width === width;
            return <Box key={entry.id} width={width} height={away ? size.height : undefined}
              flexDirection="column" flexShrink={0} ref={node => {
                if (node) boxes.current.set(entry.id, node);
                else boxes.current.delete(entry.id);
              }}>{away ? null : <Row entry={entry} columns={width} />}</Box>;
          })}
          {reply}
        </Box>
      </Box>
      <Box flexDirection="column" flexShrink={0} maxHeight={rows} justifyContent="flex-end" overflowY="hidden">
        <Box flexDirection="column" flexShrink={0}>{children}</Box>
      </Box>
    </>}
  </Box>;
}
