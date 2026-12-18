const model = "claude-opus-5-5";
const limit = Number(process.env.MODEL_LIMIT || 15);
let calls = 0;
setTimeout(() => process.exit(0), Number(process.env.MODEL_WINDOW_MS || 300_000));
Bun.serve({
  port: 3001, idleTimeout: 120, maxRequestBodySize: 512_000,
  async fetch(req) {
    if (req.method === "GET" && new URL(req.url).pathname === "/health") {
      return new Response(null,{status:calls < limit ? 204 : 429});
    }
    if (req.method !== "POST") return new Response(null,{status:405});
    if (++calls > limit) return new Response("Model budget exceeded",{status:429});
    const {system,turns,tools} = await req.json();
    if (turns.some(t => t.role === "tool" && t.results.some(r=>r.pictures?.length))) {
      return new Response("Text only",{status:400});
    }
    const child = Bun.spawn(["bun","models/claude-code/claude-code.ts","model"], {
      stdin: new Blob([JSON.stringify({model, system, turns, tools})]),
      stdout:"pipe",stderr:"inherit",timeout:95000,
    });
    const output = await new Response(child.stdout).text();
    if (await child.exited !== 0) return new Response("Claude Code provider failed",{status:502});
    const {reply} = JSON.parse(output.trim().split("\n").at(-1));
    console.log("Provider response", reply.model, reply.calls.length, "tool calls");
    if (!reply.model.startsWith(model)) return new Response("Unexpected model",{status:502});
    return Response.json(reply);
  },
});
