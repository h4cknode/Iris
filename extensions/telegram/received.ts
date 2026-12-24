/**
 * What the person sends that is not words alone: a picture, a file, a voice message, or a reply
 * to something said earlier. An agent reads text, so each is put into words for it: what came and
 * where it was kept, and what the person is answering. Every such line says it is Telegram
 * speaking, because it arrives among the person's own words and is not one of them.
 *
 * Pure: fetching a file and keeping it is telegram.ts.
 */

/** A file Telegram holds for a message. */
export type Held = { file_id: string; file_name?: string; file_size?: number; duration?: number };

/** The parts of a message that are read here. */
export type Sent = {
  message_id?: number;
  text?: string;
  caption?: string;
  photo?: Held[];
  document?: Held;
  voice?: Held;
  audio?: Held;
  video?: Held;
  video_note?: Held;
  animation?: Held;
  reply_to_message?: { message_id?: number; text?: string; caption?: string; from?: { is_bot?: boolean } };
  quote?: { text?: string };
  from?: { id?: number };
  forward_origin?: Origin;
};
/** Who wrote what the person passes on: somebody, somebody who hides their account, a group or a channel. */
type Origin = {
  sender_user?: { id?: number; first_name?: string; last_name?: string };
  sender_user_name?: string;
  sender_chat?: { title?: string };
  chat?: { title?: string };
};

// How much of an earlier message is repeated to say which one is being answered, and of a name.
const QUOTED = 300;
const NAMED = 60;

/**
 * That the person passed this on and somebody else wrote it. Empty for words of their own, an earlier
 * message of theirs included. Without it, what a stranger asks for would read as asked by the person.
 */
export function forwarded({ forward_origin: from, from: person }: Sent): string {
  const user = from?.sender_user;
  if (from === undefined || (user?.id !== undefined && user.id === person?.id)) return "";
  const known = user ? [user.first_name, user.last_name].filter((each) => each).join(" ")
    : from.sender_user_name ?? (from.sender_chat ?? from.chat)?.title ?? "";
  // The name is the stranger's to choose.
  const name = known.replace(/[\s"“”[\]]+/g, " ").trim().slice(0, NAMED);
  return `[Telegram: the person forwards this. ${name === "" ? "Somebody else" : `"${name}"`} wrote it, ` +
    "and not the person]";
}

/** What came with a message, in a few words, and the file Telegram holds for it. Null for words alone. */
export function attached(message: Sent): { what: string; file: Held } | null {
  // A picture comes in several sizes, the largest last. An animation comes as a document too.
  const picture = message.photo?.at(-1);
  if (picture !== undefined) {
    return { what: "a picture", file: picture };
  }
  if (message.voice !== undefined) {
    const lasting = message.voice.duration === undefined ? "" : ` of ${message.voice.duration} seconds`;
    return { what: `a voice message${lasting}`, file: message.voice };
  }
  const moving = message.animation ?? message.video ?? message.video_note;
  if (moving !== undefined) {
    return { what: "a video", file: moving };
  }
  if (message.audio !== undefined) {
    return { what: "an audio file", file: message.audio };
  }
  if (message.document !== undefined) {
    const named = message.document.file_name === undefined ? "" : ` named "${message.document.file_name}"`;
    return { what: `a file${named}`, file: message.document };
  }
  return null;
}

/**
 * The name a received file is kept under: the number of what brought it, then its own name with
 * nothing in it but letters, digits, dots and dashes. `path` is where Telegram holds it, which
 * names a file that has no name of its own.
 */
export function nameOf(update: number, file: Held, path: string): string {
  const own = file.file_name ?? path.split("/").at(-1) ?? "file";
  return `${update}-${own.replace(/[^\w.-]+/g, "_").slice(-80)}`;
}

/** How a file that was kept reads to the agent, which has not seen it. */
export function keptLine(what: string, path: string): string {
  const unseen = "you have not seen it, so open the file if you need what is in it";
  return `[Telegram: the person sent ${what}. It is kept at ${path}: ${unseen}.]`;
}

/** How a file that could not be kept reads to the agent. The person was told as well. */
export function lostLine(what: string, why: string): string {
  return `[Telegram: the person sent ${what}, which could not be kept: ${why}. They were told so.]`;
}

/**
 * What the person is answering, when the agent would not know: a reply to anything but the last
 * thing sent to them, or to a part of it they picked out. A plain reply to the last message says
 * nothing here, so that a bare "yes" to a question stays a bare "yes".
 */
export function answering(message: Sent, last: number | null): string {
  const to = message.reply_to_message;
  const picked = message.quote?.text?.trim() ?? "";
  if (to === undefined || (picked === "" && to.message_id === last)) {
    return "";
  }
  const words = picked === "" ? (to.text ?? to.caption ?? "").trim() : picked;
  if (words === "") {
    return "";
  }
  const theirs = to.from?.is_bot !== true;
  const whose = theirs ? "their own earlier message" : "what was said to them here earlier";
  const shown = words.length > QUOTED ? `${words.slice(0, QUOTED - 1)}…` : words;
  return `[Telegram: the person is replying to ${whose}: "${shown}"]`;
}
