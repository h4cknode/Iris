/**
 * The extensions: what Iris can do that is not in its code. Each is a folder with a description
 * and one program, in any language:
 *
 *   extension.json   what it is: its tools, whether it is a channel, the settings it needs
 *   run              the program
 *
 * Some come with Iris, in the folder `extensions` beside its code; a person adds their own in
 * `extensions/<name>/` in Iris's home. Either way an extension has a folder of its own in the
 * home, outside every workspace, so that only the person puts anything there:
 *
 *   secrets          NAME=value lines: what it was given, for its program and nobody else
 *   note             what its program has to say to the person: what to do next, or how it is
 *   login            one line that says who is signed in, when the extension asks for a sign-in
 *
 * An extension that names settings is left alone until it has every one of them, and one that
 * asks for a sign-in until the person has signed in. A tool it brings is run when an agent uses
 * it; a channel is kept listening while Iris is up; a model it brings answers when an agent that
 * was given it works. folder.ts reads and writes the folders, program.ts runs the program, and
 * service.ts asks it for a model's reply and for a sign-in. The tools an agent makes for itself
 * have the same shape and are kept in its own folder: own.ts.
 */
import { join } from "node:path";
import type { Agent, Extensions, Installed, Model, Tool } from "../types.ts";
import { found, give, givenAt, modelsOf, noteOf, settingsOf, signedOf, windowOf } from "./folder.ts";
import type { Extension, Machine, ModelEntry } from "./folder.ts";
import { watch } from "./checks.ts";
import { dropPersonal, personalTools, madeShown, ownTools } from "./own.ts";
import { messageOf, pause } from "./polling.ts";
import { listenTo, run, toolOf } from "./program.ts";
export { namedIn, shippedDefault } from "./default.ts";
import { answer, signIn } from "./service.ts";
import type { Asked } from "./service.ts";

// How long a delivery may take, a device that is rung included.
const DELIVER_SECONDS = 30;
// How often the channels are looked at again, and how long one that fell is left before it is
// started again. That doubles with each fall in a row, up to about five minutes.
const LOOK_EVERY_MS = 2_000;
const RESTART_AFTER_MS = 5_000;
const LONGEST_REST = 64;
// How often the agents' checks are looked at, to run the ones that are due.
const CHECK_EVERY_MS = 10_000;

/** Where the extensions are, and how patiently the channels are kept listening. */
export type ExtensionsOptions = {
  /** Iris's home: the person's own extensions are in its folder `extensions`. */
  home: string;
  /** The folder of the extensions Iris comes with, when it comes with any. */
  shipped?: string;
  /** The folder of the models Iris comes with. A person's own are in the home's folder `models`. */
  models?: string;
  /** What the home asks of every model now: handed to its program with each request. */
  asked?: () => Asked;
  /** The machine their programs are started on. */
  host: Machine;
  lookEveryMs?: number;
  restartAfterMs?: number;
  /** How often the checks agents made are looked at. Every ten seconds when left out. */
  checkEveryMs?: number;
};

/** Build the extensions. */
export function createExtensions(options: ExtensionsOptions): Extensions {
  const { lookEveryMs = LOOK_EVERY_MS, restartAfterMs = RESTART_AFTER_MS } = options;
  // Read again at every use: what the person changes while Iris is up is there at the next look.
  // A model is an extension kept in a folder of its own kind: the same description, the same program.
  const sources = (): Extension[] => found(join(options.home, "models"), options.host, options.models);
  const all = (): Extension[] => {
    const plain = found(join(options.home, "extensions"), options.host, options.shipped);
    // A name is one thing: an extension that took it first keeps it.
    return [...plain, ...sources().filter((source) => !plain.some((each) => each.name === source.name))];
  };
  const isSource = (extension: Extension): boolean => sources().some((each) => each.dir === extension.dir);
  const usable = (): Extension[] => all().filter((extension) => extension.problem === null);
  const channels = (): Extension[] => usable().filter((extension) => extension.manifest?.channel === true);
  // The ones whose program is kept listening: a channel, and one that only brings news.
  const listening = (): Extension[] =>
    usable().filter(({ manifest }) => manifest?.channel === true || manifest?.news === true);
  // Where an agent keeps the tools it made: beside its memory, and gone with it.
  const ownAt = (agent: Agent): string => join(options.home, "agents", agent.name, "tools");

  return {
    installed(): Installed[] {
      return all().map((extension) => ({
        name: extension.name,
        about: extension.manifest?.about ?? "",
        tools: (extension.manifest?.tools ?? []).map((tool) => tool.name),
        channel: extension.manifest?.channel === true,
        news: extension.manifest?.news === true,
        rings: extension.manifest?.rings,
        catalog: extension.manifest?.catalog,
        source: isSource(extension),
        models: modelsOf(extension).map((entry) => ({
          ...entry,
          name: `${extension.name}/${entry.name}`,
          about: entry.about ?? "",
          window: windowOf(extension, entry),
        })),
        login: extension.manifest?.login ?? null,
        signed: signedOf(extension.dir),
        problem: extension.problem,
        // The note of a program that cannot run is from before, and says nothing true.
        note: extension.problem === null ? noteOf(extension.dir) : null,
        settings: settingsOf(extension),
      }));
    },

    set(name: string, setting: string, value: string): void {
      const extension = all().find((each) => each.name === name);
      if (extension === undefined) {
        const names = all().map((each) => each.name);
        throw new Error(`there is no extension named "${name}". There are: ${names.join(", ") || "none"}`);
      }
      give(extension, setting, value);
    },

    tools(scope) {
      return usable().flatMap((extension) =>
        (extension.manifest?.tools ?? []).filter(entry => (entry.sessionScoped === true) === !!scope).map((entry) => ({
          ...toolOf(extension, entry, scope === "scoped-catalog" ? undefined : scope), assignment: `extension/${extension.name}/${entry.name}`,
        })),
      );
    },

    own: (agent, madeIn) => ownTools(ownAt(agent), options.host, madeIn)
      .map(tool => ({ ...tool, assignment: "personal" })),
    personal: agent => personalTools(ownAt(agent), options.host),
    made: agent => madeShown(personalTools(ownAt(agent), options.host)),
    dropPersonal: (agent, tool) => { dropPersonal(ownAt(agent), options.host, tool.name, tool.version); },
    watch: (agents, heard, signal, said) => {
      const everyMs = options.checkEveryMs ?? CHECK_EVERY_MS;
      return watch({ agents, rootOf: ownAt, host: options.host, heard, said, everyMs }, signal);
    },

    channels: () => channels().map((extension) => extension.name),

    showing: () => channels().flatMap(({ name, manifest }) => (manifest?.working === true ? [name] : [])),

    suggests(channel): boolean {
      const extension = channels().find(e => e.name === channel);
      const setting = extension?.manifest?.suggestionsSetting;
      return !!(extension && setting && settingsOf(extension).some(s => s.name === setting && s.value === "on"));
    },

    models(): Model[] {
      return usable().flatMap((extension) =>
        modelsOf(extension).filter(entry => !entry.unavailable)
          .map(entry => modelOf(extension, entry, options.asked)),
      );
    },

    unset(name, key) {
      const extension = all().find(each => each.name === name);
      if (!extension) throw new Error("Unknown extension: " + name);
      give(extension, key, null);
    },
    async logout(name): Promise<void> {
      const extension = all().find(each => each.name === name);
      if (!extension?.manifest?.logout) throw new Error(name + " does not provide local sign-out.");
      await run(extension, "logout", "", { cwd: extension.dir, seconds: 90 });
      if (signedOf(extension.dir) !== null) throw new Error(name + " is still signed in.");
    },
    async refreshModels(name, signal): Promise<void> {
      const extension = all().find(each => each.name === name);
      if (!extension?.manifest?.catalog) throw new Error(`${name} has no model catalog to refresh.`);
      if (extension.problem) throw new Error(`${name}: ${extension.problem}`);
      await run(extension, "catalog", "", { cwd: extension.dir, seconds: 35, signal });
    },

    async login(name, talk, signal): Promise<void> {
      const extension = all().find((each) => each.name === name);
      if (extension?.manifest?.login === undefined) {
        throw new Error(`"${name}" is not something to sign in to`);
      }
      if (settingsOf(extension).some((setting) => !setting.optional && !setting.set)) {
        throw new Error(`give ${name} its settings first: ${extension.problem ?? ""}`);
      }
      await signIn(extension, talk, signal);
    },

    async listen(heard, signal, said): Promise<void> {
      // The programs that listen now, each with what it was given when it started. And the ones
      // that fell: when, and how many times in a row.
      const up = new Map<string, { stop: AbortController; given: number; ended: Promise<void> }>();
      const fell = new Map<string, { at: number; times: number }>();
      const rested = (name: string): boolean => {
        const last = fell.get(name);
        const rest = restartAfterMs * Math.min(2 ** ((last?.times ?? 1) - 1), LONGEST_REST);
        return last === undefined || Date.now() - last.at >= rest;
      };
      // A program that could not even be started fell, like one that ended: said, and tried again.
      const started = (extension: Extension, stopped: AbortSignal): Promise<boolean> =>
        listenTo(extension, heard, stopped, said).catch((error: unknown) => {
          said?.(`${extension.name}: its program could not be started: ${messageOf(error)}`);
          return true;
        });
      // One rule, applied every little while: what should not listen, or listens with what it
      // was given before, is stopped; what should listen and does not is started. So a channel
      // that was just given its settings, or new ones, listens with them without being told.
      const look = async (): Promise<void> => {
        const wanted = new Map(listening().map((extension) => [extension.name, extension]));
        for (const [name, one] of [...up]) {
          const now = wanted.get(name);
          if (now === undefined || givenAt(now.dir) !== one.given) {
            one.stop.abort();
            await one.ended;
          }
        }
        for (const [name, extension] of wanted) {
          if (!up.has(name) && rested(name)) {
            const stop = new AbortController();
            const ended = started(extension, AbortSignal.any([signal, stop.signal])).then((byItself) => {
              up.delete(name);
              // One that keeps falling is left longer each time: its trouble is not ours to
              // repeat every few seconds. Stopped on purpose, it starts with a clean slate.
              const times = (fell.get(name)?.times ?? 0) + 1;
              byItself ? fell.set(name, { at: Date.now(), times }) : fell.delete(name);
            });
            up.set(name, { stop, given: givenAt(extension.dir), ended });
          }
        }
      };
      let trouble = "";
      while (!signal.aborted) {
        // A folder that cannot be read now may be readable at the next look: the channels that
        // listen go on listening, and the trouble is said when it changes, not every time.
        const why = await look().then(
          () => "",
          (error: unknown) => messageOf(error),
        );
        if (why !== "" && why !== trouble) {
          said?.(`the extensions could not be looked at: ${why}`);
        }
        trouble = why;
        await pause(lookEveryMs, signal);
      }
      await Promise.all([...up.values()].map((one) => one.ended));
    },

    async deliver(name, outgoing): Promise<void> {
      const extension = channels().find((each) => each.name === name);
      if (extension === undefined) {
        throw new Error(`there is no channel named "${name}"`);
      }
      const limits = { cwd: extension.dir, seconds: DELIVER_SECONDS };
      await run(extension, "deliver", JSON.stringify(outgoing), limits);
    },

    async ring(service, bell, ring): Promise<boolean> {
      const able = all().filter((each) => each.manifest?.rings === service);
      const extension = able.find((each) => each.problem === null);
      if (extension === undefined) {
        const why = able.map((each) => `${each.name}: ${each.problem}`).join(". ");
        throw new Error(why || `nothing here can ring a device of ${service}`);
      }
      const limits = { cwd: extension.dir, seconds: DELIVER_SECONDS };
      return !isGone(await run(extension, "ring", JSON.stringify({ bell, ring }), limits));
    },
  };
}

// What a program that rang a device says when the app is there no more.
function isGone(said: string): boolean {
  try {
    return (JSON.parse(said) as { gone?: unknown }).gone === true;
  } catch {
    return false;
  }
}

// A model an extension brings. A reply is one run of its program, which talks to its service.
function modelOf(extension: Extension, entry: ModelEntry, asked?: () => Asked): Model {
  return {
    name: `${extension.name}/${entry.name}`,
    window: windowOf(extension, entry),
    ...(extension.manifest?.sees === true ? { sees: true as const } : {}),
    reply: (request) => answer(extension, entry.name, request, asked?.()),
  };
}
