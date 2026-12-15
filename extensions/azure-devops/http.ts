/**
 * The one door to Azure DevOps. Every request of this extension goes through here, so that what
 * it may do is said in one place: it reads. A request is a GET, but for the three readings Azure
 * DevOps takes by POST: a query of work items, a search of code and a search of the wiki. The
 * token goes to the organization's own address and to its search and release services, and
 * nowhere else.
 */
import type { Input } from "./text.ts";

// How long one request may take.
const SECONDS = 30;
const VERSION = "7.1";
// The only requests that are not a GET: readings whose question travels in the body.
const READ_BY_POST = [
  "/_apis/wit/wiql",
  "/_apis/search/codesearchresults",
  "/_apis/search/wikisearchresults",
];
const SET = "Only the person can change it: iris set azure-devops";
const REFUSED =
  "Azure DevOps refused the token: it may have expired or been revoked. " +
  `${SET} AZURE_DEVOPS_TOKEN. Tell them.`;
// The scope a token needs to read each part, to say which one is missing.
const SCOPES: readonly [string, string][] = [
  ["/git/", "Code (Read)"],
  ["/policy/", "Code (Read)"],
  ["/search/wikisearchresults", "Wiki (Read)"],
  ["/search/", "Code (Read)"],
  ["/wiki/", "Wiki (Read)"],
  ["/release/", "Release (Read)"],
  ["/wit/", "Work Items (Read)"],
  ["/work/", "Work Items (Read)"],
  ["/build/", "Build (Read)"],
  ["/test/", "Test Management (Read)"],
  ["/projects", "Project and Team (Read)"],
];

/** What goes after the question mark. A value left out or empty is not sent. */
export type Query = Record<string, string | number | boolean | undefined>;
/** A service that answers beside the organization's own address: the search, or the releases. */
export type Beside = "almsearch" | "vsrm";
type Asked = { query?: Query; version?: string; beside?: Beside; text?: boolean; body?: unknown };

/** What the person gave this extension: where the organization is, and what to use when not told. */
export type Place = { base: URL; project: string; team: string };

/** The organization's address and the defaults, from the settings. One that cannot be right is refused. */
export function place(): Place {
  const said = process.env.AZURE_DEVOPS_URL ?? "";
  const example = "such as https://dev.azure.com/contoso";
  if (!URL.canParse(said)) {
    throw new Error(`AZURE_DEVOPS_URL is not an address, ${example}. ${SET} AZURE_DEVOPS_URL.`);
  }
  const base = new URL(said);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !(local && base.protocol === "http:")) {
    throw new Error(`AZURE_DEVOPS_URL must be an https address, ${example}.`);
  }
  const bare = base.pathname.replace(/\/+$/, "");
  // On dev.azure.com the organization is the first part of the path: without it there is nothing to read.
  const unnamed = base.hostname === "dev.azure.com" && bare === "";
  if (base.username || base.password || base.search || base.hash || unnamed) {
    throw new Error(`AZURE_DEVOPS_URL is the plain address of the organization, ${example}.`);
  }
  base.pathname = bare;
  const project = (process.env.AZURE_DEVOPS_PROJECT ?? "").trim();
  return { base, project, team: (process.env.AZURE_DEVOPS_TEAM ?? "").trim() };
}

/** A name as one piece of an address: a project, a repository or a team can hold a space. */
export const piece = encodeURIComponent;

/** The project a tool was given, or the default one. With neither, the tool says how to find it. */
export function projectOf(input: Input): string {
  const project = input.project || place().project;
  if (project === "") {
    throw new Error('Name the project in "project": no default one is set. ado_projects lists them.');
  }
  return project;
}

// Where a service beside the organization answers: under its own name in the cloud, and at
// the organization's own address on a server of the person's.
function besideOf(base: URL, service: Beside): URL {
  const there = new URL(base.href);
  if (base.hostname === "dev.azure.com") {
    there.hostname = `${service}.dev.azure.com`;
  } else if (base.hostname.endsWith(".visualstudio.com")) {
    there.hostname = base.hostname.replace(".visualstudio.com", `.${service}.visualstudio.com`);
  }
  return there;
}

// What Azure DevOps said went wrong, in its own words when it gave any.
async function saidBy(response: Response): Promise<string> {
  const body = await response.text().catch(() => "");
  try {
    const told = JSON.parse(body) as { message?: unknown };
    return typeof told.message === "string" ? told.message : body.slice(0, 300);
  } catch {
    return body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  }
}

async function request(path: string, asked: Asked): Promise<Response> {
  const { base } = place();
  const token = process.env.AZURE_DEVOPS_TOKEN ?? "";
  const post = asked.body !== undefined;
  // Checked where the request is made, not where it is asked for: no tool can write by a slip.
  if (post && !READ_BY_POST.some((end) => path.endsWith(end))) {
    throw new Error("This extension only reads: it does not send that request.");
  }
  const origin = asked.beside === undefined ? base : besideOf(base, asked.beside);
  const url = new URL(origin.href.replace(/\/$/, "") + path);
  for (const [name, value] of Object.entries(asked.query ?? {})) {
    if (value !== undefined && value !== "") {
      url.searchParams.set(name, String(value));
    }
  }
  url.searchParams.set("api-version", asked.version ?? VERSION);
  const headers: Record<string, string> = {
    accept: asked.text ? "text/plain" : "application/json",
    authorization: `Basic ${Buffer.from(`:${token}`).toString("base64")}`,
  };
  if (post) {
    headers["content-type"] = "application/json";
  }
  const method = post ? "POST" : "GET";
  const body = post ? JSON.stringify(asked.body) : undefined;
  const signal = AbortSignal.timeout(SECONDS * 1000);
  // A redirect is not followed: it leads to a sign-in page, and the token must not travel on.
  const sending = { method, headers, body, redirect: "manual" as const, signal };
  const response = await fetch(url, sending).catch((error: unknown) => {
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(`Azure DevOps could not be reached at ${url.host}: ${why}`);
  });
  // A token it does not know is answered with a sign-in page, under more than one number.
  const { status } = response;
  if (status === 401 || status === 203 || (status >= 300 && status < 400)) {
    throw new Error(REFUSED);
  }
  if (status === 403) {
    const scope = SCOPES.find(([part]) => path.includes(part))?.[1] ?? "a Read scope";
    throw new Error(`The token does not reach this: it needs ${scope}. ${SET} AZURE_DEVOPS_TOKEN. ` +
      `Azure DevOps said: ${await saidBy(response)}`);
  }
  if (!response.ok) {
    const found = status === 404 ? "did not find it" : `answered ${status}`;
    throw new Error(`Azure DevOps ${found}: ${await saidBy(response)}`);
  }
  return response;
}

/** Read one thing from Azure DevOps, as the data it answers with. */
export async function get<T>(path: string, query: Query = {}, version?: string, beside?: Beside): Promise<T> {
  const response = await request(path, { query, version, beside });
  if (!(response.headers.get("content-type") ?? "").includes("json")) {
    throw new Error("Azure DevOps answered with a page instead of data: the token may be refused.");
  }
  return (await response.json()) as T;
}

/** Read one thing that is plain text: a log. */
export async function text(path: string, query: Query = {}): Promise<string> {
  return (await request(path, { query, text: true })).text();
}

/** Ask one of the questions that travel in a body: a query of work items, or a search. */
export async function ask<T>(path: string, body: unknown, query: Query = {}, search = false): Promise<T> {
  const beside = search ? "almsearch" : undefined;
  return (await (await request(path, { query, body, beside })).json()) as T;
}

/** Who the token belongs to: the one that "mine" and "me" stand for. */
export async function me(): Promise<{ id: string; name: string }> {
  type User = { id?: string; providerDisplayName?: string; customDisplayName?: string };
  type Told = { authenticatedUser?: User };
  const told = await get<Told>("/_apis/connectionData", {}, "7.1-preview.1");
  const user = told.authenticatedUser;
  if (user?.id === undefined) {
    throw new Error("Azure DevOps did not say who the token belongs to.");
  }
  return { id: user.id, name: user.customDisplayName ?? user.providerDisplayName ?? "(no name)" };
}
