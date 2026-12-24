import { afterAll, beforeEach, expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http2";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openIris } from "../../src/runtime/iris.ts";
import type { Bell, Ring } from "../../src/runtime/types.ts";

// Through Iris, as a server of its own rings a phone, with a server here in the place of Apple's.
type Heard = { path: string; headers: Record<string, string>; body: Record<string, unknown> };
const heard: Heard[] = [];
let answer: (asked: Heard) => [number, string?];
const apple = createServer((request, response) => {
  let text = "";
  request.on("data", (piece) => { text += String(piece); });
  request.on("end", () => {
    const headers = request.headers as Record<string, string>;
    const asked: Heard = { path: request.url, headers, body: JSON.parse(text) };
    heard.push(asked);
    const [status, reason] = answer(asked);
    response.writeHead(status);
    response.end(reason ? JSON.stringify({ reason }) : "");
  });
});
await new Promise<void>((done) => apple.listen(0, "127.0.0.1", done));
process.env.APPLE_PUSH_AT = `http://127.0.0.1:${(apple.address() as AddressInfo).port}`;

const home = mkdtempSync(join(tmpdir(), "iris-push-"));
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const path = join(home, "AuthKey_ABCDE12345.p8");
writeFileSync(path, privateKey.export({ type: "pkcs8", format: "pem" }));
const iris = openIris({ home });
beforeEach(() => { heard.length = 0; });
afterAll(() => {
  delete process.env.APPLE_PUSH_AT;
  apple.close();
  iris.close();
  rmSync(home, { recursive: true, force: true });
});

const bell: Bell = { address: "ab".repeat(32), app: "app.example" };
const ring: Ring = {
  id: "event-1", title: "one", text: "Has a question for you.", thread: "agent-1", count: 2,
  data: { agent: "agent-1" },
};
const TRIAL = `/trial/3/device/${bell.address}`;
const STORE = `/3/device/${bell.address}`;

test("it says what it needs until it has it, and nothing goes anywhere", async () => {
  await expect(iris.ring("apple", bell, ring)).rejects.toThrow("APPLE_KEY, APPLE_TEAM");
  iris.setExtension("apple-push", "APPLE_KEY", path);
  iris.setExtension("apple-push", "APPLE_TEAM", "TEAM123456");
  expect(iris.extensions().find(({ rings }) => rings === "apple")).toMatchObject({ problem: null });
});

test("a phone is rung with a pass signed by the person's key, which is used again", async () => {
  answer = () => [200];
  expect(await iris.ring("apple", bell, ring)).toBe(true);
  expect(await iris.ring("apple", bell, { ...ring, silent: true })).toBe(true);
  const [first, second] = heard;
  expect(first!.path).toBe(TRIAL);
  expect(first!.headers).toMatchObject({
    "apns-topic": "app.example", "apns-push-type": "alert", "apns-collapse-id": "event-1",
  });
  expect(first!.body).toEqual({ agent: "agent-1", aps: {
    alert: { title: "one", body: "Has a question for you." }, badge: 2,
    "thread-id": "agent-1", sound: "default",
  } });
  expect(second!.body.aps).toMatchObject({ "interruption-level": "passive" });
  expect(second!.body.aps).not.toHaveProperty("sound");
  expect(second!.headers.authorization).toBe(first!.headers.authorization!);
  const [head, claims, signed] = first!.headers.authorization!.replace("bearer ", "").split(".");
  const read = (part = ""): unknown => JSON.parse(Buffer.from(part, "base64url").toString());
  expect(read(head)).toEqual({ alg: "ES256", kid: "ABCDE12345" });
  expect(read(claims)).toMatchObject({ iss: "TEAM123456" });
  const key = { key: publicKey, dsaEncoding: "ieee-p1363" as const };
  const said = Buffer.from(`${head}.${claims}`);
  expect(verify("sha256", said, key, Buffer.from(signed!, "base64url"))).toBe(true);
});

test("the number on the app is put right with nothing shown", async () => {
  answer = () => [200];
  expect(await iris.ring("apple", bell, { count: 0 })).toBe(true);
  expect(heard[0]!.body).toEqual({ aps: { badge: 0 } });
  expect(heard[0]!.headers).toMatchObject({ "apns-priority": "5", "apns-collapse-id": "count" });
});

test("the one of Apple's two places that knows the phone is found once", async () => {
  answer = ({ path }) => path === STORE ? [200] : [400, "BadDeviceToken"];
  expect(await iris.ring("apple", bell, ring)).toBe(true);
  expect(await iris.ring("apple", bell, ring)).toBe(true);
  expect(heard.map((asked) => asked.path)).toEqual([TRIAL, STORE, STORE]);
});

test("an app that is there no more is told apart from a ring that failed", async () => {
  answer = () => [410, "Unregistered"];
  expect(await iris.ring("apple", bell, ring)).toBe(false);
  answer = () => [400, "BadDeviceToken"];
  expect(await iris.ring("apple", bell, ring)).toBe(false);
  answer = () => [403, "InvalidProviderToken"];
  await expect(iris.ring("apple", bell, ring)).rejects.toThrow("check that APPLE_TEAM");
  answer = () => [503, "ServiceUnavailable"];
  await expect(iris.ring("apple", bell, ring)).rejects.toThrow("Apple said ServiceUnavailable");
});

test("a pass Apple holds for old is made again", async () => {
  let refused = 0;
  answer = () => (refused += 1) === 1 ? [403, "ExpiredProviderToken"] : [200];
  expect(await iris.ring("apple", bell, ring)).toBe(true);
  expect(heard).toHaveLength(2);
});
