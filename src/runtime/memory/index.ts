/**
 * The agent owns notes, facts and tasks. Its person owns what it is told: its identity, its rules
 * and its system text, each a file in the agent's own folder. No agent shares one with another.
 *
 * What the agent keeps has three layers. The log holds every word that was said, and is never
 * changed. Topics hold what the agent chose to keep, with no limit of room, and are read on
 * demand. Two short files are before it in every run, with the names of its topics. `stores.ts`
 * says how they change, and `past.ts` how the agent looks into the first two.
 */
import { lstatSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Agent, Log, Memory, Said } from "../types.ts";
import { shown, wordsOf, MAX_ENTRY } from "./entries.ts";
import { conventionsFile, instructionText, migrateInstructions } from "./instructions.ts";
import { optionalText, replaceText, workspaceText } from "./instructions.ts";
import { keepTools, originOf } from "./keep.ts";
import { clip, recallTool, textOf, topicLine } from "./past.ts";
import { saveSystem, systemShown, systemText } from "./system_file.ts";
import { BUDGET, TOPICS_SHOWN, createStores } from "./stores.ts";
import type { Core } from "./stores.ts";
import { taskTools, tasksShown } from "./tasks.ts";

export { MAX_ENTRY, MAX_TOPIC_ENTRY } from "./entries.ts";
export { BUDGET } from "./stores.ts";
export { TASKS } from "./tasks.ts";

// How many of its last messages an agent is shown, and how much of each.
const SAID = 5;
const SAID_CHARS = 240;


/** Build the memory block. Each agent's folder is `<home>/agents/<name>/memory`. */
export function createMemory(options: { home: string; log: Log; system: string }): Memory {
  const folder = (agent: Agent): string => join(options.home, "agents", agent.name, "memory");
  const storeFolder = (agent: Agent, sessionId?: string): string => {
    if (!agent.isolation) return folder(agent);
    if (!sessionId || !/^scope-[a-f0-9]{64}$/.test(sessionId)) throw Error("Missing isolated session");
    return join(folder(agent), "sessions", sessionId);
  };
  const fileOf = (agent: Agent, name: string): string => join(folder(agent), `${name}.md`);
  // What the person tells this agent alone is beside its memory, not in it: the agent keeps the
  // memory, and an older Iris kept files named like these there.
  const own = (agent: Agent): string => dirname(folder(agent));
  const rulesFile = (agent: Agent): string => join(own(agent), "rules.md");

  // An existing agent starts with the mission it was already given.
  const seedIdentity = (agent: Agent): void => {
    const file = fileOf(agent, "identity");
    if (existsSync(file)) return;
    mkdirSync(folder(agent), { recursive: true });
    try {
      writeFileSync(file, agent.mission + "\n", { flag: "wx", mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  };
  options.log.tx(() => {
    mkdirSync(options.home, { recursive: true });
    const firstUpgrade = options.log.once("scoped-instructions");
    for (const agent of options.log.agents()) {
      seedIdentity(agent);
      migrateInstructions(folder(agent), agent.mission, firstUpgrade);
    }
  });
  const identity = (agent: Agent): string => {
    try {
      return readFileSync(fileOf(agent, "identity"), "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      return agent.mission + "\n";
    }
  };

  const opened: Memory["instructionFile"] = (agent, scope) => {
    if (scope === "rules") return optionalText(rulesFile(agent));
    if (scope === "system") return systemShown(own(agent), options.system);
    return workspaceText(agent.workspace, true);
  };

  const tools: Memory["tools"] = (agent, input) => {
    const sessionId = agent.isolation ? input?.run.sessionId : undefined;
    // The catalog only inspects schemas. No handler in it can access a live session.
    const dir = agent.isolation && !input ? join(folder(agent), "catalog") : storeFolder(agent, sessionId);
    const stores = createStores(dir);
    const kept = keepTools(stores, originOf(input));
    const memory = [...kept, recallTool(options.log, agent, stores, sessionId)];
    return [...memory.map(tool => ({ ...tool, assignment: "memory" })), ...taskTools(dir)];
  };

  return {
    folder,
    tools,
    identity,
    rulesFile,
    conventionsFile: agent => conventionsFile(agent.workspace),
    system: agent => systemText(own(agent)),
    instructions: (agent, workspace) => instructionText(rulesFile(agent), workspace),

    instructionFile: opened,
    saveInstructionFile(agent, scope, original, text) {
      options.log.tx(() => {
        if (!options.log.agent(agent.id)) throw new Error("This agent was deleted.");
        if (opened(agent, scope) !== original) {
          throw new Error("The file changed on disk. Reopen it to edit.");
        }
        if (scope === "system") {
          saveSystem(own(agent), options.system, text);
          return;
        }
        if (scope === "rules") {
          mkdirSync(own(agent), { recursive: true });
          replaceText(rulesFile(agent), text);
          return;
        }
        const file = conventionsFile(agent.workspace);
        if (text.includes("\0") || Buffer.byteLength(text) > 64 * 1024) {
          throw new Error(`${basename(file)} must be text of at most 64 KiB.`);
        }
        const mode = lstatSync(file, { throwIfNoEntry: false })?.mode;
        replaceText(file, text, mode === undefined ? 0o666 : mode & 0o777, mode !== undefined);
      });
    },

    saveIdentity(agent, original, text) {
      options.log.tx(() => {
        if (!options.log.agent(agent.id)) throw new Error("This agent was deleted.");
        if (identity(agent) !== original) throw new Error("Identity changed on disk. Reopen it to edit.");
        replaceText(fileOf(agent, "identity"), text);
      });
    },

    recall(agent: Agent, sessionId?: string): string {
      if (agent.isolation && !sessionId) return "";
      const dir = storeFolder(agent, sessionId);
      const stores = createStores(dir);
      const section = (core: Core, title: string): string => {
        const entries = stores.current(core);
        const body = entries.map(shown).join("\n") || "(nothing yet)";
        return `${title}, kept by you (${stores.sizeOf(entries)} of ${BUDGET[core]} characters):\n${body}`;
      };
      // The names of its topics are always before the agent: what it cannot see, it does not look for.
      const topics = stores.topics();
      const rest = topics.length - TOPICS_SHOWN;
      const more = rest > 0 ? `\n- and ${rest} more: recall with nothing lists them all.` : "";
      const named = topics.length === 0 ? "" :
        `Your topics, kept outside this view (${topics.length}): recall reads one, or searches them all.\n` +
        topics.slice(0, TOPICS_SHOWN).map(topicLine).join("\n") + more;
      const parts = [
        section("person", "About the person"),
        section("notes", "Your notes about the work"),
        named,
        // Said only when there are some: an agent that tracks no task reads what it always read.
        tasksShown(dir),
      ];
      return parts.filter((part) => part !== "").join("\n\n");
    },

    said(agent: Agent): Said[] {
      if (agent.isolation) return [];
      // Its own words, and not what Iris itself told them.
      const sent = ["message", "question"]
        .flatMap((type) => options.log.events({ agentId: agent.id, kind: "out", type, last: SAID }))
        .sort((one, other) => one.seq - other.seq).slice(-SAID);
      return sent.map((event) => ({ at: event.at, text: clip(textOf(event.payload), SAID_CHARS) }));
    },

    begin: seedIdentity,

    instruct(agent: Agent, text: string): void {
      const entry = wordsOf(text, MAX_ENTRY);
      options.log.tx(() => {
        if (!options.log.agent(agent.id)) throw new Error("This agent was deleted.");
        const before = optionalText(rulesFile(agent));
        const separator = before && !before.endsWith("\n") ? "\n" : "";
        mkdirSync(own(agent), { recursive: true });
        replaceText(rulesFile(agent), before + separator + "- " + entry + "\n");
      });
    },

    erase(agent: Agent): void {
      // Only ever the agent's own folder: a name that leads anywhere else is refused, not followed.
      const agents = resolve(options.home, "agents");
      const whole = resolve(agents, agent.name);
      if (dirname(whole) !== agents) {
        throw new Error(`"${agent.name}" does not name a folder of its own`);
      }
      rmSync(whole, { recursive: true, force: true });
    },
  };
}
