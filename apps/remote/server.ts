/**
 * The door devices come in by: a server that shows an agent's conversation and takes what the person
 * writes, on the local network and on a private VPN. An agent may run commands on this machine, so
 * nobody is let in for being on the same network: the first time, the person is asked at the
 * computer, and the device keeps the key it is given. It answers private addresses only.
 */
import type { ServerWebSocket } from "bun";
import type { Iris } from "../../src/runtime/iris.ts";
import { addresses, isPrivate } from "./addresses.ts";
import { configure } from "./config.ts";
import { follow, MOST, sessionOf } from "./follow.ts";
import type { Following } from "./follow.ts";
import { holds } from "./jobs.ts";
import { textOf } from "./messages.ts";
import { sentIn } from "./sent.ts";
import { markOf, PORT } from "./place.ts";
import type { RemotePlace } from "./place.ts";
import type { AgentRow, Ask, SentFile, Tell } from "./protocol.ts";

// How often an open conversation is looked at, and how often the list of agents.
const LOOK_MS = 150;
const LIST_MS = 1_000;
// How many messages are handed over when a device does not say.
const PAGE = 60;
// How long the person at the computer has to answer, and how long a refused address is left out.
const PATIENCE_MS = 120_000;
const REFUSED_MS = 60_000;
const OUT = "This device is no longer connected to Iris.";
type Line = { address: string; mark?: string; chat?: Following; listed: string; asking?: AbortController };
type Socket = ServerWebSocket<Line>;

/** What the server works with. `say` is given a line for each thing worth keeping in the log file. */
export type Door = { iris: Iris; place: RemotePlace; say(line: string): void };

/** Open the door. Returns the port it answers at. */
export function openDoor({ iris, place, say }: Door): { port: number; close(): void } {
  const computer = iris.host.name();
  const lines = new Set<Socket>();
  const refused = new Map<string, number>();
  let asking = false;

  const tell = (socket: Socket) => (what: Tell): void => void socket.send(JSON.stringify(what));

  function welcome(socket: Socket, mark: string, key?: string): void {
    socket.data.mark = mark;
    lines.add(socket);
    tell(socket)({ type: "welcome", computer, id: place.id(), also: addresses(), key });
    list(socket, rows());
  }
  function refuse(socket: Socket, why: string): void {
    tell(socket)({ type: "refused", why, id: place.id() });
    socket.close();
  }

  // Ask the person at this computer, on its screen. A machine with none is answered with
  // `iris remote allow`, which counts while the question is on the screen too.
  async function allowed(device: string, address: string, signal: AbortSignal): Promise<boolean> {
    const over = AbortSignal.any([signal, AbortSignal.timeout(PATIENCE_MS)]);
    const shown = new AbortController();
    const text = `“${device}” (${address}) wants to talk to your agents, now and from any network. ` +
      "It will be able to give them work, create them and change them as you do, commands included. " +
      "If this is not you, do not allow it.";
    let answer: boolean | null = null;
    void iris.host.confirm({ title: "Iris", text, yes: "Allow", no: "Don't allow" },
      AbortSignal.any([over, shown.signal])).then((said) => { answer = said; });
    while (answer === null && !over.aborted) {
      if (place.takeAllowed()) answer = true;
      else await Bun.sleep(250);
    }
    shown.abort();
    return answer === true && !signal.aborted;
  }

  async function hello(socket: Socket, device: string, key?: string): Promise<void> {
    const { address } = socket.data;
    if (key !== undefined) {
      // One that was forgotten is told so. Asking for it again is for its person to start.
      const mark = markOf(key);
      if (place.known(mark)) return welcome(socket, mark);
      say(`${device} (${address}) has a key that is not known here: it was turned away`);
      return refuse(socket, OUT);
    }
    if (asking) return refuse(socket, "The computer is asking about another device. Try again shortly.");
    const until = refused.get(address) ?? 0;
    if (until > Date.now()) return refuse(socket, "Not allowed. Try again in a minute.");
    asking = true;
    socket.data.asking = new AbortController();
    say(`${device} (${address}) asks to come in`);
    tell(socket)({ type: "waiting", computer });
    try {
      if (await allowed(device, address, socket.data.asking.signal)) {
        const given = place.admit(device, address);
        say(`${device} (${address}) was let in`);
        welcome(socket, markOf(given), given);
      } else if (!socket.data.asking.signal.aborted) {
        refused.set(address, Date.now() + REFUSED_MS);
        say(`${device} (${address}) was not let in`);
        refuse(socket, `It was not allowed on ${computer}.`);
      }
    } finally {
      asking = false;
    }
  }

  function rows(): AgentRow[] {
    return iris.agents().map((agent) => {
      const sessionId = sessionOf(iris, agent.id);
      const scope = { agentId: agent.id, sessionId };
      const last = iris.events({ ...scope, type: "message", last: 1 })[0];
      const run = iris.runs(agent.id, 1).at(-1);
      const alive = run !== undefined && run.endedAt === null && Date.parse(run.leaseUntil) > Date.now();
      return {
        id: agent.id, name: agent.name, about: agent.mission.replace(/\s+/g, " ").slice(0, 140),
        last: !last ? null
          : { text: said(textOf(last)).slice(0, 200), at: last.at, seq: last.seq, mine: last.kind === "in" },
        busy: !alive ? null : run.sessionId === sessionId ? "here" : "elsewhere",
        asks: iris.asked(agent.id).some((question) => question.sessionId === sessionId),
        job: holds(iris, agent.id),
      };
    });
  }
  function list(socket: Socket, agents: AgentRow[]): void {
    const text = JSON.stringify(agents);
    if (socket.data.listed === text) return;
    socket.data.listed = text;
    tell(socket)({ type: "agents", agents });
  }

  function heard(socket: Socket, ask: Ask): void {
    if (ask.type === "ping") return tell(socket)({ type: "pong" });
    if (ask.type === "hello") {
      if (socket.data.mark !== undefined || socket.data.asking) return;
      const device = ask.device.replace(/[\p{C}“”]/gu, "").trim().slice(0, 60) || "A device";
      return void hello(socket, device, ask.key).catch((error) => {
        // Neither in nor out: the device tries again by itself.
        say(`${device} (${socket.data.address}) could not be let in now: ${messageOf(error)}`);
        socket.close();
      });
    }
    if (socket.data.mark === undefined) return refuse(socket, "This device was not let in.");
    const { chat, mark } = socket.data;
    if (ask.type === "leave") {
      place.drop(mark);
      say(`the device at ${socket.data.address} was disconnected by its person`);
      return socket.close();
    }
    if (ask.type === "config") {
      const { id, what } = ask;
      return void configure(iris, what, ask.given).then((got) => {
        // An agent made or removed is in the list before the device is told that it was done.
        if (what === "create" || what === "remove") list(socket, rows());
        tell(socket)({ type: "config", id, got });
      }).catch((error) => tell(socket)({ type: "config", id, why: messageOf(error) }));
    }
    if (ask.type === "close") {
      chat?.close();
      socket.data.chat = undefined;
      return;
    }
    // Its person may have begun the conversation elsewhere since this one was opened.
    const moved = chat?.agentId !== ask.agent || chat.sessionId !== sessionOf(iris, ask.agent);
    if (ask.type === "open" || moved) {
      const agent = iris.agents().find((each) => each.id === ask.agent);
      const id = ask.type === "send" ? ask.id : undefined;
      if (!agent) return tell(socket)({ type: "trouble", why: "This agent is gone.", id });
      const last = ask.type === "open" && Number.isInteger(ask.last) ? ask.last : PAGE;
      chat?.close();
      socket.data.chat = follow(iris, agent, Math.min(MOST, Math.max(20, last)), tell(socket));
    }
    const open = socket.data.chat!;
    if (ask.type === "send") open.send(ask.id, ask.text, ask.files ?? []);
    else if (ask.type === "decide") open.decide(ask.question, ask.yes);
    else if (ask.type === "choose") open.choose(ask.card, ask.options, ask.fields);
    else if (ask.type === "stop") open.stop();
    else if (ask.type === "retry") open.retry();
    open.look();
  }

  const trouble = (socket: Socket) => (error: unknown): void => {
    const why = messageOf(error);
    say(`something went wrong with ${socket.data.address}: ${why}`);
    tell(socket)({ type: "trouble", why });
  };
  // One device's trouble is said to that device, and never reaches the others.
  function each(work: (socket: Socket) => void): void {
    for (const socket of lines) {
      try {
        work(socket);
      } catch (error) {
        trouble(socket)(error);
      }
    }
  }

  const serve = (port: number) => Bun.serve<Line>({
    hostname: "0.0.0.0",
    port,
    fetch(request, server) {
      const address = server.requestIP(request)?.address.replace(/^::ffff:/, "") ?? "";
      if (!isPrivate(address)) return new Response("Forbidden", { status: 403 });
      if (!ownPage(request)) return new Response("Forbidden", { status: 403 });
      if (server.upgrade(request, { data: { address, listed: "" } })) return undefined;
      return Response.json({ iris: place.id(), computer });
    },
    websocket: {
      // A text an agent works by is sent whole, as it was and as it is now.
      maxPayloadLength: 1024 * 1024,
      idleTimeout: 60,
      // Said first: a device gives its key only to the Iris it knows.
      open: (socket) => tell(socket)({ type: "here", id: place.id() }),
      message(socket, text) {
        try {
          heard(socket, askOf(String(text)));
        } catch (error) {
          trouble(socket)(error);
        }
      },
      close(socket) {
        lines.delete(socket);
        socket.data.asking?.abort();
        socket.data.chat?.close();
      },
    },
  });
  let server: ReturnType<typeof serve>;
  try {
    server = serve(place.port());
  } catch {
    // Another program holds it, another Iris home say. What is announced is the one it gets.
    server = serve(0);
    say(`port ${place.port()} is taken: answering at ${server.port}`);
  }
  const port = server.port ?? PORT;
  place.answersAt(port);

  // The devices let in, or null when the file cannot be read now: nobody is shut out for that.
  function marksNow(): Set<string> | null {
    try {
      return new Set(place.devices().map((device) => device.mark));
    } catch {
      return null;
    }
  }
  const looking = setInterval(() => each((socket) => socket.data.chat?.look()), LOOK_MS);
  const listing = setInterval(() => {
    if (lines.size === 0) return;
    const agents = rows();
    const marks = marksNow();
    each((socket) => {
      // Forgotten at the command line while it was connected: it is out from now.
      if (marks !== null && !marks.has(socket.data.mark!)) refuse(socket, OUT);
      else list(socket, agents);
    });
  }, LIST_MS);
  return {
    port,
    close() {
      clearInterval(looking);
      clearInterval(listing);
      for (const socket of lines) socket.data.chat?.close();
      void server.stop(true);
    },
  };
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);
// A message in the list of agents: the files it brought are named, not the lines that tell the agent.
function said(text: string): string {
  const { text: words, files } = sentIn(text);
  return [words, ...files.map((file) => file.name)].filter((each) => each !== "").join(" · ");
}

// A browser says which page is asking (`Origin`). A page of another site, open on a machine of this
// network, is refused before it can ask anything: only one served from the address it calls may come
// in. A program that is no browser says nothing, or names the address it calls.
function ownPage(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  try {
    return new URL(origin).hostname === new URL(request.url).hostname;
  } catch {
    return false;
  }
}

// What a device said, or an error that says it was not understood: anything may come from a network.
function askOf(text: string): Ask {
  const ask = JSON.parse(text) as Record<string, unknown>;
  const needs: Record<Ask["type"], readonly string[]> = {
    hello: ["device"], open: ["agent"], close: [], send: ["agent", "id", "text"],
    decide: ["agent", "question"], choose: ["agent", "card"], stop: ["agent"], retry: ["agent"],
    config: ["id", "what"], leave: [], ping: [],
  };
  const type = String(ask?.type);
  if (!Object.hasOwn(needs, type)) throw new Error("This message is not known here.");
  for (const name of needs[type as Ask["type"]]) {
    if (typeof ask[name] !== "string") throw new Error(`A ${type} needs ${name}.`);
  }
  if (!["string", "undefined"].includes(typeof ask.key)) throw new Error("A key is text.");
  if (type === "choose") {
    const { options, fields } = ask;
    const texts = (values: unknown[]): boolean => values.every((value) => typeof value === "string");
    if (!Array.isArray(options) || !texts(options)) throw new Error("What was chosen is a list of values.");
    if (typeof fields !== "object" || fields === null || !texts(Object.values(fields))) {
      throw new Error("The fields of a card are text.");
    }
  }
  if (type === "send" && ask.files !== undefined) {
    const named = (file: unknown): boolean => typeof file === "object" && file !== null &&
      typeof (file as SentFile).id === "string" && typeof (file as SentFile).name === "string";
    if (!Array.isArray(ask.files) || !ask.files.every(named)) {
      throw new Error("The files of a message are named.");
    }
  }
  // A yes is only ever `true`.
  return { ...ask, yes: ask.yes === true } as unknown as Ask;
}
