/**
 * The remote server as a program: `bun apps/remote/remote.ts`. The keeper starts it when the person
 * has turned it on (`iris remote on`) and holds its input: when that closes, because the keeper
 * asked or because it died, the server leaves too. It is a program of its own because it is the
 * only part of Iris that answers the network: it is given no credential, and cannot take the
 * keeper down with it.
 */
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { anthropic, openIris } from "../../src/runtime/iris.ts";
import { remotePlace } from "./place.ts";
import { openDoor } from "./server.ts";

const SERVICE = "_iris-agent._tcp";
// How long before a name that stopped being announced is announced again.
const AGAIN_MS = 10_000;

const home = resolve(process.env.IRIS_HOME || join(homedir(), ".iris"));
// The model is never called from here: the keeper does the work.
const iris = openIris({ home, model: (settings) => anthropic(settings) });
const place = remotePlace(home);
const say = (line: string): void => console.log(`${new Date().toLocaleTimeString("en-GB")} remote: ${line}`);

const door = openDoor({ iris, place, say });
say(`answering at port ${door.port}`);

let leaving = false;
let announcing: ReturnType<typeof spawn> | undefined;
function announce(): void {
  const asked = { name: iris.host.name(), type: SERVICE, port: door.port, facts: { id: place.id() } };
  const [program, ...args] = iris.host.announce(asked) ?? [];
  if (program === undefined) {
    say("this machine has no program to announce itself: type its address in the app");
    return;
  }
  // It goes on for as long as its input is open, so it ends with this process however that ends.
  announcing = spawn(program, args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
  announcing.once("error", () => {});
  announcing.once("close", () => {
    if (!leaving) setTimeout(announce, AGAIN_MS);
  });
}
announce();

function leave(): void {
  if (leaving) return;
  leaving = true;
  announcing?.stdin?.end();
  door.close();
  iris.close();
  process.exit(0);
}
process.stdin.on("end", leave);
process.stdin.on("close", leave);
process.stdin.resume();
process.on("SIGINT", leave);
process.on("SIGTERM", leave);
