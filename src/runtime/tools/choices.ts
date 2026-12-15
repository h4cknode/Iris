import type { Agent, Tool, ToolAssignmentChanges, ToolChoice } from "../types.ts";

/** Selected when the person accepts the new-agent defaults. */
export const DEFAULT_TOOL_ASSIGNMENTS = ["shell", "memory"] as const;

/** Reject additions outside the current catalog, using its display order in the error. */
export function validateToolIds(ids: readonly string[], available: readonly string[]): void {
  const unknown = ids.find(id => !available.includes(id));
  if (unknown !== undefined) throw new Error(`Unknown tool "${unknown}". Available: ${available.join(", ")}`);
}

/** Merge edits with the latest selection, retaining saved tools that are temporarily unavailable. */
export function editedAssignments(
  current: Agent["toolAssignments"], available: readonly string[], { add, remove }: ToolAssignmentChanges,
): string[] {
  const selected = new Set(current ?? available);
  validateToolIds(add.filter(id => !selected.has(id)), available);
  for (const id of remove) selected.delete(id);
  for (const id of add) selected.add(id);
  return [...selected];
}

/** Match the same selection when displaying, advertising or running a tool. */
export function isAssigned(ids: Agent["toolAssignments"], tool: Pick<Tool, "name" | "assignment">): boolean {
  return ids === null || ids.includes(tool.assignment ?? tool.name);
}

/** The terminal describes the native tools briefly and lists each available extension tool by origin. */
export function toolChoices(shell: string, extensions: (Tool & { assignment: string })[]): ToolChoice[] {
  const core = [
    ["shell", "Shell", `Run terminal commands (${shell})`, "Commands"],
    ["memory", "Memory", "Recall, remember, revise, forget and shelve memories", "Memory"],
    ["read", "Read", "Read a file", "Files"],
    ["list", "List", "List files and directories", "Files"],
    ["search", "Search", "Search file contents", "Files"],
    ["write", "Write", "Create or overwrite a file", "Files"],
    ["edit", "Edit", "Change part of a file", "Files"],
    ["track", "Track task", "Keep a task for a later run", "Tasks and timers"],
    ["pick_up", "Pick up task", "Read a tracked task", "Tasks and timers"],
    ["finish_task", "Finish task", "Close a tracked task", "Tasks and timers"],
    ["set_timer", "Set timer", "Schedule a wake-up", "Tasks and timers"],
    ["timers", "Manage timers", "Inspect or cancel timers", "Tasks and timers"],
    ["send", "Send message", "Send a message to the person", "Messages"],
    ["ask", "Ask question", "Ask the person and wait for a reply", "Messages"],
    ["list_sessions", "List sessions", "List this agent’s conversations", "Memory"],
    ["list_agents", "List agents", "Find other agents", "Other agents"],
    ["message_agent", "Message agent", "Coordinate work with another agent", "Other agents"],
    ["personal", "Personal tools", "Make, run and remove this agent’s own tools", "Its own tools"],
  ] as const;
  return [
    ...core.map(([id, label, about, group]) => ({ id, label, about, group })),
    ...extensions.map(tool => ({
      id: tool.assignment, label: tool.assignment.slice("extension/".length), about: tool.description,
      group: tool.assignment.split("/")[1] ?? "",
    })),
  ];
}
