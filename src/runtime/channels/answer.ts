/**
 * How a line from the person becomes an incoming message, for every channel alike. No word is
 * matched here: what the person wrote is their answer in words, and whether it is a yes to what
 * waits is read later, by the model, in the run it wakes. Only a yes the person chose with a
 * control of the interface is marked at once, and names the request it approves.
 */
import type { Event, Message, Question } from "../types.ts";

/**
 * What `text` is in the conversation `sessionId`, given what the agent still asks. `approves` is
 * true when the person chose yes with a control, not by writing it.
 */
export function lineOf(
  text: string,
  asked: readonly Event[],
  sessionId: string,
  sentAt?: number,
  approves = false,
): { type: "message"; payload: Message; replyTo?: string } {
  // Freeze the local day and zone at intake so later replays see the same message.
  const sent = typeof sentAt === "number" && Number.isFinite(new Date(sentAt).getTime());
  const clock = new Intl.DateTimeFormat("en-GB", {
    weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const stamp = clock.format(sent ? sentAt : Date.now());
  const timeLabel = `Message ${sent ? "sent" : "received"}: ${stamp} (${clock.resolvedOptions().timeZone}).`;
  const here = asked.filter((event) => event.sessionId === sessionId);
  const decision = /^\/(approve|deny)\s+(\S+)$/i.exec(text.trim());
  if (decision) {
    const pending = here.find(event => event.id === decision[2] && (event.payload as Question).calls?.length);
    if (!pending) throw new Error("This request is no longer pending in this conversation.");
    return { type: "message", payload: { text, timeLabel, approves: decision[1]!.toLowerCase() === "approve" },
      replyTo: pending.id };
  }
  const request = here.find((event) => (event.payload as Question).calls !== undefined);
  if (request === undefined || !approves) return { type: "message", payload: { text, timeLabel } };
  return { type: "message", payload: { text, timeLabel, approves: true }, replyTo: request.id };
}
