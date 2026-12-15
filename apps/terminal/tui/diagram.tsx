import { renderMermaidASCII } from "beautiful-mermaid";
import { Box, Text } from "ink";
import { useMemo } from "react";
import { CODE } from "./palette.ts";
import { terminalText } from "./tool_activity.ts";

// The renderer dispatches on the first line and reads one flowchart statement per line.
function rendererSource(source: string): string {
  const text = source.trimStart().replace(/^(?:%%[^\n]*\n\s*)+/, "");
  if (!/^(?:graph|flowchart)\s/i.test(text)) return text;
  const flow = text.replace(/^((?:graph|flowchart)[ \t]+(?:TD|TB|LR|BT|RL))[ \t]*;[ \t]*/i, "$1\n");
  return flow.split("\n").map(line => {
    // Only expand shorthand on plain edges. Punctuation inside labels belongs to the drawing.
    if (!/^[\w \t;.>&<=-]+$/.test(line) || !line.includes("->")) return line;
    return line.replaceAll(";", "\n").replace(/(?<=\w)(-->|-\.->)/g, " $1");
  }).join("\n");
}

function draw(source: string) {
  // Ink supplies the terminal colours. Keep the library's box drawing and leading spaces intact.
  const drawing = renderMermaidASCII(source, { colorMode: "none", paddingX: 3, paddingY: 2 });
  const lines = terminalText(drawing).trimEnd().split("\n").map(line => line.trimEnd());
  const width = lines.reduce((max, line) => Math.max(max, Bun.stringWidth(line)), 0);
  return width ? { text: lines.join("\n"), width } : null;
}

// Mermaid's sequence layout measures each line of a caption separately. Insert explicit line
// breaks only in message and note text, keeping participants, arrows, timestamps and block syntax.
function wrapSequence(source: string, columns: number): string {
  return source.split("\n").map(line => {
    const colon = line.indexOf(":");
    if (colon < 0) return line;
    const prefix = line.slice(0, colon).trim();
    const arrow = /^(\S+?)\s*--?(?:>>?|\)|x)\s*[+-]?(\S+)$/.exec(prefix);
    const note = /^note\s+(?:over|left of|right of)\s/i.test(prefix);
    // The renderer draws a self-message's label on a single line beside its return arrow.
    if (!note && (!arrow || arrow[1] === arrow[2])) return line;
    const label = line.slice(colon + 1).trim().replace(/<br\s*\/?>|\\n/gi, "\n");
    return line.slice(0, colon + 1) + " " + Bun.wrapAnsi(label, columns, { hard: true }).replaceAll("\n", "<br/>");
  }).join("\n");
}

function drawingOf(source: string, columns: number) {
  try {
    const input = rendererSource(source);
    const original = draw(input);
    if (!original || original.width <= columns || !/^sequenceDiagram\s*(?:\n|$)/i.test(input)) return original;

    // Keep as many words beside each arrow as the measured drawing allows.
    let low = 8;
    let high = columns;
    let bestFit = null;
    let smallest = original;
    while (low <= high) {
      const cap = Math.floor((low + high) / 2);
      const wrapped = wrapSequence(input, cap);
      const candidate = wrapped === input ? original : draw(wrapped);
      if (candidate && candidate.width < smallest.width) smallest = candidate;
      if (candidate && candidate.width <= columns) {
        bestFit = candidate;
        low = cap + 1;
      } else {
        high = cap - 1;
      }
    }
    return bestFit ?? smallest;
  } catch {
    return null;
  }
}

/** A Mermaid drawing in the conversation. Oversized canvases continue in labelled column ranges. */
export function Diagram({ source, width, dim }: { source: string; width: number; dim: boolean }) {
  const clean = terminalText(source);
  const drawing = useMemo(() => drawingOf(clean, width), [clean, width]);
  if (width < 1) return null;
  if (drawing) {
    if (drawing.width <= width) return <Text dimColor={dim}>{drawing.text}</Text>;
    // Clip the canvas with Ink so every row has the same origin. Overlap one terminal cell
    // so a double-width glyph at a boundary is fully visible in one of its two sections.
    const step = Math.max(1, width - 1);
    const count = 1 + Math.ceil((drawing.width - width) / step);
    return <Box flexDirection="column">{Array.from({ length: count }, (_, i) => {
      const start = i * step;
      return <Box key={start} flexDirection="column" marginTop={i ? 1 : 0}>
        <Text dimColor>Columns {start + 1}–{Math.min(start + width, drawing.width)} of {drawing.width}</Text>
        <Box width={width} overflowX="hidden" contentOffsetX={start}>
          <Box width={drawing.width} flexShrink={0}><Text dimColor={dim}>{drawing.text}</Text></Box>
        </Box>
      </Box>;
    })}</Box>;
  }
  return <Box flexDirection="column">
    <Text dimColor>Mermaid could not draw this diagram.</Text>
    <Text color={CODE} dimColor={dim}>{clean}</Text>
  </Box>;
}
