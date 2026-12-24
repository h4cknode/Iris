/**
 * `iris remote`: turn on the server devices talk to, say where it answers, and choose which devices
 * come in. The keeper runs the server: this only says what the person wants and shows what is so.
 */
import { addresses, isFar } from "../../remote/addresses.ts";
import { remotePlace } from "../../remote/place.ts";
import type { RemotePlace } from "../../remote/place.ts";
import type { Iris } from "../../../src/runtime/iris.ts";

// How long to wait for the server to answer: the keeper may have to be started afresh first.
const PATIENCE_MS = 20_000;

/** `lit` makes sure that a keeper with this code is up. */
export async function remote(
  iris: Iris, action = "on", name: string | undefined, lit: () => Promise<void>,
): Promise<number> {
  if (!["on", "off", "status", "allow", "forget"].includes(action)) {
    throw new Error("Choose remote on, off, status, allow or forget.");
  }
  if (name !== undefined && action !== "forget") throw new Error(`remote ${action} takes nothing after it.`);
  const place = remotePlace(iris.home);
  if (action === "status") return show(place);
  if (action === "off") {
    place.turn(false);
    console.log("Devices can no longer reach Iris. The ones you let in are remembered.");
    return 0;
  }
  if (action === "forget") {
    if (!name) throw new Error("Say which device, as iris remote status names it.");
    if (place.forget(name) === 0) throw new Error(`No device here is named "${name}".`);
    console.log(`${name} is out. It has to be let in again to come back.`);
    return 0;
  }
  place.turn(true);
  await lit();
  const deadline = Date.now() + PATIENCE_MS;
  while (!(await answers(place)) && Date.now() < deadline) await Bun.sleep(200);
  if (!(await answers(place))) {
    throw new Error("The remote server did not start. Check up.log in this Iris home.");
  }
  if (action === "allow") {
    place.allowNext();
    console.log("The next device that asks to come in, within two minutes, is let in.");
    return 0;
  }
  return show(place);
}

async function show(place: RemotePlace): Promise<number> {
  const up = place.isOn() && await answers(place);
  if (!place.isOn()) console.log("Off. Turn it on with: iris remote on");
  else if (!up) console.log("On, and not answering: it runs while Iris is up. Check up.log in its home.");
  else {
    console.log("On. Open the Iris app on a device on this network and choose this computer.");
    for (const address of addresses()) {
      console.log(`  ${address}:${place.port()}${isFar(address) ? "  from any network, over your VPN" : ""}`);
    }
  }
  const bells = place.bells();
  for (const { name, mark, address, at } of place.devices()) {
    const rung = bells[mark] ? ", rung while the app is closed" : "";
    console.log(`Let in: ${name} (${address}, ${new Date(at).toLocaleString("en-GB")}${rung})`);
  }
  return 0;
}

// Whether what answers at the port is the server of this home, and not of another.
async function answers(place: RemotePlace): Promise<boolean> {
  try {
    const reply = await fetch(`http://127.0.0.1:${place.port()}/`, { signal: AbortSignal.timeout(1_000) });
    return (await reply.json() as { iris?: string }).iris === place.id();
  } catch {
    return false;
  }
}
