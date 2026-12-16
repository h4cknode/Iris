import { Box, Text, useWindowSize } from "ink";
import { type ReactElement, useEffect, useState } from "react";
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Agent, Event, PersonalTool } from "../../../src/runtime/types.ts";
import { messageOf } from "./errors.ts";
import { LineText, Picker } from "./input.tsx";
import { confirmation, edited, lineOf, paged, rowsOf, windowOf } from "./keys.ts";
import { EDGE, Heading, type Hint, Lane, Status } from "./layout.tsx";
import { CALL_SIGN, CALL_SIGNS } from "./palette.ts";
import { useScreenInput } from "./shortcuts.tsx";
import { callsOf, gistOf, terminalText, tookOf } from "./tool_activity.ts";
import { toolLine } from "./tool_line.ts";

type Props = { iris: Iris; agent: Agent; sessionId?: string; activity?: boolean; close(): void };
type Tab = "Catalog" | "Calls" | "Personal";
type Row = {
  key: string; label: string; status: string; group?: string; body(): string; personal?: PersonalTool;
  /** A call's: when it was asked, how long it took, and the first line of what came back. */
  at?: string; took?: string; gist?: string;
};

// A call's state as one sign, in colour only while it calls for an eye.
function Sign({ state }: { state: string }): ReactElement {
  const { sign, color, dim } = CALL_SIGNS[state] ?? CALL_SIGN;
  return <Text color={color} dimColor={dim}>{sign}</Text>;
}

const EMPTY: Record<Tab, string> = {
  Catalog: "No tools.", Calls: "No calls in this conversation.", Personal: "No personal tools.",
};

function personalStatus(tool: PersonalTool): string {
  if (tool.problem) return "unavailable";
  if (tool.stopped) return "check failed";
  return tool.every ? "every " + tool.every : "installed";
}

function readTools(iris: Iris, agent: Agent, tab: Tab): Row[] {
  if (tab === "Personal") return iris.personal(agent).map(tool => ({
    key: tool.name, label: tool.name, status: personalStatus(tool), personal: tool,
    body: () => [tool.about, tool.problem, tool.every && "Schedule   every " + tool.every,
      tool.stopped && "Check stopped   " + tool.stopped, "Folder   " + tool.folder].filter(Boolean).join("\n"),
  }));
  return iris.catalog(agent).map(tool => ({
    key: tool.source + "/" + tool.name, label: tool.name, status: tool.access, group: tool.source,
    body: () => [tool.description, "", "Source   " + tool.source, "Profile access   " + tool.access,
      "Required reach   " + tool.needs, "", ...Object.entries(tool.input.properties).map(([key, field]) =>
        key + " · " + field.type + (tool.input.required.includes(key) ? " · required" : " · optional") +
        "\n" + field.description)].join("\n"),
  }));
}

/** Only the open tab is read. In chat the log cursor follows this conversation across runs. */
export function ToolPanel({ iris, agent, sessionId, activity, close }: Props): ReactElement {
  const tabs: Tab[] = sessionId ? ["Catalog", "Calls", "Personal"] : ["Catalog", "Personal"];
  const [tab, setTab] = useState<Tab>(activity && sessionId ? "Calls" : "Catalog");
  const [items, setItems] = useState<Row[]>([]);
  const [profile, setProfile] = useState(agent.profile);
  const [id, select] = useState("");
  const [detail, open] = useState("");
  const [query, filter] = useState(lineOf(""));
  const [typing, search] = useState(false);
  const [scroll, setScroll] = useState(0);
  const [remove, confirm] = useState<PersonalTool | null>(null);
  const [error, warn] = useState("");
  const { rows, columns } = useWindowSize();
  useEffect(() => {
    let seq = 0;
    const events: Event[] = [];
    let active: string | undefined;
    function refresh() {
      try {
        const fresh = iris.agent(agent.id);
        if (!fresh) throw new Error("This agent was deleted.");
        setProfile(fresh.profile);
        if (tab !== "Calls") setItems(readTools(iris, fresh, tab));
        else if (sessionId) {
          const more = iris.events({ agentId: fresh.id, sessionId, afterSeq: seq });
          const [run] = iris.runs(fresh.id, 1);
          const current = run && !run.endedAt && run.sessionId === sessionId ? run.id : undefined;
          if (seq && !more.length && current === active) return;
          seq = more.at(-1)?.seq ?? seq;
          active = current;
          for (const e of more) {
            if (["model", "tool_result", "question", "approved", "message", "answer"].includes(e.type)) events.push(e);
          }
          setItems(callsOf(events, active).map(row => ({
            key: row.key, label: toolLine(row.call.name, row.call.input), status: row.state,
            at: new Date(row.at).toTimeString().slice(0, 8),
            took: tookOf(row.at, row.doneAt), gist: gistOf(row.output),
            body: () => ["Requested   " + new Date(row.at).toLocaleString(), "Run   " + row.runId,
              "Call   " + row.call.id, "", "Input", JSON.stringify(row.call.input, null, 2), "", "Result",
              row.output === undefined ? "No result recorded." : row.output || "(empty)"].join("\n"),
          })));
        }
        warn("");
      } catch (err) {
        setItems([]);
        warn(messageOf(err));
      }
    }
    refresh();
    const timer = setInterval(refresh, tab === "Calls" ? 400 : 1500);
    return () => clearInterval(timer);
  }, [iris, agent.id, tab, sessionId]);

  const matched = items.filter(r => [r.label, r.status, r.group].join(" ").toLowerCase().includes(query.text.toLowerCase()));
  const index = Math.max(0, matched.findIndex(r => r.key === id));
  const selected = items.find(r => r.key === detail);
  const capacity = Math.max(1, rows - 8);
  const visible = windowOf(matched.length, index, capacity);
  const lines = selected ? rowsOf(terminalText(selected.body()), Math.max(1, columns - EDGE - 2)) : [];
  const end = Math.max(0, lines.length - capacity);
  const top = Math.min(scroll, end);
  useScreenInput((input, key) => {
    if (typing) {
      if (key.return || key.escape) { search(false); return; }
      filter(key.ctrl && input === "u" ? lineOf("") : edited(query, input, key) ?? query);
      return;
    }
    if (key.escape || (key.ctrl && input === "c")) {
      if (detail) open(""); else close();
      return;
    }
    if (detail) {
      if (input === "d" && selected?.personal) confirm(selected.personal);
      if (key.upArrow || key.pageUp) setScroll(Math.max(0, top - (key.pageUp ? capacity : 1)));
      if (key.downArrow || key.pageDown) setScroll(Math.min(end, top + (key.pageDown ? capacity : 1)));
      return;
    }
    if (key.tab) {
      const i = tabs.indexOf(tab);
      setItems([]); select(""); filter(lineOf("")); setTab(tabs[(i + (key.shift ? -1 : 1) + tabs.length) % tabs.length]!);
    } else if (input === "/") search(true);
    else if (key.return && matched[index]) { select(matched[index].key); open(matched[index].key); setScroll(0); }
    else {
      const next = paged(index, matched.length, capacity, key);
      select(matched[next]?.key ?? "");
    }
  }, { isActive: !remove });
  if (remove) {
    const choice = confirmation("Remove " + remove.name + "?", () => {
      try {
        iris.dropPersonal(agent, remove);
        setItems(readTools(iris, agent, tab)); open("");
      } catch (err) { warn(messageOf(err)); }
    }, { note: "Deletes its folder and stops future checks.", detail: agent.name });
    return <Box flexDirection="column"><Picker choice={{ ...choice, pick(i) { confirm(null); choice.pick(i); } }}
      onClose={() => confirm(null)} /><Status hint={[["enter", "confirm"], ["esc", "keep"]]} /></Box>;
  }
  let hint: Hint = [["tab", "view"], ["/", "filter"], ["↑↓", "choose"], ["enter", "details"], ["esc", "back"]];
  if (typing) hint = [["enter", "apply"], ["esc", "leave filter"]];
  else if (detail) {
    hint = [["↑↓", "scroll"], ["esc", "back"]];
    if (selected?.personal) hint = [["d", "remove"], ...hint];
  }
  return <Box flexDirection="column" marginTop={1}>
    <Heading title={detail ? terminalText(selected?.label ?? "Tool details") : "Tools"} aside={" · " + agent.name}
      legend={tab === "Calls" ? "this conversation" : "profile " + profile} />
    <Box paddingLeft={EDGE}><Text dimColor>
      {detail ? (selected?.status ?? "No longer available") : tabs.map(t => t === tab ? "[" + t + "]" : t).join("   ")}
    </Text></Box>
    {detail ? <Box flexDirection="column" paddingLeft={EDGE}>{lines.slice(top, top + capacity).map((r, i) =>
      <Text key={i}>{r.text || " "}</Text>)}</Box> : <>
      {(typing || query.text) && <Box paddingLeft={EDGE}><Text>Filter  </Text><LineText line={query} active={typing} /></Box>}
      {matched.slice(visible.start, visible.end).map((r, n) => r.at !== undefined ? (
        <Lane key={r.key} at={index === visible.start + n}>
          <Box width={10} flexShrink={0}><Text dimColor>{r.at}</Text></Box>
          <Box width={2} flexShrink={0}><Sign state={r.status} /></Box>
          <Box flexShrink={1} flexGrow={0}><Text wrap="truncate-end">{terminalText(r.label)}</Text></Box>
          {r.gist && columns >= 80 ? <Box flexShrink={2} flexGrow={1} marginLeft={2}>
            <Text dimColor wrap="truncate-end">→ {r.gist}</Text></Box> : <Box flexGrow={1} />}
          <Box width={7} flexShrink={0} justifyContent="flex-end"><Text dimColor>{r.took}</Text></Box>
        </Lane>
      ) : <Lane key={r.key} at={index === visible.start + n}>
        <Box width={19} flexShrink={0}><Text color={r.status === "failed" ? "red" : undefined}>{r.status}</Text></Box>
        <Text wrap="truncate-end">{terminalText(r.label)}{r.group && <Text dimColor>{" · " + r.group}</Text>}</Text>
      </Lane>)}
      {!matched.length && <Box paddingLeft={EDGE}><Text dimColor>{query.text ? "No matching tools." : EMPTY[tab]}</Text></Box>}
    </>}
    {error && <Box paddingLeft={EDGE}><Text color="red">{terminalText(error)}</Text></Box>}
    <Status editing={typing} hint={hint} />
  </Box>;
}
