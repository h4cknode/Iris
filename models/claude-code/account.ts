/** Persist the account in the extension's private home and serialize token refreshes. */
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { refreshAnthropicToken } from "./anthropic.ts";
import type { OAuthCredentials } from "./types.ts";

const folder = process.env.EXTENSION_DIR ?? "";
const file = join(folder, "credentials.json");
const marker = join(folder, "login");
const lock = join(folder, "refresh.lock");

function read(): OAuthCredentials {
  try {
    if (!existsSync(marker)) throw new Error();
    const value = JSON.parse(readFileSync(file, "utf8")) as OAuthCredentials;
    if (!value.access || typeof value.access !== "string" || !value.refresh ||
        typeof value.refresh !== "string" || !Number.isFinite(value.expires)) throw new Error();
    return value;
  } catch {
    // The status a service gives to whom it does not know: only the person can put it right.
    const missing = new Error("Claude Code credentials are missing or invalid. Sign in again.");
    throw Object.assign(missing, { status: 401 });
  }
}

/** Save tokens atomically, with permissions restricted to the owner. */
function save(credentials: OAuthCredentials): void {
  if (!credentials.access || typeof credentials.access !== "string" || !credentials.refresh ||
      typeof credentials.refresh !== "string" || !Number.isFinite(credentials.expires)) {
    throw new Error("Claude returned invalid credentials. Sign in again.");
  }
  const temporary = join(folder, `credentials.${crypto.randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify(credentials), { mode: 0o600 });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function hold(): Promise<() => void> {
  const deadline = Date.now() + 60_000;
  while (true) {
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
      return () => rmSync(lock, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      try {
        const pid = Number(readFileSync(lock, "utf8"));
        if (Number.isInteger(pid) && pid > 0) process.kill(pid, 0);
        if (Date.now() - statSync(lock).mtimeMs > 60_000) rmSync(lock, { force: true });
      } catch (reason) {
        if ((reason as NodeJS.ErrnoException).code === "ESRCH") rmSync(lock, { force: true });
      }
      if (Date.now() >= deadline) throw new Error("Claude sign-in is busy. Try again.");
      await Bun.sleep(100);
    }
  }
}

/** Store a new login without racing a token refresh. */
export async function saveLogin(value: OAuthCredentials): Promise<void> {
  const release = await hold();
  try {
    save(value);
    writeFileSync(marker, "Claude account\n", { mode: 0o600 });
  } finally {
    release();
  }
}

/** Clear this local login under the same lock as a token refresh. */
export async function logout(): Promise<void> {
  const release = await hold();
  try {
    rmSync(marker, { force: true });
    rmSync(file, { force: true });
  } finally {
    release();
  }
}

/** Refresh a token at most once across concurrent extension processes. */
export async function credentials(rejected?: string): Promise<OAuthCredentials> {
  let current = read();
  if (!rejected && current.expires > Date.now()) return current;
  if (rejected && current.access !== rejected) return current;
  const release = await hold();
  try {
    current = read();
    if ((rejected && current.access !== rejected) || (!rejected && current.expires > Date.now())) return current;
    let next: OAuthCredentials;
    try {
      next = await refreshAnthropicToken(current.refresh,
        typeof current.oauthClientId === "string" ? current.oauthClientId : undefined);
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 400 || status === 401) rmSync(marker, { force: true });
      throw error;
    }
    read();
    save(next);
    return read();
  } finally {
    release();
  }
}
