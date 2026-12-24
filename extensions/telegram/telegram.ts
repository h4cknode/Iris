/**
 * Telegram as a channel of Iris: one bot, and the one chat of the person it belongs to. It is
 * one file, and longer than most, because the two commands of a channel and the two tools it brings
 * share the bot, the chat and the way Telegram is asked. How what an agent writes is marked for
 * Telegram is in format.ts, and how a picture, a file or a reply reads to an agent in received.ts.
 *
 *   run listen          asks Telegram for what was written to the bot, and prints a line for each.
 *                       A picture, a file or a voice message is fetched and kept in the folder
 *                       `received`, and the line says where. "/stop" ends what an agent is doing
 *   run deliver         is given something to take to the person, and sends it to their chat. A
 *                       "working" shows them that an agent is at work, for a few seconds
 *   run send_photo      is a tool: it sends a picture from the agent's workspace to their chat
 *   run send_document   is a tool: it sends any file from there, as it is and under its own name
 *   run send_voice      is a tool: it sends a recording from there, heard as a voice message
 *
 * Its settings reach it in the environment:
 *
 *   TELEGRAM_TOKEN   the bot's token, from @BotFather
 *   TELEGRAM_AGENT   the Iris agent that answers what is written to the bot. "@name ..." at the
 *                    start of a message reaches another one
 *   TELEGRAM_SUGGESTIONS   optional: on enables follow-up buttons in the paired chat
 *
 * Whose chat it is, is not a setting: nobody types a number. Until a chat is paired the program
 * keeps a code in the file `note`, which Iris shows the person on their own computer. The
 * private chat that sends the code is theirs from then on, and is kept in the file `chat`. To
 * pair another chat, delete that file.
 *
 * Nothing written to the bot is dropped in silence. The person's chat is passed on. Everybody
 * else is told why they are not heard, and so is the person, in the note, when Telegram refuses
 * the bot or cannot be reached.
 *
 * It asks Telegram for news instead of being called by it, so it needs no public address: it
 * works from a laptop. Telegram keeps what was written for a day while nobody asks.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { marked, pieces } from "./format.ts";
import { answering, attached, forwarded, keptLine, lostLine, nameOf } from "./received.ts";
import type { Held, Sent } from "./received.ts";

type Chat = { id: number; type?: string };
type Callback = { id: string; from: { id: number }; data?: string; message?: { chat: Chat; message_id: number } };
type Update = { update_id: number; message?: Sent & { chat: Chat; date?: number }; callback_query?: Callback };
type Outgoing = { id: string; agent: string; type: string; text: string };
// What a tool that sends a file is asked: which file, and a line to go with it.
type Asked = { path?: unknown; caption?: unknown };
// The bot's name, the code that pairs a chat with it, and until when no code is taken.
type Pairing = { bot: string; code: string; restUntil: number };

const API = process.env.TELEGRAM_API ?? "https://api.telegram.org";
const TOKEN = process.env.TELEGRAM_TOKEN ?? "";
const AGENT = process.env.TELEGRAM_AGENT ?? "";
// How long one question to Telegram may stay open, and the longest text it takes in one message.
const WAIT_SECONDS = 50;
const LONGEST = 4096;
// The longest line Telegram takes with a file, and the largest picture and the largest file it
// takes from a bot, in megabytes. A picture is told by how its file begins, not by its name.
const CAPTION = 1024;
type Upload = { field: "photo" | "document" | "voice"; method: string; label: string; maxMB: number };
const UPLOADS = new Map<string, Upload>([
  ["send_photo", { field: "photo", method: "sendPhoto", label: "picture", maxMB: 10 }],
  ["send_document", { field: "document", method: "sendDocument", label: "file", maxMB: 50 }],
  ["send_voice", { field: "voice", method: "sendVoice", label: "voice message", maxMB: 50 }],
]);
// The largest file a bot may fetch from Telegram, in megabytes.
const FETCHED = 20;
const BEGINS = { png: [137, 80, 78, 71, 13, 10, 26, 10], jpg: [255, 216, 255], ogg: [79, 103, 103, 83] };
// What Telegram plays as a voice message, and how a recording is made into one.
const AS_VOICE = "ffmpeg -i <recording> -c:a libopus -b:a 32k <name>.ogg";
// How long Telegram is left alone after it could not be asked, and codes after a wrong one.
const RETRY_MS = 10_000;
const REST_MS = 60_000;
// The files the program keeps in its folder in Iris's home: the place it has reached in what
// was written to the bot, the person's chat, and what it has to say to the person.
const HOME = process.env.EXTENSION_DIR ?? import.meta.dir;
const PLACE = join(HOME, "offset");
const CHAT = join(HOME, "chat");
const NOTE = join(HOME, "note");
// The number of the last message sent to the person, and the folder for what they send.
const LAST = join(HOME, "last");
const SUGGESTIONS = process.env.TELEGRAM_SUGGESTIONS === "on";
const BUTTON = "iris:suggestion";
const ORIGIN = join(HOME, "suggestion-origin");
type Origin = { chat: string; message: number; event: string; agent: string };
function origin(): Origin | undefined {
  try { return JSON.parse(readFileSync(ORIGIN, "utf8")) as Origin; } catch { return undefined; }
}
const RECEIVED = join(HOME, "received");

const IN_IRIS = "open Iris and press e, or run: iris extensions";
const YES = "\n\nReply yes to let it run. Anything else is your answer, and it does not run.";
const WHO = `\n\nStart a message with @name to reach one of them, or choose who answers here: ${IN_IRIS}`;
const SOMEBODYS = "This bot is somebody's own, and answers only them.";
const UNPAIRED =
  "This bot is not paired with a chat yet. If it is yours, send here the code that Iris shows " +
  `on your computer: ${IN_IRIS}`;
const PRIVATE = "This bot is paired from a private chat with it, not from a group.";
const WRONG = "That is not the code. Iris shows a new one now: send that one, in a minute.";
const RESTING = "A wrong code was sent a moment ago. Wait a minute, then send the code Iris shows now.";
const YOURS = `This chat is paired with Iris now. Write here, and ${AGENT} answers.`;
const ONLY_TEXT = "I can read words, pictures, files and voice messages, and this is none of them.";
// What ends the work an agent is doing now: the bot's own agent, or the one named after it.
const STOP = /^\/(?:stop|ferma)(?:@\w+)?(?:\s+@?([\w-]+))?$/i;
const MENU = [{ command: "stop", description: "Stop what the agent is doing now" }];

// What the note says now, so that it is written only when it changes.
let noted = "";

// Why a command could not go on, in one line, for whoever reads Iris's log and the note. Not
// zero: a delivery is tried again, and a listener is started again.
function fail(error: unknown): never {
  console.error(messageOf(error));
  process.exit(1);
}
const command = process.argv[2];
const upload = UPLOADS.get(command ?? "");
if (command === "listen") {
  await listen().catch(fail);
} else if (command === "deliver") {
  await deliver(JSON.parse(await Bun.stdin.text()) as Outgoing).catch(fail);
} else if (upload) {
  await sendFile(upload, JSON.parse(await Bun.stdin.text()) as Asked).catch(fail);
} else {
  console.error(`telegram has no command "${command ?? ""}"`);
  process.exit(2);
}

async function listen(): Promise<void> {
  // Asking for the bot's own name also proves the token, before anything is listened for.
  const { username } = await patiently<{ username: string }>("getMe", {});
  const pairing: Pairing = { bot: username, code: "", restUntil: 0 };
  // The commands Telegram offers when the person types "/". A bot that could not say them still listens.
  await ask("setMyCommands", { commands: MENU }).catch((error: unknown) => console.error(messageOf(error)));
  let offset = existsSync(PLACE) ? Number(readFileSync(PLACE, "utf8")) || 0 : 0;
  // A chat that is not the person's is told so once, not at every message it sends.
  const told = new Set<string>();
  for (;;) {
    standing(pairing);
    const asked = { timeout: WAIT_SECONDS, offset, allowed_updates: ["message", "callback_query"] };
    for (const update of await patiently<Update[]>("getUpdates", asked)) {
      await heard(update, pairing, told);
      // Kept after the line is printed: at worst a line is said twice, and Iris records it once.
      offset = update.update_id + 1;
      writeFileSync(PLACE, String(offset));
    }
  }
}

// One thing written to the bot. From the person's chat it is passed on. From anywhere else it is
// not, and whoever wrote it is told why.
async function heard(update: Update, pairing: Pairing, told: Set<string>): Promise<void> {
  if (update.callback_query) {
    const tap = update.callback_query;
    const chat = owner();
    const ref = origin();
    const valid = SUGGESTIONS && tap.data === BUTTON && ref && chat === ref.chat &&
      tap.message?.chat.type === "private" && String(tap.message.chat.id) === chat &&
      String(tap.from.id) === chat && tap.message.message_id === ref.message && lastSent() === ref.message;
    if (valid) console.log(JSON.stringify({ agent: ref.agent, text: "", suggestionFor: ref.event }));
    await ask("answerCallbackQuery", { callback_query_id: tap.id }).catch(() => {});
    if (valid) await ask("editMessageReplyMarkup", { chat_id: chat, message_id: ref.message,
      reply_markup: { inline_keyboard: [] } }).catch(() => {});
    return;
  }
  const message = update.message;
  if (message === undefined) {
    return;
  }
  const chat = String(message.chat.id);
  const text = message.text?.trim() ?? "";
  const reply = (words: string): Promise<void> =>
    ask("sendMessage", { chat_id: chat, text: words }).then(
      () => {},
      (error: unknown) => console.error(messageOf(error)),
    );
  const paired = owner();
  if (chat === paired) {
    const came = attached(message);
    // The words that come with a picture or a file are the person's words too.
    const words = text === "" ? (message.caption?.trim() ?? "") : text;
    if (words === "/start" || (words === "" && came === null)) {
      return reply(words === "" ? ONLY_TEXT : YOURS);
    }
    // What somebody else wrote is no command, and names no agent.
    const passed = forwarded(message);
    const stop = passed === "" ? STOP.exec(words) : null;
    if (stop !== null) {
      // Iris ends the run if there is one. Said here at once, either way: the person asked.
      const who = stop[1] ?? AGENT;
      console.log(JSON.stringify({ agent: who, text: "", stop: true, id: String(update.update_id) }));
      return reply(`${who} is asked to stop what it is doing now. What you write next it reads as usual.`);
    }
    // "@name ..." is for the agent of that name. Anything else is for the bot's own agent.
    const named = passed === "" ? /^@([\w-]+)\s+([\s\S]+)$/.exec(words) : null;
    const file = came === null ? "" : await kept(came, update.update_id, reply);
    const said = [answering(message, lastSent()), passed, file, named?.[2] ?? words];
    const all = said.filter((part) => part !== "").join("\n");
    const sentAt = typeof message.date === "number" ? message.date * 1000 : undefined;
    const line = { agent: named?.[1] ?? AGENT, text: all, id: String(update.update_id), sentAt };
    console.log(JSON.stringify(line));
    return;
  }
  // A chat that can never be the person's is told why once, however much is written there.
  const once = async (words: string, logged?: string): Promise<void> => {
    if (!told.has(chat)) {
      told.add(chat);
      if (logged !== undefined) {
        console.error(logged);
      }
      await reply(words);
    }
  };
  if (paired !== "") {
    return once(SOMEBODYS, "somebody else wrote to the bot, and was told that it answers only its person");
  }
  if (message.chat.type !== undefined && message.chat.type !== "private") {
    return once(PRIVATE);
  }
  // No chat is paired yet: the private chat that sends the code Iris shows becomes the person's.
  const guess = text.replace(/\s/g, "");
  if (!/^\d{8}$/.test(guess)) {
    return reply(UNPAIRED);
  }
  if (Date.now() < pairing.restUntil) {
    return reply(RESTING);
  }
  if (guess !== pairing.code) {
    // One guess a minute, each at a code never shown before: it cannot be found by trying.
    console.error("a wrong pairing code was sent to the bot");
    pairing.restUntil = Date.now() + REST_MS;
    pairing.code = "";
    standing(pairing);
    return reply(WRONG);
  }
  writeFileSync(CHAT, chat);
  standing(pairing);
  return reply(YOURS);
}

async function deliver(outgoing: Outgoing): Promise<void> {
  const chat = owner();
  if (chat === "") {
    throw new Error("no chat is paired with the bot yet: send it the code that Iris shows");
  }
  if (outgoing.type === "suggestion") {
    const ref = origin();
    if (SUGGESTIONS && ref?.chat === chat && ref.event === outgoing.id && ref.message === lastSent()) {
      await ask("editMessageReplyMarkup", { chat_id: chat, message_id: ref.message,
        reply_markup: { inline_keyboard: [[{ text: outgoing.text, callback_data: BUTTON }]] } });
    }
    return;
  }
  // Iris itself, and no agent. Without an id it answers what was just written here: nobody has the
  // name a message was for. With one it says that agents cannot work, or can again.
  if (outgoing.type === "notice") {
    await ask("sendMessage", { chat_id: chat, text: `${outgoing.text}${outgoing.id === "" ? WHO : ""}` });
    return;
  }
  // An agent has in hand what the person wrote here: Telegram shows it for a few seconds.
  if (outgoing.type === "working") {
    await ask("sendChatAction", { chat_id: chat, action: "typing" });
    return;
  }
  const from = outgoing.agent === AGENT ? "" : `${outgoing.agent}: `;
  const text = `${from}${outgoing.text}${outgoing.type === "request" ? YES : ""}`;
  let message: number | undefined;
  for (const piece of pieces(text, LONGEST)) message = await sendText(chat, piece);
  if (SUGGESTIONS && outgoing.type === "message" && message) {
    // A missing button must never make the outbox retry a message Telegram already received.
    try {
      writeFileSync(ORIGIN, JSON.stringify({ chat, message, event: outgoing.id, agent: outgoing.agent }), { mode: 0o600 });
    } catch { console.error("Could not keep the reply for a suggestion."); }
  }
}

// One message of what an agent said. Marks Telegram can show go as its HTML. Should Telegram not
// take that reading of it, the text goes as it was written: what was said must arrive, marked or
// not. Anything else it refuses is a refusal, as before.
async function sendText(chat: string, text: string): Promise<number | undefined> {
  const html = marked(text);
  // The number of what was sent last is kept: a reply to it needs no saying what it answers.
  const sent = (message: { message_id?: number }) => {
    writeFileSync(LAST, String(message.message_id ?? ""));
    return message.message_id;
  };
  if (html !== null) {
    try {
      return sent(await ask("sendMessage", { chat_id: chat, text: html, parse_mode: "HTML" }));
    } catch (error) {
      if (!messageOf(error).includes("Bad Request")) {
        throw error;
      }
    }
  }
  return sent(await ask("sendMessage", { chat_id: chat, text }));
}

// The number of the last message sent to the person, when one was.
function lastSent(): number | null {
  const last = existsSync(LAST) ? Number(readFileSync(LAST, "utf8")) : 0;
  return last > 0 ? last : null;
}

// Fetch what came with a message and keep it in the extension's own folder. What this returns is
// what the agent reads of it. One that cannot be kept is not dropped in silence: the person is
// told in the chat, and the agent in the line.
async function kept(
  came: { what: string; file: Held },
  update: number,
  reply: (words: string) => Promise<void>,
): Promise<string> {
  try {
    if ((came.file.file_size ?? 0) > FETCHED * 1_000_000) {
      throw new Error(`it is larger than the ${FETCHED} MB a bot may fetch`);
    }
    const held = await ask<{ file_path?: string }>("getFile", { file_id: came.file.file_id });
    const from = held.file_path ?? "";
    // What goes wrong in fetching is said in words of its own: the address holds the token.
    const address = `${API}/file/bot${TOKEN}/${from}`;
    const fetched = await fetch(address, { signal: AbortSignal.timeout(110_000) }).catch(() => null);
    if (from === "" || fetched === null || !fetched.ok) {
      throw new Error("Telegram did not hand it over");
    }
    mkdirSync(RECEIVED, { recursive: true, mode: 0o700 });
    const path = join(RECEIVED, nameOf(update, came.file, from));
    await Bun.write(path, fetched);
    return keptLine(came.what, path);
  } catch (error) {
    const why = messageOf(error);
    console.error(`${came.what} from the person could not be kept: ${why}`);
    await reply(`I could not take ${came.what} you sent: ${why}.`);
    return lostLine(came.what, why);
  }
}

// The two tools: send the person a picture, shown as one, or any file, as it is and under its own
// name. Only from the agent's workspace, and only to the chat that is paired. The file is uploaded
// as it is: nothing is fetched from an address. What this prints is what the agent is told.
async function sendFile({ field, method, label, maxMB }: Upload, asked: Asked): Promise<void> {
  const chat = owner();
  if (chat === "") {
    throw new Error("no chat is paired with the bot yet: send it the code that Iris shows");
  }
  const caption = typeof asked.caption === "string" ? asked.caption.trim() : "";
  if (caption.length > CAPTION) {
    throw new Error(`the line with a file is at most ${CAPTION} characters, not ${caption.length}`);
  }
  const path = inWorkspace(typeof asked.path === "string" ? asked.path.trim() : "");
  const file = Bun.file(path);
  if (file.size === 0 || file.size > maxMB * 1_000_000) {
    throw new Error(`a ${label} is at least one byte and at most ${maxMB} MB`);
  }
  let name = basename(path);
  const start = [...new Uint8Array(await file.slice(0, 8).arrayBuffer())];
  const begins = (kind: number[]): boolean => kind.every((byte, at) => start[at] === byte);
  if (field === "voice") {
    // Telegram plays as a voice message only what is Opus in an OGG file: anything else it would
    // show as a file to download, which is not what was asked for.
    if (!begins(BEGINS.ogg)) {
      throw new Error(`a voice message is an OGG file encoded with Opus. Make one first: ${AS_VOICE}`);
    }
    name = "voice.ogg";
  }
  if (field === "photo") {
    if (begins(BEGINS.png)) name = "picture.png";
    else if (begins(BEGINS.jpg)) name = "picture.jpg";
    else throw new Error("only a PNG or a JPEG picture can be sent as one: send anything else as a document");
  }
  const form = new FormData();
  form.set("chat_id", chat);
  form.set(field, file, name);
  if (caption !== "") {
    form.set("caption", caption);
  }
  await ask(method, form);
  console.log(`Sent: the ${label} is in their Telegram chat.`);
}

// The file a path names, when it is in the folder this runs in, which is the agent's workspace.
// One that leads out of it, by its own parts or through a link, is refused: the tool reaches no
// further than the agent's reading does.
function inWorkspace(path: string): string {
  const root = realpathSync(process.cwd());
  const file = resolve(root, path);
  if (path === "" || !existsSync(file)) {
    throw new Error(`there is no file at "${path}": give a path in your workspace`);
  }
  const real = realpathSync(file);
  if (!real.startsWith(root + sep)) {
    throw new Error(`${path} is outside your workspace`);
  }
  if (!statSync(real).isFile()) {
    throw new Error(`${path} is a folder, not a file`);
  }
  return real;
}

// The person's chat, or nothing while no chat is paired.
function owner(): string {
  return existsSync(CHAT) ? readFileSync(CHAT, "utf8").trim() : "";
}

// Say in the note how the pairing stands. While no chat is paired that is a code: only somebody
// at the person's own computer can read it, which is what makes the chat that sends it theirs.
// Once a chat is paired there is no code, and no way in for anybody else.
function standing(pairing: Pairing): void {
  if (owner() !== "") {
    pairing.code = "";
    say(`Paired with your chat. Write to @${pairing.bot} in Telegram, and ${AGENT} answers.`);
    return;
  }
  if (pairing.code === "") {
    const drawn = (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % 100_000_000;
    pairing.code = String(drawn).padStart(8, "0");
  }
  const code = `${pairing.code.slice(0, 4)} ${pairing.code.slice(4)}`;
  say(`To finish, write to @${pairing.bot} in Telegram and send it this code: ${code}`);
}

// What the person reads on their own computer, where Iris lists its extensions.
function say(note: string): void {
  if (note !== noted) {
    writeFileSync(NOTE, `${note}\n`, { mode: 0o600 });
    noted = note;
  }
}

// Ask Telegram until it answers. While it does not, the note and the log say why, once, and it
// is asked again after a pause: a token that is wrong, or a network that is down, is not suffered
// in silence.
async function patiently<T>(method: string, body: Record<string, unknown>): Promise<T> {
  for (let failing = false; ; failing = true) {
    try {
      return await ask<T>(method, body);
    } catch (error) {
      if (!failing) {
        const refused = error instanceof Error && error.cause === "refused";
        const then = refused
          ? "If the token is wrong, give it again: @BotFather shows it for your bot."
          : "It is tried again by itself.";
        console.error(messageOf(error));
        say(`Telegram ${refused ? "refuses the bot" : "cannot be reached"}: ${messageOf(error)}\n${then}`);
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

// Ask Telegram one thing. It answers with a result, or with why not.
async function ask<T>(method: string, body: Record<string, unknown> | FormData): Promise<T> {
  // A form, which carries a file, says what it is by itself. Anything else goes as JSON.
  const form = body instanceof FormData;
  const response = await fetch(`${API}/bot${TOKEN}/${method}`, {
    method: "POST",
    headers: form ? undefined : { "content-type": "application/json" },
    body: form ? body : JSON.stringify(body),
    // A file may take long to go up: it is given nearly as long as Iris gives a tool.
    signal: AbortSignal.timeout((form ? 110 : WAIT_SECONDS + 20) * 1000),
  });
  const answer = (await response.json()) as { ok: boolean; result?: T; description?: string };
  if (!answer.ok || answer.result === undefined) {
    const why = `${method} was refused: ${answer.description ?? response.status}`;
    throw new Error(why, { cause: "refused" });
  }
  return answer.result;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
