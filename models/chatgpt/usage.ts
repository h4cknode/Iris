/**
 * How much of the person's ChatGPT plan is used, read where Codex reads it for its status. The
 * address is not documented: an answer of another shape is said, never guessed at. A reset of the
 * limit the plan offers is named and never used: using one spends something of the person's.
 */
import type { Credentials } from "./account.ts";
import { fresh, number, plainly, record, renew, text, unreached } from "./account.ts";
import { Plain } from "./failures.ts";

const USAGE = process.env.CHATGPT_USAGE ?? "https://chatgpt.com/backend-api/wham/usage";

type Body = Record<string, unknown>;
type Row = { label: string; percent: number; resets: Date | null };

async function ask(credentials: Credentials): Promise<Response> {
  try {
    return await fetch(USAGE, {
      headers: {
        authorization: `Bearer ${credentials.access}`,
        "chatgpt-account-id": credentials.account,
        accept: "application/json",
        originator: "iris",
        "user-agent": "iris",
      },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new Plain(`ChatGPT cannot be reached: ${unreached(error)}`);
  }
}

// The answer, read with credentials renewed once if the service stopped taking them. A second
// refusal is said and signs nobody out: it may be this address's, and the models still work.
async function answer(): Promise<string> {
  let credentials = await fresh();
  let response = await ask(credentials);
  if (response.status === 401) {
    await response.body?.cancel();
    credentials = await renew(credentials);
    response = await ask(credentials);
  }
  const said = await response.text();
  if (!response.ok) {
    const why = plainly(said, [credentials.access, credentials.refresh]);
    throw new Plain(`ChatGPT did not say how much of the plan is used (HTTP ${response.status})` +
      `${why === "" ? "" : `: ${why}`}. Try again later.`);
  }
  return said;
}

// A window's length in words: the five hours and the week Codex has, or what another one is.
function lengthOf(seconds: number): string {
  if (seconds === 18_000) return "5 hours";
  if (seconds === 604_800) return "week";
  if (seconds > 0 && seconds % 86_400 === 0) return seconds === 86_400 ? "day" : `${seconds / 86_400} days`;
  return seconds > 0 ? `${Math.round(seconds / 3600)} hours` : "window";
}

// The windows of one limit: the shorter first, as the service gives them.
function windowsOf(name: string, limit: unknown, now: Date): Row[] {
  const status = record(limit);
  return ["primary_window", "secondary_window"].flatMap((key) => {
    const window = record(status[key]);
    if (typeof window.used_percent !== "number") return [];
    const after = number(window.reset_after_seconds);
    const at = number(window.reset_at) * 1000 || now.getTime() + after * 1000;
    const resets = number(window.reset_at) > 0 || after > 0 ? new Date(at) : null;
    const label = `${name}, ${lengthOf(number(window.limit_window_seconds))}`;
    return [{ label, percent: window.used_percent, resets }];
  });
}

function rowsOf(usage: Body, now: Date): Row[] {
  const more = Array.isArray(usage.additional_rate_limits) ? usage.additional_rate_limits : [];
  return [
    ...windowsOf("Codex", usage.rate_limit, now),
    ...windowsOf("code review", usage.code_review_rate_limit, now),
    ...more.flatMap((each) => {
      const limit = record(each);
      const name = text(limit.limit_name) || text(limit.metered_feature) || "another limit";
      return windowsOf(name, limit.rate_limit, now);
    }),
  ];
}

function clock(at: Date): string {
  return at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

// When a window resets, in local time to the nearest minute, and how long that is from now.
function when(given: Date, now: Date): string {
  const at = new Date(Math.round(given.getTime() / 60_000) * 60_000);
  const date = { weekday: "short", day: "numeric", month: "short" } as const;
  const day = at.toDateString() === now.toDateString() ? "today" : at.toLocaleDateString("en-GB", date);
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

// The models the plan holds back for now, each with when it is there again.
function heldBack(usage: Body, now: Date): string[] {
  return Object.entries(record(usage.model_usage)).flatMap(([name, value]) => {
    const model = record(value);
    if (model.available !== false) return [];
    const at = new Date(text(model.available_at));
    return [`${name} ${Number.isNaN(at.getTime()) ? "for now" : `until ${when(at, now)}`}`];
  });
}

/** The plan's limits in lines: how much of each is used and when it resets, in local time. */
export function describe(said: string, now = new Date()): string {
  let usage: Body;
  try {
    usage = record(JSON.parse(said));
  } catch {
    throw new Plain(`ChatGPT answered in a way this tool cannot read: ${said.slice(0, 200)}`);
  }
  const rows = rowsOf(usage, now);
  if (rows.length === 0) {
    throw new Plain("ChatGPT's answer names no limit this tool knows: the way it says it may have changed.");
  }
  const plan = text(usage.plan_type);
  const held = heldBack(usage, now);
  const credits = record(usage.credits);
  const balance = credits.unlimited === true ? "unlimited" : text(credits.balance);
  const resets = number(record(usage.rate_limit_reset_credits).available_count);
  return [
    `ChatGPT plan${plan === "" ? "" : ` (${plan})`}, at ${clock(now)} local time:`,
    ...rows.map((row) => line(row, now)),
    ...(held.length > 0 ? [`Models held back: ${held.join("; ")}.`] : []),
    ...(balance === "" ? [] : [`Credits: ${balance}.`]),
    ...(resets > 0 ? [`Resets of the limit the person can use in Codex or ChatGPT: ${resets}.`] : []),
  ].join("\n");
}

/** The tool: read the plan's usage once and print it. */
export async function usage(): Promise<void> {
  process.stdout.write(`${describe(await answer())}\n`);
}
