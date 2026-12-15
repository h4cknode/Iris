/**
 * The observer's server: it reads the log, read-only, and shows it to a page on this machine.
 *
 * It answers on 127.0.0.1 only and to no other name, writes nothing anywhere and sets no agent to
 * work. The page asks for everything once, then listens: when another process writes to the log,
 * what is new or changed is pushed to it.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openWatch } from "../../src/runtime/log/watch.ts";
import type { WatchRun } from "../../src/runtime/log/watch.ts";
import { folder } from "./operations.ts";
import type { Operation } from "./operations.ts";

/** Where the log is, where to answer, and how many days back to read. */
export type ObserverOptions = { home: string; port: number; days: number };

/** A running observer: the address of its page, and how to end it. */
export type Observer = { url: string; stop(): void };

/** How often the log is asked whether anyone wrote to it. */
const LOOK_MS = 400;
/** How often a waiting page is told the server is still there. */
const BEAT_MS = 15_000;
const BATCH = 500;
const PAGE = join(import.meta.dir, "page");
const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
};

type RunOut = {
  id: string; agent: string; session: string; start: number; end: number | null;
  outcome: string | null; error: string | null;
};
type Json = Record<string, unknown>;

const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/** Start the observer. It throws if the log is not there or the port is taken. */
export function observe(options: ObserverOptions): Observer {
  const watch = openWatch(join(options.home, "iris.db"));
  const since = new Date(Date.now() - options.days * 86_400_000).toISOString();
  const names = new Map(watch.agents().map((agent) => [agent.id, agent.name]));
  const nameOf = (id: string): string => names.get(id) ?? id.slice(0, 8);
  const fold = folder(nameOf);
  const start = watch.before(since);
  const ops = new Map<string, Operation>();
  const runs = new Map<string, string>();
  const listeners = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  let last = start;
  let known = -1;

  const runOut = (run: WatchRun): RunOut => ({
    id: run.id, agent: nameOf(run.agent_id), session: run.session_id, start: Date.parse(run.started_at),
    end: run.ended_at === null ? null : Date.parse(run.ended_at), outcome: run.outcome, error: run.error,
  });
  const timers = () =>
    watch.timers().map((timer) => ({
      id: timer.id, agent: nameOf(timer.agent_id), text: timer.text, due: Date.parse(timer.due_at),
      again: timer.again, paused: timer.paused_at !== null,
    }));

  /** Read what the log holds past the last place seen. Returns what is new or changed. */
  function read(): { ops: Operation[]; runs: RunOut[] } {
    for (const agent of watch.agents()) names.set(agent.id, agent.name);
    const changed = new Set<Operation>();
    for (;;) {
      const rows = watch.rows(last, BATCH);
      for (const op of fold.feed(rows)) changed.add(op);
      last = rows.at(-1)?.seq ?? last;
      if (rows.length < BATCH) break;
    }
    for (const op of fold.states(watch.states(start))) changed.add(op);
    for (const op of changed) ops.set(op.id, op);
    const moved: RunOut[] = [];
    for (const run of watch.runs(since)) {
      const out = runOut(run);
      const now = JSON.stringify(out);
      if (runs.get(run.id) === now) continue;
      runs.set(run.id, now);
      moved.push(out);
    }
    return { ops: [...changed], runs: moved };
  }

  function tell(event: string, data: unknown): void {
    const bytes = encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    for (const listener of listeners) {
      try {
        listener.enqueue(bytes);
      } catch {
        // The page went away between two looks: it is no longer told.
        listeners.delete(listener);
      }
    }
  }

  function look(): void {
    try {
      const version = watch.version();
      if (version === known) return;
      known = version;
      const change = read();
      if (change.ops.length === 0 && change.runs.length === 0) return;
      tell("change", { ...change, timers: timers(), seq: last, now: Date.now() });
    } catch (error) {
      // A reading that fails is said, here and on the page, and tried again at the next look.
      const why = error instanceof Error ? error.message : String(error);
      console.error(`observer: the log could not be read: ${why}`);
      tell("trouble", { why });
    }
  }

  /** The whole words of one operation, read from the log when the page asks. */
  function whole(id: string): Json | null {
    const source = fold.source(id);
    const row = source === undefined ? null : watch.row(source.seq);
    if (source === undefined || row === null) return null;
    const payload = JSON.parse(row.payload) as Json;
    const out: Json = { text: payload.text ?? payload.error ?? "" };
    if (source.call !== undefined) {
      const calls = Array.isArray(payload.calls) ? (payload.calls as Json[]) : [];
      out.input = calls.find((call) => call.id === source.call)?.input ?? {};
      delete out.text;
    }
    const result = source.result === undefined ? null : watch.row(source.result);
    if (result !== null) out.output = (JSON.parse(result.payload) as Json).output ?? "";
    return out;
  }

  function stream(): Response {
    let mine: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        mine = controller;
        listeners.add(controller);
        controller.enqueue(encoder.encode("retry: 1500\n\n"));
      },
      cancel() {
        if (mine !== undefined) listeners.delete(mine);
      },
    });
    const headers = { "content-type": "text/event-stream", "cache-control": "no-store" };
    return new Response(body, { headers });
  }

  const files = new Set(readdirSync(PAGE));
  function file(path: string): Response {
    const name = path === "/" ? "index.html" : path.slice(1);
    if (!files.has(name)) return new Response("Not found", { status: 404 });
    const type = TYPES[name.split(".").at(-1) ?? ""] ?? "application/octet-stream";
    return new Response(
      Bun.file(join(PAGE, name)),
      { headers: { "content-type": type, "cache-control": "no-store" } },
    );
  }

  read();
  known = watch.version();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port,
    idleTimeout: 60,
    fetch(request) {
      const url = new URL(request.url);
      // A page of another site may be pointed at this address under a name of its own: only the
      // machine's own names are answered, so that what the log holds is shown to nobody else.
      const host = request.headers.get("host") ?? "";
      if (host !== `127.0.0.1:${server.port}` && host !== `localhost:${server.port}`) {
        return new Response("Forbidden", { status: 403 });
      }
      if (request.method !== "GET") return new Response("Read only", { status: 405 });
      if (url.pathname === "/api/all") {
        const agents = watch.agents().map(({ name, profile, model }) => ({ name, profile, model }));
        const all = [...runs.values()].map((run) => JSON.parse(run) as RunOut);
        const body = { agents, ops: [...ops.values()], runs: all, timers: timers() };
        return json({ ...body, seq: last, since: Date.parse(since), now: Date.now() });
      }
      if (url.pathname === "/api/stream") return stream();
      if (url.pathname === "/api/whole") {
        const found = whole(url.searchParams.get("id") ?? "");
        return found === null ? json({ error: "not in the log" }, 404) : json(found);
      }
      return file(url.pathname);
    },
  });
  const looking = setInterval(look, LOOK_MS);
  const beating = setInterval(() => tell("beat", { now: Date.now() }), BEAT_MS);
  return {
    url: `http://127.0.0.1:${server.port}/`,
    stop() {
      clearInterval(looking);
      clearInterval(beating);
      void server.stop(true);
      watch.close();
    },
  };
}
