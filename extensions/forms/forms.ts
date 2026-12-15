/** Fixed-purpose portal operations. The server must compare the revision and envelope atomically on submit. */
const operations = {
  case_read: { method: "GET", suffix: "" },
  case_draft: { method: "PUT", suffix: "/draft" },
  case_submit: { method: "POST", suffix: "/submit" },
} as const;

async function main(): Promise<void> {
  const command = process.argv[2] ?? "";
  if (!Object.hasOwn(operations, command)) throw new Error("Unknown forms operation.");
  const { method, suffix } = operations[command as keyof typeof operations];
  const input = JSON.parse(await Bun.stdin.text()) as Record<string, string>;
  if (typeof input.caseId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.caseId)) {
    throw new Error("Invalid case ID.");
  }
  const base = new URL(process.env.FORMS_URL ?? "");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !(local && base.protocol === "http:")) throw new Error("Use an HTTPS portal.");
  if (base.username || base.password || base.search || base.hash) throw new Error("Use a plain portal base URL.");
  base.pathname = base.pathname.replace(/\/$/, "") + "/cases/" + input.caseId + suffix;
  const headers = new Headers({ accept: "application/json" });
  if (process.env.FORMS_TOKEN) headers.set("authorization", "Bearer " + process.env.FORMS_TOKEN);
  let body: string | undefined;
  if (method !== "GET") {
    if (!input.recipient?.trim() || !input.content?.trim()) throw new Error("Recipient and content are required.");
    if (method === "POST" && !input.revision?.trim()) throw new Error("A draft revision is required.");
    headers.set("content-type", "application/json");
    body = JSON.stringify({ recipient: input.recipient, content: input.content, revision: input.revision });
  }
  const response = await fetch(base, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("Portal returned HTTP " + response.status + ". Read the case before retrying.");
  const reply = await response.json() as Record<string, unknown>;
  if (method === "PUT" && (typeof reply.revision !== "string" || !reply.revision.trim())) {
    throw new Error("The portal did not return a draft revision.");
  }
  if (method === "POST" && (typeof reply.receipt !== "string" || !reply.receipt.trim())) {
    throw new Error("Submission unconfirmed. Read the case to check for a receipt.");
  }
  if (method === "PUT") {
    console.log(JSON.stringify({ revision: reply.revision, review: { tool: "case_submit",
      input: { caseId: input.caseId, recipient: input.recipient, content: input.content, revision: reply.revision } } }));
    return;
  }
  console.log(JSON.stringify(reply));
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Portal operation failed.");
  process.exitCode = 1;
}
