import { expect, test } from "bun:test";
import { entryOf } from "./catalog.ts";

const model = {
  id: "vendor/model", name: "Model", architecture: { output_modalities: ["text"] },
  pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"],
};

test("free requires known zero prices, including charges per request", () => {
  expect(entryOf(model).free).toBe(true);
  for (const pricing of [{}, { prompt: "-1", completion: "-1" }, { ...model.pricing, request: "0.01" }]) {
    expect(entryOf({ ...model, pricing }).free).toBe(false);
  }
});

test("zero token prices on audio or video generation can hide a per-output fee", () => {
  const media = { ...model, architecture: { output_modalities: ["text", "audio"] } };
  expect(entryOf(media).free).toBe(false);
  expect(entryOf({ ...media, id: "vendor/model:free" }).free).toBe(true);
});

test("batch variants remain visible with their execution requirement", () => {
  expect(entryOf({ ...model, endpoints: ["/api/v1/batches"] }).unavailable).toBe("Batch only");
  expect(entryOf({ ...model, endpoints: ["/api/v1/chat/completions"] }).unavailable).toBeUndefined();
});
