/**
 * What the screen of one extension says under its rows, each part set apart: lines in their tones,
 * such as its note or what the last thing done came to, and the models it brings.
 */
import { Box, Text } from "ink";
import type { Offered } from "../../../src/runtime/types.ts";
import { EDGE } from "./layout.tsx";
import { aboutOf } from "./models.ts";
import type { Said } from "./standing.ts";

// How each line is drawn: a fault in red, a plain fact in the terminal's own colour, the rest dim.
const TONES: Record<Said["tone"], { color?: string; dim: boolean }> = {
  failed: { color: "red", dim: false },
  quiet: { dim: true },
  plain: { dim: false },
};

/** Lines of what an extension says, each in its tone. */
export function Lines({ lines }: { lines: readonly Said[] }) {
  return (
    <Box flexDirection="column" marginTop={1} paddingLeft={EDGE}>
      {lines.map((line, index) => (
        <Text key={index} color={TONES[line.tone].color} dimColor={TONES[line.tone].dim}>
          {line.text}
        </Text>
      ))}
    </Box>
  );
}

/** The models an extension brings, by name, each with a few words and how much it reads at once. */
export function Brought({ models }: { models: readonly Offered[] }) {
  if (models.length === 0) {
    return null;
  }
  const width = Math.max(...models.map((model) => model.name.length)) + 2;
  return (
    <Box flexDirection="column" marginTop={1} paddingLeft={EDGE}>
      <Text dimColor>{models.length === 1 ? "The model it brings" : "The models it brings"}</Text>
      {models.map((model) => (
        <Box key={model.name}>
          <Box width={width} flexShrink={0}>
            <Text wrap="truncate-end">{model.name}</Text>
          </Box>
          <Text dimColor wrap="truncate-end">
            {aboutOf(model)}
          </Text>
        </Box>
      ))}
    </Box>
  );
}
