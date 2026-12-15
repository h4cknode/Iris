import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const DEFAULT_CLAUDE_CLI_VERSION = "2.1.281";

const VERSION = /^\d+\.\d+\.\d+$/;
let learnedClaudeCliVersion: string | undefined;

function newerVersion(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

function advertisedClaudeCliVersion(env: NodeJS.ProcessEnv): string {
  const configured = env.IRIS_CLAUDE_CLI_VERSION?.trim();
  const base = configured && VERSION.test(configured) ? configured : DEFAULT_CLAUDE_CLI_VERSION;
  return learnedClaudeCliVersion && newerVersion(learnedClaudeCliVersion, base) ? learnedClaudeCliVersion : base;
}

export function claudeCliUserAgent(env: NodeJS.ProcessEnv = process.env): string {
  return `claude-cli/${advertisedClaudeCliVersion(env)}`;
}

/** The version a `claude_code_version_too_old` rejection asks for ("version
 * 2.1.280 or newer is required"), when it is newer than the one sent; else null. */
export function requiredClaudeCliVersion(error: unknown, env: NodeJS.ProcessEnv = process.env): string | null {
  const message = error instanceof Error ? error.message : String(error);
  if (!/claude_code_version_too_old|does not support this model/i.test(message)) return null;
  const wanted = /version (\d+\.\d+\.\d+) or newer/i.exec(message)?.[1];
  return wanted && newerVersion(wanted, advertisedClaudeCliVersion(env)) ? wanted : null;
}

/** Remember a version required by a server rejection across extension processes. */
export function learnClaudeCliVersion(version: string): void {
  if (!VERSION.test(version)) throw new Error("Invalid Claude Code client version.");
  const folder = process.env.EXTENSION_DIR;
  if (!folder) throw new Error("Claude Code extension folder is missing.");
  const destination = join(folder, "client-version");
  const temporary = join(folder, `client-version.${crypto.randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, version, { mode: 0o600 });
    renameSync(temporary, destination);
    learnedClaudeCliVersion = version;
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Reload the last accepted version before a new model process runs. */
export function loadClaudeCliVersion(): void {
  const folder = process.env.EXTENSION_DIR;
  if (!folder) return;
  try {
    const version = readFileSync(join(folder, "client-version"), "utf8").trim();
    if (VERSION.test(version)) learnedClaudeCliVersion = version;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
