/** Command grammar. Validate the invocation before opening a home or waking a keeper. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const options = {
  help: { type: "boolean", short: "h" }, yes: { type: "boolean", short: "y" },
  workspace: { type: "string", short: "w" }, profile: { type: "string", short: "p" },
  tools: { type: "string" }, continue: { type: "boolean", short: "c" },
  cancel: { type: "string" }, status: { type: "string" }, since: { type: "string" }, from: { type: "string" },
  file: { type: "string" }, provider: { type: "string" }, free: { type: "boolean" }, search: { type: "string" },
  all: { type: "boolean" }, edit: { type: "string" }, when: { type: "string" }, text: { type: "string" },
  title: { type: "string" },
  session: { type: "string" }, request: { type: "string" }, source: { type: "string" }, until: { type: "string" },
  replaces: { type: "string" }, ids: { type: "boolean" }, delete: { type: "string" },
  reset: { type: "boolean" }, "request-id": { type: "string" },
  home: { type: "string" }, "startup-model": { type: "string" }, effort: { type: "string" },
  "max-tokens": { type: "string" }, window: { type: "string" }, days: { type: "string" },
} as const;

type Option = keyof typeof options;
type Command = { min: number; max: number; flags?: readonly Option[] };
const homeOption: readonly Option[] = ["home"];

export const commands: Readonly<Record<string, Command>> = {
  up: { min: 0, max: 0 }, down: { min: 0, max: 0 }, status: { min: 0, max: 0 },
  observer: { min: 0, max: 1, flags: ["days"] }, remote: { min: 0, max: 2 },
  new: { min: 2, max: 2, flags: ["workspace", "profile", "tools"] }, agents: { min: 0, max: 0 },
  chat: { min: 1, max: 1, flags: ["continue", "session"] },
  send: { min: 2, max: 2, flags: ["continue", "session", "request-id"] }, notify: { min: 2, max: 2, flags: ["from"] },
  timer: { min: 3, max: 3, flags: ["title", "session", "request", "source", "until", "replaces"] },
  timers: { min: 1, max: 1, flags: ["session", "cancel", "status", "edit", "when", "text", "title"] },
  sessions: { min: 1, max: 1, flags: ["delete", "yes"] }, log: { min: 1, max: 1, flags: ["since", "session", "ids"] },
  profile: { min: 1, max: 2 }, context: { min: 1, max: 2 }, folder: { min: 1, max: 2 },
  model: { min: 1, max: 2, flags: ["provider", "free", "search", "all"] }, memory: { min: 1, max: 1 },
  instruct: { min: 2, max: 2 }, identity: { min: 1, max: 1, flags: ["file"] },
  rules: { min: 1, max: 1, flags: ["file"] }, system: { min: 1, max: 1, flags: ["file"] }, workspace: { min: 1, max: 1, flags: ["file"] },
  tools: { min: 1, max: 3, flags: ["tools"] }, delete: { min: 1, max: 1, flags: ["yes"] },
  extensions: { min: 0, max: 0 }, models: { min: 0, max: 0 }, set: { min: 2, max: 3 }, unset: { min: 2, max: 2 },
  login: { min: 1, max: 1 }, logout: { min: 1, max: 1 },
  settings: { min: 1, max: 1 }, runtime: { min: 0, max: 0, flags: ["startup-model", "effort", "max-tokens", "window", "reset"] },
  macos: { min: 1, max: 2 }, help: { min: 0, max: 1 },
};

function parsed(args: string[]) {
  return parseArgs({ args, options, strict: true, allowPositionals: true, tokens: true });
}
export type Flags = ReturnType<typeof parsed>["values"];

export function invocation(args: string[]): { command?: string; operands: string[]; flags: Flags } {
  const { tokens, positionals, values: flags } = parsed(args);
  const [command, ...operands] = positionals;
  const spec = command && Object.hasOwn(commands, command) ? commands[command] : undefined;
  if (command !== undefined && !spec) throw new Error('Unknown command "' + command + '". Try iris --help.');
  const allowed = new Set<string>(["help", ...(command === "macos" || command === "help" ? [] : homeOption), ...(spec?.flags ?? [])]);
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (!allowed.has(token.name)) throw new Error("--" + token.name + " does not apply to " + (command ?? "iris") + ".");
    if (seen.has(token.name)) throw new Error("--" + token.name + " was supplied twice.");
    seen.add(token.name);
    if (token.value?.trim() === "") throw new Error("--" + token.name + " needs a value.");
  }
  if (spec && !flags.help && (operands.length < spec.min || operands.length > spec.max)) {
    throw new Error("Wrong number of arguments. Try iris " + command + " --help.");
  }
  if (flags.continue && flags.session) throw new Error("Choose --continue or --session.");
  if (flags["request-id"] && flags.continue) throw new Error("A keyed request needs a stable session. Use --session or omit --continue.");
  if (command === "model" && operands.length > 1 && (flags.provider || flags.free || flags.search || flags.all)) {
    throw new Error("Use model filters when listing models.");
  }
  if (command === "tools" && flags.tools && operands.length !== 1) throw new Error("Choose a tools action or --tools.");
  if (command === "timers") {
    if ([flags.cancel, flags.status, flags.edit, flags.session].filter(Boolean).length > 1) {
      throw new Error("Choose one timer operation.");
    }
    if (Boolean(flags.edit) !== Boolean(flags.when || flags.text || flags.title)) {
      throw new Error("--edit needs --when, --text or --title.");
    }
  }
  if (command === "timer" && (flags.until || flags.source || flags.request || flags.replaces) &&
      !(flags.session && flags.until && flags.source && flags.request)) {
    throw new Error("A monitor needs --session, --request, --until and --source.");
  }
  if (command === "sessions" && flags.yes && !flags.delete) throw new Error("--yes requires --delete.");
  if (command === "log" && flags.ids && flags.since) throw new Error("Choose --ids or --since.");
  return { command, operands, flags };
}

/** The Markdown reference is also the source for built-in help. */
export function help(topic?: string): string {
  const manual = readFileSync(new URL("../../../docs/cli.md", import.meta.url), "utf8");
  const sections = manual.split(/^## /m).slice(1);
  if (!topic) {
    const lines = sections.filter(part => Object.hasOwn(commands, part.split("\n")[0]!))
      .map(part => "  " + part.split("\n").find(line => line.startsWith("`iris "))!.split("`")[1]);
    return ["iris: an always-on agent", "", "  iris    open the terminal interface", ...lines, "",
      "Use iris COMMAND --help for all forms and examples. See docs/cli.md for the full reference.",
      "Data: --home DIR or IRIS_HOME. Startup model fallback: IRIS_MODEL."].join("\n");
  }
  if (!Object.hasOwn(commands, topic)) throw new Error("Unknown help topic: " + topic);
  const section = sections.find(part => part.startsWith(topic + "\n"));
  if (!section) throw new Error("Missing CLI reference for " + topic);
  return section.slice(topic.length).trim().replace(/^```(?:sh)?\s*$/gm, "").replaceAll("`", "").trimEnd();
}
