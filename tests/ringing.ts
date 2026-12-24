/** A device that is rung when the app is closed: what the checks of the bell share. */
import type { Iris } from "../src/runtime/iris.ts";
import type { Agent, Bell, Ring } from "../src/runtime/types.ts";
import { createBells } from "../apps/remote/bell.ts";
import type { Present } from "../apps/remote/bell.ts";
import { markOf, remotePlace } from "../apps/remote/place.ts";
import { newHome } from "./playing.ts";

export const PHONE = { service: "apple", address: "ab12", app: "app.example" };
export const MINUTE = 60_000;
export const ASKS = { toolAssignments: ["ask"] };

/** A device that was let in and can be rung, on a clock the check turns. */
export function ringing(iris: Iris, home = newHome()) {
  const place = remotePlace(home);
  const mark = markOf(place.admit("Phone", "127.0.0.1"));
  const rang: Ring[] = [];
  const said: string[] = [];
  const numbers: number[] = [];
  const service = { async says(_: Bell, ring: Ring | Pick<Ring, "count">): Promise<boolean> {
    if ("text" in ring) rang.push(ring);
    else numbers.push(ring.count);
    return true;
  } };
  let ahead = 0;
  const now = (): number => Date.now() + ahead;
  const parts = {
    iris: { ...iris, ring: ((_, bell, ring) => service.says(bell, ring)) as Iris["ring"] },
    place, say: (line: string) => void said.push(line), now,
  };
  return {
    bells: createBells(parts), again: () => createBells(parts), mark, rang, numbers, said, service, now,
    later: (ms: number): void => { ahead += ms; },
    texts: () => rang.splice(0).map(({ title, text, count }) => [title, text, count]),
  };
}
/** The person writes on their device, and what an agent says goes there. */
export const device = (one: { iris: Iris; agent: Agent }) =>
  one.iris.terminal(one.agent, { sessionId: "s", remote: true, show: () => {} });
/** No device is there. */
export const nobody: Present = new Map();
