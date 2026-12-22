/**
 * The person's ChatGPT account, as the program keeps it: the credentials, who is signed in, and
 * the renewal of the credentials before they end. Two files in the extension's folder say how it
 * stands:
 *
 *   credentials.json   the tokens, the account they bill and when they end: the owner's alone
 *   login              one line that says who is signed in, and no secret. Iris shows it, and
 *                      takes it to mean that somebody is. Deleting it signs the person out
 *
 * A file is written whole under another name and then renamed into place, so that two requests
 * at once never read half of one.
 */
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** What the program keeps to speak for the person. It is never printed. */
export type Credentials = {
  access: string;
  refresh: string;
  idToken: string;
  /** When the access token ends, in milliseconds since 1970. */
  expires: number;
  /** The ChatGPT account the model service bills. */
  account: string;
};

/** A failure a person can act on. Its message is the one line the program ends with. */
export class Plain extends Error {}

/** One that may pass by itself. `wait` is how many seconds the service asked to be left alone. */
export class Passing extends Plain {
  constructor(message: string, readonly wait = 0) { super(message); }
}

/** The sign-in service. An example points it at a stand-in. */
export const AUTH = process.env.CHATGPT_AUTH ?? "https://auth.openai.com";
/** The sign-in service knows the program by this client: it is the one it lets in by the browser. */
export const CLIENT = "app_EMoamEEZ73f0CkXaXp7hrann";
/** The line for a person who must sign in again. */
export const SIGN_IN_AGAIN = "ChatGPT refuses the sign-in: sign in again.";

const HOME = process.env.EXTENSION_DIR ?? "";
const FILE = join(HOME, "credentials.json");
const LOGIN = join(HOME, "login");
const RENEWING = join(HOME, "renewing");
// What the access token says of the person: the account and plan, and the email.
const AUTH_CLAIM = "https://api.openai.com/auth";
const PROFILE_CLAIM = "https://api.openai.com/profile";
// Renewed when this close to their end, so that no request starts on a token about to lapse.
const RENEW_BEFORE_MS = 5 * 60_000;
// How long the sign-in service is given to answer, and how long a renewal can hold the others.
const WAIT_MS = 30_000;
const HELD_AT_MOST_MS = 2 * WAIT_MS;

/** Credentials good for a request now: renewed first when they near their end. */
export async function fresh(): Promise<Credentials> {
  const kept = stored();
  return kept.expires - Date.now() > RENEW_BEFORE_MS ? kept : renew(kept);
}

/**
 * Renew `stale`, the credentials a request had. One process renews at a time: a refresh token is
 * spent once, and a second process that spent it too would be refused for good. One that waited
 * for another uses what that one wrote.
 */
export async function renew(stale: Credentials): Promise<Credentials> {
  const release = await hold();
  try {
    const kept = stored();
    if (kept.access !== stale.access) {
      return kept;
    }
    const form = { grant_type: "refresh_token", refresh_token: kept.refresh, client_id: CLIENT };
    let renewed: Credentials;
    try {
      renewed = await tokens(form, kept);
    } catch (error) {
      if (!(error instanceof Plain) || error.cause !== "refused") {
        throw error;
      }
      // Spent by a process that took over the right to renew from one it thought had ended: what
      // that one wrote holds.
      const now = stored();
      if (now.access !== kept.access) {
        return now;
      }
      signOut();
      throw new Plain(`${SIGN_IN_AGAIN} It says: ${error.message}`);
    }
    keep(renewed);
    return renewed;
  } finally {
    release();
  }
}

/**
 * Ask the sign-in service for credentials: for the code of a sign-in, or to renew `before`. A
 * refusal has the cause "refused": the service's word that this sign-in no longer holds.
 */
export async function tokens(form: Record<string, string>, before?: Credentials): Promise<Credentials> {
  let response: Response;
  try {
    response = await fetch(`${AUTH}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(WAIT_MS),
    });
  } catch (error) {
    throw new Passing(`ChatGPT's sign-in service cannot be reached: ${unreached(error)}`);
  }
  const body = record(await response.json().catch(() => null));
  if (!response.ok) {
    const error = typeof body.error === "string" ? { code: body.error } : record(body.error);
    const words = text(body.error_description) || text(error.message) || text(error.code);
    const why = plainly(words, Object.values(form));
    // Only the service's own refusal says that the sign-in is over. A page from something in
    // between, or the service failing, may pass.
    if ((response.status === 400 || response.status === 401) && why !== "") {
      throw new Plain(`${why}.`, { cause: "refused" });
    }
    const said = why === "" ? "" : `: ${why}`;
    throw new Passing(`ChatGPT's sign-in service fails (${response.status})${said}. Try again in a while.`);
  }
  const access = text(body.access_token);
  const idToken = text(body.id_token) || (before?.idToken ?? "");
  const account = accountOf(access) || accountOf(idToken);
  // A renewal may keep the refresh token as it was.
  const refresh = text(body.refresh_token) || (before?.refresh ?? "");
  if (access === "" || refresh === "" || account === "") {
    throw new Plain("ChatGPT's sign-in service answered without what a sign-in needs: try again.");
  }
  const seconds = typeof body.expires_in === "number" ? body.expires_in : null;
  const ends = seconds === null ? number(claims(access).exp) * 1000 : Date.now() + seconds * 1000;
  return { access, refresh, idToken, account, expires: ends > 0 ? ends : Date.now() + 3_600_000 };
}

/** Keep the credentials of a sign-in, and the line that says who it is. That line goes last. */
export async function signIn(credentials: Credentials): Promise<string> {
  const release = await hold();
  try {
    keep(credentials);
    const who = whoIs(credentials);
    writeWhole(LOGIN, `${who}\n`);
    return who;
  } finally {
    release();
  }
}

/** Forget the sign-in: the service will not take it again. */
export function signOut(): void {
  rmSync(LOGIN, { force: true });
  rmSync(FILE, { force: true });
}

/** Clear local credentials once any token renewal has finished. */
export async function logout(): Promise<void> {
  const release = await hold();
  try {
    signOut();
  } finally {
    release();
  }
}

/** A string, or "" when `value` is not one. */
export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A number, or 0 when `value` is not one. */
export function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** An object's fields, or none when `value` is not an object. */
export function record(value: unknown): Record<string, unknown> {
  const plain = typeof value === "object" && value !== null && !Array.isArray(value);
  return plain ? (value as Record<string, unknown>) : {};
}

/**
 * What a service said, fit for one line, with no trailing stop. Something in between can echo a
 * request back, so `secrets`, and whatever else looks like a token, are taken out.
 */
export function plainly(words: string, secrets: string[]): string {
  let line = words;
  for (const secret of secrets.filter((each) => each.length > 0)) {
    line = line.replaceAll(secret, "[token]");
  }
  line = line.replace(/Bearer\s+\S+/gi, "Bearer [token]").replace(/eyJ[\w-]*\.[\w-]*\.[\w-]*/g, "[token]");
  return line.replace(/\s+/g, " ").trim().slice(0, 300).replace(/\.$/, "");
}

/** Why a service could not be reached, in words: the network's own code says it best. */
export function unreached(error: unknown): string {
  const code = text(record(error).code) || text(record(error).name);
  const known: Record<string, string> = {
    ConnectionRefused: "nothing answers at its address",
    ConnectionClosed: "the connection was closed",
    FailedToOpenSocket: "this computer cannot open a connection: is it online?",
    TimeoutError: "it did not answer in time",
  };
  return known[code] ?? (error instanceof Error ? error.message : String(error));
}

// The credentials on disk. Without `login` nobody is signed in, whatever else the folder holds.
function stored(): Credentials {
  let who = "";
  try {
    who = readFileSync(LOGIN, "utf8");
  } catch {
    throw new Plain("ChatGPT is not signed in: sign in first.");
  }
  try {
    const kept = JSON.parse(readFileSync(FILE, "utf8")) as Credentials;
    if (text(kept.access) !== "" && text(kept.refresh) !== "" && text(kept.account) !== "") {
      return kept;
    }
  } catch {
    // Said below.
  }
  // A login without credentials says something that is not true: it goes, and the person is told.
  signOut();
  throw new Plain(`The ChatGPT sign-in of ${who.trim()} cannot be read: sign in again.`);
}

function keep(credentials: Credentials): void {
  writeWhole(FILE, JSON.stringify(credentials, null, 2));
}

function writeWhole(file: string, content: string): void {
  const draft = `${file}.${process.pid}`;
  writeFileSync(draft, content, { mode: 0o600 });
  renameSync(draft, file);
}

// The right to renew. The file names the process that holds it, so that a process ended halfway
// does not hold it on; one older than any renewal can take is left over whoever it names.
async function hold(): Promise<() => void> {
  const deadline = Date.now() + HELD_AT_MOST_MS;
  for (;;) {
    try {
      writeFileSync(RENEWING, String(process.pid), { flag: "wx", mode: 0o600 });
      return () => rmSync(RENEWING, { force: true });
    } catch (error) {
      if (text(record(error).code) !== "EEXIST") {
        throw error;
      }
    }
    if (leftOver()) {
      rmSync(RENEWING, { force: true });
    } else if (Date.now() > deadline) {
      throw new Passing("Another request is renewing the ChatGPT sign-in and does not finish: try again.");
    } else {
      await Bun.sleep(50);
    }
  }
}

function leftOver(): boolean {
  try {
    if (Date.now() - statSync(RENEWING).mtimeMs > HELD_AT_MOST_MS) {
      return true;
    }
    process.kill(Number(readFileSync(RENEWING, "utf8")), 0);
    return false;
  } catch (error) {
    // No such process: it ended. Anything else, such as a file just released, is looked at again.
    return text(record(error).code) === "ESRCH";
  }
}

// Who is signed in, in words that hold no secret: the email and the plan, when the tokens say.
function whoIs(credentials: Credentials): string {
  const access = claims(credentials.access);
  const id = claims(credentials.idToken);
  const email = text(id.email) || text(record(access[PROFILE_CLAIM]).email);
  const planOf = (said: Record<string, unknown>): string => text(record(said[AUTH_CLAIM]).chatgpt_plan_type);
  const plan = planOf(access) || planOf(id);
  const named = plan === "" ? "" : `ChatGPT ${plan.charAt(0).toUpperCase()}${plan.slice(1)}`;
  const parts = [email, named].filter((part) => part !== "");
  return parts.length > 0 ? parts.join(", ") : `signed in on ${new Date().toISOString().slice(0, 10)}`;
}

function accountOf(token: string): string {
  return text(record(claims(token)[AUTH_CLAIM]).chatgpt_account_id);
}

// What a token says of itself. A token is three parts, and the middle one is JSON.
function claims(token: string): Record<string, unknown> {
  try {
    return record(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")));
  } catch {
    return {};
  }
}
