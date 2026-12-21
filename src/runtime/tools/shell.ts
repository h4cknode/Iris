/**
 * The shell tool: run a command in the workspace folder. It is the one tool with no walls. A
 * command can reach whatever the Iris process can. Limited profiles require approval.
 */
import { spawn } from "node:child_process";
import type { Host } from "../types.ts";
import { collect } from "./output.ts";
import { schema } from "./tool.ts";
import type { Tool } from "./tool.ts";

/** What the shell tool asks of the machine: its shell, and how a command is started and ended. */
export type Shell = Pick<Host, "shell" | "command" | "apart" | "end">;

const DEFAULT_SECONDS = 120;
const MAX_SECONDS = 600;
// How long output may still come once the shell has ended, before the call ends without it.
const QUIET_MS = 250;
// Never handed to a command: the credentials Iris itself runs on.
const WITHHELD = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
const LEFT_RUNNING = "[the shell has ended, but something it started still runs in the background: " +
  "what that prints from now on is not kept]";

/** The shell tool on a machine. The agent is told which shell its commands run in. */
export function shellOn(host: Shell): Tool {
  return {
    name: "shell",
    needs: "shell",
    description:
      "Run a shell command in the workspace folder. Returns what it printed; a command that fails " +
      "is reported with its exit code. Use it to build, test and inspect. If a file reader is " +
      "offered, prefer it for reading files. The command gets no input and is stopped after " +
      `${DEFAULT_SECONDS} seconds unless you set another limit. A long output is kept whole in a ` +
      "file, and you are shown its start, its end and where the file is. A command started in the " +
      "background goes on after the call: send its output to a file.",
    input: schema(
      {
        command: ["string", `The command line, as you would type it in ${host.shell}.`],
        preview: ["string", "When the person requires a preview, describe the exact effect here and submit " +
          "this call alone. Iris shows the preview and command, waits for approval, then runs that command."],
        seconds: ["integer", `Time limit in seconds. Default ${DEFAULT_SECONDS}, at most ${MAX_SECONDS}.`],
      },
      ["command"],
    ),
    run(input, root, signal) {
      const seconds = Math.min(MAX_SECONDS, Math.max(1, Number(input.seconds ?? DEFAULT_SECONDS)));
      return runIn(host, String(input.command), { root, seconds, signal });
    },
  };
}

type Limits = { root: string; seconds: number; signal: AbortSignal };

function runIn(host: Shell, command: string, { root, seconds, signal }: Limits): Promise<string> {
  return new Promise((done, failed) => {
    const env = { ...process.env };
    for (const name of WITHHELD) {
      delete env[name];
    }
    // Errors join the output. The command is started apart, so that stopping it also stops
    // whatever it started.
    const [program = "", ...args] = host.command(command);
    const child = spawn(program, args, { cwd: root, env, ...host.apart, stdio: ["ignore", "pipe", "pipe"] });
    const output = collect(root);
    let stopped: string | null = null;
    let settled = false;
    let exited: { code: number | null } | null = null;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const stop = (why: string): void => {
      stopped ??= why;
      host.end(child.pid);
    };
    const onAbort = (): void => stop("stopped");
    const timer = setTimeout(() => stop(`stopped after ${seconds} seconds`), seconds * 1000);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
    }
    const settle = (act: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      clearTimeout(quiet);
      signal.removeEventListener("abort", onAbort);
      act();
    };
    // The command is over. `held` says its output is still held open by what it left running.
    const finish = (code: number | null, held: boolean): void => settle(() => {
      // Leading whitespace belongs to the command. It may be indentation or a Git status column.
      const text = output.text();
      if (stopped !== null) {
        failed(new Error(appendNotice(text, `[${stopped}]`)));
      } else {
        const result = held ? appendNotice(text, LEFT_RUNNING) : text;
        if (code !== 0) failed(new Error(appendNotice(result, `[exit code ${code}]`)));
        else done(result || "(no output)");
      }
    });
    // Once the shell has ended, the call ends after a short quiet: what the command left running
    // in the background may hold the output open for as long as it lives.
    const wait = (): void => {
      clearTimeout(quiet);
      quiet = setTimeout(() => finish(exited?.code ?? null, true), QUIET_MS);
    };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        // After the call has ended, what is left running is still read, so that it never blocks
        // on a full pipe, and what it prints is let go.
        if (settled) {
          return;
        }
        output.add(chunk);
        if (exited !== null) {
          wait();
        }
      });
    }
    child.on("error", (error) => settle(() => failed(error)));
    child.on("exit", (code) => {
      exited = { code };
      wait();
    });
    child.on("close", (code) => finish(code ?? exited?.code ?? null, false));
  });
}

function appendNotice(text: string, notice: string): string {
  return text ? text + "\n" + notice : notice;
}
