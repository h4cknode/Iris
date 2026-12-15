/**
 * The place of whoever keeps the agents awake: one file in Iris's home that names its holder.
 * Others read it to learn whether the agents are kept awake, and by which process.
 *
 * A process id alone proves little: after a crash the system gives the same number to some other
 * program. So the holder renews the file every few seconds, and a file left to age is nobody's
 * place. Watching its place also tells a holder that it was replaced, when the file no longer
 * names it, and that it was asked to leave, by a second file beside the first. That is how one
 * process tells another to end by itself on every system: not all of them have a signal for it.
 *
 * Two more files beside it are for a minder: a program that lights the keeper again whenever it
 * leaves, because what the machine lets the agents do was granted to that program, and holds only
 * for what it starts itself. `.minder` names it and is renewed like the place. `.rest` is there
 * while the person wants the hearth left unlit. A minder may be any program that keeps to these
 * files: the one for macOS is in macos/, in Swift.
 */
import { readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";

/** How often the holder renews its place. */
export const RENEW_EVERY_MS = 3_000;

// How often the holder looks at its place, to learn that it was replaced or asked to leave.
const WATCH_EVERY_MS = 250;

/** A place not renewed for this long is free: its holder is gone, or stuck. */
export const GONE_AFTER_MS = 15_000;

/** Who holds the place: its process, and the mark it gave when it took it. */
export type Holder = { pid: number; stamp: string };

/** Who lights the keeper again when it leaves: its process, and what it calls itself. */
export type Minder = { pid: number; name: string };

/**
 * A place being held. `lost` aborts when another process has taken it, or has asked its holder to
 * leave; `leave` gives it up.
 */
export type Held = { lost: AbortSignal; leave(): void };

/** Where the keeper of the agents says that it is there. */
export type Place = {
  /** Who holds the place now, or null when it is free. */
  holder(): Holder | null;
  /**
   * The process a place that is no longer renewed still names, when it is still there: a holder
   * that is stuck, or another program that was since given its number. The caller must tell which.
   */
  abandoned(): number | null;
  /**
   * Ask the holder to leave. It learns of it within a moment, gives its place up and ends by
   * itself. Nothing is asked of a place that is free.
   */
  dismiss(): void;
  /** Take the place for this process and keep renewing it. Throws when another process holds it. */
  take(stamp: string): Held;
  /** Who lights the keeper again when it leaves, when a program does. Null when nobody minds it. */
  minder(): Minder | null;
  /** Mind the place as this process, under `name`, and keep saying so until `leave`. */
  mind(name: string): { leave(): void };
  /** True while the person wants the hearth left unlit: a minder then lights nothing. */
  resting(): boolean;
  /** Say that the hearth is to be left unlit, or that it may be lit again. */
  rest(on: boolean): void;
};

/** The place kept in `file`. */
export function placeAt(file: string): Place {
  // Where a holder is asked to leave: the file names the process that is asked.
  const asking = `${file}.leave`;
  // Where a minder says that it is there, and where it is told to leave the hearth unlit.
  const minding = `${file}.minder`;
  const unlit = `${file}.rest`;
  // The live process a file names, what it says after it, and whether it was renewed lately.
  const named = (path = file): (Holder & { fresh: boolean }) | null => {
    try {
      const fresh = Date.now() - statSync(path).mtimeMs <= GONE_AFTER_MS;
      // As it was written, to the last space: a mark is compared whole with the one a caller holds.
      const [first = "", ...mark] = readFileSync(path, "utf8").split(" ");
      const pid = Number(first);
      // Signal 0 asks only whether the process is there.
      const there = Number.isInteger(pid) && pid > 0 && process.kill(pid, 0);
      return there ? { pid, stamp: mark.join(" "), fresh } : null;
    } catch {
      // No file, or no such process.
      return null;
    }
  };
  const holder = (): Holder | null => {
    const found = named();
    return found?.fresh === true ? { pid: found.pid, stamp: found.stamp } : null;
  };
  const says = (path: string, text: string): boolean => {
    try {
      return readFileSync(path, "utf8") === text;
    } catch {
      return false;
    }
  };

  return {
    holder,
    abandoned(): number | null {
      const found = named();
      return found !== null && !found.fresh && found.pid !== process.pid ? found.pid : null;
    },
    dismiss(): void {
      const there = holder();
      if (there !== null) {
        writeFileSync(asking, String(there.pid));
      }
    },
    take(stamp: string): Held {
      const other = holder();
      if (other !== null) {
        throw new Error(`Iris is already up, in process ${other.pid}. Bring it down with: iris down`);
      }
      // A file left by a process that died holds nobody's place. Then "wx": if another process
      // got here first, this one must not believe the place is its own.
      const mine = `${process.pid} ${stamp}`;
      rmSync(file, { force: true });
      // What an earlier holder was asked is not asked of this one.
      rmSync(asking, { force: true });
      writeFileSync(file, mine, { flag: "wx" });
      const held = (): boolean => says(file, mine);
      const lost = new AbortController();
      let renewed = Date.now();
      const watching = setInterval(() => {
        try {
          if (says(asking, String(process.pid)) || !held()) {
            // Asked to leave, or another process took the place over and one keeper is enough.
            lost.abort();
          } else if (Date.now() - renewed >= RENEW_EVERY_MS) {
            utimesSync(file, new Date(), new Date());
            renewed = Date.now();
          }
        } catch {
          // A renewal that failed is made again in a moment.
        }
      }, WATCH_EVERY_MS);
      // Watching alone must not keep a process alive that has nothing else to do.
      watching.unref();
      return {
        lost: lost.signal,
        leave(): void {
          clearInterval(watching);
          if (held()) {
            rmSync(file, { force: true });
          }
          if (says(asking, String(process.pid))) {
            rmSync(asking, { force: true });
          }
        },
      };
    },
    minder(): Minder | null {
      const found = named(minding);
      return found?.fresh === true ? { pid: found.pid, name: found.stamp.trim() } : null;
    },
    mind(name: string): { leave(): void } {
      const mine = `${process.pid} ${name}`;
      writeFileSync(minding, mine);
      const renewing = setInterval(() => {
        try {
          utimesSync(minding, new Date(), new Date());
        } catch {
          // A renewal that failed is made again in a moment.
        }
      }, RENEW_EVERY_MS);
      renewing.unref();
      return {
        leave(): void {
          clearInterval(renewing);
          if (says(minding, mine)) {
            rmSync(minding, { force: true });
          }
        },
      };
    },
    resting(): boolean {
      return statSync(unlit, { throwIfNoEntry: false }) !== undefined;
    },
    rest(on: boolean): void {
      if (on) {
        writeFileSync(unlit, "");
      } else {
        rmSync(unlit, { force: true });
      }
    },
  };
}
