/**
 * The tools that read pull requests: the list, one of them with its reviewers and checks, what
 * was said on it, and what it changes.
 */
import { contentOf } from "./code.ts";
import { patch } from "./diff.ts";
import { get, me, piece, place } from "./http.ts";
import type { Query } from "./http.ts";
import { cut, day, fitting, listed, numberOf, paged, plain } from "./text.ts";
import type { Input } from "./text.ts";

/** How many pull requests or changed files one list holds, and how much of a description is shown. */
export const REQUESTS = 50;
export const FILES = 500;
const DESCRIPTION = 8_000;

type Person = { displayName?: string };
type Reviewer = Person & { vote?: number; isRequired?: boolean };
type Request = {
  pullRequestId: number;
  title?: string;
  description?: string;
  status?: string;
  isDraft?: boolean;
  mergeStatus?: string;
  createdBy?: Person;
  creationDate?: string;
  closedDate?: string;
  sourceRefName?: string;
  targetRefName?: string;
  reviewers?: Reviewer[];
  repository?: { id?: string; name?: string; project?: { id?: string; name?: string } };
};
type Line = { line?: number };
type Comment = {
  author?: Person;
  content?: string;
  commentType?: string;
  publishedDate?: string;
  isDeleted?: boolean;
};
type Thread = {
  id: number;
  status?: string;
  isDeleted?: boolean;
  threadContext?: { filePath?: string; rightFileStart?: Line; leftFileStart?: Line } | null;
  comments?: Comment[];
};
type At = { commitId?: string };
type Iteration = { id: number; sourceRefCommit?: At; commonRefCommit?: At };
type Change = { changeType?: string; originalPath?: string; item?: { path?: string } };
type Evaluation = {
  status?: string;
  configuration?: { isBlocking?: boolean; type?: Person; settings?: Person };
};

// What a reviewer's vote means, by the number Azure DevOps keeps for it.
const VOTES: Record<number, string> = {
  10: "approved",
  5: "approved with suggestions",
  0: "no vote yet",
  [-5]: "waiting for the author",
  [-10]: "rejected",
};
const voteOf = (reviewer: Reviewer): string => VOTES[reviewer.vote ?? 0] ?? "?";
const branch = (ref: string | undefined): string => (ref ?? "").replace(/^refs\/heads\//, "");

// One pull request by its number, which is enough to find it in the whole organization.
async function requestOf(input: Input): Promise<Request> {
  const id = numberOf(input, "id", 0, 1, 1_000_000_000);
  if (id === 0) {
    throw new Error('"id" is the number of the pull request: ado_pull_requests lists them.');
  }
  const project = input.project || place().project;
  return get<Request>(`${project === "" ? "" : `/${piece(project)}`}/_apis/git/pullrequests/${id}`);
}

// Where the readings of one pull request are asked for: under its repository.
function under(request: Request): string {
  const { id = "", project } = request.repository ?? {};
  const repo = `/${piece(project?.name ?? "")}/_apis/git/repositories/${piece(id)}`;
  return `${repo}/pullRequests/${request.pullRequestId}`;
}

/** ado_pull_requests: the pull requests of a project or of one repository, newest first. */
export async function pullRequests(input: Input): Promise<string> {
  const project = input.project || place().project;
  if (project === "") {
    throw new Error('Name the project in "project": no default one is set. ado_projects lists them.');
  }
  const status = input.status || "active";
  if (!["active", "completed", "abandoned", "all"].includes(status)) {
    throw new Error('"status" is active, completed, abandoned or all.');
  }
  const whose = input.whose ?? "";
  if (!["", "mine", "to_review"].includes(whose)) {
    throw new Error('"whose" is mine, to_review, or empty for everyone\'s.');
  }
  const mine = whose === "" ? undefined : (await me()).id;
  const asked: Query = {
    "searchCriteria.status": status,
    "searchCriteria.creatorId": whose === "mine" ? mine : undefined,
    "searchCriteria.reviewerId": whose === "to_review" ? mine : undefined,
    "searchCriteria.targetRefName": input.target ? `refs/heads/${branch(input.target)}` : undefined,
    $top: REQUESTS + 1,
  };
  const repo = input.repo ? `/repositories/${piece(input.repo)}` : "";
  const found = await get<{ value: Request[] }>(`/${piece(project)}/_apis/git${repo}/pullrequests`, asked);
  const rows = found.value.slice(0, REQUESTS).map((request) => {
    const state = request.isDraft === true ? "draft" : (request.status ?? "");
    const votes = (request.reviewers ?? []).filter((reviewer) => (reviewer.vote ?? 0) !== 0);
    const voted = votes.map((reviewer) => `${reviewer.displayName ?? "?"}: ${voteOf(reviewer)}`);
    const way = `${branch(request.sourceRefName)} -> ${branch(request.targetRefName)}`;
    const by = `${request.createdBy?.displayName ?? "?"}, ${day(request.creationDate)}`;
    const said = voted.length === 0 ? "" : `  [${voted.join("; ")}]`;
    const where = `${request.repository?.name ?? ""}  ${way}`;
    return `PR ${request.pullRequestId}  ${state}  ${where}  ${request.title ?? ""}  (${by})${said}`;
  });
  if (rows.length === 0) {
    return "(no pull requests match)";
  }
  const more = found.value.length > REQUESTS ? "\n[There are more: narrow by repo, whose or target.]" : "";
  return `${listed(rows, REQUESTS, "narrow by repo, whose or target")}${more}`;
}

// A part of a pull request that is read beside it. One that cannot be read is said, not left out.
async function beside(what: string, read: () => Promise<string[]>): Promise<string[]> {
  try {
    return await read();
  } catch (error) {
    return [`${what}: could not be read (${error instanceof Error ? error.message : String(error)})`];
  }
}

/** ado_pull_request: one pull request, with its reviewers, its checks and the work items it closes. */
export async function pullRequest(input: Input): Promise<string> {
  const request = await requestOf(input);
  const state = request.isDraft === true ? `${request.status ?? ""}, draft` : (request.status ?? "");
  const lines = [
    `PR ${request.pullRequestId}: ${request.title ?? ""}`,
    `In ${request.repository?.project?.name ?? "?"}/${request.repository?.name ?? "?"}: ` +
      `${branch(request.sourceRefName)} -> ${branch(request.targetRefName)}`,
    `State: ${state}. Merge: ${request.mergeStatus ?? "not known"}.`,
    `Opened by ${request.createdBy?.displayName ?? "?"} on ${day(request.creationDate)}.` +
      (request.closedDate === undefined ? "" : ` Closed on ${day(request.closedDate)}.`),
  ];
  const reviewers = (request.reviewers ?? []).map((reviewer) => {
    const required = reviewer.isRequired === true ? " (required)" : "";
    return `  ${reviewer.displayName ?? "?"}${required}: ${voteOf(reviewer)}`;
  });
  lines.push("Reviewers:", ...(reviewers.length === 0 ? ["  (none)"] : reviewers));
  lines.push(...(await beside("Checks", async () => {
    const project = request.repository?.project;
    const artifactId = `vstfs:///CodeReview/CodeReviewId/${project?.id ?? ""}/${request.pullRequestId}`;
    const path = `/${piece(project?.name ?? "")}/_apis/policy/evaluations`;
    const found = await get<{ value: Evaluation[] }>(path, { artifactId }, "7.1-preview.1");
    const rows = found.value.map((each) => {
      const { settings, type, isBlocking } = each.configuration ?? {};
      const name = settings?.displayName ?? type?.displayName ?? "check";
      return `  ${name}: ${each.status ?? "?"}${isBlocking === true ? " (must pass)" : ""}`;
    });
    return rows.length === 0 ? [] : ["Checks:", ...rows];
  })));
  lines.push(...(await beside("Work items", async () => {
    const found = await get<{ value: { id: string }[] }>(`${under(request)}/workitems`);
    const ids = found.value.map((item) => `#${item.id}`);
    return ids.length === 0 ? [] : [`Work items: ${ids.join(", ")}`];
  })));
  const description = cut((request.description ?? "").trim(), DESCRIPTION, "The description");
  lines.push("", description === "" ? "(no description)" : description);
  return lines.join("\n");
}

/** ado_pr_threads: what was said on a pull request, thread by thread, with the file and line. */
export async function threads(input: Input): Promise<string> {
  const which = input.which || "open";
  if (which !== "open" && which !== "all") {
    throw new Error('"which" is open or all.');
  }
  const skip = numberOf(input, "skip", 0, 0, 100_000);
  const found = await get<{ value: Thread[] }>(`${under(await requestOf(input))}/threads`);
  // What Azure DevOps itself notes on a pull request (a vote, a push) is not a conversation.
  const written = (comment: Comment): boolean => {
    return comment.commentType !== "system" && comment.isDeleted !== true;
  };
  const live = found.value.filter((thread) => thread.isDeleted !== true);
  const said = live.filter((thread) => (thread.comments ?? []).some(written));
  const open = (thread: Thread): boolean => thread.status === "active" || thread.status === "pending";
  const wanted = said.filter((thread) => which === "all" || open(thread)).slice(skip);
  const blocks = wanted.map((thread) => {
    const context = thread.threadContext;
    const line = context?.rightFileStart?.line ?? context?.leftFileStart?.line;
    const at = line === undefined ? "" : ` line ${line}`;
    const where = context?.filePath === undefined ? "" : `  ${context.filePath}${at}`;
    const kept = (thread.comments ?? []).filter((comment) => comment.isDeleted !== true);
    const comments = kept.map((comment) => {
      const words = plain(comment.content).replaceAll("\n", "\n    ");
      return `  ${comment.author?.displayName ?? "?"} (${day(comment.publishedDate)}): ${words}`;
    });
    return [`Thread ${thread.id} [${thread.status ?? "no state"}]${where}`, ...comments].join("\n");
  });
  if (blocks.length === 0) {
    return which === "open" && said.length > 0 ? `(no open threads; ${said.length} in all)` : "(no threads)";
  }
  const kept = fitting(blocks, blocks.length);
  const left = blocks.length - kept.length;
  const note = left === 0 ? "" : `\n[${left} more threads. To read on, use skip ${skip + kept.length}.]`;
  return `${kept.join("\n\n")}${note}`;
}

/** ado_pr_changes: the files a pull request changes, or the differences in one of them. */
export async function changes(input: Input): Promise<string> {
  const request = await requestOf(input);
  const iterations = (await get<{ value: Iteration[] }>(`${under(request)}/iterations`)).value;
  const last = iterations.at(-1);
  if (last === undefined) {
    return "(this pull request has no changes yet)";
  }
  // The last push of the pull request, compared with where its branch left the target: what
  // Azure DevOps compares with when it is not told otherwise.
  const asked = { $top: FILES + 1 };
  type Found = { changeEntries?: Change[] };
  const told = await get<Found>(`${under(request)}/iterations/${last.id}/changes`, asked);
  const found = told.changeEntries ?? [];
  const wanted = (input.path ?? "").replace(/^\/*/, "/");
  if (wanted === "/") {
    const rows = found.slice(0, FILES).map((change) => {
      const moved = change.originalPath === undefined ? "" : `  (was ${change.originalPath})`;
      return `${change.changeType ?? "?"}  ${change.item?.path ?? "?"}${moved}`;
    });
    return rows.length === 0 ? "(no file changed)" : listed(rows, FILES, "the rest are past the end");
  }
  const change = found.find((each) => each.item?.path === wanted);
  if (change === undefined) {
    const hint = 'Leave "path" empty to list them.';
    throw new Error(`"${wanted}" is not among the files this pull request changes. ${hint}`);
  }
  const offset = numberOf(input, "offset", 1, 1, 10_000_000);
  const repo = under(request).replace(/\/pullRequests\/\d+$/, "");
  const at = (commit: At | undefined): Query => {
    return { "versionDescriptor.version": commit?.commitId, "versionDescriptor.versionType": "commit" };
  };
  const kind = change.changeType ?? "";
  // A file the pull request adds has no version before, and one it deletes has none after.
  const was = change.originalPath ?? wanted;
  const before = kind.includes("add") ? "" : await contentOf(repo, was, at(last.commonRefCommit));
  const after = kind.includes("delete") ? "" : await contentOf(repo, wanted, at(last.sourceRefCommit));
  if (before === null || after === null) {
    return `${kind}  ${wanted}\n(a binary file: its differences cannot be shown)`;
  }
  const made = patch(before, after);
  if (made === null) {
    const why = "the two versions are too different to compare line by line: read the file instead";
    return `${kind}  ${wanted}\n(${why})`;
  }
  return paged(`${kind}  ${wanted}\n${made === "" ? "(no line changed)" : made}`, offset, false);
}
