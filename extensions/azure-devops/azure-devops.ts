/**
 * Azure DevOps, to look only. Each tool is one command of this program: its input arrives as
 * JSON on standard input, and what it prints is the result. It reads the code, the pull
 * requests, the work items, the pipelines and the wiki of the person's organization, and changes
 * nothing there: http.ts is the one place a request is made, and says how that is kept true.
 */
import { codeSearch, commits, file, files, projects, repos } from "./code.ts";
import { branches, commit } from "./commit.ts";
import { artifacts, pipelines, releases } from "./delivery.ts";
import { run, runLog, runTests, runs } from "./pipelines.ts";
import { changes, pullRequest, pullRequests, threads } from "./pull_requests.ts";
import { fieldsOf } from "./text.ts";
import type { Input } from "./text.ts";
import { wikiPage, wikiSearch } from "./wiki.ts";
import { sprint, workItem, workItems } from "./work.ts";
import { history, savedQuery } from "./work_history.ts";

/** Every tool of this extension, by the name its description gives it. */
export const operations: Record<string, (input: Input) => Promise<string>> = {
  ado_projects: projects,
  ado_repos: repos,
  ado_files: files,
  ado_file: file,
  ado_commits: commits,
  ado_commit: commit,
  ado_branches: branches,
  ado_code_search: codeSearch,
  ado_pull_requests: pullRequests,
  ado_pull_request: pullRequest,
  ado_pr_threads: threads,
  ado_pr_changes: changes,
  ado_work_item: workItem,
  ado_work_items: workItems,
  ado_work_item_history: history,
  ado_saved_query: savedQuery,
  ado_sprint: sprint,
  ado_runs: runs,
  ado_run: run,
  ado_run_log: runLog,
  ado_run_tests: runTests,
  ado_run_artifacts: artifacts,
  ado_pipelines: pipelines,
  ado_releases: releases,
  ado_wiki_search: wikiSearch,
  ado_wiki_page: wikiPage,
};

async function main(): Promise<void> {
  const name = process.argv[2] ?? "";
  const operation = Object.hasOwn(operations, name) ? operations[name] : undefined;
  if (operation === undefined) {
    throw new Error(`This extension has no tool named "${name}".`);
  }
  const input = fieldsOf(JSON.parse((await Bun.stdin.text()) || "{}"));
  process.stdout.write(`${(await operation(input)).trimEnd()}\n`);
}

// Run as a program, not when a check reads the list of tools.
if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
