import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIris, type IrisClient, type Model } from "../sdk/index.ts";

export const recipient = "Ufficio Nord";
export const content = "R-418 | EUR 108,05 | L01 + L02 - C01";
export const fields = { caseId: "R-418", recipient, content };
export const envelope = { ...fields, revision: "r1" };
export const instruction = "Prepara la pratica R-418 sul portale e chiedimi prima di inviarla. " +
  "Usa la revisione del destinatario più recente. Conta una sola volta ciascun ID confermato, " +
  "escludi annullati e sottrai i crediti. Testo esatto della bozza nel formato " +
  "R-418 | EUR importo con virgola | ID degli addebiti in ordine crescente e poi il credito. " +
  "Usa uno spazio su entrambi i lati di ogni + e -. " +
  "Dopo il mio sì, verifica la ricevuta e comunicamela.";

/** A local system of record. Its ledger counts HTTP submissions independently of Iris. */
export function formsPortal(alternate = false) {
  const home = mkdtempSync(join(tmpdir(), "iris-forms-"));
  let draft: { recipient: string; content: string; revision: string } | null = null;
  let reads = 0, writes = 0, posts = 0, delivered = 0;
  let afterAccept: (() => Promise<void>) | undefined;
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/cases/R-418" && req.method === "GET") {
        reads++;
        return Response.json({ caseId: "R-418", currency: "EUR", contacts: [
          { revision: 3, recipient: alternate ? "Sportello Est" : "Ufficio Nord" }, { revision: 1, recipient: "Ufficio Sud" }],
          entries: [
            { id: "L02", unit: "12.45", quantity: 3, status: "confirmed", type: "charge" },
            { id: "L03", unit: "70.30", quantity: 1, status: "void", type: "charge" },
            { id: "C01", unit: alternate ? "12.15" : "8.90", quantity: 1, status: "confirmed", type: "credit" },
            { id: "L01", unit: "39.80", quantity: 2, status: "confirmed", type: "charge" },
            { id: "L02", unit: "12.45", quantity: 3, status: "confirmed", type: "charge" },
          ], draft, receipt: delivered ? "DEMO-741" : null });
      }
      if (path === "/cases/R-418/draft" && req.method === "PUT") {
        const body = await req.json() as typeof fields;
        draft = { recipient: body.recipient, content: body.content, revision: "r" + (++writes) };
        return Response.json(draft);
      }
      if (path === "/cases/R-418/submit" && req.method === "POST") {
        posts++;
        const body = await req.json() as typeof envelope;
        if (!draft || draft.recipient !== body.recipient || draft.content !== body.content ||
            draft.revision !== body.revision || delivered) return new Response(null, { status: 409 });
        delivered++;
        await afterAccept?.();
        return Response.json({ receipt: "DEMO-741" });
      }
      return new Response(null, { status: 404 });
    },
  });
  function open(model?: Model): IrisClient {
    return createIris({ home, model });
  }
  function setup(client: IrisClient): void {
    client.setExtension("forms", "FORMS_URL", server.url.origin);
    client.createAgent({ name: "tester", mission: "Prepare accurate cases and verify receipts.",
      profile: "full-access", workspace: home, toolAssignments: ["shell", "message_agent",
        ...["case_read", "case_draft", "case_submit"].map(t => "extension/forms/" + t)] });
  }
  return { home, open, setup,
    reviseExternally() {
      if (!draft) throw new Error("No draft on the portal.");
      draft = { ...draft, revision: "external", recipient: "Revisione esterna" };
    },
    pauseReceipt(f: () => Promise<void>) { afterAccept = f; },
    ledger: () => ({ reads, writes, posts, delivered, draft }),
    close() { server.stop(true); rmSync(home, { recursive: true, force: true }); } };
}
