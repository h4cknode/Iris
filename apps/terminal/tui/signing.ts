/**
 * A sign-in to an extension as a screen follows it: what its program has said, the page it named,
 * what it asks now, and how it ended. The program talks through the facade; this turns what it
 * says into a state to draw, and hands it what the person types. It opens no page and draws
 * nothing itself, so that an example can run it with a stand-in for both.
 */
import type { Iris } from "../../../src/runtime/iris.ts";
import type { Installed, Talk } from "../../../src/runtime/types.ts";
import { messageOf } from "./errors.ts";
import type { Said } from "./standing.ts";

/** One line a sign-in shows: what its program said, or the page it asks the person to open. */
export type Spoken = { text: string; page: boolean };

/** How a sign-in ended: done, or why not. `left` is true when the person left it. */
export type Ended = { ok: true } | { ok: false; why: string; left: boolean };

/** What a sign-in shows at one moment. `asked` is the question open now; `ended` is null while it runs. */
export type Signing = {
  lines: Spoken[];
  asked: { prompt: string; secret: boolean } | null;
  ended: Ended | null;
};

/** A sign-in that runs: what the person typed goes to its question, and leaving ends it. */
export type SignIn = { answer(text: string): void; leave(): void };

/**
 * Start signing in to the extension `name`. `open` is asked to open each page the program names,
 * and `show` is given the state after every change. Leaving ends the program; one that has ended
 * is not affected.
 */
export function startSignIn(
  login: Iris["login"],
  name: string,
  open: (url: string) => void,
  show: (signing: Signing) => void,
): SignIn {
  const stop = new AbortController();
  let now: Signing = { lines: [], asked: null, ended: null };
  // The one question that waits for the person. What they type is handed over, never kept here.
  let waiting: ((typed: string) => void) | null = null;
  const change = (next: Partial<Signing>): void => {
    now = { ...now, ...next };
    show(now);
  };
  const said = (text: string, page: boolean): void => {
    change({ lines: [...now.lines, { text: printable(text), page }] });
  };
  const talk: Talk = {
    say: (text) => said(text, false),
    open(url) {
      said(url, isPage(url));
      if (isPage(url)) {
        open(url);
      }
    },
    ask: (prompt, secret) =>
      new Promise((given) => {
        waiting = given;
        change({ asked: { prompt: printable(prompt), secret } });
      }),
  };
  // A program may finish with its question still open, when the page answered it first: the
  // question then simply goes away.
  const end = (ended: Ended): void => {
    waiting = null;
    change({ asked: null, ended });
  };
  login(name, talk, stop.signal).then(
    () => end({ ok: true }),
    (error: unknown) => end({ ok: false, why: messageOf(error), left: stop.signal.aborted }),
  );
  return {
    answer(text) {
      const given = waiting;
      waiting = null;
      change({ asked: null });
      given?.(text);
    },
    leave: () => stop.abort(),
  };
}

/** True for an address a browser may be asked to open: a web page, and nothing on this machine. */
export function isPage(url: string): boolean {
  return /^https?:\/\/[^\s\u0000-\u001f\u007f]+$/.test(url);
}

/**
 * What a screen says once a sign-in to `extension`, as it is now, has ended: who is signed in and
 * what comes next, or why not. Why is a fault, in red, unless the person left it.
 */
export function endedOf(ended: Ended, extension: Installed | undefined): Said {
  if (!ended.ok) {
    return { text: ended.why, tone: ended.left ? "quiet" : "failed" };
  }
  const who = extension?.signed ?? null;
  if (who === null) {
    // Its program said it was done, and left no word of who: the extension still waits.
    const name = extension?.name ?? "it";
    return { text: `The sign-in ended, but ${name} still has nobody signed in.`, tone: "failed" };
  }
  // A program that names nobody is said to have signed the person in, in those words.
  const done = who === "signed in" ? "Signed in." : `Signed in as ${who}.`;
  const models = extension?.models ?? [];
  const what = models.length === 1 ? models[0]?.name : "Its models";
  const next = `${what} can now be given to an agent: /model in a conversation.`;
  return { text: models.length === 0 ? done : `${done} ${next}`, tone: "quiet" };
}

/**
 * The dim words under a page. A page wider than the screen breaks over lines, and is copied
 * whole only from the command line, where the terminal wraps it itself.
 */
export function pageNote(url: string, room: number, name: string): string {
  const fits = url.length <= room;
  const how = fits ? "open it from here" : `iris login ${name} prints it whole to copy`;
  return `If your browser did not open it, ${how}.`;
}

// What a program says, without the characters that would steer the terminal instead of being read.
function printable(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}
