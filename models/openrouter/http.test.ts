import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { NOT_NOW, Passing, YOURS, request } from "./http.ts";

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

test("a request is sent once: a failure says whether it may pass, and how long to wait", async () => {
  const send = spyOn(globalThis, "fetch");
  const failed = () => request("/chat/completions", input).then(() => null, (error: unknown) => error);
  const sent = async (status: number) => {
    send.mockResolvedValueOnce(Response.json({ error: { message: "No" } }, { status }));
    return failed();
  };
  send.mockResolvedValueOnce(limited("120"));
  expect(await failed()).toMatchObject({ exit: NOT_NOW, wait: 120 });
  expect(await sent(503)).toMatchObject({ exit: NOT_NOW, wait: 0 });
  send.mockRejectedValueOnce(new Error("Unable to connect"));
  const gone = "OpenRouter cannot be reached: Unable to connect";
  expect(await failed()).toMatchObject({ exit: NOT_NOW, message: gone });
  // Only the person can put it right: no credit is left.
  expect(await sent(402)).toMatchObject({ exit: YOURS });
  expect(await sent(400)).not.toBeInstanceOf(Passing);
  expect(send).toHaveBeenCalledTimes(5);
});
