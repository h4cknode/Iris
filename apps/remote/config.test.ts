import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openIris } from "../../src/runtime/iris.ts";
import { configure } from "./config.ts";

test("a device gives an agent another folder that is there, and nothing else", async () => {
  const base = mkdtempSync(join(tmpdir(), "iris-folder-"));
  const work = join(base, "work");
  const other = join(base, "other");
  mkdirSync(work);
  mkdirSync(join(other, "inside"), { recursive: true });
  const iris = openIris({ home: join(base, "home") });
  const agent = iris.createAgent({ name: "scout", mission: "Test", workspace: work, toolAssignments: [] });
  // The device goes through the folders, then chooses one: a path from the person's home, or a whole one.
  const listed = await configure(iris, "folders", { path: other }) as { folders: string[] };
  expect(listed.folders).toEqual(["inside"]);
  const moved = await configure(iris, "folder", { agent: agent.id, path: other });
  expect(moved).toMatchObject({ workspace: other });
  expect(iris.agent(agent.id)?.workspace).toBe(other);
  await expect(configure(iris, "folder", { agent: agent.id, path: join(base, "gone") })).rejects
    .toThrow("not a directory");
  expect(iris.agent(agent.id)?.workspace).toBe(other);
  iris.close();
});
