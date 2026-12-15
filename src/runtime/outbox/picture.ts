/**
 * The pictures an agent shows on a card. They stay where they are, in its workspace: nothing is copied,
 * and a file outside it is never opened, also when a link there leads out.
 */
import { closeSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { CardPicture, PicturePart } from "../types.ts";

const MOST_BYTES = 8_000_000;
// How much is handed over at a time. A multiple of three, so that parts written in base64 join up.
const PART = 240_000;
// What it is, is told by how the file begins and not by its name.
const KINDS: readonly [type: string, begins: RegExp][] = [
  ["image/png", /^\x89PNG/], ["image/jpeg", /^\xff\xd8\xff/],
  ["image/gif", /^GIF8/], ["image/webp", /^RIFF[^]{4}WEBP/],
];

type Found = { file: string; type: string; size: number; changedAt: number };

/** Refuse a picture that could not be shown. */
export function checkPictures(root: string, pictures: readonly CardPicture[] = []): void {
  for (const { path } of pictures) find(root, path);
}

/** A part of a picture, from the byte `from` on. `since` is when it was shown. */
export function partOf(root: string, path: string, from: number, since: string): PicturePart {
  const { file, type, size, changedAt } = find(root, path);
  if (!Number.isInteger(from) || from < 0 || from >= size) throw new Error("There is no such part.");
  const bytes = read(file, from, Math.min(PART, size - from));
  return { type, size, bytes, changed: changedAt > Date.parse(since) };
}

function find(root: string, path: string): Found {
  const folder = realpathSync(root);
  let file: string;
  try {
    file = realpathSync(resolve(folder, path));
  } catch {
    throw new Error(`There is no picture at "${path}".`);
  }
  const inside = relative(folder, file);
  if (isAbsolute(inside) || inside === ".." || inside.startsWith(".." + sep)) {
    throw new Error(`"${path}" is outside the workspace.`);
  }
  const info = statSync(file);
  const { size, mtimeMs: changedAt } = info;
  if (!info.isFile()) throw new Error(`"${path}" is not a file.`);
  if (size > MOST_BYTES) {
    throw new Error(`"${path}" is ${size} bytes, over the limit of ${MOST_BYTES}: make it smaller.`);
  }
  const start = Buffer.from(read(file, 0, Math.min(16, size))).toString("latin1");
  const type = KINDS.find(([, begins]) => begins.test(start))?.[0];
  if (type === undefined) throw new Error(`"${path}" is not a PNG, JPEG, GIF or WebP picture.`);
  return { file, type, size, changedAt };
}

function read(file: string, from: number, count: number): Uint8Array {
  const bytes = new Uint8Array(count);
  const open = openSync(file, "r");
  try {
    return bytes.subarray(0, readSync(open, bytes, 0, count, from));
  } finally {
    closeSync(open);
  }
}
