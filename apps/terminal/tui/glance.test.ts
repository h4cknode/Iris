import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent, Event, SessionMark } from "../../../src/runtime/types.ts";
import { glanceOf } from "./glance.ts";

const root = mkdtempSync(join(tmpdir(), "iris-glance-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, "repo", ".git"), { recursive: true });
writeFileSync(join(root, "repo", ".git", "HEAD"), "ref: refs/heads/main\n");

test("a glance reads the branch, how full, whether Iris is up and the title, and holds still", () => {
  const steps: Record<string, Event> = {
    model: { seq: 4, payload: { usage: { input: 30_000, output: 0, cacheRead: 0, cacheWrite: 0 } } } as Event,
  };
  let up = true;
  let marks: SessionMark[] = [];
  const iris = {
    sessionMarks: () => marks,
    awake: () => up,
    // The model takes less than the agent asks for: the smaller of the two is where it is summed up.
    contextOf: () => ({ least: 20_000, most: 60_000 }),
    events: (where: { type?: string }) => [steps[where.type ?? ""]].filter((step) => step !== undefined),
  };
  const agent = { id: "a", context: 100_000, workspace: join(root, "repo") } as Agent;
  const first = glanceOf(null, iris, agent, "s1", join(root, "elsewhere"));
  expect(first).toEqual({ branch: "main", full: 0.5, up: true, named: null });
  expect(glanceOf(first, iris, agent, "s1", root)).toBe(first);
  marks = [{ id: "s1", title: "Invoices", pinnedAt: null }];
  up = false;
  steps.summary = { seq: 9 } as Event;
  const renamed = glanceOf(first, iris, agent, "s1", root);
  expect(renamed).toEqual({ branch: "main", full: null, up: false, named: "Invoices" });
});
