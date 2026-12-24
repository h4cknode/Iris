/**
 * The tool an agent looks at a picture with. The picture is not put in the log: a copy is kept in
 * the workspace under a name made from what it holds, so that it never changes, and the result
 * names it. The model's provider reads that file when it sends the conversation.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Seen } from "../types.ts";
import { inside } from "./files.ts";
import { OUTPUTS } from "./output.ts";
import { pixelsOf } from "./pixels.ts";
import { schema } from "./tool.ts";
import type { Tool } from "./tool.ts";

/** The most a picture holds, in bytes: what every provider takes once it is written as text. */
export const MOST_BYTES = 3_500_000;
/** The longest side of a picture, in pixels: what a service still takes in a conversation that holds many. */
export const MOST_PIXELS = 3_000;
// What it is, is told by how the file begins and not by its name.
const KINDS: readonly [type: string, ends: string, begins: RegExp][] = [
  ["image/png", "png", /^\x89PNG/], ["image/jpeg", "jpg", /^\xff\xd8\xff/],
  ["image/gif", "gif", /^GIF8/], ["image/webp", "webp", /^RIFF[^]{4}WEBP/],
];

export const look: Tool = {
  name: "look",
  needs: "read",
  looks: true,
  assignment: "read",
  description:
    "Look at a picture: a PNG, JPEG, GIF or WebP file. You see it with the result, as a person " +
    "would. Use it for a picture your person sent, a screenshot, a chart or a scan, whenever what " +
    "it shows matters and words about it are not enough. A picture stays in the conversation and " +
    "costs about as much as a page of text each time, so look at what you need. At most " +
    `${MOST_BYTES / 1_000_000} MB, and ${MOST_PIXELS} pixels on its long side: for a larger one make a ` +
    "smaller copy first, 1600 pixels are enough.",
  input: schema({ path: ["string", "The picture, relative to the workspace root."] }, ["path"]),
  async run(input, root, _signal, fullAccess) {
    const asked = String(input.path);
    const path = fullAccess ? resolve(root, asked) : inside(root, asked);
    const { size } = statSync(path);
    if (size > MOST_BYTES) {
      throw new Error(`"${asked}" is ${size} bytes, over the limit of ${MOST_BYTES}: make a smaller copy.`);
    }
    const bytes = readFileSync(path);
    const kind = KINDS.find(([, , begins]) => begins.test(bytes.subarray(0, 16).toString("latin1")));
    if (kind === undefined) throw new Error(`"${asked}" is not a PNG, JPEG, GIF or WebP picture.`);
    const [type, ends] = kind;
    const { width = 0, height = 0 } = pixelsOf(type, bytes) ?? {};
    if (Math.max(width, height) > MOST_PIXELS) {
      throw new Error(`"${asked}" is ${width} by ${height} pixels, over the limit of ${MOST_PIXELS} on a ` +
        "side: make a smaller copy, 1600 pixels on its long side.");
    }
    const folder = join(root, OUTPUTS, "looked");
    mkdirSync(folder, { recursive: true });
    const kept = join(folder, `${createHash("sha256").update(bytes).digest("hex").slice(0, 24)}.${ends}`);
    if (!existsSync(kept)) writeFileSync(kept, bytes);
    const seen: Seen = { path: kept, type };
    const output = `The picture "${asked}" (${Math.ceil(size / 1000)} kB) is shown with this result.`;
    return { output, pictures: [seen] };
  },
};
