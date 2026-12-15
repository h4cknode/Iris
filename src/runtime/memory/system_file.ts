/**
 * An agent's `system.md`: its system text as a file its person may rewrite. An agent with no such
 * file is told the text Iris comes with, and follows it when that text changes. One whose person
 * wrote the file is told only that, and Iris never writes over it.
 */
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { optionalText, replaceText } from "./instructions.ts";

// Said to the person, never to the model: it is taken off before the text is used.
const HEAD = [
  "<!--",
  "What this agent is told before any conversation.",
  "Change it and only your text is used, in the next run. Iris then leaves this file alone.",
  "Unchanged, it follows the text Iris comes with. Empty, it goes back to that text.",
  "{{name}} is the agent's name, {{identity}} its identity.md, {{authority}} what its profile",
  "lets it do. Keep or drop them. A section named \"## Conversation\" is left out for an agent whose",
  "identity has a \"## Working style\" of its own.",
  "Permissions are not in this text: they hold whatever it says. The rules of judgment are.",
  "-->",
  "",
  "",
].join("\n");

// The text without the note to the person. An editor on Windows ends lines its own way: the
// text is read the same on every system.
const bare = (text: string): string =>
  text.replace(/\r\n?/g, "\n").replace(/^\s*<!--[\s\S]*?-->\s*/, "").trim();

/** Where an agent's system text is kept, in the folder that is the agent's own. */
export const systemFile = (folder: string): string => join(folder, "system.md");

/** What the person opens to write on: their file, or the text Iris comes with under a note to them. */
export function systemShown(folder: string, standard: string): string {
  const file = systemFile(folder);
  return existsSync(file) ? optionalText(file) : HEAD + standard + "\n";
}

/** Keep the person's text. One that says nothing, or only what Iris comes with, leaves no file. */
export function saveSystem(folder: string, standard: string, text: string): void {
  const own = bare(text);
  if (own === "" || own === standard.trim()) {
    rmSync(systemFile(folder), { force: true });
    return;
  }
  mkdirSync(folder, { recursive: true });
  replaceText(systemFile(folder), text);
}

/** The person's system text for this agent, or nothing when they wrote none. */
export function systemText(folder: string): string | undefined {
  return bare(optionalText(systemFile(folder))) || undefined;
}
