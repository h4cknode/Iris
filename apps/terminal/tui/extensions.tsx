/**
 * The Extensions screen: what Iris can do beyond its core, the channels that reach the person
 * and the tools an agent is given. One row each, with how it stands, and Enter opens its settings.
 * It is read again from its folders every second, so what a channel says shows as it changes.
 */
import { Box, Text, useWindowSize } from "ink";
import { type ReactElement, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import { paged, windowOf } from "./keys.ts";
import { EDGE, Heading, LABEL, Lane, Status } from "./layout.tsx";
import type { Hint } from "./layout.tsx";
import { MOODS } from "./palette.ts";
import { Settings } from "./settings.tsx";
import { useScreenInput } from "./shortcuts.tsx";
import { standingOf } from "./standing.ts";
import { useClock } from "./use_clock.ts";

const HINT: Hint = [["↑↓", "choose"], ["enter", "set up"], ["esc", "agents"], ["q", "leave"]];
const EMPTY_HINT: Hint = [["esc", "agents"], ["q", "leave"]];

/** What the Extensions screen is given. */
export type ExtensionsProps = { iris: Iris; onLeave(): void; onQuit(): void };

/** The list of extensions with how each stands, and the settings of the one that is opened. */
export function Extensions({ iris, onLeave, onQuit }: ExtensionsProps): ReactElement {
  useClock();
  const [selected, select] = useState("");
  const { rows } = useWindowSize();
  const [opened, setOpened] = useState<string | null>(null);
  // Asked at every draw: the folders are the truth, and a program may just have left its note.
  const all = iris.extensions();
  const chosen = Math.max(0, all.findIndex(each => each.name === selected));
  const capacity = Math.max(1, Math.floor((rows - 6) / 2));
  const visible = windowOf(all.length, chosen, capacity);
  const agents = iris.agents().map((agent) => agent.name);
  const up = iris.awake();

  useScreenInput(
    (input, key) => {
      const extension = all[chosen];
      if (key.return && extension !== undefined) {
        setOpened(extension.name);
      } else if (key.escape) {
        onLeave();
      } else if (input === "q" || (key.ctrl && input === "c")) {
        onQuit();
      } else {
        select(all[paged(chosen, all.length, capacity, key)]?.name ?? "");
      }
    },
    { isActive: opened === null },
  );

  if (opened !== null) {
    return <Settings iris={iris} name={opened} onDone={() => setOpened(null)} onQuit={onQuit} />;
  }
  const width = Math.min(20, Math.max(4, ...all.map((each) => each.name.length))) + 2;
  return (
    <Box flexDirection="column" marginTop={1}>
      <Heading title="Extensions" legend={up ? "up" : "Iris is down"} />
      {all.length === 0 ? (
        <Box paddingLeft={EDGE}>
          <Text dimColor>None yet.</Text>
        </Box>
      ) : null}
      {all.slice(visible.start, visible.end).map((each, offset) => {
        const index = visible.start + offset;
        const standing = standingOf(each, agents, up);
        const mood = MOODS[standing.mood];
        const quiet = standing.mood === "new";
        const color = standing.mood === "failed" ? mood.color : undefined;
        const mark = { mark: mood.mark === "" ? "●" : mood.mark, color: mood.color, dim: quiet };
        return (
          <Box key={each.name} flexDirection="column">
            <Lane at={index === chosen} mark={mark}>
              <Box width={width} flexShrink={0}>
                <Text bold={index === chosen} wrap="truncate-end">
                  {each.name}
                </Text>
              </Box>
              <Text color={color} dimColor={quiet} wrap="truncate-end">
                {standing.text}
              </Text>
            </Lane>
            <Box paddingLeft={LABEL + width}>
              <Text dimColor wrap="truncate-end">
                {each.about}
              </Text>
            </Box>
          </Box>
        );
      })}
      <Box marginTop={1}>
        <Status hint={all.length === 0 ? EMPTY_HINT : HINT} />
      </Box>
    </Box>
  );
}
