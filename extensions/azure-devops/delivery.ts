/**
 * The tools that read what is built and where it goes: the pipelines a project has, what a run
 * left behind, and the classic releases with the stage each one reached.
 */
import { get, piece, projectOf } from "./http.ts";
import type { Query } from "./http.ts";
import { ended, runOf, short } from "./pipelines.ts";
import { day, listed } from "./text.ts";
import type { Input } from "./text.ts";

/** How many pipelines one list holds, how many artifacts of a run, and how many releases. */
export const PIPELINES = 200;
export const ARTIFACTS = 100;
export const RELEASES = 20;

type Last = { id?: number; result?: string; status?: string; sourceBranch?: string; finishTime?: string };
type Pipeline = { id: number; name?: string; path?: string; queueStatus?: string; latestBuild?: Last };
type Artifact = {
  name?: string;
  resource?: { type?: string; properties?: { artifactsize?: string } };
};
type Release = {
  id: number;
  name?: string;
  status?: string;
  createdOn?: string;
  createdBy?: { displayName?: string };
  releaseDefinition?: { name?: string };
  environments?: { name?: string; status?: string }[];
};

/** ado_pipelines: the pipelines of a project, each with how its last run went. */
export async function pipelines(input: Input): Promise<string> {
  const project = projectOf(input);
  const asked: Query = { name: input.name, includeLatestBuilds: true, $top: PIPELINES + 1 };
  const under = `/${piece(project)}/_apis/build/definitions`;
  const found = (await get<{ value: Pipeline[] }>(under, asked)).value;
  if (found.length === 0) {
    const hint = "a * stands for any part of a name";
    return input.name ? `(no pipeline is named "${input.name}": ${hint})` : "(no pipelines)";
  }
  // A pipeline is kept in a folder, written with backslashes: the top one is a lone backslash.
  const where = (each: Pipeline): string => {
    return `${(each.path ?? "\\").replace(/\\$/, "")}\\${each.name ?? "?"}`;
  };
  const rows = [...found].sort((a, b) => where(a).localeCompare(where(b))).map((each) => {
    const last = each.latestBuild;
    const on = last?.sourceBranch === undefined ? "" : ` on ${short(last.sourceBranch)}`;
    const when = day(last?.finishTime);
    const ran = last?.id === undefined
      ? "never ran"
      : `last run ${last.id}: ${ended(last)}${on}${when === "" ? "" : `, ${when}`}`;
    const status = each.queueStatus ?? "enabled";
    const off = status === "enabled" ? "" : `, ${status}`;
    return `pipeline ${each.id}  ${where(each)}  (${ran}${off})`;
  });
  return listed(rows, PIPELINES, 'give part of a name in "name"');
}

// A size in bytes as a person reads it.
function sized(bytes: string | undefined): string {
  const size = Number(bytes);
  if (bytes === undefined || !Number.isFinite(size)) {
    return "";
  }
  const units = ["bytes", "KB", "MB", "GB"];
  const unit = Math.min(units.length - 1, size <= 0 ? 0 : Math.floor(Math.log(size) / Math.log(1024)));
  return `${unit === 0 ? size : (size / 1024 ** unit).toFixed(1)} ${units[unit] ?? "bytes"}`;
}

/** ado_run_artifacts: what a run published: the name, the kind and the size of each artifact. */
export async function artifacts(input: Input): Promise<string> {
  const found = (await get<{ value: Artifact[] }>(`${runOf(input)}/artifacts`)).value;
  if (found.length === 0) {
    return "(this run published no artifacts)";
  }
  const rows = found.map((each) => {
    const size = sized(each.resource?.properties?.artifactsize);
    return `${each.name ?? "?"}  (${each.resource?.type ?? "?"}${size === "" ? "" : `, ${size}`})`;
  });
  return `${listed(rows, ARTIFACTS, "the rest are past the end")}\n[Their files are not read here.]`;
}

/** ado_releases: the latest classic releases of a project, with the stage each one reached. */
export async function releases(input: Input): Promise<string> {
  const project = projectOf(input);
  const under = `/${piece(project)}/_apis/release`;
  let definitionId: string | undefined;
  if (/^\d+$/.test(input.pipeline ?? "")) {
    definitionId = input.pipeline;
  } else if (input.pipeline) {
    // A release pipeline is asked for by its number: its name is looked up first.
    const asked = { searchText: input.pipeline, isExactNameMatch: true };
    type Named = { value: { id: number }[] };
    const [named] = (await get<Named>(`${under}/definitions`, asked, undefined, "vsrm")).value;
    if (named === undefined) {
      throw new Error(`There is no release pipeline named "${input.pipeline}" in ${project}.`);
    }
    definitionId = String(named.id);
  }
  const asked: Query = { definitionId, $top: RELEASES, $expand: "environments", queryOrder: "descending" };
  const found = (await get<{ value: Release[] }>(`${under}/releases`, asked, undefined, "vsrm")).value;
  if (found.length === 0) {
    return "(no releases: pipelines written in YAML are shown by ado_runs instead)";
  }
  const rows = found.map((each) => {
    const stages = (each.environments ?? []).map((stage) => `${stage.name ?? "?"} ${stage.status ?? "?"}`);
    const reached = stages.length === 0 ? each.status ?? "?" : stages.join(", ");
    const who = `${each.createdBy?.displayName ?? "?"}, ${day(each.createdOn)}`;
    const of = each.releaseDefinition?.name ?? "?";
    return `release ${each.id}  ${each.name ?? "?"}  ${of}  ${reached}  (${who})`;
  });
  const narrow = "narrow by pipeline";
  const note = rows.length === RELEASES ? `\n[The latest ${RELEASES} are shown: ${narrow} for others.]` : "";
  return `${listed(rows, RELEASES, narrow)}${note}`;
}
