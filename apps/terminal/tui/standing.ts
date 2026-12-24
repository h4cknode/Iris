/**
 * How an extension stands, in words for a person: whether it is used, what it still needs, what
 * it has to say, and what each of its settings shows. Pure: the screens only draw it.
 */
import type { Installed, Setting } from "../../../src/runtime/types.ts";
import type { Line } from "./keys.ts";
import type { Mood } from "./palette.ts";

/** How an extension is at a glance: a mood for its mark, and a few words. */
export type Standing = { mood: Mood; text: string };

/** One line of what an extension has to say, and how it is to be read. */
export type Said = { text: string; tone: "plain" | "quiet" | "failed" };

/** Why a setting cannot be right as it is, when it cannot. `agents` are the names there are. */
export function wrongOf(setting: Setting, agents: readonly string[]): string | null {
  const lost = setting.kind === "agent" && setting.value !== null && !agents.includes(setting.value);
  return lost ? "no agent has this name" : null;
}

/** What a setting shows for its value. A secret shows only that it is set. */
export function shownOf(setting: Setting): string {
  const unset = setting.optional === true ? "not set, and may stay so" : "not set";
  return setting.set ? (setting.value ?? "set") : unset;
}

// The settings an extension cannot do without. One that may be left out is not waited for.
function neededOf(extension: Installed): Setting[] {
  return extension.settings.filter((setting) => setting.optional !== true);
}

/** A line as a secret is typed: a dot for each character, with the cursor where it is. */
export function masked(line: Line): Line {
  return { text: "•".repeat(line.text.length), cursor: line.cursor };
}

/** What an extension brings, in words: "a channel, the tool shout, 2 models". */
export function bringsOf(extension: Installed): string {
  const count = extension.models.length;
  // One that listens only to say what happens brings news, and is no way to reach the person.
  const parts: string[] = [];
  if (extension.channel) parts.push("a channel");
  else if (extension.news) parts.push("news");
  if (extension.rings) parts.push("notifications");
  for (const tool of extension.tools) parts.push(`the tool ${tool}`);
  if (count > 0) parts.push(count === 1 ? "a model" : `${count} models`);
  return parts.join(", ");
}

/**
 * How `extension` stands. `agents` are the names there are, and `up` is whether Iris is up: a
 * channel listens only then.
 */
export function standingOf(extension: Installed, agents: readonly string[], up: boolean): Standing {
  const needed = neededOf(extension);
  const missing = needed.filter((setting) => !setting.set).map((setting) => setting.name);
  if (missing.length > 0) {
    // Untouched, it is simply not in use. Half given, it is the person's turn to finish.
    if (missing.length === needed.length) {
      return { mood: "new", text: "not set up" };
    }
    return { mood: "asks", text: `needs ${missing.join(", ")}` };
  }
  if (extension.login !== null && extension.signed === null) {
    // Not a fault: it waits for the person, like a setting still to give.
    return { mood: "asks", text: "needs you to sign in" };
  }
  if (extension.problem !== null) {
    return { mood: "failed", text: extension.problem };
  }
  const lost = extension.settings.find((setting) => wrongOf(setting, agents) !== null);
  if (lost !== undefined) {
    return { mood: "failed", text: `${lost.name} is ${lost.value}: ${wrongOf(lost, agents)}` };
  }
  const listens = extension.channel || extension.news;
  if (listens && !up) {
    return { mood: "waiting", text: "Iris is down: it listens when Iris is up" };
  }
  const [first] = (extension.note ?? "").split("\n");
  return { mood: "working", text: first || (listens ? "listening" : "ready") };
}

/** What the screen of one extension says under its settings, line by line. */
export function saysOf(extension: Installed, agents: readonly string[], up: boolean): Said[] {
  const standing = standingOf(extension, agents, up);
  if (standing.mood === "new" || standing.mood === "asks") {
    const given = neededOf(extension).every((setting) => setting.set);
    const until = given ? "you sign in" : "it has all its settings";
    return [{ text: `It is not used until ${until}.`, tone: "quiet" }];
  }
  // What its program wrote while Iris was up says nothing true once Iris is down.
  const lines = standing.mood === "waiting" ? [] : (extension.note ?? "").split("\n");
  const note = lines.filter((line) => line !== "").map((text): Said => ({ text, tone: "plain" }));
  if (standing.mood === "failed") {
    return [{ text: standing.text, tone: "failed" }, ...note];
  }
  const tone = standing.mood === "waiting" ? "plain" : "quiet";
  const said: Said[] = note.length > 0 ? note : [{ text: standing.text, tone }];
  // A model that needed only its settings is there now: the person is told where it is given.
  const offers = standing.mood === "working" && (extension.catalog || extension.models.length > 0) && extension.login === null;
  const next = "Give its model to an agent: /model, in a conversation with it.";
  return offers ? [...said, { text: next, tone: "quiet" }] : said;
}

/**
 * Which row of an extension's screen to go to once the one at `at` is done: the next setting still
 * to give, then its sign-in while nobody is signed in, or the same one. The sign-in row comes after
 * the settings; `at` of -1 asks where the screen opens.
 */
export function nextOf(extension: Installed, at: number): number {
  const rest = extension.settings.findIndex((setting, index) => index !== at && !setting.set);
  if (rest >= 0) {
    return rest;
  }
  const signing = extension.login !== null && extension.signed === null;
  return signing ? extension.settings.length : Math.max(0, at);
}
