import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { anthropic, openIris } from "../../src/runtime/iris.ts";
import { remotePlace } from "./place.ts";
import { openDoor } from "./server.ts";

const home = mkdtempSync(join(tmpdir(), "iris-door-"));
const iris = openIris({ home, model: (settings) => anthropic(settings) });
const door = openDoor({ iris, place: remotePlace(home), say: () => {} });
const at = `http://127.0.0.1:${door.port}`;
afterAll(() => door.close());

test("a page of another site is refused, and a program or a page of the server's own is heard", async () => {
  const from = (origin?: string): Promise<number> =>
    fetch(at, { headers: origin === undefined ? {} : { origin } }).then((answer) => answer.status);
  expect(await from()).toBe(200);
  expect(await from(`http://127.0.0.1:${door.port}`)).toBe(200);
  expect(await from("http://127.0.0.1")).toBe(200);
  expect(await from("https://example.com")).toBe(403);
  expect(await from("null")).toBe(403);
});
