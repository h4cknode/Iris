/**
 * Turning the observer on and off, for every interface. It is a program of its own, started in
 * the background like the keeper, and it stays on when the terminal closes. It says where it is
 * in `observer.pid`, so that whoever started it, another interface can find it and end it.
 */
import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Iris } from "../src/runtime/iris.ts";

// How long to wait for the observer to answer, or to leave, before giving up on seeing it.
const PATIENCE_MS = 10_000;

/** A running observer: its process and the address of its page. */
export type Watching = { pid: number; url: string };

/** The observer of this home, when one is on. A place left by one that is gone counts for nothing. */
export function watching(iris: Iris): Watching | null {
  let place: string;
  try {
    place = readFileSync(join(iris.home, "observer.pid"), "utf8");
  } catch {
    return null;
  }
  const [pid, port] = place.trim().split(/\s+/).map(Number);
  if (!pid || !port) return null;
  // The number may have passed to another program since.
  if (!/observer\.ts/.test(iris.host.commandOf(pid))) return null;
  return { pid, url: `http://127.0.0.1:${port}/` };
}

/** Turn the observer on unless it is. `started` says whether this call had to. */
export async function watch(iris: Iris, days?: number): Promise<Watching & { started: boolean }> {
  const { home } = iris;
  const on = watching(iris);
  if (on) return { ...on, started: false };
  const out = openSync(join(home, "up.log"), "a");
  let gone = false;
  try {
    // It reads the log and nothing else: no credential of Iris or of a provider is handed to it.
    const kept = Object.entries(process.env).filter(([name]) => !/KEY|TOKEN|SECRET/i.test(name));
    const env = Object.fromEntries(kept);
    const program = join(import.meta.dir, "observer", "observer.ts");
    const args = [program, ...(days ? ["--days", String(days)] : [])];
    const observer = spawn(process.execPath, args, {
      cwd: home,
      env: { ...env, IRIS_HOME: home },
      detached: true,
      windowsHide: true,
      stdio: ["ignore", out, out],
    });
    observer.once("error", () => { gone = true; });
    observer.once("exit", () => { gone = true; });
    observer.unref();
  } finally {
    closeSync(out);
  }
  await until(() => gone || watching(iris) !== null);
  const now = watching(iris);
  if (!now) throw new Error("The observer did not start. Check up.log in this Iris home.");
  return { ...now, started: true };
}

/** Turn the observer off, whoever started it. False when none was on. */
export async function unwatch(iris: Iris): Promise<boolean> {
  const on = watching(iris);
  if (!on) return false;
  const there = (): boolean => watching(iris)?.pid === on.pid;
  iris.host.interrupt(on.pid);
  await until(there, 2_000);
  if (there()) {
    // It holds nothing that can be lost: it only reads.
    try {
      process.kill(on.pid);
    } catch {
      // Gone already.
    }
    await until(there);
  }
  if (there()) throw new Error("The observer did not leave.");
  return true;
}

// Look again every little while until what `check` says changes, or patience runs out.
async function until(check: () => boolean, patience = PATIENCE_MS): Promise<void> {
  const deadline = Date.now() + patience;
  const first = check();
  while (check() === first && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
