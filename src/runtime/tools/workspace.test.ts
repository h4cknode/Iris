import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { host } from "../host.ts";
import { createTools } from "./index.ts";

test("a workspace that is gone fails with the folder and what to do", () => {
  const gone = join(mkdtempSync(join(tmpdir(), "iris-gone-")), "workspace");
  expect(() => createTools({ root: gone, host })).toThrow(`works in is not there: ${gone}`);
  expect(() => createTools({ root: gone, host })).toThrow("iris folder");
});
