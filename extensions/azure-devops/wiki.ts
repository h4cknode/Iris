/**
 * The tools that read the wiki: a search across its pages, and one page with the pages under it.
 */
import { pathOf } from "./code.ts";
import { ask, get, piece, place, projectOf } from "./http.ts";
import { listed, numberOf, paged, plain } from "./text.ts";
import type { Input } from "./text.ts";

/** How many pages a search of the wiki holds, and how many pages under one are listed. */
export const WIKI_HITS = 25;
export const SUBPAGES = 200;
// How much is shown of where the words were found in a page.
const FOUND = 200;

type Wiki = { id: string; name: string; type?: string; mappedPath?: string };
type Hit = {
  path?: string;
  project?: { name?: string };
  wiki?: { name?: string; mappedPath?: string };
  hits?: { fieldReferenceName?: string; highlights?: string[] }[];
};
type Page = { path?: string; content?: string; subPages?: { path?: string }[] };

// The page a file of the wiki is, as the wiki names it: a hyphen in the file's name is a space
// in the page's, and the file's folder in a repository is not part of it.
function pageOf(file: string, mapped: string | undefined): string {
  const root = (mapped ?? "/").replace(/\/+$/, "");
  const inside = root !== "" && file.startsWith(`${root}/`) ? file.slice(root.length) : file;
  const plainer = inside.replace(/\.md$/i, "").replaceAll("-", " ");
  try {
    return decodeURIComponent(plainer);
  } catch {
    return plainer;
  }
}

/** ado_wiki_search: the wiki pages that hold a text, in a project or in all of them. */
export async function wikiSearch(input: Input): Promise<string> {
  const words = input.text ?? "";
  if (words === "") {
    throw new Error('"text" is what to look for: it cannot be empty.');
  }
  const skip = numberOf(input, "skip", 0, 0, 100_000);
  const project = input.project || place().project;
  const filters = project === "" ? {} : { Project: [project] };
  const body = { searchText: words, $skip: skip, $top: WIKI_HITS, filters, includeFacets: false };
  const under = project === "" ? "" : `/${piece(project)}`;
  type Found = { count?: number; results?: Hit[] };
  const found = await ask<Found>(`${under}/_apis/search/wikisearchresults`, body, {}, true);
  const rows = (found.results ?? []).map((hit) => {
    const where = `${hit.project?.name ?? "?"}/${hit.wiki?.name ?? "?"}`;
    const content = (hit.hits ?? []).find((each) => each.fieldReferenceName === "content");
    // The words found are marked with a tag of the service's own: the text is shown without it.
    const marked = (content?.highlights ?? []).join(" ... ").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    const said = plain(marked).replace(/\s+/g, " ").slice(0, FOUND);
    return `${where}  ${pageOf(hit.path ?? "?", hit.wiki?.mappedPath)}${said === "" ? "" : `\n    ${said}`}`;
  });
  if (rows.length === 0) {
    return skip === 0 ? "(nothing found in the wiki)" : "(no more results)";
  }
  const total = found.count ?? rows.length;
  const last = skip + rows.length;
  const onward = last < total ? ` To read on, use skip ${last}.` : "";
  const shown = listed(rows, WIKI_HITS, "narrow the search");
  return `${shown}\n[results ${skip + 1}-${last} of ${total}, as project/wiki and page.${onward}]`;
}

// The wiki a tool was given, or the project's own when it names none.
async function wikiOf(input: Input, project: string): Promise<Wiki | string> {
  const all = (await get<{ value: Wiki[] }>(`/${piece(project)}/_apis/wiki/wikis`)).value;
  if (all.length === 0) {
    return `(project ${project} has no wiki)`;
  }
  const said = input.wiki ?? "";
  const own = all.length === 1 ? all[0] : all.find((each) => each.type === "projectWiki");
  const one = said === "" ? own : all.find((each) => each.name === said || each.id === said);
  if (one !== undefined) {
    return one;
  }
  const names = all.map((each) => each.name).join(", ");
  throw new Error(`Name the wiki in "wiki". Project ${project} has: ${names}.`);
}

/** ado_wiki_page: one page of a wiki as its text, with the pages under it. */
export async function wikiPage(input: Input): Promise<string> {
  const project = projectOf(input);
  const offset = numberOf(input, "offset", 1, 1, 10_000_000);
  const wiki = await wikiOf(input, project);
  if (typeof wiki === "string") {
    return wiki;
  }
  const path = pathOf(input.path ?? "");
  const asked = { path, recursionLevel: "OneLevel", includeContent: true };
  const page = await get<Page>(`/${piece(project)}/_apis/wiki/wikis/${piece(wiki.id)}/pages`, asked);
  const under = (page.subPages ?? []).flatMap((each) => each.path ?? []);
  const content = (page.content ?? "").trim();
  const names = listed(under.map((each) => `  ${each}`), SUBPAGES, "read one of them to see its own");
  const pages = under.length === 0 ? [] : ["Pages under it:", names, ""];
  const text = content === "" ? "(this page has no text of its own)" : content;
  // The page is read as one text with what stands before it, so that an offset means one thing.
  const whole = [`Wiki ${wiki.name}, page ${page.path ?? path}`, ...pages, text].join("\n");
  return paged(whole, offset, false);
}
