/** Browse live timers by identity so a firing, insertion or reorder cannot redirect an open form. */
import { Box, Text, useWindowSize } from "ink";
import { type ReactElement, useEffect, useState } from "react";
import { againWords, type Iris } from "../../../src/runtime/iris.ts";
import type { Agent, Timer } from "../../../src/runtime/types.ts";
import { timerDestination } from "./history.ts";
import { Picker } from "./input.tsx";
import { paged, rowsOf, windowOf } from "./keys.ts";
import { EDGE, Heading, Lane, Status } from "./layout.tsx";
import { useScreenInput } from "./shortcuts.tsx";
import { localTime, TimerForm } from "./timer_form.tsx";

export type OpenSession = (agentId: string, sessionId: string) => void;
type Props = { iris: Iris; agent: Agent; sessionId?: string; create?: boolean; openSession: OpenSession; close(): void };

// What a timer says, on one line, after the name it was given.
const timerTitle = ({ title, text }: Timer): string =>
  (title ? title + ": " : "") + text.replace(/\s+/g, " ");

function details(timer: Timer, destination: string): string {
  const m = timer.monitor;
  const lines = [...(timer.title ? [timer.title, ""] : []), timer.text, "", "Schedule   " + (timer.again ? againWords(timer.again) : "Once")];
  if (!m?.closed) lines.push("Next       " + (timer.pausedAt ? "paused" : localTime(timer.dueAt)));
  if (timer.says) lines.push("Then       You are told these words. The agent is not woken.");
  lines.push("Set by     " + timer.by, "Destination  " + destination, "ID         " + timer.id);
  if (m) {
    lines.push("Source     " + m.source, "Deadline   " + new Date(m.until).toLocaleString("sv-SE", { timeZone: m.zone }) +
      " " + m.zone, "State      " + (m.closed ?? "monitoring"));
    if (m.closedAt) lines.push("Closed     " + localTime(m.closedAt));
    if (m.last) lines.push("Last check " + localTime(m.last.at) + "\n" + m.last.text);
  }
  return lines.join("\n");
}

export function TimerPanel({ iris, agent, sessionId, create, openSession, close }: Props): ReactElement {
  const [, tick] = useState(0);
  const [all, setAll] = useState(false);
  const [selected, select] = useState("");
  const [detail, setDetail] = useState<Timer | null>(null);
  const [scroll, setScroll] = useState(0);
  const [form, setForm] = useState<Timer | "new" | null>(create ? "new" : null);
  const [cancel, setCancel] = useState<Timer | null>(null);
  const [notice, setNotice] = useState("");
  const { rows, columns } = useWindowSize();
  useEffect(() => {
    const id = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const owners = all ? iris.agents() : [agent];
  const timers = all ? owners.flatMap(owner => iris.timers.list(owner)).sort((a, b) => {
    const left = a.monitor?.closedAt;
    const right = b.monitor?.closedAt;
    if (left && right) return right.localeCompare(left);
    return Number(!!left) - Number(!!right) || a.dueAt.localeCompare(b.dueAt);
  })
    : iris.timers.list(agent, sessionId);
  const ownerOf = (t: Timer) => owners.find(owner => owner.id === t.agentId);

  const index = Math.max(0, timers.findIndex(t => t.id === selected));
  const detailOwner = detail && ownerOf(detail);
  const current = detailOwner && detail ? iris.timers.status(detailOwner, detail.id) : null;
  const capacity = Math.max(1, rows - 8);
  const visible = windowOf(timers.length, index, capacity);
  const destination = current ? timerDestination(iris, current) : null;
  // A one-shot can fire while its detail is open. Its recorded conversation is still reachable.
  const thread = destination?.sessionId ?? (detail?.sessionId && detailOwner &&
    iris.events({ agentId: detail.agentId, sessionId: detail.sessionId, limit: 1 }).length ? detail.sessionId : null);
  const lines = current && destination ? rowsOf(details(current, destination.label), Math.max(1, columns - EDGE - 2)) : [];
  const end = Math.max(0, lines.length - capacity);
  const top = Math.min(end, scroll);
  const active = current && !current.monitor?.closed;
  useScreenInput((input, key) => {
    if (key.escape || (key.ctrl && input === "c")) {
      if (detail) { setDetail(null); setNotice(""); } else close();
      return;
    }
    if (detail) {
      if (key.return && thread && detailOwner) openSession(detailOwner.id, thread);
      if (active && input === "e") { setForm(current); setNotice(""); }
      if (active && input === "d") setCancel(current);
      if (key.upArrow || key.pageUp) setScroll(Math.max(0, top - (key.pageUp ? capacity : 1)));
      if (key.downArrow || key.pageDown) setScroll(Math.min(end, top + (key.pageDown ? capacity : 1)));
      return;
    }
    setNotice("");
    if (input === "a") { setAll(!all); return; }
    if (input === "n") { setForm("new"); return; }
    const picked = timers[index];
    if (key.return && picked) { select(picked.id); setDetail(picked); setScroll(0); return; }
    const next = paged(index, timers.length, capacity, key);
    select(timers[next]?.id ?? "");
  }, { isActive: !form && !cancel });
  if (form) return <TimerForm iris={iris} agent={form === "new" ? agent : ownerOf(form) ?? agent} sessionId={sessionId}
    original={form === "new" ? undefined : form} close={saved => {
      setForm(null);
      if (saved) { select(saved.id); setDetail(saved); setScroll(0); setNotice("Timer saved."); }
    }} />;
  if (cancel) {
    const choice = {
      title: "Cancel this timer?", note: cancel.text,
      options: [{ label: "Keep timer", detail: "" }, { label: "Cancel timer", detail: "stop future checks" }],
      pick(i: number) {
        if (i === 1) {
          const owner = ownerOf(cancel);
          const done = owner && iris.timers.cancel(owner, cancel.id);
          setNotice(done ? "Timer cancelled." : "Timer is no longer active.");
          setDetail(null);
        }
        setCancel(null);
      },
    };
    return <Box flexDirection="column"><Picker choice={choice} onClose={() => setCancel(null)} />
      <Status hint={[["↑↓", "choose"], ["enter", "confirm"], ["esc", "back"]]} /></Box>;
  }
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let owner = agent.name;
  if (current) owner = ownerOf(current)?.name ?? agent.name;
  else if (all) owner = "all agents";
  return <Box flexDirection="column" marginTop={1}>
    <Heading title={detail ? "Timer details" : "Timers"} aside={" · " + owner}
      legend={detail ? zone : `${timers.length} · ${zone}`} />
    {detail ? <Box flexDirection="column" paddingLeft={EDGE}>
      {current ? lines.slice(top, top + capacity).map((r, i) => <Text key={i}>{r.text || " "}</Text>) :
        <Text>This timer is no longer active.</Text>}
    </Box> : <>
      {timers.length > 0 && <Box paddingLeft={EDGE}><Text dimColor>LOCAL TIME         {all ? "AGENT · " : ""}TASK</Text></Box>}
      {timers.slice(visible.start, visible.end).map((t, i) => <Lane key={t.id} at={visible.start + i === index}>
        <Box width={19} flexShrink={0}><Text>{localTime(t.monitor?.closedAt ?? t.dueAt)}</Text></Box>
        <Text wrap="truncate-end">{all ? (ownerOf(t)?.name ?? "") + " · " : ""}{t.monitor?.closed ? t.monitor.closed + " · " : t.pausedAt && "paused · "}{timerTitle(t)}</Text>
      </Lane>)}
      {!timers.length && <Box paddingLeft={EDGE}><Text>No timers. Press n to schedule one.</Text></Box>}
    </>}
    {notice && <Box paddingLeft={EDGE}><Text>{notice}</Text></Box>}
    {!iris.awake() && <Box paddingLeft={EDGE}><Text dimColor>Iris is down, so no timer fires.</Text></Box>}
    <Status hint={detail ? [...(thread ? [["enter", "open chat"] as const] : []),
      ...(active ? [["e", "edit"], ["d", "cancel timer"]] as const : []), ["↑↓", "scroll"], ["esc", "back"]]
      : [["↑↓", "choose"], ["enter", "details"], ["n", "new"], ["a", all ? "this agent" : "all agents"], ["esc", "back"]]} />
  </Box>;
}
