/**
 * The two commands of an extension's program that talk to a service for the person. `run model`
 * is given a request as JSON and prints the reply: in pieces as it comes, a JSON line each (`text`
 * for what it says, `thinking` for what it thinks first, if it shows that), and then whole.
 * `run login` signs the person in: it prints what to show and what to ask, a JSON line each, and
 * reads the answers. What the program is given to sign in with stays with it.
 *
 * A program that fails says by its exit code whether asking again may help, or that the person has to
 * put something right first. How often it is asked, and after how long, is decided here, once for the
 * program of every model: none of them waits by itself.
 */
import { createInterface } from "node:readline";
import type { ModelReply, ModelRequest, Passing, Refused, Talk } from "../types.ts";
import type { Extension } from "./folder.ts";
import { pause } from "./polling.ts";
import { end, start } from "./program.ts";

/** What the home asks of a model with each request. A program keeps to what its service has. */
export type Asked = { effort?: string; maxTokens?: number };

/** The program exits with this when its service gave nothing of a reply, and may in a while. */
export const NOT_NOW = 75;
/** And with this when the reply broke off after it had begun. */
export const BROKE_OFF = 74;
/** And with this when only the person can put it right: a sign-in that ran out, a key, a missing model. */
export const YOURS = 77;
// The most seconds a service is left alone because it asked: a week, as long as a plan's limit lasts.
const LONGEST_WAIT = 7 * 24 * 60 * 60;

/** How long to rest before each new try of one reply, by the exit code of the one that failed. */
export type Rests = { [NOT_NOW]: readonly number[]; [BROKE_OFF]: readonly number[] };

// A service that would not answer has charged nothing: it is asked for half a minute, and then left
// to a later run. A reply that broke off may have been paid for: it is asked for twice more at most.
const RESTS: Rests = { [NOT_NOW]: [1_000, 3_000, 8_000, 20_000], [BROKE_OFF]: [1_000, 3_000] };

// A program that failed. `wait` is how many seconds its service asked to be left alone, and `later`
// the same, there only when the work is to wait: for the service, or for the person when it is `yours`.
// `refused` names what of the request the service would not take, when the program could tell.
class Failure extends Error implements Partial<Passing>, Partial<Refused> {
  readonly later?: number;
  readonly yours?: true;
  constructor(
    message: string, readonly code: number | null, readonly wait: number, readonly refused?: "pictures",
  ) {
    super(message);
    if (code === NOT_NOW) this.later = wait;
    if (code !== YOURS) return;
    this.later = 0;
    this.yours = true;
  }
}

/**
 * Ask an extension's program for one reply of the model it calls `model`, and again after a short
 * rest when its failure is one that may pass. Rejects with what the program said last.
 */
export async function answer(
  extension: Extension, model: string, request: ModelRequest, settings?: Asked, rests = RESTS,
): Promise<ModelReply> {
  const tried = new Map<number | null, number>();
  for (;;) {
    try {
      return await once(extension, model, request, settings);
    } catch (error) {
      if (!(error instanceof Failure)) {
        throw error;
      }
      const each = rests[error.code as keyof Rests] ?? [];
      const times = tried.get(error.code) ?? 0;
      const rest = each[times];
      const asked = error.wait * 1000;
      if (rest === undefined || asked > each.at(-1)!) {
        throw error;
      }
      tried.set(error.code, times + 1);
      request.onAgain?.(error.message);
      // Several agents that met the same trouble do not come back to the service in one stroke.
      await pause(Math.max(rest, asked) * (1 + Math.random() / 4), request.signal);
    }
  }
}

// What a line of the program can hold.
type Said = "text" | "thinking" | "wait" | "refused" | "reply";

// Run the program for one reply. Each piece of text it prints is passed on as it comes, for whoever
// watches; its last line is the reply.
function once(
  extension: Extension, model: string, request: ModelRequest, settings?: Asked,
): Promise<ModelReply> {
  return new Promise((done, failed) => {
    const child = start(extension, "model", extension.dir);
    const stop = (): void => end(extension, child.pid);
    request.signal.addEventListener("abort", stop, { once: true });
    if (request.signal.aborted) {
      stop();
    }
    let reply: ModelReply | null = null;
    let last = "";
    let wait = 0;
    let refused: "pictures" | undefined;
    createInterface({ input: child.stderr }).on("line", (line) => {
      last = line.trim() === "" ? last : line.trim();
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      const said = parsed(line) as Partial<Record<Said, unknown>> | null;
      if (typeof said?.text === "string") {
        request.onText?.(said.text);
      } else if (typeof said?.thinking === "string") {
        request.onThinking?.(said.thinking);
      } else if (typeof said?.wait === "number") {
        wait = Math.min(Math.max(said.wait, 0), LONGEST_WAIT) || 0;
      } else if (said?.refused === "pictures") {
        refused = said.refused;
      } else if (isReply(said?.reply)) {
        reply = said.reply;
      }
    });
    const settle = (code: number | null, error?: Error): void => {
      request.signal.removeEventListener("abort", stop);
      if (request.signal.aborted) {
        // Stopped, not failed: the caller is told with the reason the stop was given.
        failed(request.signal.reason instanceof Error ? request.signal.reason : new Error("stopped"));
      } else if (code === 0 && reply !== null) {
        done(reply);
      } else {
        const silent = code === 0 ? "the model's program gave no reply Iris can read"
          : `the model's program ended with exit code ${code} and said nothing`;
        const why = `${extension.name}: ${error?.message ?? (last || silent)}`;
        failed(new Failure(why, code, wait, refused));
      }
    };
    child.on("error", (error) => settle(null, error));
    child.on("close", (code) => settle(code));
    child.stdin.on("error", () => {});
    const { system, turns, tools } = request;
    child.stdin.end(JSON.stringify({ model, system, turns, tools, ...(settings && { settings }) }));
  });
}

/**
 * Sign the person in to an extension: run its program's `login`, show and ask what it says
 * through `talk`, and hand it the answers. Resolves once it exits with zero; rejects with what it
 * said last otherwise. The program keeps what it is given: nothing of it comes back here.
 */
export function signIn(extension: Extension, talk: Talk, signal: AbortSignal): Promise<void> {
  return new Promise((done, failed) => {
    const child = start(extension, "login", extension.dir);
    const stop = (): void => end(extension, child.pid);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) {
      stop();
    }
    let last = "";
    createInterface({ input: child.stderr }).on("line", (line) => {
      last = line.trim() === "" ? last : line.trim();
    });
    child.stdin.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", (line) => {
      const said = parsed(line) as { say?: unknown; open?: unknown; ask?: unknown; secret?: unknown } | null;
      if (typeof said?.say === "string") {
        talk.say(said.say);
      } else if (typeof said?.open === "string") {
        talk.open(said.open);
      } else if (typeof said?.ask === "string") {
        // The answer goes to the program and nowhere else. One it no longer waits for is dropped.
        const answered = talk.ask(said.ask, said.secret === true);
        void answered.then((typed) => child.stdin.write(`${typed}\n`)).catch(() => stop());
      }
    });
    const settle = (code: number | null, error?: Error): void => {
      signal.removeEventListener("abort", stop);
      if (code === 0) {
        done();
      } else {
        const left = signal.aborted ? "the sign-in was left before it finished" : "";
        failed(new Error(error?.message ?? (left || last || "the sign-in did not finish")));
      }
    };
    child.on("error", (error) => settle(null, error));
    child.on("close", (code) => settle(code));
  });
}

// A line a program printed, as JSON, or null when it is not.
function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

// True for a reply the loop can work with. A program is not trusted to have the shape right.
function isReply(value: unknown): value is ModelReply {
  const reply = value as Partial<ModelReply> | null | undefined;
  const usage = reply?.usage as Record<string, unknown> | undefined;
  const counts = ["input", "output", "cacheRead", "cacheWrite"];
  const counted = counts.every((name) => typeof usage?.[name] === "number");
  const said = typeof reply?.text === "string" && typeof reply.model === "string";
  const whole = said && Array.isArray(reply.calls);
  const stops = ["done", "tools", "cut", "refused"];
  return whole && counted && stops.includes(String(reply?.stop)) && typeof reply?.native === "object";
}
