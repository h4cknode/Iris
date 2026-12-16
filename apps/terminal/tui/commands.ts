/**
 * The slash commands of the chat screen: their names, what each one does, and how a typed line is
 * read as one. Pure: what a command does to the agent is in actions.ts.
 */
import type { Profile } from "../../../src/runtime/types.ts";

/** A slash command: its name, what it takes after the name, and one line on what it does. */
export type Command = { name: string; takes: string; about: string };

/** Every command, in the order the menu and /help list them. */
export const COMMANDS: readonly Command[] = [
  { name: "new", takes: "", about: "start a new conversation with this agent" },
  { name: "draft", takes: "<connector> <assignment>", about: "prepare a draft and confirm submission" },
  { name: "resume", takes: "", about: "reopen an earlier conversation" },
  { name: "rename", takes: "[title]", about: "name this conversation; with nothing, take its name away" },
  { name: "clear", takes: "", about: "delete this conversation and start a new one" },
  { name: "memory", takes: "", about: "what the agent remembers, and where it is kept" },
  { name: "instruct", takes: "<text>", about: "add a rule for this agent" },
  { name: "instructions", takes: "", about: "the rules of this agent as a table: add, edit, delete" },
  { name: "tools", takes: "", about: "inspect tool access, calls and personal tools" },
  { name: "profile", takes: "[name]", about: "show or change how much the agent may do" },
  { name: "model", takes: "[name]", about: "show or change the model the agent works with" },
  { name: "context", takes: "[tokens]", about: "how long a conversation grows before it is summed up" },
  { name: "settings", takes: "", about: "browse and edit agent and workspace settings" },
  { name: "timer", takes: "[<when>, <what>]", about: "wake the agent later, once or again and again" },
  { name: "timers", takes: "[<id> | cancel <id>]", about: "browse, edit or cancel timers" },
  { name: "log", takes: "", about: "this conversation, event by event" },
  { name: "agents", takes: "", about: "back to the agents" },
  { name: "help", takes: "", about: "the commands and the keys" },
  { name: "quit", takes: "", about: "leave" },
];

/** What each profile lets an agent do, in a few words. */
export const PROFILE_ABOUT: Record<Profile, string> = {
  ask: "read the workspace; confirm writes and commands",
  build: "read and write the workspace; confirm commands",
  "full-access": "use files and run commands with your system permissions",
};

/** A number of tokens as a person types it: 80000, 80,000 or 80k. Null when it is none of them. */
export function tokensOf(typed: string): number | null {
  const plain = typed.trim().replace(/[,._ ]/g, "").replace(/k$/i, "000");
  return /^\d+$/.test(plain) ? Number(plain) : null;
}

/** A line read as a command: the name typed after the slash, and the rest of the line. */
export type Asked = { name: string; rest: string };

/** The command a line asks for, or null when the line is for the agent. */
export function askedOf(line: string): Asked | null {
  const match = /^\/(\S*)\s*([\s\S]*)$/.exec(line.trim());
  if (match === null) {
    return null;
  }
  return { name: match[1] ?? "", rest: (match[2] ?? "").trim() };
}

/** The commands the menu offers while a name is being typed, or null when the menu is closed. */
export function menuOf(text: string): Command[] | null {
  if (!text.startsWith("/") || /\s/.test(text)) {
    return null;
  }
  const typed = text.slice(1);
  return COMMANDS.filter((command) => command.name.startsWith(typed));
}

/** How a command is written, with what it takes: "/instruct <text>". */
export function usageOf(command: Command): string {
  return command.takes === "" ? `/${command.name}` : `/${command.name} ${command.takes}`;
}

/** The text /help shows: the commands, then the keys. */
export function helpText(): string {
  const width = Math.max(...COMMANDS.map((command) => usageOf(command).length)) + 2;
  const commands = COMMANDS.map((command) => `  ${usageOf(command).padEnd(width)}${command.about}`);
  // Each fits on one line of a screen 80 wide, after the column of the commands.
  const keys = [
    ["enter", "send the line; an empty one tries again"],
    ["esc", "stop the run; or clear the line; or go back"],
    ["ctrl-c", "clear the line; or leave"],
    ["ctrl-p", "Compass: find actions for this screen"],
    ["tab", "fill the empty composer with its suggestion; Enter sends it"],
    ["shift-tab", "switch immediately to the next profile"],
    ["up, down", "the lines sent before"],
    ["/", "the commands: ↑↓ choose, tab completes, enter runs"],
  ];
  const keyLines = keys.map(([name = "", what = ""]) => `  ${name.padEnd(width)}${what}`);
  return ["Commands", ...commands, "", "Keys", ...keyLines].join("\n");
}
