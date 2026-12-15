/**
 * The full-screen interface: watch the agents, talk to one, configure it. It is an interface like
 * the command line: it holds only the facade that `openIris` returns, and talks to an agent through
 * the terminal channel alone. Nothing it keeps in memory matters once it is closed.
 */
import { homedir } from "node:os";
import { render } from "ink";
import type { RenderOptions } from "ink";
import type { Iris } from "../../../src/runtime/iris.ts";
import { App } from "./app.tsx";
import { mouseInput } from "./mouse.ts";

/** Where the TUI draws and reads keys. Leave it out for the real terminal; an example gives its own. */
export type Screen = Pick<RenderOptions, "stdin" | "stdout" | "stderr" | "debug" | "patchConsole">;

/** Run the TUI until the person leaves it. `cwd` is where a new agent works unless told otherwise. */
export async function runTui(iris: Iris, options: { cwd: string }, screen: Screen = {}): Promise<void> {
  const tui = <App iris={iris} cwd={options.cwd} home={homedir()} />;
  // Ctrl-C is the TUI's to handle: it clears the line, or leaves the TUI. Only the
  // lines that changed are written again, so the spinner and the clock of the Agents screen do
  // not make the rest of it flicker.
  const stdin = mouseInput(screen.stdin ?? process.stdin);
  const app = render(tui, { exitOnCtrlC: false, incrementalRendering: true, ...screen, stdin });
  await app.waitUntilExit();
}
