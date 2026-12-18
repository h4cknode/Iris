/** Optional checkout setup. Only the public CLI configures Iris; never reuse an existing home. */
import { lstatSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const home = resolve(process.env.IRIS_HOME || join(homedir(), ".iris"));
const root = import.meta.dir;

function run(...args: string[]) {
  const child = Bun.spawnSync([process.execPath, ...args], {
    cwd: root, env: { ...process.env, IRIS_HOME: home },
    stdin: "inherit", stdout: "inherit", stderr: "inherit",
  });
  if (!child.success) throw new Error(`Failed: bun ${args.join(" ")}`);
}

function cli(...args: string[]) {
  run("apps/terminal/cli/cli.ts", ...args);
}

function choose(title: string, options: string[]) {
  console.log("\n" + title);
  options.forEach((option, i) => console.log(`  ${i + 1}. ${option}`));
  const answer = prompt("Number (Enter cancels):")?.trim();
  const index = options.findIndex((_, i) => String(i + 1) === answer);
  if (index < 0) throw new Error("Cancelled. No profile or provider selected.");
  return index;
}

function setup() {
  if (!process.stdin.isTTY) throw new Error("Run setup in an interactive terminal.");
  if (lstatSync(home, { throwIfNoEntry: false })) {
    throw new Error(`Not changing an existing Iris home: ${home}`);
  }
  console.log(`Iris  /  New installation in ${home}`);
  const access = choose("Commands can reach outside the workspace. Choose a profile:", [
    "Ask first — approve workspace writes and shell commands (recommended)",
    "Build — allow workspace writes, approve shell commands",
    "Full access — allow commands and files with your account's permissions without approval",
  ]);
  const provider = choose("Providers receive your messages and tool results. Choose one:", [
    "Later / no credentials", "Claude plan", "ChatGPT plan", "Anthropic key", "OpenRouter key",
    "Local chat completions server",
  ]);
  if (access === 2 && prompt("Type full-access to confirm:") !== "full-access") {
    throw new Error("Cancelled. Full access not confirmed.");
  }
  run("install", "--frozen-lockfile");
  // Exclusive creation also refuses empty folders and dangling symlinks.
  mkdirSync(home, { mode: 0o700 });
  const profile = ["ask", "build", "full-access"][access]!;
  console.log(`The CLI creates iris with full-access, then applies ${profile} before provider setup.`);
  cli("profile", "iris", profile);
  if (provider === 1) cli("login", "claude-code");
  if (provider === 2) cli("login", "chatgpt");
  if (provider === 3) cli("set", "anthropic", "ANTHROPIC_API_KEY");
  if (provider === 4) cli("set", "openrouter", "OPENROUTER_API_KEY");
  if (provider === 5) {
    console.log("Enter the server URL ending in /v1, its model ID and context size in tokens.");
    for (const key of ["LOCAL_URL", "LOCAL_MODEL", "LOCAL_CONTEXT"]) cli("set", "local", key);
    console.log("If required: bun run iris set local LOCAL_KEY");
  }
  console.log(`Profile: ${profile}. Check providers with bun run iris models.`);
  console.log("Once connected, run bun run iris and choose /model in chat.");
}

try {
  setup();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error("Existing or partial installation? See docs/setup.md before starting Iris.");
  process.exitCode = 1;
}
