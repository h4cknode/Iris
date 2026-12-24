import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openIris } from "../../src/runtime/iris.ts";
import { remotePlace } from "./place.ts";
import type { Ask, Tell } from "./protocol.ts";
import { openDoor } from "./server.ts";

const home = mkdtempSync(join(tmpdir(), "iris-door-"));
// It stands for the one that rings a phone, and writes down what it was asked to ring it with.
const bell = join(home, "extensions", "bell");
mkdirSync(bell, { recursive: true });
writeFileSync(join(bell, "extension.json"),
  JSON.stringify({ about: "Rings", rings: "apple", script: "ring.ts" }));
writeFileSync(join(bell, "ring.ts"),
  `require("node:fs").writeFileSync("rang.json", require("node:fs").readFileSync(0, "utf8"));`);
const iris = openIris({ home });
const place = remotePlace(home);
const door = openDoor({ iris, place, say: () => {} });
const at = `http://127.0.0.1:${door.port}`;
afterAll(() => {
  door.close();
  iris.close();
});

// A device that was let in: what it asks, and the first thing of a kind it is told.
async function device() {
  const socket = new WebSocket(at.replace("http", "ws"));
  const told: Tell[] = [];
  socket.onmessage = ({ data }) => void told.push(JSON.parse(String(data)) as Tell);
  await new Promise((done) => { socket.onopen = done; });
  const ask = (what: Ask): void => socket.send(JSON.stringify(what));
  async function next<Type extends Tell["type"]>(type: Type): Promise<Extract<Tell, { type: Type }>> {
    for (let turn = 0; turn < 400; turn += 1) {
      const found = told.findIndex((each) => each.type === type);
      if (found >= 0) return told.splice(found, 1)[0] as Extract<Tell, { type: Type }>;
      await Bun.sleep(10);
    }
    throw new Error(`${type} was not told: ${JSON.stringify(told)}`);
  }
  place.allowNext();
  ask({ type: "hello", device: "Phone" });
  await next("welcome");
  return { ask, next, close: () => socket.close() };
}

test("a page of another site is refused, and a program or a page of the server's own is heard", async () => {
  const from = (origin?: string): Promise<number> =>
    fetch(at, { headers: origin === undefined ? {} : { origin } }).then((answer) => answer.status);
  expect(await from()).toBe(200);
  expect(await from(`http://127.0.0.1:${door.port}`)).toBe(200);
  expect(await from("http://127.0.0.1")).toBe(200);
  expect(await from("https://example.com")).toBe(403);
  expect(await from("null")).toBe(403);
});

test("a device says how it is rung, and is rung to try it", async () => {
  const { ask, next, close } = await device();
  const given = { service: "apple", address: "ab12", app: "app.example" } as const;
  ask({ type: "config", id: "1", what: "bell", given: {} });
  expect(await next("config")).toMatchObject({ got: { on: false } });
  ask({ type: "config", id: "2", what: "bell", given: { ...given, test: true } });
  expect(await next("config"))
    .toEqual({ type: "config", id: "2", got: { on: true, words: false, quiet: [] } });
  expect(JSON.parse(readFileSync(join(bell, "rang.json"), "utf8"))).toMatchObject({
    bell: { address: "ab12", app: "app.example" }, ring: { title: "Iris" },
  });
  ask({ type: "config", id: "3", what: "bell", given: { address: "xy", app: "app.example" } });
  expect(await next("config")).toMatchObject({ id: "3", why: expect.stringContaining("needs its service") });
  ask({ type: "away" });
  close();
});
