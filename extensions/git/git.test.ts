/**
 * The Git tools, run the way Iris runs them: the program, a tool's name, its input on standard
 * input, the workspace as the folder it runs in. The repository is made here and thrown away.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { operations } from "./git.ts";
import { COMMITS, MOST_COMMITS } from "./history.ts";
import { CHANGED, LISTED } from "./look.ts";
import { PAGE, ROOM } from "./text.ts";

const program = join(import.meta.dir, "git.ts");
const base = realpathSync(mkdtempSync(join(tmpdir(), "iris-git-")));
const work = join(base, "work");
afterAll(() => rmSync(base, { recursive: true, force: true }));

// Git as a person would use it to prepare a repository, with nothing of this machine's own settings.
function git(cwd: string, args: string[], who = "Ada", day = 1): string {
  const at = `2026-01-${String(day).padStart(2, "0")}T12:00:00Z`;
  const env = {
    ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: `${who.toLowerCase()}@example.com`, GIT_AUTHOR_DATE: at,
    GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: `${who.toLowerCase()}@example.com`, GIT_COMMITTER_DATE: at,
  };
  return execFileSync("git", args, { cwd, env, encoding: "utf8" });
}

// One tool, as Iris calls it: what it printed, and whether it ended well.
async function tool(cwd: string, name: string, input: Record<string, string> = {}) {
  const child = Bun.spawn([process.execPath, program, name], { cwd, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  child.stdin.write(JSON.stringify(input));
  child.stdin.end();
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  return { ok: code === 0, text: out + err };
}

beforeAll(() => {
  mkdirSync(work);
  git(work, ["init", "-q", "-b", "main"]);
  writeFileSync(join(work, "a.txt"), "one\ntwo\nthree\n");
  writeFileSync(join(work, "long.txt"), Array.from({ length: 1000 }, (_, at) => `line ${at + 1}`).join("\n") + "\n");
  git(work, ["add", "."]);
  git(work, ["commit", "-qm", "Start the file"], "Ada", 1);
  writeFileSync(join(work, "a.txt"), "one\nTWO\nthree\n");
  git(work, ["commit", "-qam", "Change two; fixes #12"], "Bob", 2);
  git(work, ["tag", "-a", "v1.0", "-m", "First release"], "Bob", 2);
  git(work, ["checkout", "-qb", "feature"]);
  mkdirSync(join(work, "src"));
  writeFileSync(join(work, "src", "b.txt"), "a needle in here\n");
  git(work, ["add", "."]);
  git(work, ["commit", "-qm", "Add b"], "Ada", 3);
  git(work, ["checkout", "-q", "main"]);
  git(work, ["merge", "-q", "--no-ff", "feature", "-m", "Merge feature"], "Bob", 4);
  git(work, ["remote", "add", "origin", "https://ada:secret-token@example.com/team/work.git"]);
  writeFileSync(join(work, "a.txt"), "one\nTWO\nthree\nput aside\n");
  git(work, ["stash", "-q"], "Ada", 5);
  writeFileSync(join(work, "a.txt"), "one\nTWO\nthree\nfour\n");
  writeFileSync(join(work, "c.txt"), "staged\n");
  git(work, ["add", "c.txt"]);
  writeFileSync(join(work, "d.txt"), "new\n");
});

test("the description and the program name the same tools, and each only looks", () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dir, "extension.json"), "utf8"));
  const tools = manifest.tools as { name: string; needs: string; looks: boolean; about: string }[];
  expect(tools.map((each) => each.name).sort()).toEqual(Object.keys(operations).sort());
  expect(tools.every((each) => each.needs === "read" && each.looks === true)).toBe(true);
  // A limit is said in the description from the constant that enforces it.
  const about = (name: string): string => tools.find((each) => each.name === name)?.about ?? "";
  expect(about("git_log")).toContain(`${COMMITS} at a time`);
  expect(about("git_log")).toContain(`${MOST_COMMITS} at most`);
  expect(about("git_search")).toContain(`${COMMITS} commits at a time`);
  expect(about("git_status")).toContain(`up to ${CHANGED}`);
  for (const name of ["git_show", "git_diff", "git_blame", "git_file_at", "git_stashes"]) {
    expect(about(name)).toContain(`${PAGE} `);
  }
  for (const name of ["git_branches", "git_tags"]) {
    expect(about(name)).toContain(`Up to ${LISTED}`);
  }
});

test("status says the branch, what is staged, changed and untracked, and the stashes", async () => {
  const { text } = await tool(work, "git_status");
  expect(text).toContain("Branch: main");
  expect(text).toContain(" M a.txt");
  expect(text).toContain("A  c.txt");
  expect(text).toContain("?? d.txt");
  expect(text).toContain("Stashes: 1");
});

test("log lists commits, reads on with skip, and narrows by author, path and range", async () => {
  const first = await tool(work, "git_log", { count: "2" });
  expect(first.text).toContain("Merge feature");
  expect(first.text).toContain("To read on, use skip 2.");
  const rest = await tool(work, "git_log", { count: "2", skip: "2" });
  expect(rest.text).toContain("Start the file");
  expect(rest.text).not.toContain("To read on");
  expect((await tool(work, "git_log", { author: "BOB@example" })).text).not.toContain("Add b");
  expect((await tool(work, "git_log", { path: "src/b.txt" })).text.trim().split("\n")).toHaveLength(1);
  const range = await tool(work, "git_log", { range: "v1.0..feature" });
  expect(range.text).toContain("Add b");
  expect(range.text).not.toContain("Change two");
  expect((await tool(work, "git_log", { count: "500" })).text).toContain("from 1 to 100");
});

test("show gives a commit whole, and a merge against its first parent", async () => {
  const merge = await tool(work, "git_show", { commit: "main" });
  expect(merge.text).toContain("Merge feature");
  expect(merge.text).toContain("+a needle in here");
  const other = await tool(work, "git_show", { commit: "main", path: "a.txt" });
  expect(other.text).toContain('did not touch "a.txt"');
});

test("diff compares the working tree, what is staged, and two commits", async () => {
  expect((await tool(work, "git_diff")).text).toContain("+four");
  expect((await tool(work, "git_diff")).text).not.toContain("c.txt");
  expect((await tool(work, "git_diff", { what: "staged" })).text).toContain("+staged");
  const all = await tool(work, "git_diff", { what: "HEAD" });
  expect(all.text).toContain("+four");
  expect(all.text).toContain("+staged");
  expect((await tool(work, "git_diff", { what: "v1.0...feature" })).text).toContain("+a needle in here");
  expect((await tool(work, "git_diff", { what: "main..main" })).text).toContain("(no differences)");
});

test("blame names who changed a line, and says how to read on", async () => {
  const line = await tool(work, "git_blame", { path: "a.txt", lines: "2-2" });
  expect(line.text).toContain("Bob");
  expect(line.text).toContain("TWO");
  expect(line.text).not.toContain("To read on");
  const page = await tool(work, "git_blame", { path: "long.txt" });
  expect(page.text).toContain(`[lines 1-${PAGE} of 1000. To read on, use lines ${PAGE + 1}-${2 * PAGE}.]`);
  expect((await tool(work, "git_blame", { path: "a.txt", lines: "9" })).text).toContain("has 3 lines");
});

test("branches says which is current and which are merged", async () => {
  const { text } = await tool(work, "git_branches");
  expect(text).toMatch(/\* main /);
  expect(text).toMatch(/feature .* merged/);
  expect((await tool(work, "git_branches", { which: "some" })).ok).toBe(false);
});

test("a file is read as it was, in pages, and a folder is listed", async () => {
  const old = await tool(work, "git_file_at", { path: "a.txt", ref: "v1.0~1" });
  expect(old.text).toContain("2\ttwo");
  const page = await tool(work, "git_file_at", { path: "long.txt" });
  expect(page.text).toContain(`[lines 1-${PAGE} of 1000. To read on, use offset ${PAGE + 1}.]`);
  expect((await tool(work, "git_file_at", { path: "long.txt", offset: "999" })).text.trim()).toBe("999\tline 999\n1000\tline 1000");
  expect((await tool(work, "git_file_at", { path: "" })).text).toContain("src/");
  expect((await tool(work, "git_file_at", { path: "src/b.txt", ref: "v1.0" })).text).toContain("was not there");
  expect((await tool(work, "git_file_at", { path: "../x" })).text).toContain("outside the repository");
});

test("search finds a commit by its message and by the code it brought", async () => {
  expect((await tool(work, "git_search", { text: "FIXES #12" })).text).toContain("Change two");
  const code = await tool(work, "git_search", { text: "needle", in: "code" });
  expect(code.text).toContain("Add b");
  expect(code.text).not.toContain("Start the file");
});

test("tags, stashes and remotes are shown, with no password", async () => {
  const tagged = await tool(work, "git_tags");
  expect(tagged.text).toContain("2 commits after tag v1.0");
  expect(tagged.text).toContain("First release");
  expect((await tool(work, "git_stashes")).text).toContain("stash@{0}");
  expect((await tool(work, "git_stashes", { show: "0" })).text).toContain("+put aside");
  expect((await tool(work, "git_stashes", { show: "4" })).text).toContain("There is no stash 4");
  const remote = await tool(work, "git_remotes");
  expect(remote.text).toContain("https://***@example.com/team/work.git");
  expect(remote.text).not.toContain("secret-token");
});

test("a name that looks like an option is refused, and writes nothing", async () => {
  const out = join(base, "written");
  const tries: [string, Record<string, string>][] = [
    ["git_show", { commit: `--output=${out}` }],
    ["git_diff", { what: `--output=${out}` }],
    ["git_log", { range: `--output=${out}` }],
    ["git_blame", { path: "a.txt", ref: `--output=${out}` }],
    ["git_file_at", { path: "a.txt", ref: `--output=${out}` }],
  ];
  for (const [name, input] of tries) {
    expect((await tool(work, name, input)).ok).toBe(false);
  }
  expect(existsSync(out)).toBe(false);
});

test("looking does not write the index, even when a file's time changed", async () => {
  const index = join(work, ".git", "index");
  const before = readFileSync(index);
  writeFileSync(join(work, "long.txt"), readFileSync(join(work, "long.txt")));
  await tool(work, "git_status");
  await tool(work, "git_diff");
  await tool(work, "git_diff", { what: "HEAD" });
  expect(readFileSync(index).equals(before)).toBe(true);
});

test("no program a repository's configuration names is run", async () => {
  const hostile = join(base, "hostile");
  const marker = join(base, "ran");
  const script = join(base, "run.sh");
  // It leaves a mark and ends: were it ever run, the check fails at once instead of waiting on it.
  writeFileSync(script, `#!/bin/sh\necho ran >> "${marker}"\n`);
  chmodSync(script, 0o755);
  mkdirSync(hostile);
  git(hostile, ["init", "-q", "-b", "main"]);
  writeFileSync(join(hostile, "f.bin"), "one\ntwo\n");
  git(hostile, ["add", "."]);
  git(hostile, ["commit", "-qm", "first"]);
  writeFileSync(join(hostile, ".gitattributes"), "* diff=evil filter=evil\n");
  writeFileSync(join(hostile, "f.bin"), "one\nchanged\n");
  writeFileSync(join(hostile, ".git", "hooks", "post-index-change"), `#!/bin/sh\necho ran >> "${marker}"\n`);
  chmodSync(join(hostile, ".git", "hooks", "post-index-change"), 0o755);
  const set = (key: string, value: string): string => git(hostile, ["config", key, value]);
  set("core.fsmonitor", script);
  set("core.pager", script);
  set("diff.external", script);
  set("diff.evil.textconv", script);
  set("diff.evil.command", script);
  set("filter.evil.clean", script);
  set("filter.evil.smudge", script);
  set("filter.evil.required", "true");
  set("log.showSignature", "true");
  set("gpg.program", script);
  const inputs: Record<string, Record<string, string>> = {
    git_show: { commit: "HEAD" }, git_blame: { path: "f.bin" }, git_file_at: { path: "f.bin" },
    git_search: { text: "two", in: "code" }, git_diff: { what: "HEAD" },
  };
  for (const name of Object.keys(operations)) {
    const done = await tool(hostile, name, inputs[name] ?? {});
    expect(`${name}: ${done.ok}`).toBe(`${name}: true`);
    expect(done.text).toContain("They are not run here");
  }
  expect((await tool(hostile, "git_diff")).text).toContain("+changed");
  expect(existsSync(marker)).toBe(false);
}, 30_000);

test("a repository is read only when all of it is in the workspace", async () => {
  // A workspace that is a folder of a larger repository: the repository starts above it.
  const inner = join(work, "src");
  expect((await tool(inner, "git_status")).text).toContain("not in a Git repository that starts in your workspace");
  // A workspace that holds repositories in its folders: one is named, and the others are offered.
  const outer = await tool(base, "git_status");
  expect(outer.ok).toBe(false);
  expect(outer.text).toContain("work");
  expect((await tool(base, "git_status", { repo: "work" })).text).toContain("Branch: main");
  expect((await tool(work, "git_status", { repo: "../hostile" })).text).toContain("outside your workspace");
  expect((await tool(work, "git_status", { repo: "nowhere" })).text).toContain("not a folder of your workspace");
  // A checkout whose history is kept elsewhere would read what the file tools cannot.
  const linked = join(base, "linked");
  mkdirSync(linked);
  writeFileSync(join(linked, ".git"), `gitdir: ${join(work, ".git")}\n`);
  const tried = await tool(linked, "git_log");
  expect(tried.ok).toBe(false);
  expect(tried.text).toContain("outside your workspace");
});

test("a repository with no commit yet is said to be so", async () => {
  const empty = join(base, "empty");
  mkdirSync(empty);
  git(empty, ["init", "-q", "-b", "main"]);
  expect((await tool(empty, "git_status")).text).toContain("HEAD: no commits yet");
  expect((await tool(empty, "git_log")).text).toContain("This repository has no commits yet.");
  expect((await tool(empty, "git_branches")).text).toContain("(no branches)");
});

test("a result stays within what Iris hands back whole", async () => {
  const wide = join(base, "wide");
  mkdirSync(wide);
  git(wide, ["init", "-q", "-b", "main"]);
  writeFileSync(join(wide, "wide.txt"), Array.from({ length: 300 }, () => "x".repeat(400)).join("\n") + "\n");
  git(wide, ["add", "."]);
  git(wide, ["commit", "-qm", "wide"]);
  for (const name of ["git_file_at", "git_blame", "git_show"]) {
    const { text } = await tool(wide, name, { path: "wide.txt" });
    expect(text.length).toBeLessThan(ROOM + 1_000);
    expect(text).toContain("To read on");
  }
});
