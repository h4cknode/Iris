const api = "https://openrouter.ai/api/v1";

/** The exit code of a failure that may pass, when nothing of an answer had come. */
export const NOT_NOW = 75;
/** And when the answer broke off. Iris asks again after either: the program never waits by itself. */
export const BROKE_OFF = 74;
/** And when the person has something to put right first: the key, or the credit. */
export const YOURS = 77;

/**
 * A failure that is not of the request: it may pass, or waits for the person, as `exit` says. `wait` is
 * how many seconds the service asked to be left alone.
 */
export class Passing extends Error {
  constructor(message: string, readonly exit: number, readonly wait = 0) { super(message); }
}

/** Fields in OpenRouter's error envelope that identify a limit without quoting upstream logs. */
export type ErrorBody = {
  code?: number;
  message?: string;
  metadata?: { limit_source?: string; provider_name?: string };
};

function retrySeconds(value: string | null): number | undefined {
  if (!value?.trim()) return undefined;
  const delay = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined;
}

/** Format both HTTP errors and error envelopes returned in a successful HTTP response. */
export function providerError(status: number, body?: ErrorBody, model?: string, seconds?: number): Error {
  const key = process.env.OPENROUTER_API_KEY;
  const target = model ? ` for ${model}` : "";
  let reason = body?.message || "Request failed.";
  if (status === 429) {
    const meta = body?.metadata;
    if (meta?.limit_source === "upstream_provider_shared_pool") {
      const provider = meta.provider_name || "The upstream provider";
      reason = `${provider} is temporarily rate-limiting its shared pool. ` +
        "Try again later or choose another model with /model.";
    } else if (!body?.message || body.message === "Provider returned error") {
      reason = `${meta?.provider_name || "OpenRouter"} reported a rate limit. Try again later.`;
    }
    if (seconds !== undefined) reason += ` Retry-After: ${seconds}s.`;
  }
  const message = `OpenRouter HTTP ${status}${target}: ${reason}`;
  const said = (key ? message.replaceAll(key, "[redacted]") : message).replace(/\s+/g, " ").slice(0, 550);
  if (status === 401 || status === 402) return new Passing(said, YOURS);
  const passes = status === 408 || status === 429 || status >= 500;
  return passes ? new Passing(said, NOT_NOW, seconds) : new Error(said);
}

/** Ask OpenRouter for something, once. Rejects with what it said, or with why it cannot be reached. */
export async function request(path: string, body?: { model: string; [key: string]: unknown }): Promise<Response> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Passing("OpenRouter has no key yet: iris set openrouter OPENROUTER_API_KEY", YOURS);
  const init: RequestInit = {
    method: body ? "POST" : "GET", redirect: "error",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Iris" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(body ? 600_000 : 25_000),
  };
  const response = await fetch(api + path, init).catch((error: Error) => {
    throw new Passing(`OpenRouter cannot be reached: ${error.message}`, NOT_NOW);
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: ErrorBody } | null;
    throw providerError(response.status, data?.error, body?.model, retrySeconds(response.headers.get("retry-after")));
  }
  return response;
}
