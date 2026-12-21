/**
 * The two commands of an extension's program that talk to a service for the person. `run model`
 * is given a request as JSON and prints the reply: in pieces as it comes, a JSON line each (`text`
 * for what it says, `thinking` for what it thinks first, if it shows that), and then whole.
 * `run login` signs the person in: it prints what to show and what to ask, a JSON line each, and
 * reads the answers. What the program is given to sign in with stays with it.
 */
import { createInterface } from "node:readline";
import type { ModelReply, ModelRequest, Talk } from "../types.ts";
import type { Extension } from "./folder.ts";
import { end, start } from "./program.ts";

/** What the home asks of a model with each request. A program keeps to what its service has. */
export type Asked = { effort?: string; maxTokens?: number };

/**
 * Ask an extension's program for one reply of the model it calls `model`. Each piece of text it
 * prints is passed on as it comes, for whoever watches; its last line is the reply. Rejects with
 * what the program said last when it fails, or when its reply cannot be read.
 */
export function answer(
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
    createInterface({ input: child.stderr }).on("line", (line) => {
      last = line.trim() === "" ? last : line.trim();
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      const said = parsed(line) as { text?: unknown; thinking?: unknown; reply?: unknown } | null;
      if (typeof said?.text === "string") {
        request.onText?.(said.text);
      } else if (typeof said?.thinking === "string") {
        request.onThinking?.(said.thinking);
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
        const silent = code === 0 ? "its program gave no reply Iris can read" : `exit code ${code}`;
        failed(new Error(`${extension.name}: ${error?.message ?? (last || silent)}`));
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
