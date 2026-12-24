/**
 * What the remote server keeps in Iris's home, in `remote/`: whether it is to be on, where it
 * answers, and which devices were let in. Plain files, each small, so that the command line and the
 * server, two programs, need nothing else to understand one another.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Kept } from "./bell.ts";

/** The port asked for first. When something else holds it, a free one is taken. */
export const PORT = 4181;
// How long `iris remote allow` leaves the door open.
const OPEN_MS = 120_000;

/** A device that was let in. Of its key only the mark is kept: the file opens nothing. */
export type Device = { name: string; mark: string; address: string; at: string };
export type RemotePlace = ReturnType<typeof remotePlace>;

/** The device's files in the home `home`. */
export function remotePlace(home: string) {
  const folder = join(home, "remote");
  const file = (name: string): string => join(folder, name);

  function read(name: string): string | null {
    try {
      return readFileSync(file(name), "utf8");
    } catch (error) {
      // One that cannot be read now is not one that is not there: a device would be shut out for it.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return null;
    }
  }
  // Whole or not at all: the other program may be reading.
  function write(name: string, text: string): void {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const fresh = file(`${name}.${process.pid}`);
    writeFileSync(fresh, text, { mode: 0o600 });
    renameSync(fresh, file(name));
  }
  function devices(): Device[] {
    const text = read("devices.json");
    return text === null ? [] : JSON.parse(text) as Device[];
  }
  const keep = (all: Device[]): void => write("devices.json", JSON.stringify(all, null, 2) + "\n");

  return {
    isOn: (): boolean => existsSync(file("on")),
    turn(on: boolean): void {
      if (on) write("on", "");
      else rmSync(file("on"), { force: true });
    },

    /** Where the server answers, or last answered. */
    port: (): number => Number(read("port")) || PORT,
    answersAt: (port: number): void => write("port", String(port)),

    /** What tells this home from another on the same network. It is no secret. */
    id(): string {
      const kept = read("id");
      if (kept !== null) return kept;
      const id = randomUUID();
      write("id", id);
      return id;
    },

    devices,
    /** Let a device in from now on. Returns its key, which is kept nowhere here. */
    admit(name: string, address: string): string {
      const key = randomBytes(32).toString("base64url");
      keep([...devices(), { name, mark: markOf(key), address, at: new Date().toISOString() }]);
      return key;
    },
    known: (mark: string): boolean => devices().some((device) => device.mark === mark),
    /** Shut out the devices of this name. Returns how many there were. */
    forget(name: string): number {
      const all = devices();
      const left = all.filter((device) => device.name.toLowerCase() !== name.toLowerCase());
      if (left.length < all.length) keep(left);
      return all.length - left.length;
    },

    /** Shut out the one device that keeps this key. */
    drop: (mark: string): void => keep(devices().filter((device) => device.mark !== mark)),

    /** How each device is rung while its app is closed, by its mark. Only the server writes them. */
    bells: (): Record<string, Kept> => JSON.parse(read("bells.json") ?? "{}") as Record<string, Kept>,
    keepBells: (all: Record<string, Kept>): void => write("bells.json", JSON.stringify(all, null, 2) + "\n"),

    /** For a machine with no screen to ask on: the next device that asks soon is let in. */
    allowNext: (): void => write("allow", String(Date.now() + OPEN_MS)),
    /** True once after `allowNext`, while its time lasts. */
    takeAllowed(): boolean {
      const until = Number(read("allow") ?? 0);
      if (until === 0) return false;
      rmSync(file("allow"), { force: true });
      return Date.now() < until;
    },
  };
}

/** What is kept of a key, to know it again. */
export function markOf(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}
