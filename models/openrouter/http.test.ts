import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { request } from "./http.ts";

const originalKey = process.env.OPENROUTER_API_KEY;
beforeEach(() => { process.env.OPENROUTER_API_KEY = "synthetic-openrouter-key"; });
afterEach(() => {
  mock.restore();
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalKey;
});

const input = { model: "vendor/model:free", provider: { max_price: { prompt: 0, completion: 0 } } };
const limited = (retry?: string) => Response.json({
  error: { message: "Provider returned error", metadata: {
    limit_source: "upstream_provider_shared_pool", provider_name: "Example AI", raw: "private upstream text",
  } },
}, { status: 429, headers: retry === undefined ? {} : { "Retry-After": retry } });

test("shared-pool exhaustion names the selected model and host without forwarding raw diagnostics", async () => {
  const send = spyOn(globalThis, "fetch").mockResolvedValue(limited());
  const msg = await request("/chat/completions", input).catch((e: Error) => e.message);
  expect(msg).toContain("429 for vendor/model:free: Example AI");
  expect(msg).toContain("shared pool");
  expect(msg).not.toContain("private upstream text");
  expect(send).toHaveBeenCalledTimes(1);
});

test("a short Retry-After resends exactly the original request once", async () => {
  const send = spyOn(globalThis, "fetch").mockResolvedValueOnce(limited("0")).mockResolvedValueOnce(Response.json({}));
  expect((await request("/chat/completions", input)).ok).toBe(true);
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  expect(send).toHaveBeenCalledTimes(2);
});

test("repeated limits stop after one retry, longer delays are reported immediately", async () => {
  const send = spyOn(globalThis, "fetch").mockResolvedValueOnce(limited("0")).mockResolvedValueOnce(limited("0"));
  await expect(request("/chat/completions", input)).rejects.toThrow("Retry-After: 0s");
  expect(send).toHaveBeenCalledTimes(2);
  send.mockClear();
  send.mockResolvedValueOnce(limited("120"));
  await expect(request("/chat/completions", input)).rejects.toThrow("Retry-After: 120s");
  expect(send).toHaveBeenCalledTimes(1);
});
