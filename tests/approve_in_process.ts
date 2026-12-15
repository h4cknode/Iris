/** Child process used to interrupt a real approved tool between portal acceptance and the SQLite result. */
import { createIris } from "../sdk/index.ts";
import { scripted } from "../src/runtime/models/index.ts";

const [home, sessionId, questionId] = process.argv.slice(2);
if (!home || !sessionId || !questionId) throw new Error("Missing test worker arguments.");
const iris = createIris({ home, model: process.argv[5] === "live" ? undefined : scripted([{ text: "Submission finished." }]) });
try {
  await iris.resumeSession("tester", sessionId).approve(questionId);
} finally { iris.close(); }
