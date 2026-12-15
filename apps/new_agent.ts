/**
 * A new agent as an interface asks for it: its fields, and the checks a draft passes before it
 * becomes an agent. They are the checks the command line makes, so an agent made on any screen is
 * one `iris new` could make.
 */
import { statSync } from "node:fs";
import { resolve } from "node:path";
import type { Profile } from "../src/runtime/types.ts";

/** The fields of the form, in the order they are filled in. */
export const FIELDS = ["name", "mission", "workspace", "profile"] as const;

/** One field of the form. */
export type Field = (typeof FIELDS)[number];

/** What the form holds. The workspace is as typed: relative to a folder the caller names, or with ~. */
export type Draft = { name: string; mission: string; workspace: string; profile: Profile };

/** What `createAgent` is given. */
export type NewAgent = { name: string; mission: string; workspace: string; profile: Profile };

/** A draft that passed, or which field is wrong and why. */
export type Checked = { ok: true; agent: NewAgent } | { ok: false; field: Field; error: string };

/** Check a draft. `cwd` is where a relative workspace starts; `home` is what ~ stands for. */
export function checked(draft: Draft, cwd: string, home: string): Checked {
  const name = draft.name.trim();
  // The same rule as the command line: a name is typed there.
  if (!/^[\w-]+$/.test(name)) {
    return { ok: false, field: "name", error: "a name is letters, digits, - and _ only" };
  }
  const mission = draft.mission.trim();
  if (mission === "") {
    return { ok: false, field: "mission", error: "a mission says what the agent is for" };
  }
  const typed = draft.workspace.trim() === "" ? "." : draft.workspace.trim();
  // ~ alone, or before the mark the system puts between the parts of a path: / or, on Windows, \.
  const expanded = /^~($|[\\/])/.test(typed) ? home + typed.slice(1) : typed;
  const workspace = resolve(cwd, expanded);
  if (statSync(workspace, { throwIfNoEntry: false })?.isDirectory() !== true) {
    return { ok: false, field: "workspace", error: `not a directory: ${workspace}` };
  }
  return { ok: true, agent: { name, mission, workspace, profile: draft.profile } };
}
