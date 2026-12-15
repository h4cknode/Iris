/**
 * The new-agent form keeps the draft and its tool selection until the person confirms both.
 */
import { Box, Text } from "ink";
import { type ReactElement, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import { DEFAULT_TOOL_ASSIGNMENTS } from "../../../src/runtime/iris.ts";
import type { ToolChoice } from "../../../src/runtime/types.ts";
import { PROFILE_ABOUT } from "./commands.ts";
import { messageOf } from "./errors.ts";
import { FIELDS, checked } from "../../new_agent.ts";
import type { Field } from "../../new_agent.ts";
import { LineText } from "./input.tsx";
import { edited, lineOf } from "./keys.ts";
import type { Line } from "./keys.ts";
import { EDGE, Heading, Lane, Status } from "./layout.tsx";
import type { Hint } from "./layout.tsx";
import { useScreenInput } from "./shortcuts.tsx";
import { tilde } from "./status.ts";
import { ToolPicker } from "./tool_picker.tsx";

type Texts = Record<Exclude<Field, "profile">, Line>;

const HINT: Hint = [["tab or enter", "next field"], ["esc", "cancel"]];
const PROFILE_HINT: Hint = [["shift-tab/←→", "choose"], ["enter", "tools"], ["esc", "cancel"]];
// How wide the column of the fields' names is.
const NAMES = 11;

/** What the form is given. `onDone` is told the new agent's id, or null when the person gave up. */
export type NewAgentProps = {
  iris: Iris;
  cwd: string;
  home: string;
  onDone(agentId: string | null): void;
  onQuit(): void;
};

/** The form that creates an agent through the facade. */
export function NewAgentForm(props: NewAgentProps): ReactElement {
  const { iris } = props;
  const [texts, setTexts] = useState<Texts>(() => ({
    name: lineOf(""),
    mission: lineOf(""),
    workspace: lineOf(tilde(props.cwd, props.home)),
  }));
  const [profile, setProfile] = useState(0);
  const [at, setAt] = useState(0);
  const [choices, setChoices] = useState<ToolChoice[] | null>(null);
  const [selected, setSelected] = useState<readonly string[]>(DEFAULT_TOOL_ASSIGNMENTS);
  const [focused, setFocused] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const field = FIELDS[at] ?? "name";
  const last = FIELDS.length - 1;
  const chosen = iris.profiles[profile] ?? "ask";

  function advance(ids?: readonly string[]): void {
    const draft = {
      name: texts.name.text,
      mission: texts.mission.text,
      workspace: texts.workspace.text,
      profile: chosen,
    };
    const result = checked(draft, props.cwd, props.home);
    if (!result.ok) {
      setError(result.error);
      setAt(FIELDS.indexOf(result.field));
      setChoices(null);
      return;
    }
    try {
      if (ids !== undefined) {
        setSelected(ids);
        props.onDone(iris.createAgent({ ...result.agent, toolAssignments: ids }).id);
        return;
      }
      const available = iris.toolChoices();
      const kept = selected.filter(id => available.some(choice => choice.id === id));
      setChoices(available);
      setSelected(kept);
      setError(kept.length < selected.length ? "A selected tool is no longer available." : null);
    } catch (thrown) {
      setError(messageOf(thrown));
      setChoices(null);
      setAt(0);
    }
  }

  useScreenInput((input, key) => {
    if (key.escape) {
      props.onDone(null);
    } else if (key.ctrl && input === "c") {
      if (field !== "profile" && texts[field].text !== "") {
        setTexts({ ...texts, [field]: lineOf("") });
      } else {
        props.onQuit();
      }
    } else if (field === "profile" && key.tab && key.shift) {
      setProfile(index => (index + 1) % iris.profiles.length);
    } else if (at === last && (key.return || key.tab || key.downArrow)) {
      advance();
    } else if ((key.tab && key.shift) || key.upArrow) {
      setAt(Math.max(0, at - 1));
    } else if (key.return || key.tab || key.downArrow) {
      setAt(key.downArrow ? Math.min(last, at + 1) : (at + 1) % FIELDS.length);
    } else if (field === "profile") {
      let next = profile;
      if (key.leftArrow) next--;
      else if (key.rightArrow) next++;
      setProfile(Math.min(iris.profiles.length - 1, Math.max(0, next)));
    } else {
      const next = edited(texts[field], input, key);
      if (next !== null) {
        setTexts({ ...texts, [field]: next });
        setError(null);
      }
    }
  }, { isActive: choices === null });

  if (choices) return <ToolPicker name={texts.name.text.trim()} choices={choices} initial={selected} focused={focused}
    confirm="create" notice={error} onInterrupt={props.onQuit} onConfirm={advance}
    onBack={(ids, id) => { setSelected(ids); setFocused(id); setChoices(null); }} />;
  return (
    <Box flexDirection="column" marginTop={1}>
      <Heading title="New agent" />
      <Box flexDirection="column">
        {FIELDS.map((each, index) => (
          <Lane key={each} at={index === at}>
            <Box width={NAMES} flexShrink={0}>
              <Text dimColor={index !== at}>{each}</Text>
            </Box>
            {each === "profile" ? (
              <Box>
                {iris.profiles.map((name) => (
                  <Box key={name} marginRight={2}>
                    <Text bold={name === chosen} dimColor={name !== chosen}>{name}</Text>
                  </Box>
                ))}
              </Box>
            ) : (
              <LineText line={texts[each]} active={index === at} />
            )}
          </Lane>
        ))}
        <Box paddingLeft={EDGE + NAMES}>
          <Text dimColor>{PROFILE_ABOUT[chosen]}</Text>
        </Box>
      </Box>
      {error === null ? null : (
        <Box marginTop={1} paddingLeft={EDGE}>
          <Text color="red">{error}</Text>
        </Box>
      )}
      <Box marginTop={1}>
        <Status editing={field !== "profile"} hint={field === "profile" ? PROFILE_HINT : HINT} />
      </Box>
    </Box>
  );
}
