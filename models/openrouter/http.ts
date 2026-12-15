const api = "https://openrouter.ai/api/v1";
const shortWaitSeconds = 10;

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
  return new Error((key ? message.replaceAll(key, "[redacted]") : message).replace(/\s+/g, " ").slice(0, 550));
}

/** A short, explicit cooldown can be retried once within the same model call and price ceiling. */
export async function request(path: string, body?: { model: string; [key: string]: unknown }): Promise<Response> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("Set OPENROUTER_API_KEY in the OpenRouter extension.");
  const init: RequestInit = {
    method: body ? "POST" : "GET", redirect: "error",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Iris" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(body ? 600_000 : 25_000),
  };
  let response = await fetch(api + path, init);
  const delay = retrySeconds(response.headers.get("retry-after"));
  if (response.status === 429 && delay !== undefined && delay <= shortWaitSeconds) {
    await response.body?.cancel();
    await Bun.sleep(delay * 1000);
    response = await fetch(api + path, init);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: ErrorBody } | null;
    throw providerError(response.status, data?.error, body?.model, retrySeconds(response.headers.get("retry-after")));
  }
  return response;
}
