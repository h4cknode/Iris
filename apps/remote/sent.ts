/**
 * What the person sends from the device that is not words: a picture or a file. It is kept in the
 * agent's workspace, and the agent is told so in a line of the message, as a channel does: it
 * reads words, and opens the file when it needs what is in it. Pure: keeping a file is received.ts.
 */

/** A file the device sent ahead of a message: the device's own id for it, and its name there. */
export type Sent = { id: string; name: string };
/** A file as a message names it: where it is kept, and whether it is a picture. */
export type Kept = { name: string; path: string; picture: boolean };

/** The most files one message brings. */
export const MOST_FILES = 6;
const PICTURES = /\.(png|jpe?g|gif|webp|heic)$/i;
// "Phone" is how the line began before any device could connect: the log still holds those.
const LINE = new RegExp(String.raw`^\[(?:Iris app|Phone): the person sent a (?:picture|file) ` +
  String.raw`named "([^"\n]*)"\. ` +
  String.raw`It is kept at (.+?): you have not[^\]\n]*\]$`, "gm");

/** The name a file is kept under: the device's id for it, then its own name with nothing odd in it. */
export function nameOf(file: Sent): string {
  if (!/^[\w-]{6,64}$/.test(file.id)) throw new Error("A file needs an id of letters and digits.");
  const own = file.name.replace(/[^\w.-]+/g, "_").replace(/^\.+/, "").slice(-80);
  return `${file.id}-${own === "" ? "file" : own}`;
}

/** How a file that was kept reads to the agent, which has not seen it. */
export function keptLine(name: string, path: string): string {
  const what = PICTURES.test(name) ? "picture" : "file";
  const shown = name.replace(/["\n]/g, "_");
  const unseen = "you have not seen it, so open the file if you need what is in it";
  return `[Iris app: the person sent a ${what} named "${shown}". It is kept at ${path}: ${unseen}.]`;
}

/** What a message of the person says in words, and the files it names. */
export function sentIn(text: string): { text: string; files: Kept[] } {
  const files: Kept[] = [];
  const words = text.replace(LINE, (_line, name: string, path: string) => {
    files.push({ name, path, picture: PICTURES.test(name) });
    return "";
  });
  return { text: files.length === 0 ? text : words.trim(), files };
}
