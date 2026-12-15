/**
 * The tools that read the code Azure DevOps hosts: the projects, their repositories, a folder,
 * a file, the commits, and a search across repositories.
 */
import { ask, get, me, piece, place, projectOf } from "./http.ts";
import type { Query } from "./http.ts";
import { day, firstLine, listed, numberOf, paged } from "./text.ts";
import type { Input } from "./text.ts";

/** How many commits or search results one call holds, and the most names one list holds. */
export const COMMITS = 30;
export const HITS = 25;
export const NAMES = 500;

type Listed<T> = { count?: number; value: T[] };
type Project = { name: string; description?: string; lastUpdateTime?: string };
type Repo = { name: string; defaultBranch?: string; size?: number; isDisabled?: boolean };
type Item = { path: string; isFolder?: boolean; content?: string; contentMetadata?: { isBinary?: boolean } };
type Commit = { commitId: string; comment?: string; author?: { name?: string; date?: string } };
type Hit = {
  path: string;
  project?: { name?: string };
  repository?: { name?: string };
  versions?: { branchName?: string }[];
  matches?: { content?: unknown[] };
};

/** Where a repository's readings are asked for. The repository is one the tool was given. */
export function repoPath(input: Input): string {
  const repo = input.repo ?? "";
  if (repo === "") {
    throw new Error('Name the repository in "repo": ado_repos lists them.');
  }
  return `/${piece(projectOf(input))}/_apis/git/repositories/${piece(repo)}`;
}

/** A path as Azure DevOps names it: from the repository's top, with a slash before it. */
export function pathOf(said: string): string {
  return `/${said.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "")}`;
}

/**
 * Which version of the code is meant, as Azure DevOps asks it: a branch by its name, a tag
 * written tags/v1.0, or a commit by its full hash. Nothing when empty: the default branch.
 */
export function versionOf(ref: string, under = "versionDescriptor"): Query {
  if (ref === "") {
    return {};
  }
  const tag = /^(refs\/)?tags\//.exec(ref);
  const commit = /^[0-9a-f]{40}$/i.test(ref);
  const name = tag === null ? ref.replace(/^refs\/heads\//, "") : ref.slice(tag[0].length);
  const kind = commit ? "commit" : tag === null ? "branch" : "tag";
  return { [`${under}.version`]: name, [`${under}.versionType`]: kind };
}

/** ado_projects: the projects the token can see, and who the token belongs to. */
export async function projects(): Promise<string> {
  // Who the token is comes first: it is the proof that the connection works at all.
  const who = await me();
  const found = await get<Listed<Project>>("/_apis/projects", { $top: NAMES });
  const rows = found.value.map((project) => {
    const about = firstLine(project.description);
    return `${project.name}${about === "" ? "" : `: ${about}`}`;
  });
  const usual = place().project;
  const set = usual === "" ? "No default project is set." : `Default project: ${usual}.`;
  const head = [`Signed in as ${who.name}.`, set];
  return [...head, "Projects:", listed(rows.sort(), NAMES, "the rest are past the end")].join("\n");
}

/** ado_repos: the repositories of a project, with their default branch. */
export async function repos(input: Input): Promise<string> {
  const found = await get<Listed<Repo>>(`/${piece(projectOf(input))}/_apis/git/repositories`);
  const rows = found.value.map((repo) => {
    const main = (repo.defaultBranch ?? "").replace(/^refs\/heads\//, "") || "no branch yet";
    return `${repo.name}  (default branch: ${main}${repo.isDisabled === true ? ", disabled" : ""})`;
  });
  return rows.length === 0 ? "(no repositories)" : listed(rows.sort(), NAMES, "the rest are past the end");
}

/** ado_files: what a folder of a repository holds, at a branch, a tag or a commit. */
export async function files(input: Input): Promise<string> {
  const folder = pathOf(input.path ?? "");
  const asked = { scopePath: folder, recursionLevel: "OneLevel", ...versionOf(input.ref ?? "") };
  const found = await get<Listed<Item>>(`${repoPath(input)}/items`, asked);
  // The folder itself comes back first, before what it holds.
  const held = found.value.filter((item) => item.path !== folder);
  const rows = held.map((item) => `${item.path}${item.isFolder === true ? "/" : ""}`);
  return rows.length === 0 ? "(an empty folder)" : listed(rows, NAMES, "list one of its folders instead");
}

/** The text of one file of a repository at a version, or null when it is not text. A folder is refused. */
export async function contentOf(repo: string, path: string, version: Query): Promise<string | null> {
  const asked = { path, includeContent: true, includeContentMetadata: true, $format: "json", ...version };
  const item = await get<Item>(`${repo}/items`, asked);
  if (item.isFolder === true) {
    throw new Error(`"${path}" is a folder: ado_files lists what it holds.`);
  }
  return item.contentMetadata?.isBinary === true ? null : (item.content ?? "");
}

/** ado_file: a file of a repository, as numbered lines, at a branch, a tag or a commit. */
export async function file(input: Input): Promise<string> {
  const offset = numberOf(input, "offset", 1, 1, 10_000_000);
  const content = await contentOf(repoPath(input), pathOf(input.path ?? ""), versionOf(input.ref ?? ""));
  if (content === null) {
    return "(a binary file: it cannot be shown as text)";
  }
  return content === "" ? "(empty file)" : paged(content, offset, true);
}

/** ado_commits: the commits of a repository, newest first. */
export async function commits(input: Input): Promise<string> {
  const skip = numberOf(input, "skip", 0, 0, 1_000_000);
  const path = input.path ? pathOf(input.path) : undefined;
  const asked: Query = {
    // One more than is shown, to know whether there is anything to read on.
    "searchCriteria.$top": COMMITS + 1,
    "searchCriteria.$skip": skip,
    "searchCriteria.itemPath": path,
    "searchCriteria.author": input.author,
    "searchCriteria.fromDate": input.since,
    ...versionOf(input.ref ?? "", "searchCriteria.itemVersion"),
  };
  const found = await get<Listed<Commit>>(`${repoPath(input)}/commits`, asked);
  const rows = found.value.slice(0, COMMITS).map((commit) => {
    const { name = "", date } = commit.author ?? {};
    // The whole hash: it is what the tools that read at a commit ask for.
    return `${commit.commitId}  ${day(date)}  ${name}  ${firstLine(commit.comment)}`;
  });
  if (rows.length === 0) {
    return skip === 0 ? "(no commits match)" : "(no more commits)";
  }
  const more = found.value.length > COMMITS;
  const next = skip + rows.length;
  const note = `[${rows.length} commits shown, and there are more. To read on, use skip ${next}.]`;
  return more ? `${rows.join("\n")}\n${note}` : rows.join("\n");
}

/** ado_code_search: the files that hold a text, across the repositories of a project or of all. */
export async function codeSearch(input: Input): Promise<string> {
  const words = input.text ?? "";
  if (words === "") {
    throw new Error('"text" is what to look for: it cannot be empty.');
  }
  const skip = numberOf(input, "skip", 0, 0, 100_000);
  const project = input.project || place().project;
  if (project === "" && (input.repo || input.path)) {
    throw new Error('A search in one repository or folder needs its project in "project".');
  }
  if (!input.repo && input.path) {
    throw new Error('A search in one folder needs its repository in "repo".');
  }
  // Each filter stands on the one before it: a folder is of a repository, a repository of a project.
  const filters: Record<string, string[]> = {};
  if (project !== "") {
    filters.Project = [project];
  }
  if (input.repo) {
    filters.Repository = [input.repo];
  }
  if (input.path) {
    filters.Path = [pathOf(input.path)];
  }
  const body = { searchText: words, $skip: skip, $top: HITS, filters, includeFacets: false };
  const under = project === "" ? "" : `/${piece(project)}`;
  type Found = { count?: number; results?: Hit[] };
  const found = await ask<Found>(`${under}/_apis/search/codesearchresults`, body, {}, true);
  const rows = (found.results ?? []).map((hit) => {
    const where = `${hit.project?.name ?? "?"}/${hit.repository?.name ?? "?"}`;
    const times = hit.matches?.content?.length ?? 0;
    const branch = hit.versions?.[0]?.branchName ?? "";
    return `${where}  ${hit.path}  (${times} in the file${branch === "" ? "" : `, on ${branch}`})`;
  });
  const total = found.count ?? rows.length;
  if (rows.length === 0) {
    return skip === 0 ? "(nothing found: only default branches are searched)" : "(no more results)";
  }
  const last = skip + rows.length;
  const onward = last < total ? ` To read on, use skip ${last}.` : "";
  const shown = listed(rows, HITS, "narrow the search");
  return `${shown}\n[results ${skip + 1}-${last} of ${total}, as project/repository and path.${onward}]`;
}
