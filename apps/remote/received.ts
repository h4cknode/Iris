/**
 * Keeps what the person sends from the device in the agent's workspace, a part at a time, and hands a
 * picture back to show it in the chat. Nothing is opened outside the folder the files are kept in.
 */
import {
  closeSync, existsSync, mkdirSync, openSync, readSync, realpathSync, renameSync, statSync, writeFileSync,
  writeSync,
} from "node:fs";
import { join, sep } from "node:path";
import type { Agent } from "../../src/runtime/types.ts";
import type { PicturePart } from "./protocol.ts";
import { keptLine, MOST_FILES, nameOf, sentIn } from "./sent.ts";
import type { Sent } from "./sent.ts";

/** The most one file holds. */
export const MOST_BYTES = 25_000_000;
// Beside the long outputs of commands: git, list and search pass that folder by.
const FOLDER = join(".iris-output", "received");
// How much of a picture is handed back at a time. A multiple of three, so that base64 parts join up.
const PART = 240_000;
const KINDS: readonly [type: string, begins: RegExp][] = [
  ["image/png", /^\x89PNG/], ["image/jpeg", /^\xff\xd8\xff/],
  ["image/gif", /^GIF8/], ["image/webp", /^RIFF[^]{4}WEBP/], ["image/heic", /^[^]{4}ftyp(heic|heix|mif1)/],
];

/** One part of a file, from the byte `from` on. `last` says that the file is whole with it. */
export type Part = { file: Sent; from: number; data: string; last: boolean };

/** Keep a part. The parts come in order: `next` is the byte the following one starts at. */
export function keep(agent: Agent, part: Part): { next: number } {
  const folder = join(agent.workspace, FOLDER);
  mkdirSync(folder, { recursive: true });
  const ignore = join(agent.workspace, ".iris-output", ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "# Long command outputs kept by Iris.\n*\n");
  const whole = join(folder, nameOf(part.file));
  const coming = `${whole}.part`;
  if (existsSync(whole)) throw new Error("This file was sent already.");
  const bytes = Buffer.from(part.data, "base64");
  const have = part.from === 0 || !existsSync(coming) ? 0 : statSync(coming).size;
  if (have !== part.from) throw new Error("A part of the file is missing: send it again.");
  if (have + bytes.length > MOST_BYTES) {
    throw new Error(`A file can be ${MOST_BYTES / 1_000_000} MB at most.`);
  }
  const open = openSync(coming, part.from === 0 ? "w" : "a");
  try {
    writeSync(open, bytes);
  } finally {
    closeSync(open);
  }
  if (part.last) renameSync(coming, whole);
  return { next: have + bytes.length };
}

/** What the agent reads of the files a message brings. Throws for one that did not arrive whole. */
export function linesOf(agent: Agent, files: readonly Sent[]): string {
  if (files.length > MOST_FILES) throw new Error(`A message brings ${MOST_FILES} files at most.`);
  return files.map((file) => {
    const path = join(agent.workspace, FOLDER, nameOf(file));
    if (!existsSync(path)) throw new Error(`"${file.name}" did not arrive whole: send it again.`);
    return keptLine(file.name, path);
  }).join("\n");
}

/** A part of the picture at place `at` among the files the message `text` names. */
export function shown(agent: Agent, text: string, at: number, from: number): PicturePart {
  const kept = sentIn(text).files[at];
  if (kept === undefined) throw new Error("There is no such file.");
  const folder = realpathSync(join(agent.workspace, FOLDER));
  let file: string;
  try {
    file = realpathSync(kept.path);
  } catch {
    throw new Error("This file is not on the computer any more.");
  }
  // A person can write such a line by hand: only what was kept here is opened.
  if (!file.startsWith(folder + sep)) throw new Error("This file was not sent from the device.");
  const { size } = statSync(file);
  if (!Number.isInteger(from) || from < 0 || from >= size) throw new Error("There is no such part.");
  const type = KINDS.find(([, begins]) => begins.test(read(file, 0, Math.min(16, size)).toString("latin1")));
  if (type === undefined) throw new Error("This file is not a picture.");
  const bytes = read(file, from, Math.min(PART, size - from));
  const end = from + bytes.length;
  return { type: type[0], data: bytes.toString("base64"), next: end < size ? end : null, changed: false };
}

function read(file: string, from: number, count: number): Buffer {
  const bytes = Buffer.alloc(count);
  const open = openSync(file, "r");
  try {
    return bytes.subarray(0, readSync(open, bytes, 0, count, from));
  } finally {
    closeSync(open);
  }
}
