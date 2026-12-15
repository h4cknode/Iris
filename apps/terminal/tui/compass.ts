import { COMMANDS } from "./commands.ts";
import type { Asked } from "./commands.ts";
import type { Choice } from "./keys.ts";

/** An action already available in the current screen. */
export type CompassAction = {
  label: string;
  key?: string;
  detail: string;
  terms?: string;
  run(): void;
};

/** Open a searchable view of the screen's actions. Selecting one calls the original handler. */
export function compass(actions: readonly CompassAction[], rows: number): Choice {
  return {
    title: "Compass",
    searchable: true,
    empty: "No matching actions.",
    size: Math.max(1, Math.min(8, rows)),
    options: actions.map(({ label, key, detail, terms }) => ({
      label,
      detail: key ? `${key} · ${detail}` : detail,
      terms,
    })),
    pick: index => actions[index]?.run(),
  };
}

const CHAT_TERMS: Record<string, string> = {
  resume: "sessions recent history sessioni riprendi",
  profile: "permissions access profilo permessi",
  settings: "preferences rules impostazioni preferenze regole",
  tools: "tools calls strumenti",
  model: "modello provider",
};

/** Slash commands that can run directly from the menu, plus the calls shortcut. */
export function chatActions(run: (command: Asked) => void, openCalls: () => void): CompassAction[] {
  const commands = COMMANDS.filter(command => !command.takes.startsWith("<")).map(({ name, about }) => ({
    label: "/" + name,
    detail: about,
    terms: CHAT_TERMS[name],
    run: () => run({ name, rest: "" }),
  }));
  return [...commands, {
    label: "Tool calls",
    key: "ctrl-o",
    detail: "inspect this conversation's tool calls and approvals",
    terms: "chiamate strumenti approvazioni",
    run: openCalls,
  }];
}
