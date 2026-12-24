import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { at, call, tidy } from "../../../tests/playing.ts";
import { HIDDEN, hidden } from "./secrets.ts";

// Keys a tool comes across: what the model reads, and the log keeps, has a mark in their place.
afterEach(tidy);

// Put together here, so that no whole key stands in this file.
const line = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
const pem = (kind = ""): string =>
  [`-----BEGIN ${kind}PRIVATE KEY-----`, line, line, "AbCd==", `-----END ${kind}PRIVATE KEY-----`].join("\n");
// One of another kind ends with a sum of a few letters.
const block = pem("PGP ").replaceAll("KEY-", "KEY BLOCK-").replace("AbCd==", "AbCd==\n=x9Yz");
const token = `ghp_${"a1B2c3D4e5F6".repeat(3)}`;

test("a private key is hidden whole, however it is written", () => {
  for (const key of [pem(), pem("RSA "), pem("OPENSSH "), block]) {
    expect(hidden(`one\n${key}\ntwo`)).toMatch(/^one\n‹hidden by Iris: a private key[^›]*›\ntwo$/);
  }
  // Numbered by the tool that read it, with its line ends written out, and cut before its end. One that asks
  // for a password says how it was closed before it begins.
  const numbered = (text: string): string =>
    text.split("\n").map((each, n) => `${n + 1}\t${each}`).join("\n");
  const closed = pem("RSA ").replace("\n", "\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,A1B2\n\n");
  const cut = pem().split("\n").slice(0, 3).join("\n");
  for (const text of [numbered(pem()), numbered(closed), closed, JSON.stringify({ key: pem() }), cut]) {
    expect(hidden(text)).toContain(HIDDEN);
    expect(hidden(text)).not.toMatch(/MIIE|AbCd/);
  }
});

test("a private key is hidden where a commit takes it out and where a search finds it", () => {
  const each = (before: (n: number) => string): string =>
    pem().split("\n").map((one, n) => before(n) + one).join("\n");
  const ways = [each(() => "-"), each(() => "+"), each(() => "> "), each((n) => `${n + 1}-`),
    each((n) => `deploy.pem:${n + 1}:`), each((n) => `my keys/deploy.pem-${n + 1}-`),
    each((n) => `2026-12-24T05:12:${10 + n}Z web | `)];
  for (const text of ways) {
    expect(hidden(`one\n${text}\ntwo`)).toContain(HIDDEN);
    expect(hidden(`one\n${text}\ntwo`)).not.toMatch(/MIIE|AbCd/);
  }
});

test("a private key is hidden with its lines in one, in a list, in code and between two tags", () => {
  const lines = pem().split("\n");
  const ways = [lines.join(""), lines.join(" "), JSON.stringify(lines), JSON.stringify(lines, null, 2),
    lines.map((each) => `  "${each}\\n" +`).join("\n"), `${lines.slice(0, 3).join("\n")}</key>`,
    JSON.stringify(pem()).replaceAll("j", "\\/")];
  for (const text of ways) {
    const left = hidden(`KEY=${text}\nand words after it`);
    expect(left).toMatch(/^KEY=[^]*‹hidden by Iris[^]*\nand words after it$/);
    expect(left).not.toMatch(/MIIE|0BAQ/);
  }
});

test("the files a search for keys found keep their names", () => {
  const files = ["alpha", "bravo", "charlie", "delta"].map((name) => `certificates/staging/${name}.pem`);
  const begin = pem().split("\n")[0]!;
  const found = hidden(files.map((file) => `${file}:1:${begin}`).join("\n"));
  for (const file of files) expect(found).toContain(file);
});

test("a long text shaped like the start of a key is looked through at once, and so is what follows", () => {
  const begin = pem().split("\n")[0]!;
  const pieces = ["1:\n", " ", "a-1-\n", `${begin}\n`, "a".repeat(290) + "\n", "1-2-3-\n", "\\", "-", "\\n",
    "notes/2026-12-01-7-\n", "1234567890123456-1234567890123456-\n", "Ab: c\n"];
  const texts = pieces.map((each) => `${begin}\n${each.repeat(120_000 / each.length)}`);
  const from = performance.now();
  for (const text of [...texts, `${"1 ".repeat(140)}${begin}\n${"1".repeat(120_000)}`]) {
    expect(hidden(`${text}\nsome words\n${pem()}\n`)).not.toContain("MIIE");
  }
  expect(performance.now() - from).toBeLessThan(1_500);
});

test("keys of services are hidden, and what only looks a little like one is not", () => {
  const others = [`sk-ant-api03-${"x9".repeat(20)}`, `glpat-${"Z8y7".repeat(5)}`, `AIza${"Sy123".repeat(7)}`];
  const keys = [token, ...others];
  for (const key of keys) expect(hidden(`KEY="${key}"`)).toMatch(/^KEY="‹hidden by Iris: [^›]*›"$/);
  const plain = [
    "-----BEGIN PRIVATE KEY----- marks where a key begins, and the file goes on for many more lines.",
    pem().split("\n").filter((each) => each.startsWith("---")).join("\n"),
    "-----BEGIN CERTIFICATE-----\n" + line + "\n-----END CERTIFICATE-----",
    "sk-loading-indicator-with-a-rather-long-class-name", "ghp_short", "1234567890:AAbb", "a".repeat(400),
  ];
  for (const text of plain) expect(hidden(text)).toBe(text);
});

test("a key a command prints reaches neither the model nor the log, and is not written over", async () => {
  const one = at([
    call("shell", { command: "cat deploy.env" }),
    call("read", { path: "deploy.env" }),
    () => {
      const seen = (one.events({ type: "tool_result" }).at(-1)!.payload as { output: string }).output;
      return call("write", { path: "deploy.env", content: seen });
    },
    call("edit", { path: "deploy.env", old: "HOST=one", new: "HOST=two" }),
    { text: "Changed." },
  ], { toolAssignments: ["shell", "read", "write", "edit"] });
  const file = join(one.agent.workspace, "deploy.env");
  writeFileSync(file, `HOST=one\nTOKEN=${token}\n`);
  await one.chat.send("Point it at two.");
  type Result = { output: string; isError: boolean };
  const results = one.events({ type: "tool_result" }).map(({ payload }) => payload as Result);
  expect(results.slice(0, 2).map(({ output }) => output.includes(HIDDEN))).toEqual([true, true]);
  expect(results[2]).toMatchObject({ isError: true });
  expect(results[2]!.output).toContain("the key would be lost");
  expect(readFileSync(file, "utf8")).toBe(`HOST=two\nTOKEN=${token}\n`);
  expect(JSON.stringify([one.events(), one.requests])).not.toContain(token);
});
