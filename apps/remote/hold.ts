/**
 * The keeper's side of the remote server: while the person wants it on, its program is kept
 * running beside the keeper, and it leaves with the keeper.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Iris } from "../../src/runtime/iris.ts";
import { remotePlace } from "./place.ts";

const LOOK_MS = 500;
// How long one that fell is left before it is started again, longer each time, up to a minute.
const REST_MS = 2_000;
const MOST_REST_MS = 60_000;
const PATIENCE_MS = 3_000;

/** Keep the remote server as its person wants it until `signal` aborts. It never rejects. */
export async function holdRemote(
  iris: Iris, signal: AbortSignal, tell: (line: string) => void,
): Promise<void> {
  const place = remotePlace(iris.home);
  let running: ChildProcess | undefined;
  let rest = REST_MS;
  let next = 0;

  function start(): void {
    const began = Date.now();
    // It reads the network, so no credential of Iris or of a provider is handed to it.
    const kept = Object.entries(process.env).filter(([name]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(name));
    const program = spawn(process.execPath, [join(import.meta.dir, "remote.ts")], {
      cwd: iris.home,
      env: { ...Object.fromEntries(kept), IRIS_HOME: iris.home },
      stdio: ["pipe", "inherit", "inherit"],
      windowsHide: true,
    });
    running = program;
    let over = false;
    const ended = (why: string): void => {
      if (over) return;
      over = true;
      running = undefined;
      if (signal.aborted || !place.isOn()) return;
      rest = Date.now() - began > MOST_REST_MS ? REST_MS : Math.min(rest * 2, MOST_REST_MS);
      next = Date.now() + rest;
      tell(`remote: its server ended (${why}) and is started again in ${Math.round(rest / 1000)}s`);
    };
    program.once("error", (error) => ended(error.message));
    program.once("exit", (code, by) => ended(by ?? `code ${code}`));
    program.stdin?.on("error", () => {});
  }

  while (!signal.aborted) {
    const on = place.isOn();
    if (on && !running && Date.now() >= next) start();
    if (!on) running?.stdin?.end();
    await sleep(LOOK_MS, undefined, { signal }).catch(() => {});
  }
  // Read afresh: it may have ended by itself meanwhile.
  const last = running as ChildProcess | undefined;
  if (!last) return;
  const gone = new Promise<void>((done) => last.once("exit", () => done()));
  last.stdin?.end();
  await Promise.race([gone, sleep(PATIENCE_MS)]);
  if (last.exitCode === null) last.kill();
}
