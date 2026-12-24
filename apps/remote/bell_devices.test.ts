import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { at, call, newHome, tidy } from "../../tests/playing.ts";
import { ASKS, device, MINUTE, nobody, PHONE, ringing } from "../../tests/ringing.ts";
import { note } from "./bell.ts";
import { markOf, remotePlace } from "./place.ts";

// Which device is rung, by which server, and what each of them remembers of it.
afterEach(tidy);

test("a log put back from an older copy rings for what comes next", async () => {
  const one = at([{ text: "Here I am." }]);
  const home = newHome();
  const { bells, mark, again, later, texts } = ringing(one.iris, home);
  await bells.set(mark, PHONE);
  const place = remotePlace(home);
  place.keepBells({ [mark]: { ...place.bells()[mark]!, told: 900 } });
  const after = again();
  later(20_000);
  await device(one).send("Hello");
  later(5_000);
  await after.look(nobody);
  expect(texts()).toEqual([["one", "Wrote to you.", 0]]);
});

test("a device that cannot be rung is tried again, nothing is lost, and it is said once", async () => {
  const one = at([{ text: "Done." }, { text: "Done again." }]);
  const { bells, again, mark, later, texts, said, service } = ringing(one.iris);
  await bells.set(mark, PHONE);
  later(20_000);
  await device(one).send("Go");
  later(5_000);
  const says = service.says;
  service.says = async () => { throw new Error("Apple cannot be reached: no network\n[exit code 1]"); };
  await bells.look(nobody);
  await bells.look(nobody);
  later(20_000);
  await bells.look(nobody);
  expect(said).toEqual(["Phone could not be rung: Apple cannot be reached: no network"]);
  service.says = says;
  later(2 * MINUTE);
  // Also by a server that was started again meanwhile, and only once: not before an app that was open had
  // the time to come back to it.
  const next = again();
  await next.look(nobody);
  expect(texts()).toEqual([]);
  later(20_000);
  await next.look(nobody);
  await next.look(nobody);
  expect(texts()).toEqual([["one", "Wrote to you.", 0]]);
  const last = again();
  later(20_000);
  await last.look(nobody);
  expect(texts()).toEqual([]);
  // The app was removed from the device: that is said, and nothing is rung any more.
  service.says = async () => false;
  await last.set(mark, { test: true });
  expect((await last.set(mark, {})).why).toBeString();
  await device(one).send("Again");
  later(5 * MINUTE);
  await last.look(nobody);
  expect(await last.set(mark, {})).toMatchObject({ on: false });
  expect(said.at(-1)).toBe("the app is no more on Phone, which is rung no more");
});

test("an app that was let in twice is rung once, as it says now, and no more once it says so", async () => {
  const one = at([{ text: "First." }, { text: "Second." }]);
  const home = newHome();
  const { bells, mark, later, texts } = ringing(one.iris, home);
  await bells.set(mark, { ...PHONE, words: true });
  const next = markOf(remotePlace(home).admit("Phone", "127.0.0.1"));
  await bells.set(next, PHONE);
  later(20_000);
  await device(one).send("Go");
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([["one", "Wrote to you.", 0]]);
  await bells.set(mark, { ...PHONE, words: true });
  await bells.set(next, PHONE);
  await bells.set(next, { address: "" });
  await device(one).send("Go on");
  later(5_000);
  await bells.look(nobody);
  expect(texts()).toEqual([]);
});

test("what an app asks for by itself once it was put away does not bring it back", () => {
  const present = new Map<string, { heard: number; away: boolean }>();
  const phone = (said: Parameters<typeof note>[2], heard: number) => {
    note(present, "phone", said, heard);
    return present.get("phone");
  };
  expect(phone("config", 1)).toEqual({ heard: 1, away: false });
  expect(phone("away", 2)).toEqual({ heard: 2, away: true });
  phone("config", 3);
  expect(phone("ping", 4)).toEqual({ heard: 2, away: true });
  expect(phone("close", 5)).toEqual({ heard: 5, away: false });
});

test("what the open app showed does not ring after a restart, and spoiled bells are asked anew", async () => {
  const one = at([call("ask", { text: "Which one?" })], ASKS);
  const home = newHome();
  const { bells, mark, again, later, now, texts, said } = ringing(one.iris, home);
  await bells.set(mark, PHONE);
  later(20_000);
  await device(one).send("Ask me");
  await bells.look(new Map([[mark, { heard: now(), away: false }]]));
  later(2_000);
  await bells.look(new Map([[mark, { heard: now(), away: false }]]));
  const after = again();
  later(20_000);
  await after.look(nobody);
  expect(texts()).toEqual([]);
  writeFileSync(join(home, "remote", "bells.json"), "");
  expect(await again().set(mark, {})).toMatchObject({ on: false });
  expect(said).toEqual([expect.stringContaining("how the devices are rung could not be read")]);
});
