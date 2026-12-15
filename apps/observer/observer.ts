/**
 * The observer: a page on this machine that shows what the agents did and are doing.
 *
 *   bun apps/observer/observer.ts [--port 4180] [--days 7]
 *
 * It reads the log of the home in `IRIS_HOME` (or `~/.iris`) and never writes to it. The one file
 * it writes is its place, `observer.pid`: its process and its port, so that an interface can find
 * it and end it.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { observe } from "./server.ts";

/** The most days of the log one observer keeps in memory. */
const MOST_DAYS = 60;

function numberAfter(flag: string, otherwise: number, most: number): number {
  const at = process.argv.indexOf(flag);
  if (at === -1) return otherwise;
  const value = Number(process.argv[at + 1]);
  if (!Number.isInteger(value) || value < 1 || value > most) {
    console.error(`observer: ${flag} takes a whole number from 1 to ${most}`);
    process.exit(2);
  }
  return value;
}

const home = resolve(process.env.IRIS_HOME || join(homedir(), ".iris"));
if (!existsSync(join(home, "iris.db"))) {
  console.error(`observer: there is no log in ${home}. Start Iris once, or set IRIS_HOME.`);
  process.exit(1);
}
const port = numberAfter("--port", 4180, 65_535);
const days = numberAfter("--days", 7, MOST_DAYS);
try {
  const observer = observe({ home, port, days });
  console.log(`Observing ${home} (the last ${days} days, read-only).`);
  console.log(`Open ${observer.url}  ·  Ctrl+C ends it.`);
  const place = join(home, "observer.pid");
  writeFileSync(place, `${process.pid} ${new URL(observer.url).port}\n`, { mode: 0o600 });
  const leave = (): void => {
    observer.stop();
    try {
      // Another observer may have taken the place since.
      if (readFileSync(place, "utf8").startsWith(process.pid + " ")) rmSync(place);
    } catch {
      // Gone already.
    }
    process.exit(0);
  };
  process.on("SIGINT", leave);
  process.on("SIGTERM", leave);
} catch (error) {
  const why = error instanceof Error ? error.message : String(error);
  console.error(`observer: it could not start: ${why}`);
  process.exit(1);
}
