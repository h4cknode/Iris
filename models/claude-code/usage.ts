/**
 * How much of the person's Claude plan is used, read where Claude Code reads it for its /usage.
 * The address is not documented: an answer of another shape is said, never guessed at.
 */
import { credentials } from "./account.ts";
import { claudeCliUserAgent, loadClaudeCliVersion } from "./version.ts";

type Window = { utilization?: number | null; resets_at?: string | null } | null;
type Named = { display_name?: string | null } | null;
type Limit = {
  kind?: string;
  percent?: number | null;
  resets_at?: string | null;
  scope?: { model?: Named; surface?: Named } | null;
};
type Usage = Record<string, unknown> & {
  limits?: Limit[] | null;
  extra_usage?: { is_enabled?: boolean | null } | null;
};
type Row = { label: string; percent: number; resets: string | null };

// The windows of an answer that has no list of limits, as Claude named them before it had one.
const WINDOWS: [string, string][] = [
  ["five_hour", "session (5 hours)"],
  ["seven_day", "week, all models"],
  ["seven_day_opus", "week, Opus"],
  ["seven_day_sonnet", "week, Sonnet"],
];

async function ask(): Promise<string> {
  loadClaudeCliVersion();
  const base = (process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com").replace(/\/+$/, "");
  let auth = await credentials();
  for (let refreshed = false; ; refreshed = true) {
    const response = await fetch(`${base}/api/oauth/usage`, {
      headers: {
        Authorization: `Bearer ${auth.access}`,
        "anthropic-beta": "oauth-2025-04-20",
        "user-agent": claudeCliUserAgent(),
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(30_000),
    });
    // A token refused before it was due is renewed once, under the same lock as the model's.
    if (response.status === 401 && !refreshed) {
      auth = await credentials(auth.access);
      continue;
    }
    if (!response.ok) {
      throw new Error(`Claude did not say how much of the plan is used (HTTP ${response.status}). ` +
        "Try again later.");
    }
    return response.text();
  }
}

// What a scoped limit is for, as Claude names it: a model or a part of Claude.
function scopeOf(limit: Limit): string {
  return limit.scope?.model?.display_name ?? limit.scope?.surface?.display_name ?? "one part of the plan";
}

function labelOf(limit: Limit): string {
  if (limit.kind === "session") return "session (5 hours)";
  if (limit.kind === "weekly_all") return "week, all models";
  if (limit.kind === "weekly_scoped") return `week, ${scopeOf(limit)}`;
  return String(limit.kind).replace(/_/g, " ");
}

function rowsOf(usage: Usage): Row[] {
  if (Array.isArray(usage.limits) && usage.limits.length > 0) {
    return usage.limits.flatMap((limit) => {
      if (typeof limit?.percent !== "number" || typeof limit.kind !== "string") return [];
      return [{ label: labelOf(limit), percent: limit.percent, resets: limit.resets_at ?? null }];
    });
  }
  return WINDOWS.flatMap(([key, label]) => {
    const window = usage[key] as Window | undefined;
    return typeof window?.utilization === "number"
      ? [{ label, percent: window.utilization, resets: window.resets_at ?? null }]
      : [];
  });
}

function clock(at: Date): string {
  return at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

// When a window resets, in local time, and how long that is from now. Claude gives the time a
// little before or after the minute, so it is shown to the nearest one.
function when(iso: string, now: Date): string {
  const given = new Date(iso).getTime();
  if (Number.isNaN(given)) return iso;
  const at = new Date(Math.round(given / 60_000) * 60_000);
  const today = at.toDateString() === now.toDateString();
  const date = { weekday: "short", day: "numeric", month: "short" } as const;
  const day = today ? "today" : at.toLocaleDateString("en-GB", date);
  const minutes = Math.max(0, Math.round((at.getTime() - now.getTime()) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  let left = `${minutes} min`;
  if (days > 0) left = `${days} day${days === 1 ? "" : "s"} ${hours} h`;
  else if (hours > 0) left = `${hours} h ${minutes % 60} min`;
  return `${day} at ${clock(at)} (in ${left})`;
}

function line(row: Row, now: Date): string {
  const percent = Math.round(row.percent);
  if (row.resets === null) return `- ${row.label}: ${percent}% used`;
  const reset = percent >= 100 ? `refused until ${when(row.resets, now)}` : `resets ${when(row.resets, now)}`;
  return `- ${row.label}: ${percent}% used, ${reset}`;
}

/** The plan's limits in lines: how much of each is used and when it resets, in local time. */
export function describe(text: string, now = new Date()): string {
  let usage: Usage;
  try {
    usage = JSON.parse(text) as Usage;
    if (typeof usage !== "object" || usage === null || Array.isArray(usage)) throw new Error();
  } catch {
    throw new Error(`Claude answered in a way this tool cannot read: ${text.slice(0, 200)}`);
  }
  const rows = rowsOf(usage);
  if (rows.length === 0) {
    throw new Error("Claude's answer names no limit this tool knows: the way Claude says it may " +
      "have changed.");
  }
  const extra = usage.extra_usage?.is_enabled;
  return [
    `Claude plan, at ${clock(now)} local time:`,
    ...rows.map((row) => line(row, now)),
    ...(typeof extra === "boolean" ? [`Extra usage past the limits: ${extra ? "on" : "off"}.`] : []),
  ].join("\n");
}

/** The tool: read the plan's usage once and print it. */
export async function usage(): Promise<void> {
  process.stdout.write(describe(await ask()) + "\n");
}
