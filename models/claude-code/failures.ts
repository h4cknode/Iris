/** How a failure of Claude's service is told: to Iris by the way the program ends, to the person in words. */
import Anthropic from "@anthropic-ai/sdk";

/** How far the request had come: the service had answered, and its reply had begun. */
export type Came = "nothing" | "answer" | "reply";

// How the program ends when its service gave nothing of a reply and may in a while, or broke it off
// after it had begun. Iris asks again after either: the program never waits by itself. With the last
// the person has something to put right first.
const NOT_NOW = 75;
const BROKE_OFF = 74;
const YOURS = 77;

/** The exit code of a failure: whether asking again may help, and what it would cost. */
export function codeOf(error: unknown, came: Came): number {
  // A tool input that is not JSON at all ends here too: only a reply asked for anew can mend it.
  if (came === "reply") return error instanceof Anthropic.AnthropicError ? BROKE_OFF : 1;
  if (error instanceof Anthropic.APIConnectionError) return NOT_NOW;
  // What reads and renews the sign-in names its status too: there a 400 says that it is over.
  const { status, type, headers } = error as Partial<InstanceType<typeof Anthropic.APIError>>;
  const over = status === 400 && !(error instanceof Anthropic.APIError);
  if (over || status === 401 || status === 402 || status === 403) return YOURS;
  if (status === undefined) {
    // An answer that was an error in place of a reply, or was cut before one.
    const passes = !type || /overloaded|api_error|timeout|rate_limit/.test(type);
    return came === "answer" && passes ? NOT_NOW : 1;
  }
  if (status === 429) return NOT_NOW;
  if (headers?.get("x-should-retry") === "false") return 1;
  return status === 408 || status === 409 || status >= 500 ? NOT_NOW : 1;
}

/**
 * Why it failed, for the person: in plain words what is theirs to do or to wait for, and the rest as
 * the service said it.
 */
export function reasonOf(error: unknown, code: number): string {
  const api = error instanceof Anthropic.APIError ? error : null;
  const plain = error instanceof Error ? error.message : String(error);
  const said = api?.apiMessage ? `${api.status ?? api.type}: ${api.apiMessage}` : plain;
  if (code === YOURS) {
    const denied = api?.status === 402 || api?.status === 403;
    return denied ? `Claude does not let this account in. ${said}`
      : "The sign-in to Claude is missing or has ended. Sign in again: iris login claude-code";
  }
  if (api?.status === 429) return "The limit of the Claude plan is reached.";
  return error instanceof Anthropic.APIConnectionError ? `Claude cannot be reached: ${said}` : said;
}

/** Whether what the service would not take is a picture the request shows: Iris then asks again without. */
export function overPictures(error: unknown): boolean {
  if (!(error instanceof Anthropic.APIError)) return false;
  return error.status === 413 || (error.status === 400 && /image/i.test(error.message));
}
