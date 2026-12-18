import { expect, test } from "bun:test";
import { analytics, mailbox } from "./cases.ts";
import { report } from "./report.ts";
import { layout } from "./incident.ts";
import { cluster, compile, original } from "./traffic.ts";

test.skipIf(process.env.IRIS_FACTORY !== "1")("reject unsafe code and roll back a broken canary", async () => {
  expect(() => compile(original + "\nthrow Error()")).toThrow("Rejected");
  const app = cluster();
  try {
    const before = await app.batch(48, "A");
    expect(before.errors).toBe(12);
    expect(before.log.filter(row => row.includes("rates") && row.includes(" 410 "))).toHaveLength(24);
    const test = { region: "EU", expected: 200 };
    const fixed = original.replace('region === "EU" ? "/v1/quote" : ', "");
    expect((await app.test(original, test)).map(t => t.actual)).toEqual([502, 200, 200]);
    await expect(app.test(fixed, { ...test, region: "US" })).rejects.toThrow("EU success");
    expect((await app.test(fixed, test)).every(t => t.pass)).toBe(true);
    const bad = fixed.replace("/v2/quote", "/v9/quote");
    expect((await app.test(bad, test)).some(t => t.pass)).toBe(false);
    await expect(app.deploy(bad)).rejects.toThrow("Canary failed");
    expect((await app.batch(4, "K")).errors).toBe(1);
    const { canary, replay } = await app.deploy(fixed);
    expect([canary.size, canary.errors, replay.size, replay.errors]).toEqual([4, 0, 48, 0]);
  } finally {
    app.stop();
  }
});

test("a view can select and order only the available queries", () => {
  const valid: ReturnType<typeof layout>["blocks"] = [["matrix", "initialTraffic"], ["topology", "failedRequests"]];
  expect(layout("opened", valid)).toEqual({ blocks: valid, selected: true });
  const release = [["comparison", "release"], ["matrix", "replayTraffic"]];
  expect(layout("opened", release).selected).toBe(false);
  expect(layout("closed", release).selected).toBe(true);
  for (const bad of [null, {}, [], [...valid, valid[0]], [["__proto__", "ticket"], valid[0]],
    [["diff", "ticket"], valid[0]], [["matrix", "select * from ops"], valid[0]],
    [["decision", "ticket", "<script>"], valid[0]]]) {
    expect(layout("closed", bad).selected).toBe(false);
  }
});

test("the support lab checks the case ID and keeps payment identifiers out of the draft", () => {
  const example = mailbox();
  const action = { id: "CS-817", status: "reopened", reason: "Only one capture", reply: "See CS-817." };
  expect(() => example.verify(JSON.stringify({ ...action, id: "CS-801" }))).toThrow();
  expect(() => example.verify(JSON.stringify({ ...action, reply: "CS-817 P-011" }))).toThrow();
  const result = example.verify(JSON.stringify(action));
  expect(result.charges.map(c => c[2])).toEqual(["captured", "authorized"]);
  expect(result.cases.split("reopened")).toHaveLength(2);
});

test("analytics keeps the measured baseline independent of model prose", () => {
  const lab = analytics();
  const action = { platform: "iOS", hour: 9, category: "wallet", reason: "Check baseline", next: "Inspect logs" };
  expect(() => lab.verify(JSON.stringify({ ...action, hour: 8 }))).toThrow();
  const { rows } = lab.verify(JSON.stringify(action));
  expect(rows.reduce((n, row) => n + Number(row.attempts), 0)).toBe(60000);
  const samples = rows.filter(r => r.platform === "iOS" && r.hour === 9);
  expect(samples.map(r => r.wallet)).toEqual([28, 56, 42, 28, 938]);
});

test("rendered evidence never becomes active HTML", () => {
  const input = "<script>alert(1)</script>";
  const data = report({
    name: input, title: input, subtitle: input, status: input, steps: [[0, input, input]], ops: [],
    pages: [{ label: input, blocks: [["decision", "message"]], selected: true,
      evidence: { message: { title: input, source: input, rows: [[input, input]] } } }],
  }, "");
  expect(data).not.toContain(input);
  expect(data).toContain("&lt;script&gt;");
  expect(data).toContain("default-src 'none'");
});
