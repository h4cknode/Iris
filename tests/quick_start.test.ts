/** Check the documented onboarding path without credentials, providers or a running keeper. */
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function isolated(check: (home: string, run: (...args: string[]) => string) => void) {
  const root = mkdtempSync(join(tmpdir(), "iris-start-"));
  const home = join(root, "data");
  const env = { HOME: root, IRIS_HOME: home, PATH: process.env.PATH! };
  function run(...args: string[]) {
    const result = Bun.spawnSync([process.execPath, ...args], { cwd: root, env, stdin: "ignore" });
    if (!result.success) throw new Error(result.stderr.toString());
    return result.stdout.toString();
  }
  try {
    check(home, run);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

const cli = join(import.meta.dir, "../apps/terminal/cli/cli.ts");

test("help and unattended setup cannot create a full-access assistant", () => {
  isolated((home, run) => {
    run(cli, "--help");
    expect(() => run(join(import.meta.dir, "../setup.ts"))).toThrow("interactive terminal");
    expect(existsSync(home)).toBe(false);
  });
});

test("ask persists before login and the review example has no shell", () => {
  isolated((home, run) => {
    run(cli, "profile", "iris", "ask");
    expect(JSON.parse(run(cli, "settings", "iris")).profile).toBe("ask");
    run(cli, "new", "scout", "Review project notes", "--tools", "read,search,memory");
    const tools = JSON.parse(run(cli, "tools", "scout", "assigned"));
    expect(tools.sort()).toEqual(["memory", "read", "search"]);
    expect(existsSync(join(home, "up.pid"))).toBe(false);
  });
}, 20000);
