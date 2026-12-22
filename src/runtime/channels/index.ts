/**
 * The channels: one adapter per kind of interface. An interface talks to its channel and to
 * nothing else; the channel talks to the inbox and the outbox, and asks for the agent to be woken.
 */
export { createOutside } from "./outside.ts";
export { failureWords, plain } from "./plain.ts";
export { createTerminal } from "./terminal.ts";
export type { Shown, Terminal, TerminalParts } from "./contract.ts";
