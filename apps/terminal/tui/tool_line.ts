/**
 * How a tool call reads to a person: the tool and the argument that matters, on one line, such as
 * `read notes.txt` or `search "deploy" in docs`. A tool not known here shows a short form of its
 * input. Pure: the chat screen and the Agents screen both use it.
 */

/** One line on a tool call, from its name and its input. The screen cuts it at its edge. */
export function toolLine(name: string, input: unknown): string {
  // A command or a passage may run over several lines: on one line every run of space is one.
  return said(name, isRecord(input) ? input : {}, input).replace(/\s+/g, " ").trim();
}

function said(name: string, given: Record<string, unknown>, input: unknown): string {
  const text = (key: string): string => {
    const value = given[key];
    return typeof value === "string" || typeof value === "number" ? String(value) : "";
  };
  // The memory tools say which of the agent's files: what it knows of the person, or its notes.
  const where = text("about") === "person" ? "about you" : "in its notes";
  switch (name) {
    case "read":
      return `read ${text("path")}${text("offset") === "" ? "" : ` from line ${text("offset")}`}`;
    case "list":
      return `list ${text("path") === "" || text("path") === "." ? "the workspace" : text("path")}`;
    case "search":
      return `search "${text("pattern")}"${text("path") === "" ? "" : ` in ${text("path")}`}`;
    case "write":
    case "edit":
      return `${name} ${text("path")}`;
    case "shell":
      return `shell ${text("command")}`;
    case "remember":
      return `remember ${where}: ${text("text")}`;
    case "revise":
    case "forget":
      return `${name} ${where}: ${text("old")}`;
    case "recall":
      return text("words") === "" ? "reread an earlier conversation" : `recall "${text("words")}"`;
    case "follow_up":
    case "set_timer":
      return `timer ${text("when")}: ${text("about")}`;
    case "timers":
      return text("cancel") === "" ? "its timers" : `cancel timer ${text("cancel")}`;
    case "track":
      return `track ${text("name")}: ${text("state")}`;
    case "pick_up":
      return `pick up ${text("name")}`;
    case "finish_task":
      return `finish ${text("name")}`;
    case "send":
    case "ask":
      return `${name}: ${text("text")}`;
    default:
      return `${name} ${brief(input)}`;
  }
}

// An input as a person would jot it down: the values, with their names when there are several.
// Only the start of it can be seen, so only the start is written out.
function brief(input: unknown): string {
  const valueOf = (value: unknown): string =>
    (typeof value === "string" ? value : (JSON.stringify(value) ?? "")).slice(0, 200);
  if (!isRecord(input)) {
    return input === undefined ? "" : valueOf(input);
  }
  const entries = Object.entries(input);
  if (entries.length === 1) {
    return valueOf(entries[0]?.[1]);
  }
  return entries.map(([key, value]) => `${key} ${valueOf(value)}`).join(", ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
