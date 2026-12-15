/**
 * Git, to look only. Each tool is one command of this program: its input arrives as JSON on
 * standard input, what it prints is the result, and it runs in the agent's workspace. Nothing
 * here changes a file, a branch or the index, and nothing reaches a remote: repository.ts says
 * how that is kept true.
 */
import { blame, diff, fileAt, log, search, show } from "./history.ts";
import { branches, remotes, stashes, status, tags } from "./look.ts";
import { openRepository } from "./repository.ts";
import type { Repository } from "./repository.ts";
import { fieldsOf } from "./text.ts";
import type { Input } from "./text.ts";

/** Every tool of this extension, by the name its description gives it. */
export const operations: Record<string, (repo: Repository, input: Input) => Promise<string>> = {
  git_status: status,
  git_log: log,
  git_show: show,
  git_diff: diff,
  git_blame: blame,
  git_branches: branches,
  git_file_at: fileAt,
  git_search: search,
  git_tags: tags,
  git_stashes: stashes,
  git_remotes: remotes,
};

async function main(): Promise<void> {
  const name = process.argv[2] ?? "";
  const operation = Object.hasOwn(operations, name) ? operations[name] : undefined;
  if (operation === undefined) {
    throw new Error(`This extension has no tool named "${name}".`);
  }
  const input = fieldsOf(JSON.parse((await Bun.stdin.text()) || "{}"));
  const repo = await openRepository(process.cwd(), input.repo ?? "");
  const result = await operation(repo, input);
  const notes = repo.notes.map((note) => `[${note}]`);
  process.stdout.write(`${[result.trimEnd(), ...notes].join("\n")}\n`);
}

// Run as a program, not when a check reads the list of tools.
if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
