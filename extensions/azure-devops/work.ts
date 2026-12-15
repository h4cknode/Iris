/**
 * The tools that read the work: one work item with what hangs on it, a search of work items,
 * and the team's current sprint.
 */
import { ask, get, piece, place, projectOf } from "./http.ts";
import { cut, day, fitting, listed, numberOf, plain } from "./text.ts";
import type { Input } from "./text.ts";

/** How many work items a search holds, a sprint shows, and how many comments one call can bring. */
export const ITEMS = 50;
export const SPRINT_ITEMS = 200;
export const COMMENTS = 5;
export const MOST_COMMENTS = 50;
// How much of each long text of a work item is shown.
const LONG = 8_000;
const COMMENT = 2_000;

type Fields = Record<string, unknown>;
type Relation = { rel?: string; url?: string; attributes?: { name?: string } };
type Item = { id: number; fields?: Fields; relations?: Relation[] };
type Sprint = { id: string; name: string; attributes?: { startDate?: string; finishDate?: string } };

// The states that mean the work is over, in the processes Azure DevOps comes with.
const OVER = ["Closed", "Done", "Completed", "Removed"];
const SHOWN = ["System.Id", "System.Title", "System.State", "System.WorkItemType", "System.AssignedTo",
  "System.IterationPath", "Microsoft.VSTS.Common.Priority", "System.ChangedDate"];
const LINKS: Record<string, string> = {
  "System.LinkTypes.Hierarchy-Reverse": "parent",
  "System.LinkTypes.Hierarchy-Forward": "child",
  "System.LinkTypes.Related": "related",
  "System.LinkTypes.Dependency-Forward": "successor",
  "System.LinkTypes.Dependency-Reverse": "predecessor",
};

/** One field of a work item as text. A person is shown by their name. */
export const field = (item: Item, name: string): string => {
  const value = item.fields?.[name];
  // A person is kept as a record: their name is what is shown.
  const named = (value as { displayName?: unknown } | null)?.displayName;
  return typeof named === "string" ? named : value === undefined || value === null ? "" : String(value);
};
// A text as WIQL quotes it: a quote inside it is doubled.
const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** One line for a work item in a list. */
export function row(item: Item): string {
  const priority = field(item, "Microsoft.VSTS.Common.Priority");
  const who = field(item, "System.AssignedTo") || "unassigned";
  const sprint = field(item, "System.IterationPath").split("\\").at(-1) ?? "";
  const ranked = priority === "" ? "" : `  P${priority}`;
  const kind = `${field(item, "System.WorkItemType")}  ${field(item, "System.State")}${ranked}`;
  const changed = day(field(item, "System.ChangedDate"));
  return `#${item.id}  ${kind}  ${field(item, "System.Title")}  (${who}, ${sprint}, changed ${changed})`;
}

/** The work items of these numbers, in the order given. Azure DevOps takes 200 at a time. */
export async function itemsOf(ids: readonly number[]): Promise<Item[]> {
  if (ids.length === 0) {
    return [];
  }
  const asked = { ids: ids.slice(0, SPRINT_ITEMS).join(","), fields: SHOWN.join(","), errorPolicy: "omit" };
  const found = await get<{ value: (Item | null)[] }>("/_apis/wit/workitems", asked);
  const byId = new Map(found.value.flatMap((item) => (item === null ? [] : [[item.id, item] as const])));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** The team whose sprint is meant: the one given, the one set, or the project's own. */
export async function teamOf(input: Input, project: string): Promise<string> {
  const said = input.team || place().team;
  if (said !== "") {
    return said;
  }
  const told = await get<{ defaultTeam?: { name?: string } }>(`/_apis/projects/${piece(project)}`);
  return told.defaultTeam?.name ?? `${project} Team`;
}

// What an artifact link points at, from the address Azure DevOps keeps for it.
function artifact(url: string, name: string): string {
  const last = decodeURIComponent(url).split("/").at(-1) ?? "";
  if (name === "Branch") {
    return `branch ${last.replace(/^GB/, "")}`;
  }
  return name === "Fixed in Commit" ? `commit ${last.slice(0, 8)}` : `${name.toLowerCase()} ${last}`;
}

/** ado_work_item: one work item whole, with its links and its latest comments. */
export async function workItem(input: Input): Promise<string> {
  const id = numberOf(input, "id", 0, 1, 1_000_000_000);
  if (id === 0) {
    throw new Error('"id" is the number of the work item: ado_work_items finds them.');
  }
  const most = numberOf(input, "comments", COMMENTS, 0, MOST_COMMENTS);
  const item = await get<Item>(`/_apis/wit/workitems/${id}`, { $expand: "relations" });
  const of = (name: string, none = ""): string => field(item, name) || none;
  const lines = [
    `#${item.id} ${of("System.WorkItemType")}: ${of("System.Title")}`,
    `State: ${of("System.State")} (${of("System.Reason")}). ` +
      `Assigned to: ${of("System.AssignedTo", "nobody")}. ` +
      `Priority: ${of("Microsoft.VSTS.Common.Priority", "none")}.`,
    `Area: ${of("System.AreaPath")}. Sprint: ${of("System.IterationPath")}. ` +
      `Tags: ${of("System.Tags", "none")}.`,
    `Created ${day(field(item, "System.CreatedDate"))} by ${field(item, "System.CreatedBy")}. ` +
      `Changed ${day(field(item, "System.ChangedDate"))} by ${field(item, "System.ChangedBy")}.`,
  ];
  const texts: [string, string][] = [
    ["Description", "System.Description"],
    ["Acceptance criteria", "Microsoft.VSTS.Common.AcceptanceCriteria"],
    ["Steps to reproduce", "Microsoft.VSTS.TCM.ReproSteps"],
  ];
  for (const [title, name] of texts) {
    const text = plain(field(item, name));
    if (text !== "") {
      lines.push("", `${title}:`, cut(text, LONG, `The ${title.toLowerCase()}`));
    }
  }
  const relations = item.relations ?? [];
  const linked = relations.flatMap((each) => {
    const number = Number(/\/workItems\/(\d+)$/i.exec(each.url ?? "")?.[1]);
    return Number.isInteger(number) ? [{ id: number, kind: LINKS[each.rel ?? ""] ?? "linked" }] : [];
  });
  const others = new Map((await itemsOf(linked.map((each) => each.id))).map((each) => [each.id, each]));
  const links = linked.map((each) => {
    const other = others.get(each.id);
    if (other === undefined) {
      return `  ${each.kind}: #${each.id}`;
    }
    const about = `${field(other, "System.WorkItemType")}: ${field(other, "System.Title")}`;
    return `  ${each.kind}: #${each.id} ${about} [${field(other, "System.State")}]`;
  });
  const artifacts = relations.filter((each) => each.rel === "ArtifactLink")
    .map((each) => `  ${artifact(each.url ?? "", each.attributes?.name ?? "link")}`);
  if (links.length + artifacts.length > 0) {
    lines.push("", "Links:", ...fitting([...links, ...artifacts], 100));
  }
  if (most > 0) {
    type Comment = { text?: string; createdBy?: { displayName?: string }; createdDate?: string };
    type Said = { totalCount?: number; comments?: Comment[] };
    const under = `/${piece(field(item, "System.TeamProject"))}/_apis/wit/workItems/${id}/comments`;
    const said = await get<Said>(under, { $top: most, order: "desc" }, "7.1-preview.4");
    const comments = (said.comments ?? []).map((comment) => {
      const words = cut(plain(comment.text), COMMENT, "This comment").replaceAll("\n", "\n    ");
      return `  ${comment.createdBy?.displayName ?? "?"} (${day(comment.createdDate)}): ${words}`;
    });
    const total = said.totalCount ?? comments.length;
    if (comments.length > 0) {
      lines.push("", `Comments (the latest ${comments.length} of ${total}, newest first):`, ...comments);
    }
  }
  return listed(lines.join("\n").split("\n"), 100_000, "ask for fewer comments to see the rest of them");
}

// The question a search asks, in the language Azure DevOps takes for it, from the tool's plain fields.
function wiqlOf(input: Input): string {
  const where = ["[System.TeamProject] = @project"];
  if (input.query) {
    where.push(`[System.Title] CONTAINS ${quoted(input.query)}`);
  }
  if (input.assigned === "me") {
    where.push("[System.AssignedTo] = @Me");
  } else if (input.assigned) {
    where.push(`[System.AssignedTo] CONTAINS ${quoted(input.assigned)}`);
  }
  if (input.state === "open") {
    where.push(`[System.State] NOT IN (${OVER.map(quoted).join(", ")})`);
  } else if (input.state) {
    where.push(`[System.State] = ${quoted(input.state)}`);
  }
  if (input.type) {
    where.push(`[System.WorkItemType] = ${quoted(input.type)}`);
  }
  if (input.sprint === "current") {
    where.push("[System.IterationPath] = @CurrentIteration");
  } else if (input.sprint) {
    where.push(`[System.IterationPath] UNDER ${quoted(input.sprint)}`);
  }
  return `SELECT [System.Id] FROM WorkItems WHERE ${where.join(" AND ")} ORDER BY [System.ChangedDate] DESC`;
}

/** ado_work_items: the work items that match plain fields, or a query written in WIQL. */
export async function workItems(input: Input): Promise<string> {
  const project = projectOf(input);
  const written = /^\s*select\s/i.test(input.query ?? "");
  const others = ["assigned", "state", "type", "sprint"].filter((name) => (input[name] ?? "") !== "");
  if (written && others.length > 0) {
    throw new Error(`A query written in WIQL says everything itself: leave ${others.join(", ")} empty.`);
  }
  const query = written ? (input.query ?? "") : wiqlOf(input);
  // The current sprint is a team's: the question is then asked in that team's name.
  const team = /@CurrentIteration/i.test(query) ? `/${piece(await teamOf(input, project))}` : "";
  type Found = { workItems?: { id: number }[]; workItemRelations?: { target?: { id: number } }[] };
  const found = await ask<Found>(`/${piece(project)}${team}/_apis/wit/wiql`, { query }, { $top: ITEMS + 1 });
  const flat = found.workItems ?? (found.workItemRelations ?? []).flatMap((each) => each.target ?? []);
  const ids = [...new Set(flat.map((each) => each.id))];
  if (ids.length === 0) {
    return "(no work items match)";
  }
  const rows = (await itemsOf(ids.slice(0, ITEMS))).map(row);
  const note = "[There are more: these are the first, narrow the search to see others.]";
  const more = ids.length > ITEMS ? `\n${note}` : "";
  return `${listed(rows, ITEMS, "narrow the search")}${more}`;
}

/** ado_sprint: the team's current sprint, with its work items by state and by person. */
export async function sprint(input: Input): Promise<string> {
  const project = projectOf(input);
  const team = await teamOf(input, project);
  const under = `/${piece(project)}/${piece(team)}/_apis/work/teamsettings/iterations`;
  const [current] = (await get<{ value: Sprint[] }>(under, { $timeframe: "current" })).value;
  if (current === undefined) {
    return `(team ${team} has no current sprint)`;
  }
  type Held = { workItemRelations?: { target?: { id: number } }[] };
  const held = await get<Held>(`${under}/${piece(current.id)}/workitems`);
  const ids = [...new Set((held.workItemRelations ?? []).flatMap((each) => each.target?.id ?? []))];
  const items = await itemsOf(ids);
  // A sprint's days are kept as midnights of no place: read as they are written, not in this machine's time.
  const date = (iso: string | undefined): string => (iso ?? "?").slice(0, 10);
  const dates = `${date(current.attributes?.startDate)} to ${date(current.attributes?.finishDate)}`;
  const lines = [`${current.name} (${dates}), team ${team}: ${ids.length} work items.`];
  const count = new Map<string, number>();
  const byPerson = new Map<string, string[]>();
  for (const item of items) {
    const state = field(item, "System.State");
    count.set(state, (count.get(state) ?? 0) + 1);
    const who = field(item, "System.AssignedTo") || "Unassigned";
    const kind = field(item, "System.WorkItemType");
    const line = `  #${item.id} ${kind} [${state}] ${field(item, "System.Title")}`;
    byPerson.set(who, [...(byPerson.get(who) ?? []), line]);
  }
  lines.push(`By state: ${[...count].map(([state, times]) => `${state} ${times}`).join(", ") || "none"}.`);
  for (const [who, theirs] of [...byPerson].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`${who}:`, ...theirs);
  }
  const left = ids.length - items.length;
  const narrow = "search the sprint by person or state";
  const note = left > 0 ? `\n[${left} more work items are not shown: ${narrow}.]` : "";
  return `${listed(lines, 100_000, narrow)}${note}`;
}
