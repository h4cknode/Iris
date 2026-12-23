/**
 * The Agents screen: the home of the TUI, and its monitor. One row per agent, in columns that line
 * up under their names: a mark that says at a glance how it is, its name and profile, what it is
 * doing, did last or asks, what waits for it, and where it works. It is worked out again from the
 * log every second, so a run started from another terminal shows here. From here a person also
 * creates an agent, deletes one after saying yes, and goes to the extensions.
 */
import { Box, Text, useWindowSize } from "ink";
import { type ReactElement, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent } from "../../../src/runtime/types.ts";
import { unwatch, watch, watching } from "../../observer_switch.ts";
import { AgentRow, Heads, More } from "./agent_rows.tsx";
import { AgentSettings } from "./agent_settings.tsx";
import { compass } from "./compass.ts";
import type { CompassAction } from "./compass.ts";
import { messageOf } from "./errors.ts";
import { sessionChoice } from "./history.ts";
import { IdentityEditor } from "./identity.tsx";
import { Picker } from "./input.tsx";
import { confirmation, moved, windowOf } from "./keys.ts";
import type { Choice } from "./keys.ts";
import { lastWoken } from "./last_run.ts";
import { EDGE, Heading, LABEL, Status } from "./layout.tsx";
import type { Hint } from "./layout.tsx";
import { NewAgentForm } from "./new_agent.tsx";
import { useScreenInput } from "./shortcuts.tsx";
import { shortPath, stateOf, tilde, waitsOf, widthsOf } from "./status.ts";
import { TimerPanel, type OpenSession } from "./timer_panel.tsx";
import { ToolPanel } from "./tool_panel.tsx";
import { textOf } from "./transcript.ts";
import { useClock } from "./use_clock.ts";

// Enter on an agent that asks opens the conversation where it asked.
const hintOf = (asks: boolean): Hint => [
  ["↑↓ enter", asks ? "answer" : "talk"], ["n", "new"],
  ["i", "identity"], ["d", "delete"], ["e", "extensions"], ["q", "leave"],
];
const EMPTY_HINT: Hint = [["n", "new"], ["e", "extensions"], ["q", "leave"]];
const COMPASS_HINT = ["ctrl-p", "compass"] as const;
const ASK_HINT: Hint = [["↑↓", "choose"], ["enter", "pick"], ["esc", "cancel"]];
// Two lines: as one it is 81 characters, and would wrap mid-sentence on a screen 80 wide.
const GOES = "Its conversations and what it remembers go with it.\nIts workspace is not touched.";

// The rows of the screen that are not agents: the heading, the words over the columns, the hints,
// and the lines that may come.
const FRAME = 12;

/** What the Agents screen is given. `selected` is the agent to mark first, by id. */
export type AgentsProps = {
  iris: Iris;
  cwd: string;
  home: string;
  selected?: string;
  onOpen(agentId: string): void;
  openSession: OpenSession;
  /** Go to the extensions. It is told which agent was chosen, to come back to it. */
  onExtensions(agentId?: string): void;
  onQuit(): void;
};

/** The list of agents with their state, the form that adds one, and the question before deleting one. */
export function Agents(props: AgentsProps): ReactElement {
  const { iris, home } = props;
  const now = useClock(Date.now());
  const [chosenId, setChosenId] = useState(props.selected);
  const [panel, setPanel] = useState<{ kind: "timers" | "settings" | "tools"; agent: Agent } | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<{ agent: Agent; original: string } | null>(null);
  const [notice, setNotice] = useState("");
  // The picker or confirmation currently open on the home screen.
  const [asking, setAsking] = useState<Choice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { rows, columns } = useWindowSize();
  // Asked at every draw: the log is the truth, and another process may have changed it.
  const agents = iris.agents();
  const chosen = Math.max(0, agents.findIndex((agent) => agent.id === chosenId));
  const agent = agents[chosen];

  const choose = (choice: Choice): void => {
    setAsking({ ...choice, pick(index) {
      setAsking(null);
      choice.pick(index);
    } });
  };

  // Ask, then delete. The selection moves to the row that takes its place, or to the new last one.
  const remove = (agent: Agent): void => {
    const at = agents.findIndex((each) => each.id === agent.id);
    const yes = (): void => {
      try {
        iris.deleteAgent(agent);
      } catch (thrown) {
        setError(messageOf(thrown));
        return;
      }
      const left = iris.agents();
      setChosenId(left[Math.min(at, left.length - 1)]?.id);
    };
    choose(confirmation(`Delete ${agent.name} for good?`, yes, { note: GOES }));
  };

  const conversations = (agent: Agent, browse: boolean): void => {
    const pending = new Set(iris.asked(agent.id).flatMap(q => q.sessionId ? [q.sessionId] : []));
    if (browse || pending.size > 1) {
      choose(sessionChoice(iris, agent, id => props.openSession(agent.id, id)));
    } else if (pending.size) {
      props.openSession(agent.id, [...pending][0]!);
    } else props.onOpen(agent.id);
  };

  // On: start it if need be and open its page. Already on: ask whether to open it or end it.
  const observer = (): void => {
    const said = (work: Promise<string>): void => {
      work.then(setNotice, (thrown) => {
        setNotice("");
        setError(messageOf(thrown));
      });
    };
    const open = (): void => said(watch(iris).then((on) => {
      iris.host.open(on.url);
      return `The observer is on: ${on.url}`;
    }));
    const on = watching(iris);
    if (!on) {
      setNotice("Starting the observer…");
      open();
      return;
    }
    choose({
      title: "The observer is on · " + on.url,
      options: [
        { label: "Open the page", detail: "in your browser" },
        { label: "Turn it off", detail: "the page stops answering" },
      ],
      pick: index => index === 0 ? open() : said(unwatch(iris).then(() => "The observer is off.")),
    });
  };

  const actions: CompassAction[] = [];
  if (agent) {
    actions.push(
      { key: "enter", label: "Talk", detail: `open a conversation with ${agent.name}`, run: () => conversations(agent, false) },
      { key: "r", label: "Sessions", detail: `browse conversations with ${agent.name}`, terms: "sessioni riprendi", run: () => conversations(agent, true) },
      { key: "t", label: "Timers", detail: `browse timers for ${agent.name}`, run: () => setPanel({ kind: "timers", agent }) },
      { key: "s", label: "Settings", detail: `edit settings for ${agent.name}`, terms: "preferences configuration", run: () => setPanel({ kind: "settings", agent }) },
      { key: "o", label: "Tools", detail: `inspect tools for ${agent.name}`, terms: "strumenti", run: () => setPanel({ kind: "tools", agent }) },
      { key: "i", label: "Identity", detail: `edit the identity of ${agent.name}`, terms: "name mission", run: () => {
        try {
          setEditing({ agent, original: iris.memory.identity(agent) });
        } catch (err) {
          setError(messageOf(err));
        }
      } },
      { key: "d", label: "Delete agent", detail: `remove ${agent.name}`, run: () => remove(agent) },
    );
  }
  actions.push(
    { key: "n", label: "New agent", detail: "configure an agent", run: () => setCreating(true) },
    { key: "e", label: "Extensions", detail: "browse providers and channels", run: () => props.onExtensions(agent?.id) },
    { key: "w", label: "Observer", detail: "watch what the agents do, on or off", terms: "osserva dashboard page", run: observer },
    { key: "q", label: "Leave", detail: "close the terminal interface", run: props.onQuit },
  );

  useScreenInput(
    (input, key) => {
      // A refusal is said until the next key.
      setError(null);
      setNotice("");
      if (key.ctrl && input === "p") {
        choose(compass(actions, rows - 5));
        return;
      }
      if (key.ctrl && input === "c") {
        props.onQuit();
        return;
      }
      const action = !key.ctrl && actions.find(each => each.key === (key.return ? "enter" : input));
      if (action) action.run();
      else setChosenId(agents[moved(chosen, agents.length, key)]?.id);
    },
    { isActive: !creating && asking === null && editing === null && panel === null },
  );

  if (panel) {
    const shared = { iris, agent: panel.agent, close: () => setPanel(null) };
    if (panel.kind === "tools") return <ToolPanel {...shared} />;
    return panel.kind === "timers" ? <TimerPanel {...shared} openSession={props.openSession} /> :
      <AgentSettings {...shared} openSession={props.openSession} />;
  }
  if (editing) {
    const close = (saved: boolean) => {
      if (saved) setNotice(`Identity saved for ${editing.agent.name}. It applies from the next run.`);
      setEditing(null);
    };
    return <IdentityEditor iris={iris} {...editing} close={close} />;
  }
  if (creating) {
    const done = (agentId: string | null): void => {
      setCreating(false);
      setChosenId(agentId ?? chosenId);
    };
    return <NewAgentForm iris={iris} cwd={props.cwd} home={home} onDone={done} onQuit={props.onQuit} />;
  }
  if (asking !== null) {
    return (
      <Box flexDirection="column" marginTop={1}>
        <Picker key={asking.title} choice={asking} onClose={() => setAsking(null)} />
        <Box marginTop={1}>
          <Status editing={asking.searchable} hint={ASK_HINT} />
        </Box>
      </Box>
    );
  }
  // Asked for every agent, every second: only its newest run, and the steps of one in flight, or
  // of one that failed, which say when it is tried again.
  const found = agents.map((agent) => {
    const last = lastWoken(iris, agent.id);
    const open = last !== undefined && (last.endedAt === null || last.outcome === "error");
    // By conversation too, so that the log reads them from the end of it and stops there.
    const where = open ? { agentId: agent.id, sessionId: last.sessionId, runId: last.id } : null;
    const steps = where === null ? [] : iris.events({ ...where, kind: "step", last: 24 });
    const pending = (kind: "in" | "out") => iris.events({ agentId: agent.id, kind, state: "pending" });
    const [queued, timers] = [pending("in").length, iris.timers.waiting(agent).length];
    // What it said and nobody saw, apart from what it asked: that is said in its own words.
    const unread = pending("out").filter((event) => event.type !== "question").length;
    const questions = iris.asked(agent.id);
    const [asked] = questions;
    const asks = asked && textOf(asked.payload);
    const waits = waitsOf(queued, unread, timers);
    return { agent, last, steps, queued, timers, waits, asks, questions: questions.length };
  });
  const named = found.map((each) => ({ name: each.agent.name, waits: each.waits, profile: each.agent.profile }));
  const widths = widthsOf(named, columns - LABEL);
  const facts = found.map((each) => {
    const state = stateOf(each.last, each.steps, each.queued, now, widths.state - 2, each.asks);
    if (each.questions > 1) state.text = each.questions + " to answer · " + state.text;
    return { ...each, state };
  });
  // Timers fire only while something keeps the agents awake: with some waiting and nothing up, say so.
  const up = iris.awake();
  const timers = facts.reduce((sum, each) => sum + each.timers, 0);
  const many = `${timers} timer${timers === 1 ? "" : "s"}`;
  const asleep = `Iris is down: ${many} will not fire. Keep it up with: iris up`;
  const atWork = facts.filter((each) => each.state.mood === "working").length;
  const counted = `${agents.length} agent${agents.length === 1 ? "" : "s"}`;
  const legend = `${counted}${atWork === 0 ? "" : ` · ${atWork} at work`}${up ? " · up" : ""}`;
  const { start, end } = windowOf(agents.length, chosen, Math.max(3, rows - FRAME));
  // The blank line on top sets the screen apart from what the terminal showed before the TUI.
  return (
    <Box flexDirection="column" marginTop={1}>
      <Heading title="Agents" legend={legend} />
      {agents.length === 0 ? (
        <Box flexDirection="column" paddingLeft={EDGE}>
          <Text>No agents yet.</Text>
          <Text dimColor>Press n to create one: a name, a mission, and a folder to work in.</Text>
        </Box>
      ) : (
        <Heads widths={widths} />
      )}
      {start === 0 ? null : <More count={start} up />}
      {facts.slice(start, end).map((each, offset) => (
        <AgentRow
          key={each.agent.id}
          agent={each.agent}
          state={each.state}
          waits={each.waits}
          at={start + offset === chosen}
          widths={widths}
          place={widths.place < 8 ? "" : shortPath(tilde(each.agent.workspace, home), widths.place)}
        />
      ))}
      {end === agents.length ? null : <More count={agents.length - end} />}
      {notice && <Box paddingLeft={EDGE}><Text>{notice}</Text></Box>}
      {error === null ? null : (
        <Box marginTop={1} paddingLeft={EDGE}>
          <Text color="red">{error}</Text>
        </Box>
      )}
      {up || timers === 0 ? null : (
        <Box marginTop={1} paddingLeft={EDGE}>
          <Text wrap="truncate-end">{asleep}</Text>
        </Box>
      )}
      <Box marginTop={1} flexDirection="column">
        <Status hint={agents.length === 0 ? EMPTY_HINT : hintOf(!!facts[chosen]?.asks)}
          extra={agents.length ? [COMPASS_HINT, ["r", "sessions"], ["t", "timers"], ["s", "settings"], ["o", "tools"], ["w", "observer"]]
            : [COMPASS_HINT, ["w", "observer"]]} />
      </Box>
    </Box>
  );
}
