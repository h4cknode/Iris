/**
 * What is kept of a command's output. A short one is handed back whole. A long one is kept whole
 * in a file of the workspace, and the agent is shown its start, its end and where the file is:
 * the start says how the command began, the end how it went, and the file holds the rest.
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, rmSync } from "node:fs";
import { writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { SHOWN } from "./tool.ts";

/** The folder of a workspace where long outputs are kept. Git, list and search pass it by. */
export const OUTPUTS = ".iris-output";

// How many outputs a workspace keeps: an older one goes when a new one comes.
const KEPT = 20;
// The most of one output its file holds. The end of a longer one is still in what is shown.
const FILE_BYTES = 10_000_000;
// Of what is shown of a long output, how much is its start. The rest of the room is its end.
const HEAD = 4_000;
const TAIL = SHOWN - HEAD - 500;

/** An output as it comes: `add` each piece, then `text` once, when the command has ended. */
export type Output = { add(piece: string): void; text(): string };

/** The output of one command run in the workspace `root`. */
export function collect(root: string): Output {
  let start = "";
  let end = "";
  let length = 0;
  let breaks = 0;
  let file: { fd: number; name: string; bytes: number; whole: boolean } | Error | undefined;
  const keep = (piece: string): void => {
    if (file === undefined || file instanceof Error || file.bytes >= FILE_BYTES) {
      if (file !== undefined && !(file instanceof Error)) {
        file.whole = false;
      }
      return;
    }
    try {
      file.bytes += writeSync(file.fd, piece);
    } catch (error) {
      shut(file.fd);
      file = error instanceof Error ? error : new Error(String(error));
    }
  };
  return {
    add(piece) {
      length += piece.length;
      breaks += piece.split("\n").length - 1;
      end = (end + piece).slice(-2 * TAIL);
      if (file !== undefined) {
        keep(piece);
      } else if (length <= SHOWN) {
        start += piece;
      } else {
        // Long from here on: what came so far goes to the file first, then each piece as it comes.
        file = open(root);
        keep(start + piece);
        start = (start + piece).slice(0, SHOWN);
      }
    },
    text() {
      if (file === undefined) {
        return start;
      }
      if (!(file instanceof Error)) {
        shut(file.fd);
      }
      return shortened({ start, end, length, breaks }, file);
    },
  };
}

// A file closed, come what may: it runs while a command's result is handed back, which must not fail.
function shut(fd: number): void {
  try {
    closeSync(fd);
  } catch {
    // Its contents are written; what the close could not do changes nothing shown.
  }
}

type Seen = { start: string; end: string; length: number; breaks: number };

// The start and the end of a long output, with a note between them on what is left out and where.
function shortened(seen: Seen, file: { name: string; whole: boolean } | Error): string {
  // Each part is cut where a line ends, when one does, so that its lines can be counted.
  const startEnd = seen.start.lastIndexOf("\n", HEAD - 1);
  const head = startEnd === -1 ? seen.start.slice(0, HEAD) : seen.start.slice(0, startEnd + 1);
  const tailFrom = seen.end.length - TAIL;
  const lineStart = seen.end.indexOf("\n", tailFrom);
  const tail = lineStart === -1 ? seen.end.slice(tailFrom) : seen.end.slice(lineStart + 1);
  const total = seen.breaks + (seen.end.endsWith("\n") ? 0 : 1);
  const tailLines = tail.split("\n").length - (tail.endsWith("\n") ? 1 : 0);
  const [from, to] = [head.split("\n").length, total - tailLines];
  const counted = startEnd !== -1 && lineStart !== -1;
  let lines = "";
  if (counted) lines = from === to ? `, line ${from}` : `, lines ${from}-${to}`;
  const left = `${seen.length - head.length - tail.length} characters are left out here${lines}`;
  // Put the recovery path before the excerpt. The model may receive a
  // second preview shorter than HEAD, even when the event retains more.
  let where: string;
  if (file instanceof Error) where = `The whole output could not be kept: ${file.message}`;
  else if (file.whole) where = `Full output: ${file.name}`;
  else where = `First ${FILE_BYTES / 1_000_000} MB: ${file.name}`;
  return `[${where}]\n${head.endsWith("\n") ? head : `${head}\n`}[${left}.]\n${tail}`;
}

// A new file for an output, in the folder that keeps them, which loses its oldest files to it.
function open(root: string): { fd: number; name: string; bytes: number; whole: boolean } | Error {
  try {
    const folder = join(root, OUTPUTS);
    mkdirSync(folder, { recursive: true });
    if (!existsSync(join(folder, ".gitignore"))) {
      writeFileSync(join(folder, ".gitignore"), "# Long command outputs kept by Iris.\n*\n");
    }
    const old = readdirSync(folder).filter((name) => name.endsWith(".log")).sort();
    for (const name of old.slice(0, Math.max(0, old.length - KEPT + 1))) {
      rmSync(join(folder, name), { force: true });
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = join(OUTPUTS, `${stamp}-${Math.random().toString(16).slice(2, 6)}.log`);
    return { fd: openSync(join(root, name), "w"), name, bytes: 0, whole: true };
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}
