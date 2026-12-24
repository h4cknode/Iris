#!/usr/bin/env bun
/**
 * The command line: the first interface, and the entry point. It reads the environment, picks the
 * model, and turns arguments into questions for Iris and typed lines into a conversation on the
 * terminal channel. It knows nothing about runs, queues or blocks. The small commands that ask what
 * exists or change it are in cli_admin.ts, what is shown of an agent's log is in cli_log.ts, and
 * what is asked of a person on the terminal, a value or a sign-in, is in cli_ask.ts.
 */
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { Interface } from "node:readline";
import { invocation, help } from "./cli_args.ts";
import * as config from "./cli_config.ts";
import { runtime } from "./cli_runtime.ts";
import * as admin from "./cli_admin.ts";
import { login } from "./cli_ask.ts";
import { history, said } from "./cli_log.ts";
import { models } from "./cli_models.ts";
import { remote } from "./cli_remote.ts";
import { holdRemote } from "../../remote/hold.ts";
import { down, light, stamp } from "../../keeper.ts";
import { unwatch, watch, watching } from "../../observer_switch.ts";
import type { Agent } from "../../../src/runtime/types.ts";
import { macSettings, openIris, plain } from "../../../src/runtime/iris.ts";
import type { Iris } from "../../../src/runtime/iris.ts";

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`iris: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
// A model client can hold a connection open. The work is done, so leave now.
await Promise.all([process.stdout, process.stderr].map(stream => new Promise<void>(done => stream.write("", () => done()))));
process.exit();

async function main(args: string[]): Promise<number> {
  const { command, operands, flags: values } = invocation(args);
  const [name, text, more] = operands;
  if (values.help || command === "help" || (!command && !process.stdin.isTTY)) {
    console.log(help(command === "help" ? name : command));
    return 0;
  }
  if (command === "macos") {
    if (name !== "login" && name !== "permissions") throw new Error("Choose macos login or permissions.");
    const allowed = name === "login" ? ["on", "off"] : ["screen", "accessibility", "chrome", "system-events"];
    if (text && !allowed.includes(text)) throw new Error("Choose " + allowed.join(", ") + ".");
    console.log(macSettings(operands, process.env.IRIS_APP));
    return 0;
  }
  const home = resolve(values.home ?? (process.env.IRIS_HOME || join(homedir(), ".iris")));
  process.env.IRIS_HOME = home;
  const model = process.env.IRIS_MODEL || undefined;
  const iris = openIris({ home, fallback: model });
  // A home is given an assistant once. Said then, with how much it may do: the full screen shows
  // it in its list instead.
  const first = iris.firstAgent();
  if (first !== null && command !== undefined) {
    console.error(`This home had no assistant yet, so Iris made you one: ${first.name}.`);
    console.error(`It runs commands by itself, the ${first.profile} profile. To have it ask first:`);
    console.error(`  iris profile ${first.name} ask`);
  }
  // What the background process must match to be left running: this code, and this model.
  const mark = `${stamp()} ${model ?? ""}`;
  const resume = values.continue === true;
  const named = (): Agent => admin.find(iris, name);
  // An agent that may be woken later needs something to wake it: light the hearth, and say so once.
  const lit = async (): Promise<void> => {
    if ((await light(iris, home, mark)) && command !== undefined) {
      console.log("Iris is now up in the background, and stays up when this terminal closes.");
    }
  };
  try {
    switch (command) {
      case undefined: {
        await lit();
        // Loaded only here, so that the other commands do not pay for React.
        const { runTui } = await import("../tui/index.tsx");
        await runTui(iris, { cwd: process.cwd() });
        return 0;
      }
      case "up":
        return await up(iris, mark);
      case "down": {
        // A minder would light it again at once: it is told to leave the hearth unlit.
        iris.rest(true);
        const was = await down(iris);
        const went = "Iris is down. It comes up again the next time you use it.";
        console.log(was ? went : "Iris was not up.");
        return 0;
      }
      case "observer":
        return await observer(iris, name ?? "on", values.days);
      case "remote":
        return await remote(iris, name, text, lit);
      case "agents":
        return admin.list(iris);
      case "new": {
        // A keeper from before tool selection could wake the new agent with its entire catalog.
        const keeper = iris.keeper();
        if (keeper && keeper.stamp !== mark) await lit();
        return admin.create(iris, name, text, values.workspace, values.profile, values.tools);
      }
      case "runtime":
        return runtime(iris, values);
      case "status": {
        const stopped = iris.agents().flatMap((agent) => {
          const { why, since, again, yours } = iris.stopped(agent) ?? {};
          return why === undefined ? [] : [{ agent: agent.name, why, since, again, yours }];
        });
        console.log(JSON.stringify({ awake: iris.awake(), resting: iris.resting(), keeper: iris.keeper(),
          minder: iris.minder(), stopped }));
        return 0;
      }
      case "settings":
        return config.settings(iris, named());
      case "identity":
      case "rules":
      case "system":
      case "workspace":
        return await config.document(iris, command, named(), values.file);
      case "profile":
        return admin.allow(iris, named(), text);
      case "folder":
        return admin.folder(iris, named(), text);
      case "context":
        return admin.context(iris, named(), text);
      case "model":
        return await admin.model(iris, named(), text, values);
      case "memory":
        return admin.remembered(iris, named());
      case "instruct":
        return admin.instruct(iris, name, text);
      case "tools":
        return values.tools === undefined ? config.tools(iris, named(), text, more) :
          config.tools(iris, named(), "set", values.tools);
      case "delete":
        return await admin.remove(iris, named(), values.yes === true);
      case "timer": {
        const agent = named();
        config.checkedSession(iris, agent, values.session);
        await lit();
        return admin.setTimer(iris, agent, text, more, values);
      }
      case "timers": {
        const agent = named();
        if (values.edit) return config.editTimer(iris, agent, values);
        return admin.timers(iris, agent, values.cancel, values.status, config.checkedSession(iris, agent, values.session));
      }
      case "notify": {
        const agent = named();
        await lit();
        return notify(iris, agent, text, values.from);
      }
      case "sessions": {
        const agent = named();
        if (values.delete) {
          if (!values.yes) throw new Error("Deleting a conversation requires --yes.");
          config.checkedSession(iris, agent, values.delete);
          iris.deleteConversation(agent, values.delete);
          console.log("Deleted conversation " + values.delete + ".");
        } else console.log(JSON.stringify(config.sessions(iris, agent)));
        return 0;
      }
      case "chat":
      case "send": {
        const agent = named();
        const session = config.checkedSession(iris, agent, values.session);
        await lit();
        const key = values["request-id"];
        const keyedThread = key && "cli-" + createHash("sha256").update(JSON.stringify([agent.id, key])).digest("hex");
        return await talk(iris, agent, resume, command === "send" ? text : undefined, session ?? keyedThread, key);
      }
      case "log": {
        const agent = named();
        const session = config.checkedSession(iris, agent, values.session);
        return values.since === undefined ? history(iris, agent, session, values.ids) : said(iris, agent, values.since, session);
      }
      case "extensions":
        return admin.extensions(iris, join(home, "extensions"));
      case "models":
        return models(iris, join(home, "models"));
      case "unset":
        iris.unsetExtension(name!, text!);
        console.log("Unset " + name + " " + text + ".");
        return 0;
      case "logout":
        await iris.logout(name!);
        console.log("Signed out of " + name + " in this Iris home.");
        return 0;
      case "login":
        return await login(iris, name);
      case "set": {
        const kept = await admin.setting(iris, name, text, more);
        // A channel listens only while Iris is up, and takes up a new setting by itself.
        await lit();
        return kept;
      }
      default:
        throw new Error(`unknown command "${command}". Try iris --help.`);
    }
  } finally {
    iris.close();
  }
}

// Bring an agent news from a script. It wakes for it by itself, and nobody waits for a reply.
function notify(iris: Iris, agent: Agent, text?: string, from = "command"): number {
  if (text === undefined || text.trim() === "") {
    throw new Error('say what happened: iris notify <name> "<what happened>"');
  }
  iris.notify(agent, { from, text });
  console.log(`${agent.name} was told. It looks into it, and writes to you only if you need to know.`);
  return 0;
}

// Keep the agents awake until Ctrl-C, saying what happens one line at a time.
async function up(iris: Iris, mark: string): Promise<number> {
  // Where a minder keeps the hearth, only the keeper it starts itself is its own.
  const minder = iris.minder();
  if (minder !== null && process.env.IRIS_MINDER !== String(minder.pid)) {
    const how = "It lights the hearth by itself, and what happens is said in up.log in Iris's home.";
    throw new Error(`${minder.name} keeps Iris up here. ${how}`);
  }
  const down = new AbortController();
  process.on("SIGINT", () => down.abort());
  process.on("SIGTERM", () => down.abort());
  const tell = (line: string): void => {
    console.log(`${new Date().toLocaleTimeString("en-GB")} ${line}`);
  };
  console.log("Iris is up: timers fire and agents wake by themselves. Ctrl-C brings it down.");
  const keeping = iris.up({ signal: down.signal, tell, stamp: mark });
  // Only whoever holds the place holds the remote server: where `up` was refused there is one already.
  const left = new AbortController();
  const remotes = iris.keeper()?.pid === process.pid ? holdRemote(iris, left.signal, tell) : undefined;
  try {
    await keeping;
  } finally {
    left.abort();
    await remotes;
  }
  console.log("Iris is down. A run that was in flight is taken up again when it is next up.");
  return 0;
}

// A conversation on the terminal channel: one message when `message` is given, typed lines otherwise.
async function talk(iris: Iris, agent: Agent, resume: boolean, message?: string, session?: string,
  requestId?: string): Promise<number> {
  // The agent's last conversation when asked to continue. Otherwise the one where it waits for an
  // answer, which the next thing said gives. Otherwise a new one, but for the first words to an agent:
  // they join what its timers and news brought meanwhile.
  const last = resume ? iris.runs(agent.id, 1).at(-1)?.sessionId : iris.asked(agent.id)[0]?.sessionId;
  const first = iris.general(agent.id) === null ? iris.common(agent.id) : undefined;
  const show = plain((text) => {
    process.stdout.write(text);
  });
  const sessionId = session ?? last ?? first ?? crypto.randomUUID();
  const terminal = iris.terminal(agent, { sessionId, show });
  // Ctrl-C stops the run in flight. With nothing running, it leaves.
  const interruptOr = (leave: () => void) => (): void => {
    if (!terminal.stop()) {
      leave();
    }
  };
  if (message !== undefined) {
    if (message.trim() === "") {
      throw new Error('nothing to send: iris send <name> "<message>"');
    }
    process.on("SIGINT", interruptOr(() => process.exit(130)));
    if (requestId) {
      const receipt = terminal.post(message, { requestId });
      console.log("Session " + receipt.sessionId + ", message " + receipt.id + " (" + receipt.state + ").");
      if (receipt.state === "failed") return 1;
      if (receipt.state === "done" && receipt.runId) {
        for (const event of iris.events({ agentId: agent.id, runId: receipt.runId, kind: "out" })) {
          console.log((event.payload as { text: string }).text);
        }
        return 0;
      }
    }
    // Sent at once, also while the agent is at work there: it stops between two steps to answer.
    if (!requestId) terminal.flush();
    const runs = await terminal.send(message, false, { requestId });
    return runs.some((run) => run.outcome === "error") ? 1 : 0;
  }
  const interactive = process.stdin.isTTY === true;
  const options = { input: process.stdin, output: process.stdout, terminal: interactive, prompt: "› " };
  const rl = createInterface(options);
  // Taken at once: lines that arrive while the agent is still waking must not be lost.
  const lines = rl[Symbol.asyncIterator]();
  // In a terminal Ctrl-C reaches the line reader as a key; from elsewhere it arrives as a signal.
  const interrupt = interruptOr(() => rl.close());
  rl.on("SIGINT", interrupt);
  process.on("SIGINT", interrupt);
  if (interactive) {
    const where = `${agent.name} works in ${agent.workspace} with the ${agent.profile} profile.`;
    console.log(`${where} Ctrl-C stops a run, Ctrl-D leaves.`);
  }
  await terminal.chat(prompted(rl, lines, interactive));
  rl.close();
  return 0;
}

// The typed lines, with a prompt before each one when there is a person to see it.
async function* prompted(
  rl: Interface,
  lines: AsyncIterator<string>,
  interactive: boolean,
): AsyncGenerator<string> {
  for (;;) {
    if (interactive) {
      process.stdout.write("\n");
      rl.prompt();
    }
    const next = await lines.next();
    if (next.done === true) {
      return;
    }
    yield next.value;
  }
}

// The observer is a page: on starts its program if none is on and opens the page, off ends it.
async function observer(iris: Iris, action: string, given?: string): Promise<number> {
  if (!["on", "off", "status"].includes(action)) throw new Error("Choose observer on, off or status.");
  const days = given === undefined ? undefined : Number(given);
  if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 60)) {
    throw new Error("--days takes a whole number from 1 to 60.");
  }
  if (action === "status") {
    const on = watching(iris);
    console.log(on ? `The observer is on: ${on.url}` : "The observer is off.");
    return 0;
  }
  if (action === "off") {
    if (days !== undefined) throw new Error("--days applies when the observer is turned on.");
    console.log((await unwatch(iris)) ? "The observer is off." : "The observer was not on.");
    return 0;
  }
  const on = await watch(iris, days);
  if (!on.started && days !== undefined) {
    console.log("It was on already and keeps the days it started with. Turn it off first to change them.");
  }
  console.log(`The observer is on: ${on.url}`);
  console.log("It stays on when this terminal closes. Turn it off with: iris observer off");
  iris.host.open(on.url);
  return 0;
}
