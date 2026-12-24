/**
 * Keys that open something, kept out of what a tool hands back. What a model reads goes to its service and
 * stays in the log for good, and as text a key is of no use to it: a command can use one where it is.
 *
 * Only shapes that are a key and nothing else are known here. A password has none, and neither has many a
 * key: this makes the log hold fewer secrets, and is no promise that it holds none.
 */

import { withoutPrivateKeys } from "./private_keys.ts";

/** How every mark left in place of a key begins. Written back somewhere, it would take the key's place. */
export const HIDDEN = "‹hidden by Iris: ";
const markOf = (what: string): string => `${HIDDEN}${what}. Use it where it is, without printing it›`;

const KEYS: readonly (readonly [what: string, shape: RegExp])[] = [
  ["an Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ["an OpenRouter key", /\bsk-or-v1-[0-9a-f]{40,}/g],
  ["an OpenAI key", /\bsk-(?:proj-|svcacct-|admin-)[A-Za-z0-9_-]{40,}|\bsk-[A-Za-z0-9]{48}\b/g],
  ["a GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}|\bgithub_pat_[A-Za-z0-9_]{60,}/g],
  ["a GitLab token", /\bglpat-[A-Za-z0-9_-]{20,}/g],
  ["a Slack token", /\bxox[abeoprs]-[A-Za-z0-9-]{20,}/g],
  ["a Google key", /\bAIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g],
  ["a Stripe key", /\b[rs]k_live_[A-Za-z0-9]{20,}/g],
  ["an npm token", /\bnpm_[A-Za-z0-9]{36}\b/g],
  ["a Telegram bot token", /\b\d{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g],
];

/** The same text, with a mark that says what it was in place of each key. */
export function hidden(text: string): string {
  const left = withoutPrivateKeys(text, markOf("a private key"));
  return KEYS.reduce((each, [what, shape]) => each.replace(shape, markOf(what)), left);
}

/** Why a call that would write such a mark somewhere is not made. */
export const WRITES_MARK =
  "This would write a mark that Iris left in place of a key, and the key would be lost. Change that file " +
  "with edit, around the key, or use the key where it is, from a command that does not print it.";
