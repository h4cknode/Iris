/**
 * The tools that read the pipelines: the recent runs, one run with its stages and what failed,
 * the log of one step, and the tests that failed.
 */
import { get, piece, projectOf, text } from "./http.ts";
import type { Query } from "./http.ts";
import { cut, day, fitting, linesOf, listed, numberOf, took } from "./text.ts";
import type { Input } from "./text.ts";

/** How many runs a list holds, how many lines of a log one call shows, and how many failed tests. */
export const RUNS = 20;
export const LOG_LINES = 200;
export const FAILED_TESTS = 20;
// How much is shown of what a step or a test said when it failed.
const ISSUES = 5;
const SAID = 1_500;

type Run = {
  id: number;
  buildNumber?: string;
  status?: string;
  result?: string;
  reason?: string;
  queueTime?: string;
  startTime?: string;
  finishTime?: string;
  sourceBranch?: string;
  sourceVersion?: string;
  definition?: { name?: string };
  requestedFor?: { displayName?: string };
};
type Part = {
  id: string;
  parentId?: string | null;
  type?: string;
  name?: string;
  state?: string;
  result?: string | null;
  order?: number;
  startTime?: string;
  finishTime?: string;
  log?: { id?: number } | null;
  issues?: { type?: string; message?: string }[] | null;
};
type TestRun = { id: number; name?: string; totalTests?: number; passedTests?: number };
type TestResult = {
  testCaseTitle?: string;
  automatedTestName?: string;
  errorMessage?: string;
  stackTrace?: string;
};

const RESULTS = ["failed", "succeeded", "partiallySucceeded", "canceled"];
/** A branch or a tag by its plain name. */
export const short = (ref: string | undefined): string => (ref ?? "").replace(/^refs\/(heads|tags)\//, "");
/** How a run or one of its parts ended, or where it is while it has not. */
export const ended = (each: { result?: string | null; status?: string; state?: string }): string =>
  each.result ?? each.status ?? each.state ?? "?";

/** Where the run a tool was given is read, by its number. */
export function runOf(input: Input): string {
  const id = numberOf(input, "run", 0, 1, 1_000_000_000);
  if (id === 0) {
    throw new Error('"run" is the number of the run: ado_runs lists them.');
  }
  return `/${piece(projectOf(input))}/_apis/build/builds/${id}`;
}

/** ado_runs: the recent runs of a project's pipelines, newest first. */
export async function runs(input: Input): Promise<string> {
  const project = projectOf(input);
  const result = input.result ?? "";
  if (result !== "" && result !== "running" && !RESULTS.includes(result)) {
    throw new Error(`"result" is ${RESULTS.join(", ")} or running.`);
  }
  let definitions: string | undefined;
  if (/^\d+$/.test(input.pipeline ?? "")) {
    definitions = input.pipeline;
  } else if (input.pipeline) {
    // A pipeline is asked for by its number: its name is looked up first.
    const under = `/${piece(project)}/_apis/build/definitions`;
    const found = await get<{ value: { id: number; name?: string }[] }>(under, { name: input.pipeline });
    if (found.value.length === 0) {
      const hint = "A * stands for any part of a name.";
      throw new Error(`There is no pipeline named "${input.pipeline}" in ${project}. ${hint}`);
    }
    definitions = found.value.map((each) => each.id).join(",");
  }
  const asked: Query = {
    definitions,
    branchName: input.branch ? `refs/heads/${short(input.branch)}` : undefined,
    resultFilter: RESULTS.includes(result) ? result : undefined,
    statusFilter: result === "running" ? "inProgress" : undefined,
    queryOrder: "queueTimeDescending",
    $top: RUNS,
  };
  const found = await get<{ value: Run[] }>(`/${piece(project)}/_apis/build/builds`, asked);
  const rows = found.value.map((run) => {
    const at = `${short(run.sourceBranch)} @ ${(run.sourceVersion ?? "").slice(0, 8)}`;
    const time = took(run.startTime, run.finishTime);
    const when = `${day(run.queueTime)}${time === "" ? "" : `, took ${time}`}`;
    const who = `${run.reason ?? "?"}, ${run.requestedFor?.displayName ?? "?"}`;
    return `run ${run.id}  ${run.definition?.name ?? "?"}  ${ended(run)}  ${at}  (${who}, ${when})`;
  });
  if (rows.length === 0) {
    return "(no runs match)";
  }
  const narrow = "narrow by pipeline, branch or result";
  const note = rows.length === RUNS ? `\n[The latest ${RUNS} are shown: ${narrow} for others.]` : "";
  return `${listed(rows, RUNS, narrow)}${note}`;
}

// The parts of a run under one of them, in the order they ran.
function under(parts: readonly Part[], parent: string | null): Part[] {
  const children = parts.filter((part) => (part.parentId ?? null) === parent);
  return children.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

// One part of a run and what is under it. A step that went well is only counted: what is
// shown is where the run stands and what went wrong, with the log to read for each.
function told(parts: readonly Part[], part: Part, depth: number): string[] {
  const pad = "  ".repeat(depth);
  const time = took(part.startTime, part.finishTime);
  const log = part.log?.id === undefined ? "" : `, log ${part.log.id}`;
  const lasted = time === "" ? "" : ` (${time})`;
  const lines = [`${pad}${part.type ?? "Part"} ${part.name ?? "?"}: ${ended(part)}${lasted}${log}`];
  for (const issue of (part.issues ?? []).slice(0, ISSUES)) {
    const said = cut((issue.message ?? "").trim(), SAID, "This message");
    lines.push(`${pad}  ${issue.type ?? "issue"}: ${said}`);
  }
  const children = under(parts, part.id);
  const fine = (child: Part): boolean => child.result === "succeeded" || child.result === "skipped";
  const quiet = (child: Part): boolean => child.type === "Task" && fine(child) && !child.issues?.length;
  const well = children.filter(quiet).length;
  for (const child of children.filter((each) => !quiet(each))) {
    // A phase only wraps its job: the job is shown in its place.
    const shown = child.type === "Phase" ? under(parts, child.id) : [child];
    lines.push(...shown.flatMap((each) => told(parts, each, depth + 1)));
  }
  if (well > 0) {
    lines.push(`${pad}  (${well} other steps succeeded or were skipped)`);
  }
  return lines;
}

/** ado_run: one run, with its stages, jobs and the steps that did not go well. */
export async function run(input: Input): Promise<string> {
  const at = runOf(input);
  const one = await get<Run>(at);
  const time = took(one.startTime, one.finishTime);
  const lines = [
    `Run ${one.id} (${one.buildNumber ?? "?"}) of pipeline ${one.definition?.name ?? "?"}: ${ended(one)}`,
    `On ${short(one.sourceBranch)} at commit ${one.sourceVersion ?? "?"}.`,
    `Started by ${one.requestedFor?.displayName ?? "?"} (${one.reason ?? "?"}) on ${day(one.queueTime)}` +
      `${time === "" ? "" : `, took ${time}`}.`,
  ];
  const parts = (await get<{ records?: Part[] } | null>(`${at}/timeline`))?.records ?? [];
  if (parts.length === 0) {
    lines.push("(it has not started any step yet)");
  }
  // What has no parent among the parts is where the run begins: its stages.
  const known = new Set(parts.map((part) => part.id));
  const tops = parts.filter((part) => !known.has(part.parentId ?? ""));
  const ordered = tops.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  lines.push(...ordered.flatMap((part) => told(parts, part, 0)));
  return listed(lines.join("\n").split("\n"), 100_000, "read the log of the step that failed");
}

/** ado_run_log: the log of one step of a run, from its end when no line is named. */
export async function runLog(input: Input): Promise<string> {
  const at = runOf(input);
  const log = numberOf(input, "log", 0, 1, 1_000_000);
  if (log === 0) {
    throw new Error('"log" is the number of the log: ado_run gives it beside each step.');
  }
  const all = await get<{ value: { id: number; lineCount?: number }[] }>(`${at}/logs`);
  const total = all.value.find((each) => each.id === log)?.lineCount;
  if (total === undefined) {
    throw new Error(`Run ${input.run ?? ""} has no log ${log}. ado_run gives the number of each step's log.`);
  }
  if (total === 0) {
    return "(an empty log)";
  }
  // A step fails at its end: with no line named, the end is what is read.
  const tail = (input.from ?? "") === "";
  const first = tail ? Math.max(1, total - LOG_LINES + 1) : numberOf(input, "from", 1, 1, total);
  const last = Math.min(total, first + LOG_LINES - 1);
  const got = linesOf(await text(`${at}/logs/${log}`, { startLine: first, endLine: last }));
  const numbered = got.map((line, index) => `${first + index}\t${line}`);
  // What does not fit is left out at the start of an end, and at the end of anything else.
  const kept = tail ? fitting([...numbered].reverse(), LOG_LINES).reverse() : fitting(numbered, LOG_LINES);
  const from = tail ? last - kept.length + 1 : first;
  const to = from + kept.length - 1;
  const notes: string[] = [];
  if (to < total) {
    notes.push(`To read on, use from ${to + 1}`);
  }
  if (from > 1) {
    notes.push(`For what came before, use from ${Math.max(1, from - LOG_LINES)}`);
  }
  const note = notes.length === 0 ? "" : `\n[lines ${from}-${to} of ${total}. ${notes.join(". ")}.]`;
  return `${kept.join("\n")}${note}`;
}

/** ado_run_tests: how the tests of a run went, and the ones that failed with what they said. */
export async function runTests(input: Input): Promise<string> {
  const project = projectOf(input);
  const id = numberOf(input, "run", 0, 1, 1_000_000_000);
  if (id === 0) {
    throw new Error('"run" is the number of the run: ado_runs lists them.');
  }
  const base = `/${piece(project)}/_apis/test`;
  const asked = { buildUri: `vstfs:///Build/Build/${id}`, $top: 20 };
  const found = await get<{ value: TestRun[] }>(`${base}/runs`, asked);
  if (found.value.length === 0) {
    return "(this run published no test results)";
  }
  const lines: string[] = [];
  let left = FAILED_TESTS;
  let hidden = 0;
  for (const each of found.value) {
    const [total, passed] = [each.totalTests ?? 0, each.passedTests ?? 0];
    lines.push(`${each.name ?? `Test run ${each.id}`}: ${passed} of ${total} passed.`);
    if (passed >= total) {
      continue;
    }
    const wanted = { outcomes: "Failed", $top: FAILED_TESTS + 1 };
    const failed = (await get<{ value: TestResult[] }>(`${base}/Runs/${each.id}/results`, wanted)).value;
    for (const test of failed.slice(0, left)) {
      lines.push(`  FAILED ${test.testCaseTitle ?? test.automatedTestName ?? "?"}`);
      const parts = [test.errorMessage, test.stackTrace].filter((part) => (part ?? "").trim() !== "");
      const said = parts.join("\n");
      if (said !== "") {
        lines.push(`    ${cut(said.trim(), SAID, "This failure").replaceAll("\n", "\n    ")}`);
      }
    }
    hidden += Math.max(0, failed.length - left);
    left = Math.max(0, left - failed.length);
  }
  const more = `[At least ${hidden} more failed tests are not shown: the first ${FAILED_TESTS} are.]`;
  const note = hidden > 0 ? `\n${more}` : "";
  return `${listed(lines.join("\n").split("\n"), 100_000, "the log of the test step holds the rest")}${note}`;
}
