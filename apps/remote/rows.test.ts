import { afterEach, expect, test } from "bun:test";
import { at, call, tidy } from "../../tests/playing.ts";
import { rowsOf } from "./rows.ts";

afterEach(tidy);

test("the list says what an agent waits for as its conversation shows it, until it is answered", async () => {
  const turns = [call("ask", { text: "Which one?" }), call("shell", { command: "echo hi" }), { text: "Hi." }];
  const one = at(turns, { profile: "ask", toolAssignments: ["ask", "shell"] });
  await one.chat.send("Go");
  const [asked] = rowsOf(one.iris);
  expect(asked).toMatchObject({ asks: true, waits: [{ part: { kind: "text", text: "Which one?" } }] });
  await one.chat.send("The first");
  const [wants] = rowsOf(one.iris);
  expect(wants!.waits).toHaveLength(1);
  expect(wants!.waits![0]!.part).toMatchObject({ kind: "request", calls: [{ detail: "echo hi" }] });
  const question = one.iris.asked(one.agent.id)[0]!;
  await one.chat.answer(question.id, "Yes", true);
  const [after] = rowsOf(one.iris);
  expect(after!.asks).toBe(false);
  expect(after).not.toHaveProperty("waits");
});

test("what an agent is for is told up to a whole word", () => {
  const one = at([], {});
  const workspace = one.iris.home;
  one.iris.createAgent({ name: "two", mission: "Reads the post,\n  and answers it.", workspace });
  one.iris.createAgent({ name: "three", mission: "Goes through each letter. ".repeat(9), workspace });
  const [, two, three] = rowsOf(one.iris);
  expect(two!.about).toBe("Reads the post, and answers it.");
  expect(three!.about.length).toBeLessThanOrEqual(141);
  expect(three!.about).toMatch(/ (Goes|through|each|letter\.)…$/);
});
