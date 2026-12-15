/**
 * One extension: the settings it needs, one row each, its sign-in when it asks for one, what it has
 * to say, and the models it brings. Enter on a setting changes it. A secret is typed without being
 * shown, and an agent is picked from the ones there are, so that a name nobody has cannot be given.
 * Enter on the sign-in runs it, in sign_in.tsx. What is given reaches the extension's program by
 * itself: a channel listens with it, and nothing has to be started again by hand.
 */
import { Box, Text } from "ink";
import { type ReactElement, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import { messageOf } from "./errors.ts";
import { LineText, Picker } from "./input.tsx";
import { edited, lineOf, moved } from "./keys.ts";
import type { Choice, Line } from "./keys.ts";
import { EDGE, Edge, Heading, Lane, Status } from "./layout.tsx";
import type { Hint } from "./layout.tsx";
import { Brought, Lines } from "./notes.tsx";
import { useScreenInput } from "./shortcuts.tsx";
import { SignIn } from "./sign_in.tsx";
import { endedOf } from "./signing.ts";
import type { Ended } from "./signing.ts";
import { bringsOf, masked, nextOf, saysOf, shownOf, wrongOf } from "./standing.ts";
import type { Said } from "./standing.ts";
import { useClock } from "./use_clock.ts";

const HINT: Hint = [["↑↓", "choose"], ["enter", "change"], ["esc", "back"]];
const SIGN_HINT: Hint = [["↑↓", "choose"], ["enter", "sign in"], ["esc", "back"]];
const SIGN_ROW = "sign in";
const TYPING_HINT: Hint = [["enter", "keep"], ["esc", "cancel"]];
const PICK_HINT: Hint = [["↑↓", "choose"], ["enter", "pick"], ["esc", "cancel"]];
const NO_AGENTS = "There are no agents yet. Make one first: esc, esc, then n.";

/** What the screen is given: the extension by name, and where to go when the person is done. */
export type SettingsProps = { iris: Iris; name: string; onDone(): void; onQuit(): void };

/** The settings of one extension, the line or the list a setting is changed with, and its note. */
export function Settings({ iris, name, onDone, onQuit }: SettingsProps): ReactElement {
  useClock();
  // Asked at every draw, so that what was just given shows at once.
  const extension = iris.extensions().find((each) => each.name === name);
  const settings = extension?.settings ?? [];
  const agents = iris.agents();
  // The sign-in, when it asks for one, is the row after the settings.
  const rows = settings.length + (extension?.login == null ? 0 : 1);
  const [at, setAt] = useState(() => (extension === undefined ? 0 : nextOf(extension, -1)));
  const [typing, setTyping] = useState<Line | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [signing, setSigning] = useState(false);
  // What the last thing done came to, when there is something to say: a fault, or a sign-in.
  const [said, setSaid] = useState<Said | null>(null);
  const setting = settings[at];
  const failed = (text: string): void => setSaid({ text, tone: "failed" });

  const keep = (value: string): void => {
    if (setting === undefined || extension === undefined) {
      return;
    }
    try {
      iris.setExtension(name, setting.name, value);
      setTyping(null);
      setSaid(null);
      setAt(nextOf(extension, at));
    } catch (thrown) {
      // Said in the form, with the line still there to put right.
      failed(messageOf(thrown));
    }
  };

  // Not signed in, the reason is said and nothing else changes; signed in, the row says who.
  const ended = (end: Ended): void => {
    setSigning(false);
    setSaid(endedOf(end, iris.extensions().find((each) => each.name === name)));
  };

  const change = (): void => {
    if (at === settings.length && rows > at) {
      setSigning(true);
      return;
    }
    if (setting === undefined) {
      return;
    }
    if (setting.kind !== "agent") {
      // A secret is typed afresh: what it is set to is not shown, and so not edited.
      setTyping(lineOf(setting.kind === "secret" ? "" : (setting.value ?? "")));
    } else if (agents.length === 0) {
      failed(NO_AGENTS);
    } else {
      const options = agents.map((agent) => ({ label: agent.name, detail: agent.mission }));
      const chosen = Math.max(0, agents.findIndex((agent) => agent.name === setting.value));
      const pick = (index: number): void => {
        setChoice(null);
        keep(agents[index]?.name ?? "");
      };
      setChoice({ title: setting.name, note: setting.about, options, chosen, pick });
    }
  };

  // Listening on while a sign-in runs, and leaving its keys to it: a key pressed as soon as it ends
  // is not lost while the screen starts to listen again.
  useScreenInput(
    (input, key) => {
      if (signing) {
        return;
      }
      if (typing !== null) {
        if (key.escape || (key.ctrl && input === "c" && typing.text === "")) {
          setTyping(null);
          setSaid(null);
        } else if (key.ctrl && input === "c") {
          setTyping(lineOf(""));
        } else if (key.return) {
          keep(typing.text);
        } else {
          setTyping(edited(typing, input, key) ?? typing);
        }
        return;
      }
      setSaid(null);
      if (key.escape) {
        onDone();
      } else if (key.ctrl && input === "c") {
        onQuit();
      } else if (key.return) {
        change();
      } else {
        setAt(moved(at, rows, key));
      }
    },
    { isActive: choice === null },
  );

  if (extension === undefined) {
    return (
      <Box flexDirection="column" marginTop={1}>
        <Heading title={name} />
        <Box paddingLeft={EDGE}>
          <Text>{`${name} is no longer there.`}</Text>
        </Box>
        <Box marginTop={1}>
          <Status hint={[["esc", "back"]]} />
        </Box>
      </Box>
    );
  }
  if (choice !== null) {
    return (
      <Box flexDirection="column" marginTop={1}>
        <Picker choice={choice} onClose={() => setChoice(null)} />
        <Box marginTop={1}>
          <Status hint={PICK_HINT} />
        </Box>
      </Box>
    );
  }
  const names = agents.map((agent) => agent.name);
  const brings = bringsOf(extension);
  const labels = [...settings.map((each) => each.name), ...(rows > settings.length ? [SIGN_ROW] : [])];
  const width = Math.max(4, ...labels.map((label) => label.length)) + 2;
  const about = setting?.about ?? (at === settings.length ? extension.login : null);
  let hint = HINT;
  if (typing !== null) hint = TYPING_HINT;
  else if (at === settings.length && rows > at) hint = SIGN_HINT;
  return (
    <Box flexDirection="column" marginTop={1}>
      <Heading title={extension.name} legend={brings} />
      <Box paddingLeft={EDGE}>
        <Edge>
          <Text dimColor>{extension.about}</Text>
        </Edge>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {rows === 0 ? (
          <Box paddingLeft={EDGE}>
            <Text dimColor>It has no settings.</Text>
          </Box>
        ) : null}
        {settings.map((each, index) => {
          const wrong = wrongOf(each, names);
          return (
            <Lane key={each.name} at={index === at}>
              <Box width={width} flexShrink={0}>
                <Text dimColor={index !== at}>{each.name}</Text>
              </Box>
              {index === at && typing !== null ? (
                <LineText line={each.kind === "secret" ? masked(typing) : typing} active />
              ) : (
                <Text color={wrong === null ? undefined : "red"} dimColor={!each.set} wrap="truncate-end">
                  {wrong === null ? shownOf(each) : `${shownOf(each)} · ${wrong}`}
                </Text>
              )}
            </Lane>
          );
        })}
        {rows === settings.length ? null : (
          <Lane at={at === settings.length}>
            <Box width={width} flexShrink={0}>
              <Text dimColor={at !== settings.length}>{SIGN_ROW}</Text>
            </Box>
            <Text dimColor={extension.signed === null} wrap="truncate-end">
              {extension.signed ?? "nobody is signed in"}
            </Text>
          </Lane>
        )}
        {about === null ? null : (
          <Box paddingLeft={EDGE + width}>
            <Edge>
              <Text dimColor>{about}</Text>
            </Edge>
          </Box>
        )}
      </Box>
      {signing ? (
        <SignIn iris={iris} name={name} onEnd={ended} />
      ) : (
        <>
          <Lines lines={saysOf(extension, names, iris.awake())} />
          {!extension.catalog && <Brought models={extension.models} />}
          {said === null ? null : <Lines lines={[said]} />}
          <Box marginTop={1}>
            <Status editing={typing !== null} hint={hint} />
          </Box>
        </>
      )}
    </Box>
  );
}
