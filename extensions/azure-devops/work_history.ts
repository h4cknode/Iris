/**
 * The tools that read what is kept about the work beside the items themselves: how one work
 * item changed over time, and the queries people saved in Azure DevOps.
 */
import { get, piece, projectOf } from "./http.ts";
import { cut, day, listed, numberOf, plain } from "./text.ts";
import type { Input } from "./text.ts";
import { ITEMS, itemsOf, row, teamOf } from "./work.ts";

/** How many changes of a work item one call shows, and how many saved queries one list holds. */
export const UPDATES = 20;
export const QUERIES = 200;
// Azure DevOps hands the changes over 200 at a time; this many are read to find the latest.
const READ = 1_000;
const STEP = 200;
// How much of one changed value is shown.
const VALUE = 300;

type Change = { oldValue?: unknown; newValue?: unknown };
type Link = { rel?: string; url?: string; attributes?: { name?: string } };
type Update = {
  id: number;
  revisedBy?: { displayName?: string };
  revisedDate?: string;
  fields?: Record<string, Change>;
  relations?: { added?: Link[]; removed?: Link[] };
};
type Saved = {
  id: string;
  name?: string;
  path?: string;
  isFolder?: boolean;
  queryType?: string;
  wiql?: string;
  children?: Saved[];
};

// What changes with every save and says nothing: who and when are shown once, on the change's own line.
const KEPT_BY_IRON = ["Rev", "Id", "Watermark", "PersonId", "CommentCount", "AuthorizedAs", "AuthorizedDate",
  "RevisedDate", "ChangedDate", "ChangedBy", "AreaId", "IterationId", "NodeName", "TeamProject",
  "BoardColumnDone", "AreaLevel\\d", "IterationLevel\\d"];
const QUIET = new RegExp(`^System\\.(${KEPT_BY_IRON.join("|")})$|^WEF_|StateChangeDate$|StackRank$`);

// A value of a field in one line: a person by their name, a long text cut.
function shown(value: unknown): string {
  if (value === undefined || value === null || value === "") {
    return "(empty)";
  }
  const named = (value as { displayName?: unknown }).displayName;
  const text = typeof named === "string" ? named : plain(String(value)).replace(/\s+/g, " ");
  return text.length <= VALUE ? text : `${text.slice(0, VALUE)}... [${text.length - VALUE} more characters]`;
}

// One change of a work item in words, or nothing when all it touched is bookkeeping.
function told(update: Update): string[] {
  const lines: string[] = [];
  for (const [name, change] of Object.entries(update.fields ?? {})) {
    if (QUIET.test(name)) {
      continue;
    }
    const label = name.split(".").at(-1) ?? name;
    if (name === "System.History") {
      lines.push(`  Comment: ${shown(change.newValue)}`);
    } else if (change.oldValue === undefined) {
      lines.push(`  ${label}: ${shown(change.newValue)}`);
    } else {
      lines.push(`  ${label}: ${shown(change.oldValue)} -> ${shown(change.newValue)}`);
    }
  }
  const linked = (each: Link): string => {
    const last = decodeURIComponent(each.url ?? "").split("/").at(-1) ?? "";
    return `${each.attributes?.name ?? each.rel ?? "link"} ${last}`;
  };
  lines.push(...(update.relations?.added ?? []).map((each) => `  Link added: ${linked(each)}`));
  lines.push(...(update.relations?.removed ?? []).map((each) => `  Link removed: ${linked(each)}`));
  if (lines.length === 0) {
    return [];
  }
  // The latest change is given a day in the year 9999 as its end: the day it was made is in its fields.
  const made = update.fields?.["System.ChangedDate"]?.newValue;
  const when = day(typeof made === "string" ? made : update.revisedDate);
  return [`Change ${update.id}, ${update.revisedBy?.displayName ?? "?"}, ${when}:`, ...lines];
}

/** ado_work_item_history: how a work item changed, newest first: who changed what, and when. */
export async function history(input: Input): Promise<string> {
  const id = numberOf(input, "id", 0, 1, 1_000_000_000);
  if (id === 0) {
    throw new Error('"id" is the number of the work item: ado_work_items finds them.');
  }
  const skip = numberOf(input, "skip", 0, 0, READ);
  const all: Update[] = [];
  let whole = true;
  for (let from = 0; ; from += STEP) {
    const asked = { $top: STEP, $skip: from };
    const found = await get<{ value: Update[] }>(`/_apis/wit/workItems/${id}/updates`, asked);
    all.push(...found.value);
    if (found.value.length < STEP) {
      break;
    }
    if (all.length >= READ) {
      whole = false;
      break;
    }
  }
  const blocks = all.map(told).filter((lines) => lines.length > 0).reverse();
  const page = blocks.slice(skip, skip + UPDATES);
  if (page.length === 0) {
    return skip === 0 ? "(nothing is recorded of this work item)" : "(no more changes)";
  }
  const last = skip + page.length;
  const notes = [`changes ${skip + 1}-${last} of ${blocks.length}, newest first`];
  if (last < blocks.length) {
    notes.push(`To read on, use skip ${last}`);
  }
  if (!whole) {
    notes.push(`Only its first ${READ} changes were read: later ones are not here`);
  }
  const lines = page.flat();
  const shown = listed(lines, 100_000, "the changes are long: read on with a larger skip");
  return `${shown}\n[${notes.join(". ")}.]`;
}

// A saved query or a folder of them, as one line: a folder ends with a slash.
const named = (each: Saved): string => {
  return `${each.path ?? each.name ?? each.id}${each.isFolder === true ? "/" : ""}`;
};

/** ado_saved_query: the queries saved in a project, or the work items one of them finds. */
export async function savedQuery(input: Input): Promise<string> {
  const project = projectOf(input);
  const under = `/${piece(project)}/_apis/wit/queries`;
  const said = (input.query ?? "").replace(/^\/+|\/+$/g, "");
  if (said === "") {
    const tops = (await get<{ value: Saved[] }>(under, { $depth: 1 })).value;
    const inside = (top: Saved): string[] => (top.children ?? []).map((each) => `  ${named(each)}`);
    const rows = tops.flatMap((top) => [named(top), ...inside(top)]);
    return rows.length === 0 ? "(no saved queries)" : listed(rows, QUERIES, "name a folder to list it alone");
  }
  // A query is named by its path, each part of it a piece of the address, or by its id.
  const at = said.split("/").map(piece).join("/");
  const one = await get<Saved>(`${under}/${at}`, { $expand: "wiql", $depth: 1 });
  if (one.isFolder === true) {
    const rows = (one.children ?? []).map(named);
    return rows.length === 0 ? "(an empty folder)" : listed(rows, QUERIES, "name one of its folders");
  }
  // The current sprint is a team's: a query that names it is asked in that team's name.
  const ofTeam = /@CurrentIteration|@TeamAreas/i.test(one.wiql ?? "");
  const team = ofTeam ? `/${piece(await teamOf(input, project))}` : "";
  type Found = { workItems?: { id: number }[]; workItemRelations?: { target?: { id: number } }[] };
  const run = `/${piece(project)}${team}/_apis/wit/wiql/${piece(one.id)}`;
  const found = await get<Found>(run, { $top: ITEMS + 1 });
  const flat = found.workItems ?? (found.workItemRelations ?? []).flatMap((each) => each.target ?? []);
  const ids = [...new Set(flat.map((each) => each.id))];
  const head = `Query ${one.path ?? one.name ?? one.id}:`;
  if (ids.length === 0) {
    return `${head}\n(no work items match)`;
  }
  const rows = (await itemsOf(ids.slice(0, ITEMS))).map(row);
  const narrow = "search with ado_work_items to narrow it";
  const more = ids.length > ITEMS ? `\n[There are more: these are the first ${ITEMS}, ${narrow}.]` : "";
  const asks = `[The query is: ${cut(one.wiql ?? "?", 1_500, "It")}]`;
  return `${head}\n${listed(rows, ITEMS, narrow)}${more}\n${asks}`;
}
