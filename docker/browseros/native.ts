import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Json = Record<string, any>;
export type NativeTool = { name: string; description: string; inputSchema: Json; annotations?: Json };
export const prefix = "browseros_";

export async function catalog(list: (params: Json) => Promise<any>): Promise<NativeTool[]> {
  const tools: NativeTool[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const batch = await list(cursor ? { cursor } : {});
    if (!Array.isArray(batch?.tools)) throw Error("BrowserOS did not return its tool catalog.");
    tools.push(...batch.tools);
    cursor = batch.nextCursor;
    if (cursor && cursors.has(cursor)) throw Error("BrowserOS returned a repeated catalog cursor.");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  if (
    !tools.length ||
    tools.some((t) => !/^\w+$/.test(t.name) || typeof t.description !== "string" || !t.inputSchema) ||
    new Set(tools.map((t) => t.name)).size !== tools.length
  )
    throw Error("Invalid BrowserOS catalog. Keeping the previous tools.");
  return tools;
}

function artifact(dir: string, key: string, suffix: string, data: Buffer | string) {
  const root = join(dir, "outputs", key);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const path = join(root, randomUUID() + suffix);
  writeFileSync(path, data, { mode: 0o600, flag: "wx" });
  return { path, bytes: Buffer.byteLength(data) };
}
export function nativeOutput(dir: string, key: string, reply: Json) {
  const file = (data: string, mime: string) => {
    const suffix: Record<string, string> = {
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "image/webp": ".webp",
      "application/pdf": ".pdf",
      "audio/wav": ".wav",
    };
    return { ...artifact(dir, key, suffix[mime] ?? ".bin", Buffer.from(data, "base64")), mimeType: mime };
  };
  const content = (reply.content ?? []).map((part: Json) => {
    if ((part.type === "image" || part.type === "audio") && typeof part.data === "string")
      return { type: part.type, ...file(part.data, part.mimeType) };
    if (part.type === "resource" && typeof part.resource?.blob === "string") {
      const { blob, ...resource } = part.resource;
      return {
        type: part.type,
        resource: { ...resource, ...file(blob, resource.mimeType ?? "application/octet-stream") },
      };
    }
    return part;
  });
  const result = { browserContext: key, ...reply, content };
  const text = JSON.stringify(result);
  if (text.length <= 26_000) return result;
  const saved = artifact(dir, key, ".json", text);
  const sc = reply.structuredContent ?? {};
  return {
    browserContext: key,
    isError: reply.isError ?? false,
    outputId: sc.outputId ?? sc.output?.id,
    nextOffset: sc.nextOffset,
    artifacts: content.filter((p: Json) => p.path).map((p: Json) => p.path),
    fullResult: saved,
    preview: (content.find((p: Json) => p.type === "text")?.text ?? "").slice(0, 1800),
  };
}
