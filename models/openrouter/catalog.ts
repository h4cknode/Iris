import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { request } from "./http.ts";

/** A text model as Iris shows it, with the capabilities its requests must respect. */
export type Entry = {
  name: string; about: string; window?: number; free: boolean; tools: boolean; unavailable?: string;
};

type Listed = {
  id: string; name: string; context_length?: number; supported_parameters?: string[];
  pricing?: Record<string, unknown>; endpoints?: string[]; architecture?: { output_modalities?: string[] };
};

function zero(value: unknown): boolean {
  return (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) && Number(value) === 0;
}

/** Interpret the prices and endpoint capabilities of one public catalog entry. */
export function entryOf(model: Listed): Entry {
  const price = model.pricing ?? {};
  // Unknown and variable prices (including the auto router's -1) never qualify.
  // A media model can report zero token prices while charging per song or video.
  const outputs = model.architecture?.output_modalities;
  const textOnly = outputs?.length === 1 && outputs[0] === "text";
  const freeRoute = model.id.endsWith(":free") || model.id === "openrouter/free";
  const free = (freeRoute || textOnly) && zero(price.prompt) && zero(price.completion)
    && Object.values(price).every(zero);
  const tools = model.supported_parameters?.includes("tools") === true;
  let unavailable: string | undefined;
  if (model.endpoints && !model.endpoints.includes("/api/v1/chat/completions")) {
    unavailable = model.endpoints.includes("/api/v1/batches") ? "Batch only" : "No chat endpoint";
  }
  return { name: model.id, about: model.name, window: model.context_length, free, tools, unavailable };
}

function file(): string {
  if (!process.env.EXTENSION_DIR) throw new Error("Iris must supply the extension directory.");
  return join(process.env.EXTENSION_DIR, "models.json");
}

/** Replace the last complete catalog only after the entire response is usable. */
export async function refresh(): Promise<void> {
  const response = await request("/models");
  const { data } = await response.json() as { data?: Listed[] };
  if (!Array.isArray(data) || !data.length || data.some(m => !m?.id || typeof m.name !== "string")) {
    throw new Error("OpenRouter returned an incomplete model catalog.");
  }
  const entries = data.map(entryOf).sort((a, b) => a.name.localeCompare(b.name));
  const path = file();
  const temp = path + "." + randomUUID();
  try {
    writeFileSync(temp, JSON.stringify(entries), { mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Look up the same metadata that was used to select this model. */
export function selected(name: string): Entry {
  const models = JSON.parse(readFileSync(file(), "utf8")) as Entry[];
  const model = models.find(m => m.name === name);
  if (!model || model.unavailable) throw new Error(model?.unavailable ?? "Refresh the catalog in /model.");
  return model;
}
