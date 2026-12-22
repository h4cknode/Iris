/** Native Iris settings by scope. Each value opens the same editor used by the chat commands. */
import { basename } from "node:path";
import { Box, Text } from "ink";
import { type ReactElement, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent, ToolChoice } from "../../../src/runtime/types.ts";
import { context, profile, type Controls } from "./actions.ts";
import { messageOf } from "./errors.ts";
import { MarkdownEditor } from "./identity.tsx";
import { Picker, Slider } from "./input.tsx";
import type { Choice, Slide } from "./keys.ts";
import { EDGE, Status } from "./layout.tsx";
import { FolderPicker } from "./folder_picker.tsx";
import { ModelPicker } from "./model_picker.tsx";
import { MARK } from "./palette.ts";
import { counted } from "./status.ts";
import { TimerPanel, type OpenSession } from "./timer_panel.tsx";
import { ToolPanel } from "./tool_panel.tsx";
import { ToolPicker } from "./tool_picker.tsx";

type Props = { iris: Iris; agent: Agent; sessionId?: string; openSession: OpenSession; close(): void };
type FileScope = "identity" | "rules" | "workspace" | "system";

export function AgentSettings({ iris, agent, sessionId, openSession, close }: Props): ReactElement {
  const [chosen, select] = useState(0);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [bar, setBar] = useState<Slide | null>(null);
  const [editor, setEditor] = useState<{ scope: FileScope; original: string } | null>(null);
  const [tools, editTools] = useState<{ choices: ToolChoice[]; initial: readonly string[] } | null>(null);
  const [panel, setPanel] = useState<"tools" | "timers" | "models" | "folder" | null>(null);
  const [message, setMessage] = useState("");
  const fresh = iris.agent(agent.id);
  const folder = (fresh ?? agent).workspace;
  const conventions = iris.memory.conventionsFile(fresh ?? agent);
  const controls: Controls = {
    iris, agent: fresh ?? agent, sessionId,
    say: items => setMessage(items.flatMap(item => item.kind === "note" ? [item.text] : []).join("\n")),
    choose: next => setChoice({ ...next, pick: i => { setChoice(null); act(() => next.pick(i)); } }),
    slide: next => setBar({ ...next, keep: value => { setBar(null); act(() => next.keep(value)); } }),
  };
  function act(action: () => void): void {
    try {
      setMessage("");
      if (!iris.agent(agent.id)) throw new Error("This agent was deleted.");
      action();
    } catch (err) {
      setMessage(messageOf(err));
    }
  }
  function edit(scope: FileScope): void {
    const { memory } = iris;
    const now = fresh ?? agent;
    const original = scope === "identity" ? memory.identity(now) : memory.instructionFile(now, scope);
    setEditor({ scope, original });
  }
  function openTools(): void {
    const choices = iris.toolChoices();
    const initial = (fresh ?? agent).toolAssignments ?? choices.map(choice => choice.id);
    for (const id of initial) {
      if (!choices.some(choice => choice.id === id)) {
        choices.push({ id, label: id, about: "Currently unavailable", group: "" });
      }
    }
    editTools({ choices, initial });
  }
  if (tools) return <ToolPicker name={agent.name} choices={tools.choices} initial={tools.initial} confirm="save"
    onBack={() => editTools(null)} onConfirm={ids => {
      const add = ids.filter(id => !tools.initial.includes(id));
      const remove = tools.initial.filter(id => !ids.includes(id));
      iris.updateToolAssignments(agent.id, { add, remove });
      editTools(null);
      if (add.length || remove.length) setMessage("Tool selection saved. Applies from the next run.");
    }} />;
  if (editor) {
    const { scope, original } = editor;
    const files = {
      identity: { name: "identity.md", title: "Identity · " + agent.name },
      rules: { name: "rules.md", title: "Rules · " + agent.name },
      workspace: { name: basename(conventions), title: "Workspace · " + folder },
      system: { name: "system.md", title: "System prompt · " + agent.name },
    };
    const { name, title } = files[scope];
    return <MarkdownEditor title={title} file={name} original={original} save={text => {
      if (scope === "identity") iris.memory.saveIdentity(agent, original, text);
      else iris.memory.saveInstructionFile(fresh ?? agent, scope, original, text);
    }} close={saved => { setEditor(null); if (saved) setMessage(`Saved ${name}. Applies from the next run.`); }} />;
  }
  if (panel === "models") return <ModelPicker iris={iris} agent={agent} close={message => {
    setPanel(null);
    if (message) setMessage(message);
  }} />;
  if (panel === "folder") return <FolderPicker iris={iris} agent={fresh ?? agent} close={message => {
    setPanel(null);
    if (message) setMessage(message);
  }} />;
  if (panel === "tools") return <ToolPanel iris={iris} agent={agent} sessionId={sessionId} close={() => setPanel(null)} />;
  if (panel === "timers") return <TimerPanel iris={iris} agent={agent} sessionId={sessionId} openSession={openSession} close={() => setPanel(null)} />;
  const options = [
    { label: "Profile", detail: fresh?.profile ?? agent.profile, open: () => profile(controls, "") },
    { label: "Assigned tools", detail: fresh?.toolAssignments ? `${fresh.toolAssignments.length} selected`
      : "All available tools", open: openTools },
    { label: "Model", detail: fresh?.model ?? iris.models()[0]?.name ?? "", open: () => setPanel("models") },
    { label: "Folder", detail: folder, open: () => setPanel("folder") },
    { label: "Context", detail: counted(fresh?.context ?? agent.context) + " tokens", open: () => context(controls, "") },
    { label: "Identity", detail: agent.name + " · identity.md", open: () => edit("identity") },
    { label: "Rules", detail: agent.name + " · rules.md", open: () => edit("rules") },
    { label: "System prompt", detail: agent.name + " · system.md", open: () => edit("system") },
    { label: "Workspace rules", detail: conventions, open: () => edit("workspace") },
    { label: "Timers", detail: "Schedules and monitors", open: () => setPanel("timers") },
    { label: "Tool catalog", detail: "Access, calls and personal tools", open: () => setPanel("tools") },
  ];
  const menu = { title: "Settings · " + agent.name, options, chosen, pick(i: number) {
    select(i);
    act(() => options[i]?.open());
  } };
  return <Box flexDirection="column" marginTop={1}>
    {bar ? <Slider slide={bar} onClose={() => setBar(null)} /> :
      <Picker key={choice ? "value" : "settings"} mark={choice ? undefined : MARK} choice={choice ?? menu} onClose={choice ? () => setChoice(null) : close} />}
    {message && <Box paddingLeft={EDGE}><Text>{message}</Text></Box>}
    <Status hint={bar ? [["←→", "adjust"], ["enter", "save"], ["esc", "back"]] :
      [["↑↓", "choose"], ["enter", choice ? "save" : "open"], ["esc", "back"]]} />
  </Box>;
}
