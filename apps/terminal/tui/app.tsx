/**
 * The TUI as a whole: which screen is shown. The Agents screen is the home. Enter on an agent opens
 * a new conversation with it, or the one where it waits for an answer, and leaving a conversation
 * comes back to the agent it was with. From the home, e opens the extensions: the channels and
 * tools beyond the core, and their settings. Each screen starts on a clean page, and what was
 * there before stays in the terminal's scrollback.
 */
import { useApp, useStdout, useWindowSize } from "ink";
import { useEffect, useRef, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Leave } from "./actions.ts";
import { Agents } from "./agents.tsx";
import { Chat } from "./chat.tsx";
import { Extensions } from "./extensions.tsx";
import { ShortcutProvider } from "./shortcuts.tsx";

// Erase the screen and the terminal's scrollback, and put the cursor home. Only for a conversation
// that was deleted: nothing of it must stay on the terminal.
const WIPE = "\u001B[2J\u001B[3J\u001B[H";

// A new page: what the terminal shows is pushed up into its scrollback and the cursor goes home.
// Nothing is lost, neither earlier conversations nor what was there before the TUI started.
const turned = (rows: number): string => `${"\n".repeat(rows)}\u001B[H`;

// Only the paged transcript needs an alternate screen. Its wheel produces cursor keys while
// clicks and text selection stay with the terminal. Restore the previous scroll mode on exit.
const ENTER_READER = "\x1b[?1049h\x1b[?1s\x1b[?1007s\x1b[?1007h\x1b[?1h";
const LEAVE_READER = "\x1b[?1l\x1b[?1r\x1b[?1007r\x1b[?1049l";

/** What the TUI is given: Iris, the directory it was started in, and what ~ stands for. */
export type AppProps = { iris: Iris; cwd: string; home: string };

type View =
  | { screen: "agents"; selected?: string }
  | { screen: "extensions"; from?: string }
  | { screen: "chat"; agentId: string; sessionId: string; resumed: boolean };

// Set only by dev.tsx, under `bun --hot`: what the TUI shows lives on here across a reload, so the
// new code draws the same screen in place, without a new page.
type Hot = { view?: View; reader?: boolean; sent?: string[]; reloading?: boolean };
const hot = (globalThis as { __irisTuiHot?: Hot }).__irisTuiHot;

/** The whole TUI. It ends the Ink app when the person leaves. */
export function App(props: AppProps) {
  return <ShortcutProvider><Screens {...props} /></ShortcutProvider>;
}

function Screens({ iris, cwd, home }: AppProps) {
  const { exit } = useApp();
  const { stdout, write } = useStdout();
  const { rows } = useWindowSize();
  const inReader = useRef(hot?.reader ?? false);
  useEffect(() => () => { if (inReader.current && !hot?.reloading) stdout.write(LEAVE_READER); }, [stdout]);
  const [view, setView] = useState<View>(hot?.view ?? { screen: "agents" });
  // Input history is shared by this TUI's conversations.
  const sent = useRef<string[]>(hot?.sent ?? []);
  const agent = view.screen === "chat" ? iris.agent(view.agentId) : null;

  // Written through Ink, which takes its drawing off the screen first and puts it back after: it
  // stays in step. The next screen then draws on a clean page, and a conversation's <Static>
  // starts at the top. The first screen is drawn below what the terminal showed before.
  const show = (next: View, wiped = false): void => {
    const reader = next.screen === "chat" && next.resumed && "isTTY" in stdout && stdout.isTTY === true;
    const leave = inReader.current && !reader ? LEAVE_READER : "";
    const enter = !inReader.current && reader ? ENTER_READER : "";
    inReader.current = reader;
    write(leave + (wiped ? WIPE : turned(rows)) + enter);
    setView(next);
  };
  useEffect(() => {
    if (hot) Object.assign(hot, { view, reader: inReader.current, sent: sent.current });
  }, [view]);
  // A new conversation is a new thread id: the channel starts it at the first line sent.
  const open = (agentId: string, wiped = false): void => {
    show({ screen: "chat", agentId, sessionId: crypto.randomUUID(), resumed: false }, wiped);
  };
  // One nobody has written to is opened where its timers and news go meanwhile: the first words join them.
  const enter = (agentId: string): void => {
    if (iris.general(agentId) !== null) return open(agentId);
    const sessionId = iris.common(agentId);
    const resumed = iris.events({ agentId, sessionId, limit: 1 }).length > 0;
    show({ screen: "chat", agentId, sessionId, resumed });
  };
  if (view.screen === "extensions") {
    // Back to the agent the person was on.
    const back = (): void => show({ screen: "agents", selected: view.from });
    return <Extensions iris={iris} onLeave={back} onQuit={exit} />;
  }
  if (view.screen === "agents" || agent === null) {
    const selected = view.screen === "agents" ? view.selected : undefined;
    const extend = (from?: string): void => show({ screen: "extensions", from });
    const openSession = (agentId: string, sessionId: string) => show({ screen: "chat", agentId, sessionId, resumed: true });
    const on = { onOpen: enter, openSession, onExtensions: extend, onQuit: exit };
    return <Agents iris={iris} cwd={cwd} home={home} selected={selected} {...on} />;
  }

  const leave = (to: Leave): void => {
    switch (to.to) {
      case "agents":
        return show({ screen: "agents", selected: agent.id });
      case "new":
        return open(agent.id, to.wiped === true);
      case "resume":
        return show({ screen: "chat", agentId: to.agentId ?? agent.id, sessionId: to.sessionId, resumed: true });
      case "quit":
        // What is on screen stays: the conversation remains in the terminal's scrollback.
        if (inReader.current) {
          inReader.current = false;
          write(LEAVE_READER);
        }
        return exit();
    }
  };
  // A new key for each conversation: its transcript, its terminal and its <Static> start afresh.
  return (
    <Chat
      key={JSON.stringify([agent.id, view.sessionId])}
      iris={iris}
      agent={agent}
      sessionId={view.sessionId}
      resumed={view.resumed}
      home={home}
      cwd={cwd}
      sent={sent.current}
      leave={leave}
    />
  );
}
