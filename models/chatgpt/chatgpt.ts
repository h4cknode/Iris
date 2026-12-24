/**
 * ChatGPT as a model for Iris: OpenAI's models through the person's ChatGPT plan, with no API
 * key. Iris asks the program three things. The first two speak JSON, one object per line:
 *
 *   run login           signs the person in with their ChatGPT account, in the browser
 *   run model           is given a conversation on standard input, and prints the answer as it is
 *                       written
 *   run chatgpt_usage   a tool: prints how much of the plan is used, in lines (usage.ts)
 *
 * The program keeps the credentials in its own folder, EXTENSION_DIR, and renews them before a
 * request when they near their end. account.ts keeps the account; responses.ts speaks to the
 * model service; failures.ts tells apart what can go wrong.
 *
 * Three addresses can be changed in the environment, so that an example can point the program at
 * a stand-in: CHATGPT_AUTH, the sign-in service, CHATGPT_API, the model service, and
 * CHATGPT_USAGE, where the plan's usage is read.
 *
 * Every failure ends in one line on standard error that says what to do, and never holds a token.
 * The exit code says whether asking again may help. That is Iris's to do: the program never waits.
 * The program can be ended at any moment: nothing it keeps needs a clean exit.
 */
import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { AUTH, CLIENT, SIGN_IN_AGAIN, fresh, logout, renew, signIn } from "./account.ts";
import { signOut, text, tokens } from "./account.ts";
import { Passing, Plain, Unseen, Yours } from "./failures.ts";
import { begun, read, refusal, send } from "./responses.ts";
import { usage } from "./usage.ts";

/** A request to run one tool. */
export type Call = { id: string; name: string; input: unknown };

/** One turn of the conversation, as Iris gives it. */
export type Turn =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; calls: Call[]; native?: { provider: string; data: unknown } }
  | { role: "tool"; results: Result[] };
/** What a tool gave back. `pictures` are files it shows with its words, each of the kind `type` says. */
export type Result = {
  callId: string; output: string; isError: boolean; pictures?: { path: string; type: string }[];
};

/** What `run model` is given: the model to ask, who the agent is, the conversation, the tools. */
export type Asked = {
  model: string;
  system: string;
  turns: Turn[];
  tools: { name: string; description: string; input: unknown }[];
};

/** What `run model` answers with, last: a reply in Iris's own terms. */
export type Reply = {
  text: string;
  calls: Call[];
  stop: "done" | "tools" | "cut" | "refused";
  /** What the program needs handed back, unchanged, with this turn on later requests. */
  native: { provider: string; data: unknown };
  model: string;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** Why the model refused, when it did. */
  note?: string;
};

// The sign-in service sends the browser back to this address only: the port cannot be another.
const PORT = 1455;
const BACK = `http://localhost:${PORT}/auth/callback`;
const SCOPE = "openid profile email offline_access";
const SIGN_IN_MS = 15 * 60_000;
// The exit codes of a failure that may pass: nothing of an answer had come, or it broke off after
// it had begun.
const NOT_NOW = 75;
// And with this when the person has to sign in first.
const YOURS = 77;
const BROKE_OFF = 74;
const ASK =
  `If the browser does not come back here by itself, paste the address it ended on. It starts ` +
  `with http://localhost:${PORT}, and its page may not load. Leave it empty to give up.`;

const command = process.argv[2];
if ((process.env.EXTENSION_DIR ?? "") === "") {
  fail(new Plain("EXTENSION_DIR is not set: Iris runs this program, and tells it where its files are."));
} else if (command === "model") {
  await model().then(finish, fail);
} else if (command === "logout") {
  await logout().then(finish, fail);
} else if (command === "login") {
  await login().then(finish, fail);
} else if (command === "chatgpt_usage") {
  await usage().then(finish, fail);
} else {
  fail(new Plain(`chatgpt has no command "${command ?? ""}": it has model, login and chatgpt_usage.`));
}

async function model(): Promise<void> {
  const asked = askedOf(await Bun.stdin.text());
  let credentials = await fresh();
  let response = await send(asked, credentials);
  if (response.status === 401) {
    // A token the service stopped taking before its end: renewed once, and the request sent again.
    await response.body?.cancel();
    credentials = await renew(credentials);
    response = await send(asked, credentials);
    if (response.status === 401) {
      signOut();
      throw new Yours(SIGN_IN_AGAIN);
    }
  }
  if (!response.ok) {
    throw await refusal(response, asked, credentials);
  }
  const reply = await read(response, asked, credentials, (piece) => emit({ text: piece }));
  emit({ reply });
}

// The request as Iris writes it. Anything else is a mistake to be told, not guessed around.
function askedOf(written: string): Asked {
  let asked: Partial<Asked> = {};
  try {
    asked = JSON.parse(written) as Partial<Asked>;
  } catch {
    // Said below.
  }
  const whole = text(asked.model) !== "" && typeof asked.system === "string";
  if (!whole || !Array.isArray(asked.turns) || !Array.isArray(asked.tools)) {
    throw new Plain("The request is not JSON with a model, a system text, turns and tools.");
  }
  return asked as Asked;
}

async function login(): Promise<void> {
  // The code the browser brings back is worth something only with this, which no browser sees.
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("hex");
  const page = new URL(`${AUTH}/oauth/authorize`);
  page.search = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT,
    redirect_uri: BACK,
    scope: SCOPE,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state,
    // So that the tokens name the person's ChatGPT account, which the model service bills.
    id_token_add_organizations: "true",
    // The page the service shows a program that signs in from the person's own computer.
    codex_cli_simplified_flow: "true",
    originator: "iris",
  }).toString();
  const code = Promise.withResolvers<string>();
  const listening = listen(state, code);
  const back = listening
    ? "When you are done, the browser comes back here by itself."
    : `Port ${PORT} on this computer is taken, so the browser cannot come back here by itself.`;
  emit({ say: "Sign in with your ChatGPT account, Plus or Pro, on the page that opens." });
  emit({ say: back });
  emit({ open: page.toString() });
  emit({ ask: ASK, secret: false });
  answered(state, listening, code);
  setTimeout(() => code.reject(new Plain("The sign-in took over 15 minutes: start it again.")), SIGN_IN_MS);
  const form = { grant_type: "authorization_code", code: await code.promise, code_verifier: verifier };
  const credentials = await tokens({ ...form, redirect_uri: BACK, client_id: CLIENT }).catch((error) => {
    const refused = error instanceof Plain && error.cause === "refused";
    throw refused ? new Plain(`ChatGPT refuses the sign-in: ${error.message} Start it again.`) : error;
  });
  emit({ say: `Signed in: ${await signIn(credentials)}.` });
}

// Listen on this computer for the browser coming back with the code. False when the port is
// taken: then only the address the person pastes can bring it.
function listen(state: string, code: PromiseWithResolvers<string>): boolean {
  try {
    Bun.serve({
      hostname: "127.0.0.1",
      port: PORT,
      fetch(request) {
        const url = new URL(request.url);
        // A page left open from an earlier sign-in is not this one, and does not end it.
        if (url.pathname !== "/auth/callback" || url.searchParams.get("state") !== state) {
          return page(404, "This is not the sign-in Iris is waiting for.");
        }
        try {
          code.resolve(codeIn(url.searchParams, state));
          return page(200, "You are signed in to ChatGPT. You can close this page and go back to Iris.");
        } catch (error) {
          code.reject(error);
          return page(400, error instanceof Error ? error.message : String(error));
        }
      },
    });
    return true;
  } catch {
    return false;
  }
}

// The person's answer to the question: the address the browser ended on, or nothing, to give up.
function answered(state: string, listening: boolean, code: PromiseWithResolvers<string>): void {
  const lines = createInterface({ input: process.stdin });
  lines.once("line", (line) => {
    const answer = line.trim().split("#")[0] ?? "";
    if (answer === "") {
      code.reject(new Plain("The sign-in was given up."));
      return;
    }
    const query = answer.includes("?") ? answer.slice(answer.indexOf("?") + 1) : answer;
    try {
      code.resolve(codeIn(new URLSearchParams(query), state));
    } catch (error) {
      code.reject(error);
    }
  });
  // With nobody left to answer, only the browser can finish the sign-in.
  lines.once("close", () => {
    if (!listening) {
      code.reject(new Plain("No address was given, and the browser cannot come back here: start again."));
    }
  });
}

// The code in the address the browser came back to, or why there is none.
function codeIn(query: URLSearchParams, state: string): string {
  const refused = query.get("error");
  if (refused !== null) {
    throw new Plain(`ChatGPT did not sign you in: ${query.get("error_description") ?? refused}`);
  }
  const code = query.get("code") ?? "";
  if (code === "") {
    throw new Plain("That address holds no sign-in code: paste the whole address the browser ended on.");
  }
  if (query.get("state") !== state) {
    throw new Plain("That address is from another sign-in: paste the one this sign-in ended on.");
  }
  return code;
}

function page(status: number, words: string): Response {
  return new Response(`${words}\n`, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

function emit(said: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(said)}\n`);
}

// Leave once what was written has gone out. A page or a question still open is not waited for.
function finish(): void {
  process.stdout.write("", () => process.exit(0));
}

// Why the program could not go on, in one line. A failure not foreseen here is said as it is.
function fail(error: unknown): void {
  const said = error instanceof Error ? error.message : String(error);
  const why = error instanceof Plain ? said : `The ChatGPT extension failed: ${said}`;
  const wait = error instanceof Passing ? error.wait : 0;
  if (error instanceof Unseen) emit({ refused: "pictures" });
  let code = error instanceof Yours ? YOURS : 1;
  if (error instanceof Passing) {
    code = begun ? BROKE_OFF : NOT_NOW;
  }
  process.stderr.write(`${why.replace(/\s+/g, " ").trim()}\n`, () => {
    process.stdout.write(wait > 0 ? `${JSON.stringify({ wait })}\n` : "", () => process.exit(code));
  });
}
