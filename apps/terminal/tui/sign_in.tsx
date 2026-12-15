/**
 * A sign-in as it runs, under the rows of an extension's screen: what its program says, line by
 * line, the page it names on a line of its own, and the line to answer its question on. The page
 * is also asked of the browser. Esc leaves the sign-in, and so does leaving the screen: a program
 * nobody sees does not go on waiting for an answer.
 */
import { Box, Text, useWindowSize } from "ink";
import { useScreenInput } from "./shortcuts.tsx";
import { useEffect, useRef, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import { LineText } from "./input.tsx";
import { edited, lineOf } from "./keys.ts";
import type { Line } from "./keys.ts";
import { EDGE, Mark, Status } from "./layout.tsx";
import type { Hint } from "./layout.tsx";
import { ACCENT } from "./palette.ts";
import { pageNote, startSignIn } from "./signing.ts";
import type { Ended, SignIn as Running, Signing } from "./signing.ts";
import { masked } from "./standing.ts";

const ASK_HINT: Hint = [["enter", "send"], ["esc", "leave the sign-in"]];
const WAIT_HINT: Hint = [["esc", "leave the sign-in"]];

/** What a sign-in is given: the extension by name, and what to do once it has ended. */
export type SignInProps = { iris: Iris; name: string; onEnd(ended: Ended): void };

/** The sign-in to one extension, from its first line to its end. */
export function SignIn({ iris, name, onEnd }: SignInProps) {
  const { columns } = useWindowSize();
  const [signing, setSigning] = useState<Signing>({ lines: [], asked: null, ended: null });
  // What is typed in answer. A secret is drawn as dots, and is gone from here once it is sent.
  const [line, setLine] = useState<Line>(lineOf(""));
  const running = useRef<Running | null>(null);
  useEffect(() => {
    const started = startSignIn(iris.login, name, iris.host.open, setSigning);
    running.current = started;
    return () => started.leave();
  }, []);
  useEffect(() => {
    if (signing.ended !== null) {
      onEnd(signing.ended);
    }
  }, [signing.ended]);

  useScreenInput((input, key) => {
    if (key.escape || (key.ctrl && input === "c" && line.text === "")) {
      running.current?.leave();
    } else if (key.ctrl && input === "c") {
      setLine(lineOf(""));
    } else if (key.return && signing.asked !== null && line.text !== "") {
      running.current?.answer(line.text);
      setLine(lineOf(""));
    } else if (signing.asked !== null) {
      setLine(edited(line, input, key) ?? line);
    }
  });

  const { asked } = signing;
  return (
    <Box flexDirection="column">
      <Box flexDirection="column" marginTop={1} paddingLeft={EDGE}>
        {signing.lines.map((said, index) =>
          said.page ? (
            <Box key={index} flexDirection="column">
              <Text underline>{linked(said.text)}</Text>
              <Text dimColor>{pageNote(said.text, columns - EDGE, name)}</Text>
            </Box>
          ) : (
            <Text key={index}>{said.text}</Text>
          ),
        )}
        {asked === null ? (
          <Text dimColor>{`waiting for ${name}…`}</Text>
        ) : (
          <Box flexDirection="column" marginTop={signing.lines.length === 0 ? 0 : 1}>
            <Text>{asked.prompt}</Text>
            <Box>
              <Mark mark="›" color={ACCENT} />
              <LineText line={asked.secret ? masked(line) : line} active />
            </Box>
          </Box>
        )}
      </Box>
      <Box marginTop={1}>
        <Status editing={asked !== null} hint={asked === null ? WAIT_HINT : ASK_HINT} />
      </Box>
    </Box>
  );
}

// A page as a link the terminal follows whole, even where the screen breaks it over lines.
function linked(url: string): string {
  return `\u001B]8;;${url}\u0007${url}\u001B]8;;\u0007`;
}
