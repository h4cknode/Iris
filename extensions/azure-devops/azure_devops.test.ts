/**
 * The Azure DevOps tools, run the way Iris runs them, against a stand-in for the service that
 * answers on this machine: no network, and no token of anyone's. The stand-in keeps every request
 * it was sent, which is how the checks know that the tools only read.
 *
 * Over 300 lines, and with long ones: what the stand-in answers for twenty-six tools is kept in
 * one table, beside the checks that read it, so that a check and its answer are found together.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { operations } from "./azure-devops.ts";
import { COMMITS, HITS, NAMES } from "./code.ts";
import { BRANCHES, CHANGED } from "./commit.ts";
import { ARTIFACTS, PIPELINES, RELEASES } from "./delivery.ts";
import { ask } from "./http.ts";
import { FAILED_TESTS, LOG_LINES, RUNS } from "./pipelines.ts";
import { FILES, REQUESTS } from "./pull_requests.ts";
import { PAGE } from "./text.ts";
import { SUBPAGES, WIKI_HITS } from "./wiki.ts";
import { COMMENTS, ITEMS, MOST_COMMENTS, SPRINT_ITEMS } from "./work.ts";
import { QUERIES, UPDATES } from "./work_history.ts";

const program = join(import.meta.dir, "azure-devops.ts");
const TOKEN = "synthetic-token-for-the-checks";
const [BASE, HEAD] = ["b".repeat(40), "a".repeat(40)];
type Sent = { method: string; path: string; query: URLSearchParams; body: string; auth: string };
const sent: Sent[] = [];

const thousand = Array.from({ length: 1000 }, (_, at) => `line ${at + 1}`).join("\n");
const item = (id: number, title: string, state: string, who?: string) => ({
  id,
  fields: {
    "System.Id": id, "System.Title": title, "System.State": state, "System.WorkItemType": "Bug",
    "System.AssignedTo": who === undefined ? undefined : { displayName: who },
    "System.IterationPath": "Fabrikam\\Sprint 12", "Microsoft.VSTS.Common.Priority": 2,
    "System.ChangedDate": "2026-12-08T10:00:00Z", "System.TeamProject": "Fabrikam", "System.Reason": "New",
    "System.Description": "<div>It <b>breaks</b> on save.<br>Twice &amp; again.</div>",
    "Microsoft.VSTS.Common.AcceptanceCriteria": "<ul><li>Saves once</li></ul>",
  },
  relations: [
    { rel: "System.LinkTypes.Hierarchy-Reverse", url: "https://x/_apis/wit/workItems/4800" },
    { rel: "ArtifactLink", url: "vstfs:///Git/PullRequestId/p%2Fr%2F7", attributes: { name: "Pull Request" } },
  ],
});
const request = {
  pullRequestId: 7, title: "Fix the save", description: "Saves once now.", status: "active", mergeStatus: "succeeded",
  createdBy: { displayName: "Bob" }, creationDate: "2026-12-07T09:00:00Z",
  sourceRefName: "refs/heads/fix/save", targetRefName: "refs/heads/main",
  reviewers: [{ displayName: "Ada Lovelace", vote: -5, isRequired: true }, { displayName: "Cy", vote: 10 }],
  repository: { id: "repo-1", name: "web", project: { id: "proj-1", name: "Fabrikam" } },
};
const timeline = { records: [
  { id: "s1", parentId: null, type: "Stage", name: "Build", result: "succeeded", order: 1 },
  { id: "s2", parentId: null, type: "Stage", name: "Test", result: "failed", order: 2 },
  { id: "p2", parentId: "s2", type: "Phase", name: "Test", result: "failed", order: 1 },
  { id: "j2", parentId: "p2", type: "Job", name: "Unit tests", result: "failed", order: 1 },
  { id: "t1", parentId: "j2", type: "Task", name: "Restore", result: "succeeded", order: 1, log: { id: 13 } },
  { id: "t2", parentId: "j2", type: "Task", name: "Run tests", result: "failed", order: 2, log: { id: 14 },
    issues: [{ type: "error", message: "Process completed with exit code 1." }] },
] };

// What the stand-in answers to one request, as Azure DevOps would: data, or its own words for a failure.
function answer({ method, path, query, body }: Sent): unknown {
  const version = query.get("versionDescriptor.version");
  const routes: [string, RegExp, () => unknown][] = [
    ["GET", /^\/_apis\/connectionData$/, () => ({ authenticatedUser: { id: "me-1", providerDisplayName: "Ada Lovelace" } })],
    ["GET", /^\/_apis\/projects$/, () => ({ value: [{ name: "Fabrikam", description: "The shop" }, { name: "Other" }] })],
    ["GET", /^\/_apis\/projects\/Fabrikam$/, () => ({ defaultTeam: { name: "Fabrikam Team" } })],
    ["GET", /^\/Secret\//, () => new Response(JSON.stringify({ message: "TF401019: not permitted" }), { status: 403 })],
    ["GET", /\/repositories\/missing\//, () => new Response(JSON.stringify({ message: "TF401019: no repository missing" }), { status: 404 })],
    ["GET", /^\/Fabrikam\/_apis\/git\/repositories$/, () => ({ value: [{ name: "web", defaultBranch: "refs/heads/main" }] })],
    ["GET", /\/repositories\/[^/]+\/items$/, () => {
      if (query.has("scopePath")) {
        return { value: [{ path: "/src", isFolder: true }, { path: "/src/app.ts" }, { path: "/src/lib", isFolder: true }] };
      }
      const path = query.get("path");
      if (path === "/src") return { path, isFolder: true };
      if (path === "/logo.png") return { path, contentMetadata: { isBinary: true } };
      if (path === "/big.txt") return { path, content: thousand };
      if (path === "/new.txt" && version === BASE) return Response.json({ message: "TF401174: no /new.txt" }, { status: 404 });
      return { path, content: version === BASE ? "one\ntwo\nthree\n" : "one\nTWO\nthree\nfour\n" };
    }],
    ["GET", /\/repositories\/web\/commits$/, () => ({ value: Array.from({ length: Number(query.get("searchCriteria.$top")) }, (_, at) => (
      { commitId: `${at}`.padStart(40, "c"), comment: `Commit ${at}\n\nbody`, author: { name: "Bob", date: "2026-12-08T10:00:00Z" } })) })],
    ["GET", /\/repositories\/web\/stats\/branches$/, () => ({ value: [
      { name: "fix/save", aheadCount: 1, behindCount: 17, commit: { commitId: HEAD, comment: "Fix the save", author: { name: "Bob", date: "2026-12-08T10:00:00Z" } } },
      { name: "main", isBaseVersion: true, commit: { commitId: BASE, comment: "Start", author: { name: "Cy", date: "2026-12-01T10:00:00Z" } } }] })],
    ["GET", /\/repositories\/web\/commits\/a{40}$/, () => ({ commitId: HEAD, comment: "Fix the save\n\nSaves once now.", parents: [BASE],
      author: { name: "Bob", date: "2026-12-08T10:00:00Z" }, committer: { name: "Cy" } })],
    ["GET", /\/repositories\/web\/commits\/a{40}\/changes$/, () => ({ changes: [
      { changeType: "edit", item: { path: "/src", gitObjectType: "tree", isFolder: true } },
      { changeType: "edit", item: { path: "/src/app.ts", gitObjectType: "blob" } }, { changeType: "add", item: { path: "/new.txt" } }] })],
    ["POST", /\/_apis\/search\/wikisearchresults$/, () => ({ count: 1, results: [{ path: "/Team/Getting-started.md", project: { name: "Fabrikam" },
      wiki: { name: "Fabrikam.wiki", mappedPath: "/" }, hits: [{ fieldReferenceName: "content", highlights: ["<highlighthit>Install</highlighthit> bun first"] }] }] })],
    ["GET", /^\/Fabrikam\/_apis\/wiki\/wikis$/, () => ({ value: [{ id: "w2", name: "Docs", type: "codeWiki" }, { id: "w1", name: "Fabrikam.wiki", type: "projectWiki" }] })],
    ["GET", /\/wiki\/wikis\/w1\/pages$/, () => ({ path: query.get("path"), content: "# Welcome\nStart here.", subPages: [{ path: "/Team" }, { path: "/Ops" }] })],
    ["GET", /^\/_apis\/wit\/workItems\/4812\/updates$/, () => ({ value: [
      { id: 1, revisedBy: { displayName: "Bob" }, revisedDate: "2026-12-01T09:00:00Z", fields: { "System.State": { newValue: "New" }, "System.Rev": { newValue: 1 } } },
      { id: 2, revisedBy: { displayName: "Ada Lovelace" }, revisedDate: "9999-01-01T00:00:00Z", fields: {
        "System.State": { oldValue: "New", newValue: "Active" }, "System.AssignedTo": { newValue: { displayName: "Ada Lovelace" } },
        "System.ChangedDate": { newValue: "2026-12-08T10:00:00Z" }, "System.History": { newValue: "<p>On it</p>" } },
        relations: { added: [{ rel: "ArtifactLink", url: "vstfs:///Git/PullRequestId/p%2Fr%2F7", attributes: { name: "Pull Request" } }] } },
      { id: 3, revisedBy: { displayName: "Bob" }, fields: { "System.Rev": { newValue: 3 }, "System.Watermark": { newValue: 9 } } }] })],
    ["GET", /^\/Fabrikam\/_apis\/wit\/queries$/, () => ({ value: [{ id: "f1", path: "Shared Queries", isFolder: true,
      children: [{ id: "q1", path: "Shared Queries/Open bugs" }] }] })],
    ["GET", /^\/Fabrikam\/_apis\/wit\/queries\/Shared Queries\/Open bugs$/, () => ({ id: "q1", path: "Shared Queries/Open bugs",
      wiql: "SELECT [System.Id] FROM WorkItems WHERE [System.IterationPath] = @CurrentIteration" })],
    ["GET", /^\/Fabrikam\/Fabrikam Team\/_apis\/wit\/wiql\/q1$/, () => ({ workItems: [{ id: 1 }, { id: 2 }] })],
    ["GET", /\/builds\/9812\/artifacts$/, () => ({ value: [{ name: "drop", resource: { type: "PipelineArtifact", properties: { artifactsize: "2097152" } } }] })],
    ["GET", /\/_apis\/release\/definitions$/, () => ({ value: query.get("searchText") === "Web deploy" ? [{ id: 3 }] : [] })],
    ["GET", /\/_apis\/release\/releases$/, () => ({ value: [{ id: 31, name: "Release-31", createdOn: "2026-12-08T18:00:00Z", createdBy: { displayName: "Bob" },
      releaseDefinition: { name: "Web deploy" }, environments: [{ name: "Dev", status: "succeeded" }, { name: "Prod", status: "notStarted" }] }] })],
    ["POST", /\/_apis\/search\/codesearchresults$/, () => ({ count: 40, results: Array.from({ length: HITS }, (_, at) => (
      { path: `/src/hit${at}.ts`, project: { name: "Fabrikam" }, repository: { name: "web" }, versions: [{ branchName: "main" }], matches: { content: [1, 2] } })) })],
    ["GET", /^\/Fabrikam\/_apis\/git(\/repositories\/web)?\/pullrequests$/, () => ({ value: [request] })],
    ["GET", /\/_apis\/git\/pullrequests\/7$/, () => request],
    ["GET", /\/_apis\/policy\/evaluations$/, () => ({ value: [
      { status: "rejected", configuration: { isBlocking: true, type: { displayName: "Build" }, settings: { displayName: "CI" } } }] })],
    ["GET", /\/pullRequests\/7\/workitems$/, () => ({ value: [{ id: "4812" }] })],
    ["GET", /\/pullRequests\/7\/threads$/, () => ({ value: [
      { id: 1, status: "active", threadContext: { filePath: "/src/app.ts", rightFileStart: { line: 2 } },
        comments: [{ author: { displayName: "Ada Lovelace" }, content: "Why upper case?", commentType: "text", publishedDate: "2026-12-07T10:00:00Z" }] },
      { id: 2, status: "fixed", comments: [{ author: { displayName: "Cy" }, content: "Typo", commentType: "text" }] },
      { id: 3, comments: [{ author: { displayName: "Azure" }, content: "Bob pushed", commentType: "system" }] }] })],
    ["GET", /\/pullRequests\/7\/iterations$/, () => ({ value: [{ id: 1 }, { id: 2, sourceRefCommit: { commitId: HEAD }, commonRefCommit: { commitId: BASE } }] })],
    ["GET", /\/iterations\/2\/changes$/, () => ({ changeEntries: [
      { changeType: "edit", item: { path: "/src/app.ts" } }, { changeType: "add", item: { path: "/new.txt" } }] })],
    ["GET", /^\/_apis\/wit\/workitems\/4812$/, () => item(4812, "Save breaks", "Active", "Ada Lovelace")],
    ["GET", /^\/_apis\/wit\/workitems$/, () => ({ value: (query.get("ids") ?? "").split(",").map((id) =>
      item(Number(id), `Item ${id}`, Number(id) % 2 === 0 ? "Closed" : "Active", Number(id) === 2 ? undefined : "Ada Lovelace")) })],
    ["GET", /\/wit\/workItems\/4812\/comments$/, () => ({ totalCount: 9, comments: [
      { text: "<p>Seen on <i>main</i> too</p>", createdBy: { displayName: "Cy" }, createdDate: "2026-12-08T11:00:00Z" }] })],
    ["POST", /\/_apis\/wit\/wiql$/, () => (body.includes("no match") ? { workItems: [] } : { workItems: [{ id: 1 }, { id: 2 }] })],
    ["GET", /\/work\/teamsettings\/iterations$/, () => ({ value: [
      { id: "it-1", name: "Sprint 12", attributes: { startDate: "2026-12-01T00:00:00Z", finishDate: "2026-12-14T00:00:00Z" } }] })],
    ["GET", /\/iterations\/it-1\/workitems$/, () => ({ workItemRelations: [{ target: { id: 1 } }, { target: { id: 2 } }] })],
    ["GET", /\/build\/definitions$/, () => {
      const all = [{ id: 5, name: "CI", path: "\\", latestBuild: { id: 9812, result: "failed", sourceBranch: "refs/heads/main" } },
        { id: 6, name: "Nightly sweep", path: "\\ops", queueStatus: "paused" }];
      return { value: all.filter((each) => !query.has("name") || each.name === query.get("name")) };
    }],
    ["GET", /\/build\/builds$/, () => ({ value: [{
      id: 9812, buildNumber: "20261208.3", result: "failed", status: "completed", reason: "individualCI",
      queueTime: "2026-12-08T17:03:00Z", startTime: "2026-12-08T17:03:10Z", finishTime: "2026-12-08T17:07:22Z",
      sourceBranch: "refs/heads/main", sourceVersion: HEAD, definition: { name: "CI" }, requestedFor: { displayName: "Bob" } }] })],
    ["GET", /\/build\/builds\/9812$/, () => ({ id: 9812, buildNumber: "20261208.3", result: "failed", reason: "individualCI",
      sourceBranch: "refs/heads/main", sourceVersion: HEAD, definition: { name: "CI" }, requestedFor: { displayName: "Bob" } })],
    ["GET", /\/builds\/9812\/timeline$/, () => timeline],
    ["GET", /\/builds\/9812\/logs$/, () => ({ value: [{ id: 13, lineCount: 0 }, { id: 14, lineCount: 1000 }] })],
    ["GET", /\/builds\/9812\/logs\/14$/, () => {
      const [first, last] = [Number(query.get("startLine")), Number(query.get("endLine"))];
      return new Response(thousand.split("\n").slice(first - 1, last).join("\n"), { headers: { "content-type": "text/plain" } });
    }],
    ["GET", /\/_apis\/test\/runs$/, () => ({ value: [{ id: 3, name: "Unit", totalTests: 10, passedTests: 8 }] })],
    ["GET", /\/test\/Runs\/3\/results$/, () => ({ value: [
      { testCaseTitle: "saves once", errorMessage: "expected 1, got 2", stackTrace: "at save (app.ts:2)" },
      { automatedTestName: "Shop.Saves.Twice", errorMessage: "boom" }] })],
  ];
  return routes.find(([verb, shape]) => verb === method && shape.test(path))?.[2]();
}

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(asked) {
    const url = new URL(asked.url);
    const path = decodeURIComponent(url.pathname.replace(/^\/org/, ""));
    const one = { method: asked.method, path, query: url.searchParams, body: await asked.text(), auth: asked.headers.get("authorization") ?? "" };
    sent.push(one);
    // A token it does not know is answered as Azure DevOps does: a sign-in page, under 203.
    if (one.auth !== `Basic ${Buffer.from(`:${TOKEN}`).toString("base64")}`) {
      return new Response("<html>Sign in</html>", { status: 203, headers: { "content-type": "text/html" } });
    }
    const told = answer(one);
    if (told instanceof Response) return told;
    return told === undefined ? Response.json({ message: `no such thing: ${path}` }, { status: 404 }) : Response.json(told);
  },
});
const settings = { AZURE_DEVOPS_URL: `http://127.0.0.1:${server.port}/org`, AZURE_DEVOPS_TOKEN: TOKEN, AZURE_DEVOPS_PROJECT: "Fabrikam" };
const kept = { ...process.env };
beforeAll(() => Object.assign(process.env, settings));
beforeEach(() => { sent.length = 0; });
afterAll(() => {
  server.stop(true);
  for (const name of Object.keys(settings)) {
    if (kept[name] === undefined) delete process.env[name];
    else process.env[name] = kept[name];
  }
});

// One tool, as Iris calls it: what it printed, and whether it ended well.
async function tool(name: string, input: Record<string, string> = {}, given: Record<string, string> = {}) {
  const env = { ...process.env, ...settings, ...given };
  const child = Bun.spawn([process.execPath, program, name], { env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  child.stdin.write(JSON.stringify(input));
  child.stdin.end();
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { ok: code === 0, text: out + err };
}

test("the description and the program name the same tools, and each only looks", () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dir, "extension.json"), "utf8"));
  const tools = manifest.tools as { name: string; needs: string; looks: boolean; about: string }[];
  expect(tools.map((each) => each.name).sort()).toEqual(Object.keys(operations).sort());
  expect(tools.every((each) => each.needs === "read" && each.looks === true)).toBe(true);
  expect(manifest.settings.AZURE_DEVOPS_TOKEN.kind).toBe("secret");
  // A limit is said in the description from the constant that enforces it.
  const says: [string, string][] = [
    ["ado_files", `up to ${NAMES} names`], ["ado_file", `${PAGE} at a time`], ["ado_commits", `${COMMITS} at a time`],
    ["ado_code_search", `${HITS} at a time`], ["ado_pull_requests", `up to ${REQUESTS}`], ["ado_pr_changes", `up to ${FILES}`],
    ["ado_pr_changes", `${PAGE} lines at a time`], ["ado_work_items", `up to ${ITEMS}`], ["ado_sprint", `Up to ${SPRINT_ITEMS} items`],
    ["ado_runs", `latest ${RUNS} runs`], ["ado_run_log", `${LOG_LINES} numbered lines`], ["ado_run_tests", `first ${FAILED_TESTS}`],
    ["ado_branches", `up to ${BRANCHES}`], ["ado_commit", `up to ${CHANGED} at a time`], ["ado_commit", `${PAGE} lines at a time`],
    ["ado_work_item_history", `${UPDATES} changes at a time`], ["ado_saved_query", `up to ${ITEMS}`], ["ado_saved_query", `up to ${QUERIES}`],
    ["ado_run_artifacts", `up to ${ARTIFACTS}`], ["ado_pipelines", `up to ${PIPELINES}`], ["ado_releases", `latest ${RELEASES}`],
    ["ado_wiki_search", `${WIKI_HITS} at a time`], ["ado_wiki_page", `up to ${SUBPAGES} names`], ["ado_wiki_page", `${PAGE} lines at a time`],
  ];
  for (const [name, words] of says) {
    expect(tools.find((each) => each.name === name)?.about).toContain(words);
  }
  const comments = manifest.tools.find((each: { name: string }) => each.name === "ado_work_item").input.comments;
  expect(comments).toContain(`from 0 to ${MOST_COMMENTS}`);
  expect(comments).toContain(`Empty for ${COMMENTS}`);
});

test("the code is read: projects, repositories, a folder, a file in pages, the commits", async () => {
  const listed = await tool("ado_projects");
  expect(listed.text).toContain("Signed in as Ada Lovelace.");
  expect(listed.text).toContain("Fabrikam: The shop");
  expect((await tool("ado_repos")).text).toContain("web  (default branch: main)");
  const folder = await tool("ado_files", { repo: "web", path: "src", ref: "tags/v1.0" });
  expect(folder.text.trim()).toBe("/src/app.ts\n/src/lib/");
  expect(sent.at(-1)?.query.get("versionDescriptor.versionType")).toBe("tag");
  const page = await tool("ado_file", { repo: "web", path: "big.txt" });
  expect(page.text).toContain(`[lines 1-${PAGE} of 1000. To read on, use offset ${PAGE + 1}.]`);
  expect((await tool("ado_file", { repo: "web", path: "big.txt", offset: "1000" })).text.trim()).toBe("1000\tline 1000");
  expect((await tool("ado_file", { repo: "web", path: "logo.png" })).text).toContain("binary file");
  expect((await tool("ado_file", { repo: "web", path: "src" })).text).toContain("is a folder");
  const history = await tool("ado_commits", { repo: "web", ref: "release", author: "bob" });
  expect(history.text).toContain(`To read on, use skip ${COMMITS}.`);
  expect(sent.at(-1)?.query.get("searchCriteria.itemVersion.versionType")).toBe("branch");
  expect(sent.at(-1)?.query.get("searchCriteria.author")).toBe("bob");
});

test("code is searched across repositories, with the skip to read on", async () => {
  const found = await tool("ado_code_search", { text: "saveOnce ext:ts", repo: "web" });
  expect(found.text).toContain("Fabrikam/web  /src/hit0.ts");
  expect(found.text).toContain(`[results 1-${HITS} of 40, as project/repository and path. To read on, use skip ${HITS}.]`);
  const body = JSON.parse(sent.at(-1)?.body ?? "{}");
  expect(body.filters).toEqual({ Project: ["Fabrikam"], Repository: ["web"] });
  expect((await tool("ado_code_search", { text: "x", path: "src" })).text).toContain("needs its repository");
});

test("pull requests are listed, read whole, with what was said and what changed", async () => {
  const mine = await tool("ado_pull_requests", { whose: "to_review", target: "main" });
  expect(mine.text).toContain("PR 7  active  web  fix/save -> main  Fix the save");
  expect(mine.text).toContain("Ada Lovelace: waiting for the author; Cy: approved");
  expect(sent.at(-1)?.query.get("searchCriteria.reviewerId")).toBe("me-1");
  expect(sent.at(-1)?.query.get("searchCriteria.targetRefName")).toBe("refs/heads/main");
  const one = await tool("ado_pull_request", { id: "7" });
  for (const words of ["Merge: succeeded", "Ada Lovelace (required): waiting for the author", "CI: rejected (must pass)",
    "Work items: #4812", "Saves once now."]) {
    expect(one.text).toContain(words);
  }
  const open = await tool("ado_pr_threads", { id: "7" });
  expect(open.text).toContain("Thread 1 [active]  /src/app.ts line 2");
  expect(open.text).not.toContain("Typo");
  expect(open.text).not.toContain("Bob pushed");
  const all = await tool("ado_pr_threads", { id: "7", which: "all" });
  expect(all.text).toContain("Typo");
  expect(all.text).not.toContain("Bob pushed");
  expect((await tool("ado_pr_changes", { id: "7" })).text.trim()).toBe("edit  /src/app.ts\nadd  /new.txt");
  const patch = await tool("ado_pr_changes", { id: "7", path: "src/app.ts" });
  expect(patch.text).toContain("@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n three\n+four");
  expect((await tool("ado_pr_changes", { id: "7", path: "other.ts" })).text).toContain("not among the files");
});

test("a work item is read whole, work items are searched, and the sprint is shown", async () => {
  const one = await tool("ado_work_item", { id: "4812" });
  for (const words of ["#4812 Bug: Save breaks", "Assigned to: Ada Lovelace", "It breaks on save.\nTwice & again.",
    "- Saves once", "parent: #4800 Bug: Item 4800 [Closed]", "pull request 7", "the latest 1 of 9", "Cy (", "Seen on main too"]) {
    expect(one.text).toContain(words);
  }
  const found = await tool("ado_work_items", { query: "it's broken", assigned: "me", state: "open", sprint: "current" });
  expect(found.text).toContain("#1  Bug  Active  P2  Item 1  (Ada Lovelace, Sprint 12");
  const asked = sent.find((each) => each.path.endsWith("/_apis/wit/wiql"));
  expect(asked?.path).toBe("/Fabrikam/Fabrikam Team/_apis/wit/wiql");
  const wiql = JSON.parse(asked?.body ?? "{}").query as string;
  expect(wiql).toContain("[System.Title] CONTAINS 'it''s broken'");
  expect(wiql).toContain("[System.AssignedTo] = @Me");
  expect(wiql).toContain("NOT IN ('Closed', 'Done', 'Completed', 'Removed')");
  expect(wiql).toContain("[System.IterationPath] = @CurrentIteration");
  const written = await tool("ado_work_items", { query: "SELECT [System.Id] FROM WorkItems WHERE [System.Title] CONTAINS 'no match'" });
  expect(written.text).toContain("(no work items match)");
  expect((await tool("ado_work_items", { query: "select [System.Id] from WorkItems", state: "open" })).ok).toBe(false);
  const now = await tool("ado_sprint");
  expect(now.text).toContain("Sprint 12 (2026-12-01 to 2026-12-14), team Fabrikam Team: 2 work items.");
  expect(now.text).toContain("By state: Active 1, Closed 1.");
  expect(now.text).toContain("Unassigned:\n  #2 Bug [Closed] Item 2");
});

test("a failed run is followed from the list to the step, its log and its tests", async () => {
  const list = await tool("ado_runs", { pipeline: "CI", branch: "main", result: "failed" });
  expect(list.text).toContain("run 9812  CI  failed  main @ aaaaaaaa  (individualCI, Bob,");
  expect(list.text).toContain("took 4m 12s");
  expect(sent.at(-1)?.query.get("definitions")).toBe("5");
  expect(sent.at(-1)?.query.get("branchName")).toBe("refs/heads/main");
  expect((await tool("ado_runs", { pipeline: "Nightly" })).text).toContain('no pipeline named "Nightly"');
  const one = await tool("ado_run", { run: "9812" });
  expect(one.text).toContain("Stage Build: succeeded\nStage Test: failed\n  Job Unit tests: failed");
  expect(one.text).toContain("    Task Run tests: failed, log 14\n      error: Process completed with exit code 1.");
  expect(one.text).toContain("(1 other steps succeeded or were skipped)");
  expect(one.text).not.toContain("Restore");
  const end = await tool("ado_run_log", { run: "9812", log: "14" });
  expect(end.text).toContain("1000\tline 1000");
  expect(end.text).toContain(`[lines ${1001 - LOG_LINES}-1000 of 1000. For what came before, use from ${1001 - 2 * LOG_LINES}.]`);
  const start = await tool("ado_run_log", { run: "9812", log: "14", from: "1" });
  expect(start.text).toContain(`[lines 1-${LOG_LINES} of 1000. To read on, use from ${LOG_LINES + 1}.]`);
  expect((await tool("ado_run_log", { run: "9812", log: "99" })).text).toContain("has no log 99");
  const tests = await tool("ado_run_tests", { run: "9812" });
  expect(tests.text).toContain("Unit: 8 of 10 passed.");
  expect(tests.text).toContain("FAILED saves once\n    expected 1, got 2\n    at save (app.ts:2)");
  expect(tests.text).toContain("FAILED Shop.Saves.Twice");
});

test("branches and one commit are read, with what the commit changed in a file", async () => {
  const all = await tool("ado_branches", { repo: "web" });
  expect(all.text).toContain("fix/save  (1 ahead, 17 behind main)");
  expect(all.text.indexOf("fix/save")).toBeLessThan(all.text.indexOf("main  (the default branch)"));
  expect((await tool("ado_branches", { repo: "web", name: "FIX" })).text).not.toContain("the default branch");
  expect((await tool("ado_branches", { repo: "web", name: "zzz" })).text).toContain('no branch has "zzz"');
  expect((await tool("ado_commits", { repo: "web" })).text).toContain("c".repeat(39));
  const one = await tool("ado_commit", { repo: "web", commit: HEAD });
  for (const words of [`Commit ${HEAD}`, "Author: Bob,", "Committed by Cy.", `Parents: ${BASE}`, "Saves once now.",
    "Changed files:\nedit  /src/app.ts\nadd  /new.txt"]) {
    expect(one.text).toContain(words);
  }
  const patch = await tool("ado_commit", { repo: "web", commit: HEAD, path: "src/app.ts" });
  expect(patch.text).toContain("@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n three\n+four");
  const added = await tool("ado_commit", { repo: "web", commit: HEAD, path: "new.txt" });
  expect(added.text).toContain("@@ -0,0 +1,4 @@\n+one");
  expect((await tool("ado_commit", { repo: "web", commit: "abc123" })).text).toContain("full hash");
});

test("a work item's past is told newest first, and a saved query is listed and run", async () => {
  const past = await tool("ado_work_item_history", { id: "4812" });
  expect(past.text).toContain("Change 2, Ada Lovelace, ");
  for (const words of ["  State: New -> Active", "  AssignedTo: Ada Lovelace", "  Comment: On it", "  Link added: Pull Request 7",
    "[changes 1-2 of 2, newest first.]"]) {
    expect(past.text).toContain(words);
  }
  expect(past.text.indexOf("Change 2")).toBeLessThan(past.text.indexOf("Change 1, Bob"));
  for (const hidden of ["Change 3", "Rev", "9999", "ChangedDate"]) {
    expect(past.text).not.toContain(hidden);
  }
  expect((await tool("ado_work_item_history", { id: "4812", skip: "2" })).text).toContain("(no more changes)");
  expect((await tool("ado_saved_query")).text.trim()).toBe("Shared Queries/\n  Shared Queries/Open bugs");
  const run = await tool("ado_saved_query", { query: "Shared Queries/Open bugs" });
  expect(run.text).toContain("Query Shared Queries/Open bugs:\n#1  Bug  Active  P2  Item 1");
  expect(run.text).toContain("[The query is: SELECT [System.Id] FROM WorkItems");
  expect(sent.every((each) => each.method === "GET")).toBe(true);
});

test("pipelines, what a run published and the releases are listed", async () => {
  const all = await tool("ado_pipelines");
  expect(all.text).toContain("pipeline 5  \\CI  (last run 9812: failed on main)");
  expect(all.text).toContain("pipeline 6  \\ops\\Nightly sweep  (never ran, paused)");
  expect((await tool("ado_pipelines", { name: "Zed" })).text).toContain('no pipeline is named "Zed"');
  expect((await tool("ado_run_artifacts", { run: "9812" })).text).toContain("drop  (PipelineArtifact, 2.0 MB)");
  const made = await tool("ado_releases", { pipeline: "Web deploy" });
  expect(made.text).toContain("release 31  Release-31  Web deploy  Dev succeeded, Prod notStarted  (Bob, ");
  expect(sent.at(-1)?.query.get("definitionId")).toBe("3");
  expect((await tool("ado_releases", { pipeline: "Other" })).text).toContain('no release pipeline named "Other"');
});

test("the wiki is searched and a page is read with the pages under it", async () => {
  const found = await tool("ado_wiki_search", { text: "install" });
  expect(found.text).toContain("Fabrikam/Fabrikam.wiki  /Team/Getting started\n    Install bun first");
  expect(found.text).toContain("[results 1-1 of 1, as project/wiki and page.]");
  expect(JSON.parse(sent.at(-1)?.body ?? "{}").filters).toEqual({ Project: ["Fabrikam"] });
  const page = await tool("ado_wiki_page", { path: "Team/Getting started" });
  expect(page.text).toContain("Wiki Fabrikam.wiki, page /Team/Getting started\nPages under it:\n  /Team\n  /Ops\n\n# Welcome\nStart here.");
  expect(sent.at(-1)?.query.get("path")).toBe("/Team/Getting started");
  expect((await tool("ado_wiki_page", { wiki: "Nope" })).text).toContain("has: Docs, Fabrikam.wiki");
});

test("every request reads, carries the token to the organization only, and the token is never shown", async () => {
  const shown: string[] = [];
  const inputs: Record<string, Record<string, string>> = {
    ado_files: { repo: "web" }, ado_file: { repo: "web", path: "src/app.ts" }, ado_commits: { repo: "web" },
    ado_code_search: { text: "x" }, ado_pull_request: { id: "7" }, ado_pr_threads: { id: "7" },
    ado_pr_changes: { id: "7", path: "src/app.ts" }, ado_work_item: { id: "4812" }, ado_work_items: { sprint: "current" },
    ado_run: { run: "9812" }, ado_run_log: { run: "9812", log: "14" }, ado_run_tests: { run: "9812" },
    ado_commit: { repo: "web", commit: HEAD }, ado_branches: { repo: "web" }, ado_work_item_history: { id: "4812" },
    ado_saved_query: { query: "Shared Queries/Open bugs" }, ado_run_artifacts: { run: "9812" }, ado_wiki_search: { text: "x" },
  };
  for (const name of Object.keys(operations)) {
    const done = await tool(name, inputs[name] ?? {});
    expect(`${name}: ${done.ok}`).toBe(`${name}: true`);
    shown.push(done.text);
  }
  const posts = sent.filter((each) => each.method !== "GET");
  expect(sent.length).toBeGreaterThan(Object.keys(operations).length);
  expect(sent.every((each) => each.method === "GET" || each.method === "POST")).toBe(true);
  expect(posts.every((each) => /\/_apis\/(wit\/wiql|search\/(code|wiki)searchresults)$/.test(each.path))).toBe(true);
  expect(posts.map((each) => each.path.split("/").at(-1)).sort()).toEqual(["codesearchresults", "wikisearchresults", "wiql"]);
  expect(sent.every((each) => each.auth.startsWith("Basic ") && each.query.has("api-version"))).toBe(true);
  expect(shown.join("\n")).not.toContain(TOKEN);
}, 30_000);

test("a request that is not a reading is not sent", async () => {
  await expect(ask("/Fabrikam/_apis/git/repositories/web/pullrequests", { title: "x" })).rejects.toThrow("only reads");
  await expect(ask("/_apis/wit/workitems/$Bug", [{ op: "add" }])).rejects.toThrow("only reads");
  expect(sent).toHaveLength(0);
});

test("what goes wrong is said in words the person can act on", async () => {
  const refused = await tool("ado_repos", {}, { AZURE_DEVOPS_TOKEN: "another-token" });
  expect(refused.ok).toBe(false);
  expect(refused.text).toContain("refused the token");
  expect(refused.text).not.toContain("another-token");
  expect((await tool("ado_files", { project: "Secret", repo: "web" })).text).toContain("it needs Code (Read)");
  expect((await tool("ado_file", { repo: "missing", path: "a" })).text).toContain("did not find it: TF401019: no repository missing");
  expect((await tool("ado_repos", {}, { AZURE_DEVOPS_PROJECT: "" })).text).toContain("ado_projects lists them");
  expect((await tool("ado_repos", {}, { AZURE_DEVOPS_URL: "http://example.com/org" })).text).toContain("must be an https address");
  expect((await tool("ado_repos", {}, { AZURE_DEVOPS_URL: "https://ada:pw@dev.azure.com/org" })).text).toContain("plain address");
  expect((await tool("ado_repos", {}, { AZURE_DEVOPS_URL: "https://dev.azure.com/" })).text).toContain("plain address");
  expect((await tool("ado_file", { repo: "web", path: "big.txt", offset: "0" })).text).toContain("from 1 to");
});
