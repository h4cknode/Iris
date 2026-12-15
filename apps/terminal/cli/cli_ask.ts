/**
 * What the command line asks a person on the terminal: a value, shown as it is typed or not, and
 * the sign-in to an extension, which is its program asking through Iris. From a pipe, a value is
 * whatever is piped in. cli_admin.ts asks for a setting with the same two prompts.
 */
import { createInterface } from "node:readline";
import type { Talk } from "../../../src/runtime/types.ts";
import type { Iris } from "../../../src/runtime/iris.ts";

/**
 * Sign in to an extension that asks for it. Its program says what to print and what page to open,
 * and asks for what it needs: a secret is asked for without being shown. Ctrl-C leaves.
 */
export async function login(iris: Iris, name?: string): Promise<number> {
  const asks = iris.extensions().filter((each) => each.login !== null);
  const named = asks.find((each) => each.name === name);
  if (named === undefined) {
    const names = asks.map((each) => each.name).join(", ");
    const there = names === "" ? "None asks for a sign-in" : `These ask for one: ${names}`;
    throw new Error(`iris login <extension>. ${there}`);
  }
  console.log(`Signing in to ${named.name}: ${named.login}. Ctrl-C leaves.`);
  const stop = new AbortController();
  process.on("SIGINT", () => {
    process.stdout.write("\n");
    stop.abort();
  });
  // A program may finish while it still asks, when the page answered first: the line is ended.
  let asking = false;
  const talk: Talk = {
    say: (text) => console.log(printable(text)),
    open(url) {
      // On a line of its own: the terminal wraps it itself, so it is followed and copied whole.
      console.log(`\n${printable(url)}\n\nIf your browser did not open it, open it from here.`);
      iris.host.open(url);
    },
    async ask(prompt, secret) {
      asking = true;
      const typed = await (secret ? hidden : shown)(`${printable(prompt)}: `);
      asking = false;
      return typed.replace(/[\r\n]+$/, "");
    },
  };
  await iris.login(named.name, talk, stop.signal);
  process.stdout.write(asking ? "\n" : "");
  const after = iris.extensions().find((each) => each.name === named.name);
  if (after?.signed == null) {
    throw new Error(`the sign-in ended, but ${named.name} still has nobody signed in`);
  }
  console.log(`Signed in to ${named.name}${after.signed === "signed in" ? "" : ` as ${after.signed}`}.`);
  const [first] = after.models;
  if (first !== undefined) {
    console.log(`Give an agent one of its models: iris model <name> ${first.name}`);
  }
  return 0;
}

/** Ask for a value on a line of its own. Ctrl-C gives nothing. */
export function shown(prompt: string): Promise<string> {
  if (process.stdin.isTTY !== true) {
    return new Response(Bun.stdin.stream()).text();
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((given) => {
    rl.question(prompt, (answer) => {
      rl.close();
      given(answer);
    });
    // Left alone, the line reader would wait on after Ctrl-C with its input paused.
    rl.on("SIGINT", () => {
      rl.close();
      process.stdout.write("\n");
      given("");
    });
  });
}

/** Read a value without showing it. Ctrl-C and Ctrl-D give nothing. */
export function hidden(prompt: string): Promise<string> {
  if (process.stdin.isTTY !== true) {
    return new Response(Bun.stdin.stream()).text();
  }
  process.stdout.write(prompt);
  return new Promise((given) => {
    let value = "";
    const end = (result: string): void => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.off("data", read);
      process.stdout.write("\n");
      given(result);
    };
    const read = (chunk: Buffer): void => {
      for (const key of chunk.toString("utf8")) {
        if (key === "\r" || key === "\n") {
          return end(value);
        }
        if (key === "\u0003" || key === "\u0004") {
          return end("");
        }
        value = key === "\u007f" ? value.slice(0, -1) : value + key;
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", read);
  });
}

// What a program says, without the characters that would steer the terminal instead of being read.
function printable(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}
