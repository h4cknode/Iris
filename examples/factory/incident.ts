import { compose, options, select, type Block, type Catalog } from "./view.ts";

const triage: Catalog = { failedRequests: "topology", initialTraffic: "matrix", ticket: "decision" };
const change: Catalog = { routeChange: "diff" };
const release: Catalog = { regression: "checks", release: "comparison", replayTraffic: "matrix" };
export const stages = ["opened", "patch", "closed"] as const;
export type Stage = typeof stages[number];
const available = {
  opened: triage,
  patch: { ...triage, ...change },
  closed: { ...triage, ...change, ...release },
};
const defaults: Record<Stage, Block[]> = {
  opened: [["topology", "failedRequests"], ["decision", "ticket"], ["matrix", "initialTraffic"]],
  patch: [["diff", "routeChange"], ["decision", "ticket"], ["topology", "failedRequests"]],
  closed: [["comparison", "release"], ["checks", "regression"], ["diff", "routeChange"]],
};

export function layout(stage: Stage, input: unknown) {
  return select(available[stage], input, defaults[stage]);
}

export const design = `${compose}
Allowed at ALERT: ${options(triage)}.
At TICKET OPEN also allow ${options(change)}.
At RELEASE CHECK additionally allow ${options(release)}.`;
