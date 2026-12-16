/**
 * Keeping Iris up without being asked. An always-on agent is no use if someone has to remember
 * to start the process that wakes it. So the command line lights the hearth in the background the
 * first time it is needed, and it stays lit when the terminal closes, until `iris down`.
 *
 * Where a minder keeps the hearth, a program that what the machine lets the agents do was granted
 * to, the command line lights nothing: it asks the old keeper to leave and the minder lights the
 * next one, so that the keeper stays the minder's own.
 */
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Iris } from "../src/runtime/iris.ts";

// How long to wait for the hearth to come up, or to go down, before giving up on seeing it.
const PATIENCE_MS = 10_000;

/**
 * A mark of the code that is running: it changes when any source file does, the remote server
 * included, or the program of an extension that comes with Iris.
 */
export function stamp(): string {
  let newest = 0;
  const look = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        look(path);
      } else {
        newest = Math.max(newest, statSync(path).mtimeMs);
      }
    }
  };
  const terminal = join(import.meta.dir, "terminal");
  const root = join(import.meta.dir, "..");
  const shipped = join(root, "extensions");
  look(join(root, "src", "runtime"));
  // The keeper runs the command line, not the TUI: a change to the TUI need not restart it.
  look(join(terminal, "cli"));
  // The keeper holds the remote server, so that one is as old as the keeper.
  look(join(import.meta.dir, "remote"));
  newest = Math.max(newest, statSync(import.meta.path).mtimeMs);
  for (const folder of [shipped, join(root, "models")]) {
    if (existsSync(folder)) look(folder);
  }
  return String(Math.round(newest));
}

/**
 * Make sure something keeps the agents awake, and that it bears this `mark`: the same code, the
 * same model. Returns true when it had to light the hearth, false when it was lit already.
 */
export async function light(iris: Iris, home: string, mark?: string): Promise<boolean> {
  // Whoever uses Iris wants the agents awake: a rest that was asked for is over.
  iris.rest(false);
  const keeper = iris.keeper();
  // The CLI can restart its own keeper after a code change. An embedded keeper belongs to its host.
  if (keeper !== null && (mark === undefined || keeper.stamp === mark || !isCliKeeper(iris, keeper.pid))) {
    return false;
  }
  // It runs the code from before the last change, or another model: bring it down, light it afresh.
  // So does one that is there and stopped saying so.
  const old = keeper?.pid ?? stuck(iris);
  if (old !== null) await down(iris, old);
  if (iris.minder() !== null) {
    // The minder lights the next one by itself, with the code as it is now.
    await waitForKeeper(iris);
    return true;
  }
  const out = openSync(join(home, "up.log"), "a");
  // In a session of its own, so that closing this terminal does not take it along. It starts in
  // the data folder, so that no project's .env file is read into it.
  try {
    const hearth = spawn(process.execPath, [join(import.meta.dir, "terminal", "cli", "cli.ts"), "up"], {
      cwd: home,
      env: { ...process.env, IRIS_HOME: home },
      detached: true,
      windowsHide: true,
      stdio: ["ignore", out, out],
    });
    await new Promise<void>((ready, failed) => {
      hearth.once("error", failed);
      hearth.once("spawn", ready);
    });
    hearth.unref();
  } finally {
    closeSync(out);
  }
  await waitForKeeper(iris);
  return true;
}

/** Bring down whoever keeps the agents awake, a stuck one included. False when nobody did. */
export async function down(iris: Iris, pid = iris.keeper()?.pid ?? stuck(iris)): Promise<boolean> {
  if (pid === null) {
    return false;
  }
  const there = (): boolean => iris.keeper()?.pid === pid || iris.abandoned() === pid;
  // Asked to leave: through its place, which it watches on every system, and as Ctrl-C in its
  // terminal would where the system can. It interrupts its runs, gives their work back, and leaves.
  iris.dismiss();
  const cli = pid !== process.pid && isCliKeeper(iris, pid);
  if (cli) iris.host.interrupt(pid);
  await until(() => !there());
  if (there()) {
    if (!cli || !isCliKeeper(iris, pid)) throw new Error("The keeper has not released its place.");
    // It did not answer, so it is stuck. Whoever keeps the agents next takes up its runs.
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Gone already.
    }
    await until(() => !there());
  }
  return true;
}

async function waitForKeeper(iris: Iris): Promise<void> {
  await until(() => iris.keeper() !== null);
  if (!iris.keeper()) throw new Error("The keeper did not start. Check up.log in this Iris home.");
}

// A keeper that stopped renewing its place and is still there: stuck, or started by a Iris from
// before places were renewed. Its number may instead have passed to another program, so it counts
// only when it was started the way `light` starts one.
function stuck(iris: Iris): number | null {
  const pid = iris.abandoned();
  if (pid === null) {
    return null;
  }
  // A path with a space in it is written between quotes.
  return isCliKeeper(iris, pid) ? pid : null;
}

function isCliKeeper(iris: Iris, pid: number): boolean {
  return /cli\.ts"? up\s*$/.test(iris.host.commandOf(pid));
}

// Look again every little while until `done`, or until patience runs out.
async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + PATIENCE_MS;
  while (!done() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
