/**
 * How the notices read to a person: who cannot work, why, what becomes of what they asked, and what is
 * theirs to do. Plain text, for a channel that knows no marks.
 */
import type { Event, Stop } from "../types.ts";

// How many agents are named before the rest are counted, and how much of a reason or a quote is said.
const NAMED = 4;
const LONGEST_WHY = 300;
const LONGEST_QUOTE = 120;

/** The agents a notice is about: their names, and whether they are all there are. */
export type Who = { names: readonly string[]; all: boolean };

/** Some agents stopped. `waits` is what is kept for them, in words. */
export function stopWords(who: Who, stop: Stop, waits: string): string {
  const everyone = who.all && who.names.length > 1;
  const subject = everyone ? "None of your agents can work now" : `${listed(who.names)} cannot work now`;
  const kept = waits === "" ? "" : ` What waits is kept: ${waits}.`;
  return `${subject}. ${sentence(whyOf(stop))} ${outlook(stop)}${kept}`;
}

/** The person wrote while the agent is stopped: that it goes on, and that their words are not lost. */
export function stillWords(name: string, stop: Stop): string {
  return `${name} still cannot work. ${sentence(whyOf(stop))} ${outlook(stop)} What you wrote is kept.`;
}

/** They work again, after `ms`. `waits` is what they take up now, in words. */
export function backWords(who: Who, ms: number, waits: string): string {
  const one = who.names.length === 1;
  const subject = who.names.length === 0 || (who.all && !one) ? "Your agents" : listed(who.names);
  const taken = waits === "" ? "" : ` What waited is taken up now: ${waits}.`;
  return `${subject} ${one ? "works" : "work"} again, after ${span(ms)}.${taken}`;
}

/** Something was given up on after its last try. `title` is what a timer is called. */
export function asideWords(name: string, event: Event, why: string, title: string): string {
  const { text = "", from, due, again, mode } = (event.payload ?? {}) as Partial<Record<string, string>>;
  const reason = `Every try failed: ${sentence(why)}`;
  const quote = clip(oneLine(text), LONGEST_QUOTE);
  const end = /[.!?…]$/.test(quote) ? "" : ".";
  if (event.type === "timer") {
    const round = again === undefined ? ""
      : ` It comes round again ${again}. While it fails like this you are told once a day.`;
    return `${name} could not do “${title}”, due at ${clock(due ?? event.at)}. ${reason}${round}`;
  }
  if (event.type === "news") {
    return `${name} could not take in what ${from ?? "a program"} brought: “${quote}”${end} ${reason} ` +
      "While that goes on you are told once a day.";
  }
  if (event.type === "agent") {
    if (mode === "check") return `${name} could not check on work it gave to another agent. ${reason}`;
    return `${name} could not take in what ${from} wrote back to it, and it is set aside: ` +
      `“${quote}”${end} ${reason}`;
  }
  return `${name} could not work on what you wrote, and it is set aside: “${quote}”${end} ${reason} ` +
    "Send it again to have it tried anew.";
}

/** What waits, counted by what it is: messages of the person, timers, and the rest. */
export function waitingWords(events: readonly Event[]): string {
  const [yours, timers] = [["message", "answer"], ["timer"]]
    .map((types) => events.filter((event) => types.includes(event.type)).length);
  const rest = events.length - yours! - timers!;
  const said = [
    yours === 0 ? "" : `${yours} ${yours === 1 ? "message" : "messages"} of yours`,
    timers === 0 ? "" : `${timers} ${timers === 1 ? "timer" : "timers"}`,
    rest === 0 ? "" : `${rest} other ${rest === 1 ? "thing" : "things"}`,
  ];
  return listed(said.filter((each) => each !== ""));
}

/**
 * Why, without what tells a person nothing: the name of the program that says it, and the number its
 * service gives the reason. The log keeps both.
 */
export function whyOf({ why, from }: Pick<Stop, "why" | "from">): string {
  const said = why.startsWith(`${from}: `) ? why.slice(from.length + 2) : why;
  return said.replace(/^\d{3}: /, "");
}

// What comes next, and whether it is the person's to bring about.
function outlook({ yours, again }: Stop): string {
  if (yours) return "This is yours to put right: work goes on by itself after that.";
  if (again !== undefined) return `Work goes on by itself at ${clock(again)}.`;
  return "It is tried again by itself until it goes through.";
}

// Names, or things, as a sentence lists them. Past a few only how many more there are.
function listed(names: readonly string[]): string {
  const shown = names.length > NAMED + 1 ? [...names.slice(0, NAMED), `${names.length - NAMED} more`] : names;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

// A moment as a person reads a clock: the time, and the day when it is not today.
function clock(iso: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return at.toDateString() === new Date().toDateString() ? time : `${time} on ${day}`;
}

function span(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return `${Math.round(hours / 24)} days`;
  if (hours === 0) return `${minutes} min`;
  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
}

// A reason as one sentence, whatever a program said of it.
function sentence(text: string): string {
  const line = clip(oneLine(text), LONGEST_WHY);
  return /[.!?…]$/.test(line) ? line : `${line}.`;
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const clip = (text: string, most: number): string => text.length > most ? `${text.slice(0, most)}…` : text;
