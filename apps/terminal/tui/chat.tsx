/**
 * The chat screen: one conversation with one agent. The composer stays at the foot of the window.
 * ChatFrame hands finished lines to terminal scrollback as the conversation fills the window. Everything about a run
 * arrives through the terminal channel.
 */
import { Box, Text, useWindowSize } from "ink";
import { type ReactElement, useEffect, useReducer, useRef, useState } from "react";
import type { Shown, Iris } from "../../../src/runtime/iris.ts";
import type { Agent, Question } from "../../../src/runtime/types.ts";
import { perform } from "./actions.ts";
import type { Leave, Panel } from "./actions.ts";
import { AgentSettings } from "./agent_settings.tsx";
import { ChatFrame } from "./chat_frame.tsx";
import { askedOf } from "./commands.ts";
import type { Asked } from "./commands.ts";
import { chatActions, compass } from "./compass.ts";
import { messageOf } from "./errors.ts";
import { Input, Picker, Slider } from "./input.tsx";
import { lineOf } from "./keys.ts";
import type { Choice, Line, Slide } from "./keys.ts";
import { CHAT_FOOTER_ROWS, EDGE, HEADING_EXTRA } from "./layout.tsx";
import type { Hint } from "./layout.tsx";
import { ModelPicker } from "./model_picker.tsx";
import { MOODS } from "./palette.ts";
import { resumeHistory } from "./resume.ts";
import { Reply, Spinner } from "./rows.tsx";
import { useScreenInput, useShortcutHelp } from "./shortcuts.tsx";
import { workOf } from "./status.ts";
import type { Work } from "./status.ts";
import { TimerPanel } from "./timer_panel.tsx";
import { ToolPanel } from "./tool_panel.tsx";
import { added, headerOf, note, shown, spaced, transcriptOf } from "./transcript.ts";
import type { Item, Transcript } from "./transcript.ts";

/** What the chat screen is given. `resumed` rebuilds the conversation from the log first. */
export type ChatProps = {
  iris: Iris;
  agent: Agent;
  sessionId: string;
  resumed: boolean;
  home: string;
  /** The lines sent in this TUI session, oldest first. The screen adds the ones sent here. */
  sent: string[];
  leave(to: Leave): void;
};

type Change = { piece: Shown } | { items: Item[] };

/** One conversation: its transcript, a spinner while a run is in flight, and the line to write on. */
export function Chat(props: ChatProps): ReactElement {
  const { iris, agent, sessionId, home } = props;
  const { rows, columns } = useWindowSize();
  const shortcuts = useShortcutHelp();
  // Subscribe after the last saved event even when only the newest page has been drawn.
  const [past] = useState(() => {
    const header = headerOf(agent, home, columns - HEADING_EXTRA);
    return props.resumed ? resumeHistory(iris, agent.id, sessionId, header, rows)
      : { seen: 0, page: { items: [header] } };
  });
  const [transcript, dispatch] = useReducer(reduce, past.page.items, transcriptOf);
  // The model Iris was started with, which an agent with none of its own works with.
  const [own] = useState(() => iris.models()[0]?.name ?? "");
  // Whether some process keeps the agents awake, asked once a second as the Agents screen does.
  const [up, setUp] = useState(() => iris.awake());
  const [line, setLine] = useState<Line>(lineOf(""));
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const completed = useRef<string | null>(null);
  const [terminal] = useState(() => {
    const show = (piece: Shown): void => dispatch({ piece });
    return iris.terminal(agent, { sessionId, seen: past.seen, show,
      onSuggestion(text) {
        setSuggestion(text);
        if (text === null && completed.current !== null) {
          completed.current = null;
          setLine(lineOf(""));
        }
      },
    });
  });
  const [panel, setPanel] = useState<Panel | null>(null);
  const openCalls = () => setPanel("calls");
  useScreenInput((input, key) => {
    if (key.ctrl && input === "o") openCalls();
  }, { isActive: !panel });
  const [choice, setChoice] = useState<Choice | null>(null);
  const [bar, setBar] = useState<Slide | null>(null);
  // What the agent is doing with this conversation, and since when. Null when it has it not in hand.
  const [work, setWork] = useState<Work | null>(null);
  const working = useRef(false);
  const say = (items: Item[]): void => dispatch({ items });
  const failed = (error: unknown): void => say([note(`The run failed: ${messageOf(error)}`, "failed")]);

  // The screen only watches. A few times a second it shows what is new in the log and learns
  // whether the agent is at work, and at what; who set it to work, and where, makes no difference.
  const look = (): void => {
    working.current = terminal.watch();
    const [last] = iris.runs(agent.id, 1);
    const ours = last !== undefined && last.endedAt === null && last.sessionId === sessionId;
    // A reply's tools and their results, enough to tell which one is running. Asked by conversation
    // too, so that the log reads them from the end of it and stops there.
    const where = { agentId: agent.id, sessionId, kind: "step", last: 24 } as const;
    const steps = ours ? iris.events({ ...where, runId: last.id }) : [];
    setWork((was) => (working.current ? workOf(was, last, steps, sessionId, Date.now()) : null));
  };
  useEffect(() => {
    void terminal.open().catch(failed);
    const looking = setInterval(look, 150);
    // What the agent says in its other conversations turns up here too, a little later.
    const others = setInterval(() => terminal.flush(), 3000);
    const awake = setInterval(() => setUp(iris.awake()), 1000);
    return () => {
      clearInterval(looking);
      clearInterval(others);
      clearInterval(awake);
      // Leaving leaves the agent at work: what it says from now on waits for the next terminal.
      terminal.close();
    };
  }, []);

  const [leaving, setLeaving] = useState<Leave | null>(null);
  const leave = (to: Leave) => {
    if (to.to === "new" && to.wiped) props.leave(to);
    else setLeaving(to);
  };
  const openSession = (agentId: string, id: string) => {
    setPanel(null);
    if (agentId !== agent.id || id !== sessionId) leave({ to: "resume", agentId, sessionId: id });
  };

  const choose = (asking: Choice): void => {
    const pick = (index: number): void => {
      setChoice(null);
      asking.pick(index);
    };
    setChoice({ ...asking, pick });
  };

  const slide = (asking: Slide): void => {
    const keep = (stop: number): void => {
      setBar(null);
      asking.keep(stop);
    };
    setBar({ ...asking, keep });
  };

  const run = (asked: Asked): void => {
    const current = iris.agent(agent.id) ?? agent;
    const lent = { say, choose, slide, leave, panel: setPanel };
    // A note's text starts at the edge of the column the conversation is written in.
    perform(asked, { iris, agent: current, sessionId, working: working.current, columns: columns - EDGE, ...lent });
  };

  // `approves` is true for the yes of the choice on screen: a control, not a word to be read.
  const submit = (text: string, approves = false): void => {
    const typed = text.trim();
    const fromSuggestion = typed !== "" && completed.current === typed;
    completed.current = null;
    const followUp = fromSuggestion ? terminal.sendSuggestion(typed) : null;
    if (fromSuggestion && !followUp) {
      setLine(lineOf(""));
      return;
    }
    if (typed !== "" && props.sent.at(-1) !== typed) {
      props.sent.push(typed);
    }
    setLine(lineOf(""));
    const asked = askedOf(typed);
    if (asked !== null && !["draft", "approve", "deny"].includes(asked.name)) {
      run(asked);
      return;
    }
    if (typed !== "") {
      say([{ kind: "person", text: typed }]);
    }
    void (followUp ?? terminal.send(typed, approves)).catch(failed);
  };

  // A question from another thread may arrive while this thread still needs an answer.
  // "No" comes first, so that Enter without reading runs nothing.
  const questions = iris.asked(agent.id);
  const here = questions.filter(q => q.sessionId === sessionId);
  const requested = here.find(q => (q.payload as Question).calls !== undefined)?.id ?? null;
  const deciding = useRef(false);
  useEffect(() => {
    if (requested !== null) {
      const options = [
        { label: "No", detail: "it does not run: say what to do instead" },
        { label: "Yes, run it", detail: "" },
      ];
      const pick = (index: number): void => {
        const answer = index === 1 ? "yes" : "no";
        say([{ kind: "person", text: answer }]);
        void terminal.answer(requested, answer, index === 1).catch(failed);
      };
      deciding.current = true;
      choose({ title: "Let it run?", options, chosen: 0, pick });
    } else if (deciding.current) {
      // Answered, here or elsewhere: there is nothing left to choose.
      deciding.current = false;
      setChoice(null);
    }
  }, [requested]);

  const escape = (): void => {
    // Only a run on this conversation is this screen's to stop. With none, a line that waits its
    // turn goes on waiting, and Esc does what it does otherwise.
    if (working.current && terminal.stop()) {
      // Said at once: the run sees the request in a moment, and the line under it says so already.
      look();
    } else if (line.text !== "") {
      completed.current = null;
      setLine(lineOf(""));
    } else {
      leave({ to: "agents" });
    }
  };

  const interrupt = (): void => {
    if (line.text !== "") {
      completed.current = null;
      setLine(lineOf(""));
    } else {
      leave({ to: "quit" });
    }
  };

  // The reply being typed sits where it will stay once finished, blank line included.
  const typingGap = !transcript.replying && spaced(transcript.entries.at(-1), { kind: "agent", text: "" });
  const typing = line.text !== "";
  const now = { choosing: choice !== null, sliding: bar !== null, working: work !== null, typing };
  const composing = !now.choosing && !now.sliding;
  const hint = hintOf(now, work?.elsewhere);
  const asked = here.length > 0;
  const ghost = composing && !typing && !work && !questions.length ? suggestion : null;
  // Read at every draw: a command may just have changed its profile or its model.
  const fresh = iris.agent(agent.id) ?? agent;
  const cycleProfile = () => {
    try {
      // Several key presses can arrive before React draws the updated heading.
      const current = iris.agent(agent.id) ?? agent;
      const profiles = iris.profiles;
      const next = profiles[(profiles.indexOf(current.profile) + 1) % profiles.length];
      if (next) run({ name: "profile", rest: next });
    } catch (error) {
      say([note(`Could not change the profile: ${messageOf(error)}`, "failed")]);
    }
  };
  const heading = { title: fresh.name, aside: ` · ${fresh.profile}`, legend: fresh.model ?? own };
  const status = (columns < 58 ? "" : "Iris is ") + (up ? "up" : "down");
  const facts = <Text dimColor={up} color={up ? undefined : MOODS.waiting.color}>{status}</Text>;
  function renderPanel(open: Panel): ReactElement {
    const shared = { iris, agent: fresh, sessionId, close: () => setPanel(null) };
    switch (open) {
      case "models":
        return <ModelPicker iris={iris} agent={fresh} close={message => {
          setPanel(null);
          if (message) say([note(message, "quiet")]);
        }} />;
      case "settings":
        return <AgentSettings {...shared} openSession={openSession} />;
      case "tools":
      case "calls":
        return <ToolPanel {...shared} activity={open === "calls"} />;
      case "timers":
      case "newTimer":
        return <TimerPanel {...shared} openSession={openSession} create={open === "newTimer"} />;
    }
  }
  const reply = !panel && transcript.typing ? (
    <Box marginTop={typingGap ? 1 : 0} paddingLeft={EDGE}>
      <Reply text={transcript.typing} fence={transcript.fence} width={columns - EDGE} live dim={transcript.aside} />
    </Box>
  ) : null;
  return (
    <ChatFrame entries={transcript.entries} rows={rows} columns={columns} reply={reply} panel={panel !== null}
      history={props.resumed ? past.page : undefined} browsing={!panel && !shortcuts.open && !choice && !bar}
      archive={!panel && !shortcuts.open && !typing && !choice && !bar && !reply}
      onFlush={leaving ? () => props.leave(leaving) : undefined}>
      {panel ? renderPanel(panel) : <>
      {choice === null ? null : (
        <Box marginTop={1} flexDirection="column">
          <Picker key={choice.title} choice={choice} onClose={() => setChoice(null)} />
        </Box>
      )}
      {bar === null ? null : (
        <Box marginTop={1} flexDirection="column">
          <Slider slide={bar} onClose={() => setBar(null)} />
        </Box>
      )}
      <Input
        rows={rows}
        line={line}
        onLine={next => {
          if (completed.current !== next.text) completed.current = null;
          setLine(next);
        }}
        onComplete={ghost ? () => {
          completed.current = ghost;
          setLine(lineOf(ghost));
        } : undefined}
        sent={props.sent}
        active={composing}
        searching={choice?.searchable}
        heading={heading}
        doing={work === null ? null : <Spinner work={work} />}
        hint={[...(ghost ? [["tab", "use suggestion"]] as const : []), ...hint, ["ctrl-o", "calls"], ...(composing
          ? [["ctrl-p", "compass"], ["shift-tab", "cycle profile"]] as const : []),
          ...(props.resumed && composing ? [["pgup/pgdn", "scroll"], ["end", "latest"], ["ctrl-r/s", "recall input"]] as const : [])]}
        facts={facts}
        placeholder={ghost ?? `${asked ? "Answer" : "Message"} ${agent.name}, or / for commands`}
        onSubmit={submit}
        onCompass={() => choose(compass(chatActions(run, openCalls), rows - CHAT_FOOTER_ROWS - 4))}
        onCycleProfile={cycleProfile}
        onEscape={escape}
        onInterrupt={interrupt}
      />
      </>}
    </ChatFrame>
  );
}

function reduce(transcript: Transcript, change: Change): Transcript {
  return "piece" in change ? shown(transcript, change.piece) : added(transcript, change.items);
}

type Moment = { choosing: boolean; sliding: boolean; working: boolean; typing: boolean };

// The status line: the keys that matter at this moment. `elsewhere` is true while the line sent
// waits behind another conversation of the agent, which is not this screen's to stop.
function hintOf(now: Moment, elsewhere = false): Hint {
  if (now.choosing) {
    return [["↑↓", "choose"], ["enter", "pick"], ["esc", "close"]];
  }
  if (now.sliding) {
    return [["←→", "move"], ["enter", "keep"], ["esc", "close"]];
  }
  if (now.working) {
    const first = elsewhere ? ["", "your line waits its turn"] as const : ["esc", "stop"] as const;
    return [first, ["/agents", "leave it working"], ["enter", "send more"]];
  }
  // The empty line says how to reach the commands: the status line need not say it again.
  return now.typing ? [["enter", "send"], ["esc", "clear"]] : [["enter", "send"], ["esc", "agents"]];
}
