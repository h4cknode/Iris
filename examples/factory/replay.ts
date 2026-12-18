/** Build a private, offline demonstration from the lab's own completed snapshots. */
import { report, type Report, type Evidence } from "./report.ts";
import { layout, type Stage } from "./incident.ts";
import { checkout, support } from "./cases.ts";
import { select } from "./view.ts";
import type { cluster } from "./traffic.ts";

type Services = ReturnType<typeof cluster>;
type Batch = Awaited<ReturnType<Services["batch"]>>;
type Checks = Awaited<ReturnType<Services["test"]>>;
type Slice = { platform: string; week: number; hour: number; attempts: number; paid: number; wallet: number };
type RecordAt = { stage: string; at: number; view?: unknown };
type Snapshot = { ops: Report["ops"]; receipts: RecordAt[]; scenario?: string };
const evidence = (title: string, source: unknown, rows: Evidence["rows"]) => ({ title, source, rows });

function incident({ ops, receipts }: Snapshot): Report {
  const [alert, opened, patch, tests, promoted, closed] = receipts;
  const before = alert as RecordAt & Batch;
  const { ticket } = opened as RecordAt & { ticket: { cause: string; decision: string; id: string } };
  const { original, source } = patch as RecordAt & { original: string; source: string };
  const { red, green } = tests as RecordAt & { red: Checks; green: Checks };
  const { canary, replay } = promoted as RecordAt & { canary: Batch; replay: Batch };
  if (closed?.stage !== "closed" || replay.errors || canary.errors) throw new Error("Incomplete incident");
  const errors = before.log.filter(line => Number(line.split(" ")[3]) >= 400);
  const topology = ["gateway", "orders", "rates"].map(service => {
    const hits = errors.filter(line => line.split(" ")[1] === service);
    return [service, hits[0]!.split(" ")[3]!, hits.length];
  });
  const matrix = (batch: Batch) => evidence(`HTTP responses · ${batch.size} requests`, batch.statuses,
    batch.statuses.map(row => [row.trace, row.status]));
  const data = {
    failedRequests: evidence(`${errors.length} error lines · ${before.errors} failed requests`, errors, topology),
    ticket: evidence("Why Iris opened the ticket", ticket, [["Cause", ticket.cause], ["Decision", ticket.decision]]),
    routeChange: evidence("route.js", patch, [[original.trim(), source.trim()]]),
    initialTraffic: matrix(before), replayTraffic: matrix(replay),
    regression: evidence("Regression checks", tests, [["Region", "Before", "After", "Expected"],
      ...green.map((r, i) => [r.region, red[i]!.actual, r.actual, r.expected])]),
    release: evidence("Gateway failures", { before, canary, replay }, [before, canary, replay]
      .map((batch, i) => [["Original", "Canary", "Replay"][i]!, `${batch.errors} / ${batch.size}`])),
  };
  const step = (stage: Stage, label: string) => ({
    label, evidence: data, ...layout(stage, receipts.find(r => r.stage === stage)?.view),
  });
  return {
    name: ticket.id, title: "EU quotes restored", status: "Ticket closed", ops,
    subtitle: `${before.errors} of ${before.size} requests failed. After the local release, all ${replay.size} passed.`,
    steps: [[before.at, "Gateway alert", "HTTP monitor"], [opened!.at, "Ticket opened", "Iris · ticket.json"],
      [patch!.at, "Route and test written", "Iris · route.js"], [tests!.at, "Regression verified", "Local CI"],
      [promoted!.at, "Canary and replay passed", "Local gateway"], [closed.at, "Ticket closed", "Iris"]],
    pages: [step("opened", "Triage"), step("patch", "Change"), step("closed", "Release")],
  };
}

function review({ ops, receipts, scenario }: Snapshot): Report {
  const [trigger, end] = receipts;
  if (!trigger || end?.stage !== "reviewed") throw new Error("Incomplete review");
  const steps: Report["steps"] = [[trigger.at, "Event received", "Local monitor"]];
  for (const op of ops.filter(op => op.kind === "tool" && op.text === "write" && !op.error)) {
    steps.push([op.ended ?? op.t, String(op.input?.path), "Iris · write"]);
  }
  if (scenario === "support") {
    const r = end as RecordAt & { original: string; source: string; charges: string[][];
      action: { reason: string; reply: string; id: string } };
    steps.push([end.at, "Case reopened", "Local case register"]);
    return {
      name: r.action.id, title: "One charge, one hold", subtitle: "Case reopened. Reply saved as a draft.",
      status: "No refund issued", steps, ops,
      pages: [{ label: "Support", ...select(support, end.view, [["table", "charges"], ["decision", "response"]]),
        evidence: {
          charges: evidence("Order NQ-912", r.charges, [["Transaction", "EUR", "State"], ...r.charges]),
          response: evidence("Customer response", r.action, [["Reason", r.action.reason], ["Draft", r.action.reply]]),
          caseStatus: evidence("cases.csv", r, [[r.original, r.source]]),
        } }],
    };
  }
  if (scenario !== "analytics") throw new Error("Unknown case");
  const { action, rows } = end as RecordAt & { action: { reason: string; next: string }; rows: Slice[] };
  const rate = (group: Slice[]) => group.reduce((n, r) => n + r.paid, 0) / group.reduce((n, r) => n + r.attempts, 0);
  function compare(group: Slice[]) {
    const past = rate(group.filter(r => r.week < 0));
    const now = rate(group.filter(r => r.week === 0));
    return [(past * 100).toFixed(1) + "%", (now * 100).toFixed(1) + "%", ((now - past) * 100).toFixed(1) + " pp"];
  }
  const ios = rows.filter(r => r.platform === "iOS");
  const hour = ios.filter(r => r.hour === 9);
  const past = hour.filter(r => r.week < 0);
  const mean = past.reduce((n, r) => n + r.wallet, 0) / past.length;
  const platforms = [...new Set(rows.map(r => r.platform))];
  steps.push([end.at, "Segment verified", "Local data check"]);
  return {
    check: evidence("Independent check · iOS wallet errors at 09:00", hour, [
      ["Mean across four prior weeks", `(${past.map(r => r.wallet).join(" + ")}) / ${past.length} = ${mean}`],
      ["Today", hour.find(r => r.week === 0)!.wallet],
      ["Agent statement · check against the figures above", action.reason],
    ]),
    name: "Checkout", title: "iOS conversion fell at 09:00", status: "Segment verified", ops, steps,
    subtitle: "60,000 attempts across five windows. Wallet errors rose while bank declines stayed flat.",
    pages: [{ label: "Analysis", ...select(checkout, end.view, [["comparison", "conversion"], ["table", "byPlatform"]]),
      evidence: {
        conversion: evidence("iOS · paid / attempted", ios, compare(ios).map((v, i) =>
          [["Prior 4 weeks", "Today", "Change"][i]!, v])),
        byPlatform: evidence("Conversion by platform", rows, [["Platform", "Prior 4 weeks", "Today", "Change"],
          ...platforms.map(p => [p, ...compare(rows.filter(r => r.platform === p))])]),
        finding: evidence("Iris assessment", action, [["Next check", action.next]]),
      } }],
  };
}

const snapshot: Snapshot = await Bun.stdin.json();
const data = !snapshot.scenario || snapshot.scenario === "incident" ? incident(snapshot) : review(snapshot);
console.log(report(data, await Bun.file(import.meta.dir + "/report.css").text()));
