import { expect, test } from "bun:test";
import { join } from "node:path";

// The machine is worked out while host.ts is read, so each system is tried by a Bun of its own that
// takes itself for it: a name used before it is made fails only there, and only then.
test("the machine is worked out on every system Iris runs on", () => {
  for (const platform of ["darwin", "linux", "win32"]) {
    const source = `Object.defineProperty(process, "platform", { value: "${platform}" });
      const { host } = await import(${JSON.stringify(join(import.meta.dir, "host.ts"))});
      console.log(host.shell, typeof host.name());`;
    const run = Bun.spawnSync([process.execPath, "-e", source], { stderr: "pipe" });
    expect(run.stderr.toString()).toBe("");
    expect(run.stdout.toString()).toContain("string");
  }
});
