/**
 * Notifications on an iPhone: what Iris rings for goes to Apple, which shows it while the app is closed.
 *
 *   run ring   is given the device and what to show, as JSON, or only the number on the app. It exits with
 *              zero once Apple took it, and prints {"gone":true} when Apple says that the app is on that
 *              phone no more
 *
 * Apple takes it from whoever signs with a key of the account the app was built with. The person makes
 * that key and says where its file is (APPLE_KEY, APPLE_TEAM). It is read here, signs a pass that lasts
 * under an hour, and goes nowhere. What a notification shows passes through Apple: that is why Iris puts
 * the words of an agent in it only where the person said so in the app.
 */
import { createPrivateKey, sign } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { connect } from "node:http2";
import { basename, join } from "node:path";
import type { Bell, Ring } from "../../src/runtime/types.ts";

type Shown = Ring | Pick<Ring, "count">;
type Answer = { status: number; reason: string };
type Pass = { key: string; team: string; at: number; text: string };
/** What is kept from one time to the next: the pass, and which of Apple's two answers for each phone. */
type Kept = { pass?: Pass; place: Record<string, number> };

// An app put on a phone from Xcode is on trial for Apple, which answers for it at an address of its own.
// APPLE_PUSH_AT is only for a check: a server on this machine in the place of both.
const HERE = /^http:\/\/127\.0\.0\.1:\d+$/.exec(process.env.APPLE_PUSH_AT ?? "")?.[0];
const PLACES = HERE ? [`${HERE}/trial`, HERE]
  : ["https://api.sandbox.push.apple.com", "https://api.push.apple.com"];
const PATIENCE_MS = 12_000;
// Apple refuses a pass older than an hour, and one that changes more than every twenty minutes.
const PASS_MS = 45 * 60_000;
// How long Apple keeps one for a phone that is off.
const KEPT_SECONDS = 24 * 60 * 60;
const GONE = new Set(["Unregistered", "ExpiredToken"]);
// What the other of the two may answer better.
const ELSEWHERE = new Set(["BadDeviceToken", "BadEnvironmentKeyIdInToken"]);
const WHY: Record<string, string> = {
  InvalidProviderToken: "Apple does not take the key: check that APPLE_TEAM is the team it was made in",
  BadEnvironmentKeyIdInToken: "The key is not for this kind of app: make one for both Sandbox and Production",
  TopicDisallowed: "The key may not ring this app: it has to be of the team the app was built with",
  DeviceTokenNotForTopic: "The app on the phone was built under another name than the one it says",
  TooManyRequests: "Apple was asked too often for this phone",
};

const file = join(process.env.EXTENSION_DIR ?? ".", "kept.json");
function kept(): Kept {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Kept;
  } catch {
    return { place: {} };
  }
}
function keep(change: Partial<Kept>): void {
  writeFileSync(`${file}.new`, JSON.stringify({ ...kept(), ...change }), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

// What signs for the person: made with their key, and used again for as long as Apple lets it.
function passOf(fresh: boolean): string {
  const { APPLE_KEY: path = "", APPLE_TEAM: team = "" } = process.env;
  const key = /^AuthKey_([A-Z0-9]{10})\.p8$/.exec(basename(path))?.[1];
  if (key === undefined) {
    throw new Error("APPLE_KEY is the path of a file named AuthKey_XXXXXXXXXX.p8, as Apple gave it");
  }
  const { pass } = kept();
  const holds = pass?.key === key && pass.team === team && Date.now() - pass.at < PASS_MS;
  if (holds && !fresh) return pass.text;
  const at = Date.now();
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");
  const said = `${part({ alg: "ES256", kid: key })}.${part({ iss: team, iat: Math.floor(at / 1000) })}`;
  const signed = sign("sha256", Buffer.from(said), { key: keyIn(path), dsaEncoding: "ieee-p1363" });
  const text = `${said}.${signed.toString("base64url")}`;
  keep({ pass: { key, team, at, text } });
  return text;
}
function keyIn(path: string): KeyObject {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error("The key is not where APPLE_KEY says, or cannot be read: say where it is now");
  }
  try {
    return createPrivateKey(text);
  } catch {
    throw new Error("The file APPLE_KEY names holds no key");
  }
}

// Hand one notification to Apple. Resolves to what it answered.
function post(place: string, bell: Bell, ring: Shown, pass: string): Promise<Answer> {
  const { origin, pathname } = new URL(place);
  // With the number alone nothing is shown, and nobody is disturbed.
  const read = "text" in ring ? ring : null;
  const shown = {
    badge: ring.count,
    ...(read && { alert: { title: read.title, body: read.text }, "thread-id": read.thread }),
    ...(read && (read.silent ? { "interruption-level": "passive" } : { sound: "default" })),
  };
  return new Promise((done, failed) => {
    const line = connect(origin);
    const fall = (error: Error): void => {
      line.destroy();
      failed(new Error(`Apple cannot be reached: ${error.message}`));
    };
    const timer = setTimeout(() => fall(new Error("no answer in time")), PATIENCE_MS);
    line.once("error", fall);
    const asked = line.request({
      ":method": "POST", ":path": `${pathname === "/" ? "" : pathname}/3/device/${bell.address}`,
      authorization: `bearer ${pass}`, "apns-topic": bell.app, "apns-push-type": "alert",
      "apns-priority": read === null || read.silent ? "5" : "10",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + KEPT_SECONDS),
      // The same thing handed over twice, after an answer that was lost, is shown once.
      "apns-collapse-id": (read?.id ?? "count").slice(0, 64),
    });
    let status = 0;
    let said = "";
    asked.setEncoding("utf8");
    asked.on("response", (headers) => { status = Number(headers[":status"]); });
    asked.on("data", (piece: string) => { said += piece; });
    asked.once("error", fall);
    asked.once("end", () => {
      clearTimeout(timer);
      line.close();
      done({ status, reason: reasonIn(said) });
    });
    asked.end(JSON.stringify({ ...read?.data, aps: shown }));
  });
}
function reasonIn(text: string): string {
  try {
    return String((JSON.parse(text) as { reason?: unknown }).reason ?? "");
  } catch {
    return "";
  }
}

// True once Apple took it, false when the app is on the phone no more.
async function ring(bell: Bell, ring: Shown): Promise<boolean> {
  if (!/^[0-9a-f]{32,200}$/i.test(bell.address)) throw new Error("This is not the address of an iPhone");
  const { place } = kept();
  const first = place[bell.address] ?? 0;
  const refused: string[] = [];
  for (const at of [first, 1 - first]) {
    let answer = await post(PLACES[at]!, bell, ring, passOf(false));
    if (answer.reason === "ExpiredProviderToken") answer = await post(PLACES[at]!, bell, ring, passOf(true));
    const { status, reason } = answer;
    if (ELSEWHERE.has(reason)) {
      refused.push(reason);
      continue;
    }
    if (status !== 200 && !GONE.has(reason)) throw new Error(WHY[reason] ?? `Apple said ${reason || status}`);
    if (status === 200 && place[bell.address] !== at) keep({ place: { ...place, [bell.address]: at } });
    return status === 200;
  }
  const why = refused.find((reason) => reason !== "BadDeviceToken");
  if (why) throw new Error(WHY[why]);
  return false;
}

if (process.argv[2] !== "ring") {
  console.error("run ring");
  process.exit(64);
}
try {
  const asked = JSON.parse(readFileSync(0, "utf8")) as { bell: Bell; ring: Shown };
  if (!await ring(asked.bell, asked.ring)) console.log(JSON.stringify({ gone: true }));
  // A line to Apple that is being closed would hold it up.
  process.exit(0);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
