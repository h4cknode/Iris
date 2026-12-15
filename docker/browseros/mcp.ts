/** MCP transport and the session handles shared by separate Iris tool invocations. */
import { Database } from "bun:sqlite";
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync } from "node:fs";
import { join } from "node:path";

export type Session = { key: string; transport: string; protocol: string; endpoint: string };
export type Reply = {
  content?: { type: string; text?: string }[];
  structuredContent?: Record<string, any>;
  isError?: boolean;
};
type Wire = { id: string; result?: any; error?: { message: string } };
const endpoint = new URL("http://127.0.0.1:9010/mcp");
export const extensionDir = process.env.EXTENSION_DIR || import.meta.dir;
const store = join(extensionDir, ".sessions.sqlite");
process.umask(0o077);
const db = new Database(store, { create: true });
chmodSync(store, 0o600);
db.exec(
  "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS sessions (key TEXT PRIMARY KEY, transport TEXT NOT NULL, protocol TEXT NOT NULL, endpoint TEXT NOT NULL, used INTEGER NOT NULL)",
);
export const summary = (r: Reply) =>
  (r.content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");
async function eventReply(response: Response, id: string): Promise<Wire> {
  if (!response.headers.get("content-type")?.includes("text/event-stream"))
    return (await response.json()) as Wire;
  if (!response.body) throw Error("Empty MCP response.");
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() + "\n\n" : decoder.decode(value, { stream: true });
      let end: RegExpExecArray | null;
      while ((end = /\r?\n\r?\n/.exec(buffer))) {
        const event = buffer.slice(0, end.index);
        buffer = buffer.slice(end.index + end[0].length);
        const data = event
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        const message = JSON.parse(data) as Wire;
        if (message.id === id) return message;
      }
      if (done) throw Error("BrowserOS closed the stream before answering.");
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export async function rpc(s: Session, method: string, params: object = {}) {
  const notify = method.startsWith("notifications/"),
    id = randomUUID();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (s.transport) {
    headers["Mcp-Session-Id"] = s.transport;
    headers["MCP-Protocol-Version"] = s.protocol;
  }
  let response: Response;
  const signal = AbortSignal.timeout(method === "tools/call" ? 110_000 : 30_000);
  try {
    response = await fetch(s.endpoint, {
      ...(process.env.IRIS_BROWSER_SOCKET ? { unix: process.env.IRIS_BROWSER_SOCKET } : {}),
      method: "POST",
      headers,
      redirect: "error",
      signal,
      body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id }), method, params }),
    });
  } catch {
    if (signal.aborted)
      throw Error("BrowserOS did not answer in time. Check the outcome before repeating an action.");
    throw Error("Cannot reach the BrowserOS Neo service in this container.");
  }
  if (!response.ok) {
    if (s.transport && (response.status === 404 || response.status === 410)) {
      db.query("DELETE FROM sessions WHERE key=?").run(s.key);
      throw Error("The browser session has ended. List tabs again to get a current page handle.");
    }
    throw Error(
      "BrowserOS returned HTTP " + response.status + ". Open BrowserOS neo and check its local MCP address.",
    );
  }
  if (notify) {
    await response.body?.cancel();
    return;
  }
  const reply = await eventReply(response, id);
  if (reply.id !== id || reply.error) throw Error(reply.error?.message || "Mismatched MCP response.");
  if (method === "initialize") s.transport = response.headers.get("Mcp-Session-Id") ?? "";
  return reply.result;
}
export async function newSession(): Promise<Session> {
  const s = {
    key: randomBytes(6).toString("hex"),
    transport: "",
    protocol: "2025-03-26",
    endpoint: endpoint.href,
  };
  const hello = await rpc(s, "initialize", {
    protocolVersion: s.protocol,
    capabilities: {},
    clientInfo: { name: "iris", version: "1" },
  });
  if (!s.transport || typeof hello?.protocolVersion !== "string")
    throw Error("This endpoint did not establish a BrowserOS MCP session.");
  s.protocol = hello.protocolVersion;
  await rpc(s, "notifications/initialized");
  db.query("DELETE FROM sessions WHERE used < unixepoch()-2592000").run();
  db.query("INSERT INTO sessions VALUES (?,?,?,?,unixepoch())").run(
    s.key,
    s.transport,
    s.protocol,
    s.endpoint,
  );
  return s;
}
export function fromHandle(handle: string) {
  const m = /^([a-f0-9]{12})\.(\d{1,10})$/.exec(handle);
  if (!m?.[1]) throw Error("Select a page handle from browser_tabs or browser_open.");
  return { s: sessionByKey(m[1]), page: Number(m[2]) };
}
export function sessionByKey(key: string): Session {
  const s = db
    .query("SELECT * FROM sessions WHERE key=? AND endpoint=?")
    .get(key, endpoint.href) as Session | null;
  if (!s) throw Error("Page handle expired. List tabs again.");
  db.query("UPDATE sessions SET used=unixepoch() WHERE key=?").run(s.key);
  return s;
}

export function closeSessions(): void {
  db.close();
}
