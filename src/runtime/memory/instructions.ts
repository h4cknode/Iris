/** Instruction files with an explicit scope, and the one-time move from per-agent house rules. */
import { createHash } from "node:crypto";
import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync } from "node:fs";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

export function optionalText(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return "";
  }
}

/**
 * The file a workspace keeps its conventions in, there or not yet: what an agent is told is what
 * its person opens and saves. The first of the two names that is a plain file is the one, because
 * a project that has both often has one as a link to the other, and no link is followed.
 */
export function conventionsFile(root: string): string {
  const files = [join(root, "AGENTS.md"), join(root, "CLAUDE.md")] as const;
  const kind = (file: string) => {
    try {
      return lstatSync(file, { throwIfNoEntry: false });
    } catch {
      return undefined;
    }
  };
  return files.find(file => kind(file)?.isFile()) ?? files.find(kind) ?? files[0];
}

/** Read only the regular file at the workspace root. Opening a pipe must never stall a wake. */
export function workspaceText(root: string, editing = false): string {
  const skipped = (reason: string) => {
    if (editing) throw new Error(reason);
    return "(" + reason + ")";
  };
  const file = conventionsFile(root);
  let fd: number;
  try {
    if (lstatSync(file).isSymbolicLink()) return skipped("Skipped a symbolic link.");
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return "";
    if (code === "ELOOP") return skipped("Skipped a symbolic link.");
    if (code === "EACCES" || code === "EPERM") {
      return skipped(`Cannot read ${basename(file)}: permission denied.`);
    }
    throw error;
  }
  try {
    if (!fstatSync(fd).isFile()) return skipped("Skipped a non-regular file.");
    const bytes = Buffer.alloc(64 * 1024 + 1);
    const length = readSync(fd, bytes, 0, bytes.length, 0);
    if (length === bytes.length) return skipped(`Skipped ${basename(file)} because it exceeds 64 KiB.`);
    const text = bytes.toString("utf8", 0, length);
    return text.includes("\0") ? skipped("Skipped a binary file.") : text;
  } finally {
    closeSync(fd);
  }
}

/** What the person told this agent to keep to, and what the folder it works in asks of all. */
export function instructionText(rulesFile: string, workspace: string): string {
  const rules = optionalText(rulesFile).trim();
  const local = workspaceText(workspace).trim();
  return [
    rules && "Your person's rules for you (your rules.md):\n" + rules,
    local && `Project conventions (workspace ${basename(conventionsFile(workspace))}):\n` + local,
  ].filter(Boolean).join("\n\n");
}

/** Shared by migration and the identity editor. Readers see the old file or the whole new one. */
export function replaceText(file: string, text: string, mode = 0o600, keepMode = false): void {
  const draft = file + "." + crypto.randomUUID();
  try {
    writeFileSync(draft, text, { flag: "wx", mode });
    if (keepMode) chmodSync(draft, mode);
    renameSync(draft, file);
  } finally {
    rmSync(draft, { force: true });
  }
}

// Fingerprints of the four shipped house-rule revisions, after normalizing line endings.
// Strip a whole known block only. A partially edited style (including deletions) stays verbatim.
const FACTORY_RULES = new Set([
  "ee3b9c8c0f8523fa0bfba434ee882e57f494d1ec23c6ce956d048d6b4de2a052", // 71dd779
  "f131701d0d1eb751bb385fdba06333dddf71672409364a8349ced584c3a6d993", // 6fe82db
  "7297541899bc53ef040a07a39cd71605c02eb5eea5f3ca259dc1b7b86a69e0db", // e3c808d
  "a5e8eeff6d312a3cafde1ee01f652e27c28a04002cbe6414248b01580078354c", // 3ccf738
]);

function migratedStyle(original: string): string {
  const text = original.replace(/\r\n/g, "\n").trim();
  const block = /^Durable\n[\s\S]*?^  that\.$/m.exec(text);
  if (block && FACTORY_RULES.has(createHash("sha256").update(block[0]).digest("hex"))) {
    const extra = text.replace(block[0], "").trim();
    return extra ? "## Agent-specific rules\n\n" + extra : "";
  }
  return "## Working style\n\n" + (text || "No additional default working style.");
}

/** Called under the log's write transaction. Finish the identity before retiring either input. */
export function migrateInstructions(folder: string, mission: string, firstUpgrade: boolean): void {
  const identity = join(folder, "identity.md");
  for (const name of ["rules", "instructions"]) {
    const file = join(folder, name + ".md");
    const present = existsSync(file);
    // An old agent whose rules were removed should retain its opt-out. A .bak means a previous
    // attempt already handled the file before the upgrade transaction committed.
    const cleared = name === "rules" && firstUpgrade && !existsSync(file + ".bak");
    if (!present && !cleared) continue;
    const original = present ? readFileSync(file, "utf8") : "";
    const before = optionalText(identity);
    let section = "";
    if (name === "rules") {
      section = migratedStyle(original);
    } else if (original.trim() && !before.split(/\n\s*\n/).includes(original.trim())) {
      section = "## Preferences for this agent\n\n" + original.trim();
    }
    if (section && !before.includes(section + "\n") && !before.endsWith(section)) {
      replaceText(identity, (before.trimEnd() || mission) + "\n\n" + section + "\n");
    }
    if (!present) continue;
    // Preserve even deliberately removed or reformatted stock rules, without reloading the backup.
    let backup = file + ".bak";
    for (let n = 2; existsSync(backup); n++) backup = file + ".bak." + n;
    renameSync(file, backup);
  }
}
