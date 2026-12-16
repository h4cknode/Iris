/**
 * The TUI while it is being worked on, under `bun --hot apps/terminal/tui/dev.tsx` (irisd). A
 * change reloads the code in this same process: the Ink app already on screen is given the new
 * components and draws them in place, on the same screen, with no restart and no blank page.
 * What a component held (a draft, a scroll) starts again; the screen shown does not.
 */
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { render } from "ink";
import type { Instance } from "ink";
import { light, stamp } from "../../keeper.ts";
import { openIris } from "../../../src/runtime/iris.ts";
import type { Iris } from "../../../src/runtime/iris.ts";
import { mouseInput } from "./mouse.ts";

type Dev = { iris: Iris; home: string; app: Instance; stdin?: NodeJS.ReadableStream };
const state = globalThis as { __irisDev?: Dev; __irisTuiHot?: { reloading?: boolean } };
state.__irisTuiHot ??= {};

const home = resolve(process.env.IRIS_HOME || join(homedir(), ".iris"));
process.env.IRIS_HOME = home;
const model = process.env.IRIS_MODEL || undefined;
const dev = state.__irisDev;
const iris = dev?.iris ?? openIris({ home, fallback: model });
// A change to the runtime brings the background process up again with the new code.
await light(iris, home, `${stamp()} ${model ?? ""}`);
// Imported after globalThis is set, so app.tsx finds what the last reload left.
const { App } = await import("./app.tsx");
const tui = <App iris={iris} cwd={process.cwd()} home={homedir()} />;

// Bun loads React and Ink again with the code, so the old app cannot take the new components: it
// takes its drawing off the screen and leaves, and a new one draws in the same place at once.
if (dev) {
  state.__irisTuiHot.reloading = true;
  // One synchronized update: the terminal shows the old frame until the new one is whole.
  process.stdout.write("\x1b[?2026h");
  dev.app.clear();
  dev.app.unmount();
}
// The keys are read once: a second reader would get every key twice.
const stdin = dev?.stdin ?? mouseInput(process.stdin);
const app = render(tui, { exitOnCtrlC: false, incrementalRendering: true, stdin });
state.__irisDev = { iris, home, app, stdin };
// The new frame is drawn: the terminal may show it now.
if (dev) setTimeout(() => process.stdout.write("\x1b[?2026l"), 16);
setTimeout(() => { state.__irisTuiHot!.reloading = false; }, 500);
// Leaving the TUI ends the process; a reload that took the old app down does not.
void app.waitUntilExit().finally(() => {
  if (!state.__irisTuiHot!.reloading && state.__irisDev?.app === app) process.exit();
});
