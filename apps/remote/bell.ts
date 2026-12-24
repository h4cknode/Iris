/**
 * Which devices are rung while the app is closed, and how far that went: an agent asks, or wrote, or cannot
 * work (`due.ts`). Where the app is open its person sees that. Only who is rung is decided here. An
 * extension does it, with what its service asks for, so that this server goes on with no credential; and
 * the words of an agent go with it only where the person said so.
 */
import type { Iris } from "../../src/runtime/iris.ts";
import type { Bell, Ring } from "../../src/runtime/types.ts";
import { reader } from "./due.ts";
import type { Log, Told } from "./due.ts";
import type { RemotePlace } from "./place.ts";
import type { Ask, BellState } from "./protocol.ts";
import { oneLine, ringOf, TEST } from "./ring.ts";

// An app that is open says something every eight seconds. What was sent to it is on its screen after this.
const SILENT_MS = 12_000;
const SHOWN_MS = 500;
// How long a device that could not be rung is left, more at each failure in a row.
const AGAIN_MS = [15_000, 60_000, 5 * 60_000, 15 * 60_000];

/** How a device is rung, and how far that went. `place.ts` keeps one for each. */
export type Kept = Bell & Told & {
  service: string;
  /** The words of an agent go with it. */
  words: boolean;
  /** The agents whose messages do not ring: what they ask still does. */
  quiet: string[];
  /** The number on the app: what it was last rung with, or what the open app put there itself. */
  count: number;
};
// Something to show, or only the number on the app.
type Handed = Ring | Pick<Ring, "count">;
/** The devices heard since the server started, by their mark: when each last was, and if it was put away. */
export type Present = ReadonlyMap<string, { heard: number; away: boolean }>;
/**
 * A device said something, at this moment. Put away, an app goes on for a few seconds, and what it is
 * sent then is on no screen: what it asks for by itself does not bring it back.
 */
export function note(present: Map<string, { heard: number; away: boolean }>, mark: string,
  said: Ask["type"], heard: number): void {
  const alone = said === "ping" || said === "config";
  const away = said === "away" || (alone && present.get(mark)?.away === true);
  if (!alone || !away) present.set(mark, { heard, away });
}
export type Bells = {
  /** What a device says of how it is to be rung. Resolves to how that stands now. */
  set(mark: string, given: unknown): Promise<BellState>;
  /** Ring whoever has to be. Called again and again: it does nothing while a call is at work. */
  look(present: Present): Promise<void>;
};
type Parts = {
  iris: Log & Pick<Iris, "extensions" | "ring">;
  place: Pick<RemotePlace, "bells" | "keepBells" | "devices">;
  say(line: string): void;
  /** The clock, for a check to turn. */
  now?: () => number;
};
// Where the log stood at a look, and how many of those are remembered: a device that spoke after one had
// been shown all there was then.
type Stood = Told & { at: number };
const STOOD = 12;

/** Build the bells of the devices that `place` knows. */
export function createBells({ iris, place, say, now = Date.now }: Parts): Bells {
  const bells = new Map(Object.entries(kept()));
  const rests = new Map<string, { until: number; times: number; why: string }>();
  const began = now();
  const stood: Stood[] = [];
  let shownAt = 0;
  let wasOpen = false;
  let busy = false;
  const save = (): void => place.keepBells(Object.fromEntries(bells));
  // An app says where it is rung at every connection: a file that was spoiled keeps nobody out.
  function kept(): Record<string, Kept> {
    try {
      return place.bells();
    } catch (error) {
      say(`how the devices are rung could not be read, and is asked of them again: ${reasonOf(error)}`);
      return {};
    }
  }
  const { stand, due, count } = reader(iris, now);

  // A log put back from a copy is behind what was rung for: what comes from here on is new all the same.
  const { told: newest } = stand();
  for (const bell of bells.values()) bell.told = Math.min(bell.told, newest);

  // Hand one thing to a device. False when it did not go: it is left for a while, or rung no more.
  async function hand(mark: string, name: string, bell: Kept, what: Handed): Promise<boolean> {
    let there: boolean;
    try {
      there = await iris.ring(bell.service, bell, what);
    } catch (error) {
      const { times = 0, why: was } = rests.get(mark) ?? {};
      const why = reasonOf(error);
      if (why !== was) say(`${name} could not be rung: ${why}`);
      const until = now() + AGAIN_MS[Math.min(times, AGAIN_MS.length - 1)]!;
      rests.set(mark, { until, times: times + 1, why });
      return false;
    }
    if (there) {
      rests.delete(mark);
      bell.count = what.count;
      return true;
    }
    say(`the app is no more on ${name}, which is rung no more`);
    bells.delete(mark);
    save();
    return false;
  }

  async function ring(mark: string, name: string, bell: Kept): Promise<void> {
    const { words, upTo } = due(bell);
    for (const word of words) {
      const { agent, event, kind } = word;
      if (!await hand(mark, name, bell, ringOf(word, bell.words, count()))) return;
      if (kind === "question" || kind === "request") bell.asked.push(event.id);
      else bell.told = Math.max(bell.told, event.seq);
      save();
      say(`${name} was rung for ${agent.name}: ${kind}`);
    }
    // Answered at the computer, or put right there: what is on the app would go on asking for it.
    const left = bell.count > 0 ? count() : 0;
    if (left < bell.count) {
      if (!await hand(mark, name, bell, { count: left })) return;
      save();
    }
    if (upTo === bell.told) return;
    bell.told = upTo;
    save();
  }

  function stateOf(mark: string): BellState {
    const bell = bells.get(mark);
    if (!bell) return { on: false, words: false, quiet: [] };
    const { service, words, quiet } = bell;
    const able = iris.extensions().filter((each) => each.rings === service);
    const ready = able.some((each) => each.problem === null);
    // Read on the phone, by someone who is not at the computer: it says where to go.
    const needs = able.map(({ name, problem }) =>
      `Not ready on the computer. Open Iris there, then Extensions, ${name}: ${problem}.`).join(" ");
    const none = "Nothing on this computer can ring an app that is closed";
    const why = ready ? rests.get(mark)?.why : needs || none;
    return { on: true, words, quiet, ...(why && { why }) };
  }

  // An app that was let in again has another key, and goes on being at the same address: it is rung once,
  // as it says now, and no more when it says so.
  function only(mark: string, { service, address }: Pick<Kept, "service" | "address">): void {
    for (const [other, bell] of bells) {
      if (other !== mark && bell.service === service && bell.address === address) bells.delete(other);
    }
  }

  return {
    async set(mark, given) {
      const { service, address, app, words, quiet, test } = given as Record<string, unknown>;
      const before = bells.get(mark);
      if (address === "") {
        if (bells.delete(mark)) save();
        return stateOf(mark);
      }
      if (address !== undefined) {
        if (![address, service, app].every((each) => typeof each === "string")) {
          throw new Error("A bell needs its service, its address and its app.");
        }
        const fresh = { words: false, quiet: [], ...stand(), count: 0 };
        const to = { service, address, app } as Pick<Kept, "service" | "address" | "app">;
        if (before?.address !== address) rests.delete(mark);
        only(mark, to);
        bells.set(mark, { ...(before ?? fresh), ...to });
      }
      const bell = bells.get(mark);
      if (bell) {
        if (typeof words === "boolean") bell.words = words;
        if (Array.isArray(quiet)) bell.quiet = quiet.filter((each) => typeof each === "string");
        save();
      }
      if (test !== true || !bell) return stateOf(mark);
      try {
        const there = await iris.ring(bell.service, bell, { ...TEST, count: count() });
        if (!there) throw new Error("Its service does not find the app on this device");
        rests.delete(mark);
      } catch (error) {
        rests.set(mark, { until: now(), times: 0, why: reasonOf(error) });
      }
      return stateOf(mark);
    },

    async look(present) {
      if (busy || bells.size === 0) return;
      busy = true;
      try {
        const known = place.devices();
        const gone = [...bells.keys()].filter((mark) => !known.some((device) => device.mark === mark));
        for (const mark of gone) bells.delete(mark);
        if (gone.length > 0) save();
        // What was on the screen of one device of the person was read, whichever it was.
        const devices = [...present.values()];
        const heard = Math.max(0, ...devices.map((device) => device.heard));
        const shown = stood.findLast((each) => each.at + SHOWN_MS <= heard);
        if (shown && shown.at > shownAt) {
          shownAt = shown.at;
          let moved = false;
          for (const bell of bells.values()) {
            moved ||= bell.told < shown.told || bell.asked.join() !== shown.asked.join();
            bell.told = Math.max(bell.told, shown.told);
            bell.asked = [...shown.asked];
          }
          if (moved) save();
        }
        stood.push({ at: now(), ...stand() });
        if (stood.length > STOOD) stood.shift();
        const inFront = [...present].filter(([, { away, heard }]) => !away && now() - heard < SILENT_MS);
        const open = inFront.length > 0;
        if (open) {
          const number = count();
          for (const bell of inFront.map(([mark]) => bells.get(mark))) if (bell) bell.count = number;
        }
        if (wasOpen && !open) save();
        wasOpen = open;
        // Just started: an app that is open may be on its way back.
        if (open || now() - began < SILENT_MS) return;
        for (const { mark, name } of known) {
          const bell = bells.get(mark);
          if (bell && (rests.get(mark)?.until ?? 0) <= now()) await ring(mark, name, bell);
        }
      } finally {
        busy = false;
      }
    },
  };
}

// What went wrong, without how the program that said it ended.
const reasonOf = (error: unknown): string =>
  oneLine((error instanceof Error ? error.message : String(error)).replace(/\n\[[^\]\n]*\]\s*$/, ""));
