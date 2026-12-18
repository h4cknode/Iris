/** Three loopback HTTP services. The gateway can promote or roll back an orders release. */
export const original = `export function route(region) {
  return region === "EU" ? "/v1/quote" : "/v2/quote";
}
`;

type Handler = (req: Request) => Promise<Response> | Response;
type Route = (region: string) => string;

/** Compile only this tiny routing language. No agent-authored JS is evaluated. */
export function compile(source: string): Route {
  const code = source.trim().replaceAll("'", '"');
  const body = /^export\s+function\s+route\(region\)\s*\{\s*return[ \t]+(.+?);\s*\}$/.exec(code)?.[1];
  const endpoint = /^"(\/v\d+\/quote)"$/.exec(body ?? "")?.[1];
  if (endpoint) return () => endpoint;
  if (source === original) return region => region === "EU" ? "/v1/quote" : "/v2/quote";
  throw new Error("Rejected route. Expected a constant versioned quote path.");
}

/** Create real HTTP listeners on ephemeral ports inside the isolated lab. */
export function cluster() {
  const log: string[] = [];
  const serve = (fetch: Handler) => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
  function emit(service: string, trace: string, description: string) {
    log.push(`${new Date().toISOString()} ${service} ${trace} ${description}`);
  }
  const rates = serve(req => {
    const path = new URL(req.url).pathname;
    const status = path === "/v2/quote" ? 200 : 410;
    emit("rates", req.headers.get("trace")!, `${status} ${path}`);
    return new Response(status === 200 ? "1200" : "retired", { status });
  });
  function release(route: Route) {
    return serve(async req => {
      const trace = req.headers.get("trace")!;
      const region = new URL(req.url).searchParams.get("region")!;
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(new URL(route(region), rates.url), { headers: { trace } });
        const text = await response.text();
        if (response.ok) {
          emit("orders", trace, `200 ${region}`);
          return new Response(text);
        }
      }
      emit("orders", trace, `502 ${region} retries_exhausted`);
      return new Response("upstream error", { status: 502 });
    });
  }
  const blue = release(compile(original));
  let green: ReturnType<typeof release> | undefined;
  let live = blue;
  const gateway = serve(async req => {
    const trace = req.headers.get("trace")!;
    const query = new URL(req.url).search;
    const response = await fetch(new URL(query, live.url), { headers: { trace } });
    emit("gateway", trace, `${response.status} ${query}`);
    return response;
  });

  async function batch(size: number, prefix: string) {
    const start = log.length;
    const statuses = [];
    for (let i = 0; i < size; i++) {
      const region = ["EU", "US", "AP", "US"][i % 4];
      const trace = prefix + String(i + 1).padStart(3, "0");
      const res = await fetch(new URL("?region=" + region, gateway.url), { headers: { trace } });
      const body = await res.text();
      statuses.push({ trace, region, status: res.status, body });
    }
    const errors = statuses.filter(s => s.status !== 200 || s.body !== "1200").length;
    return { at: Date.now(), size, errors, statuses, log: log.slice(start) };
  }

  return {
    batch,
    async test(source: string, test: { region: string; expected: number }) {
      if (test.region !== "EU" || test.expected !== 200) throw new Error("Test must cover EU success");
      const candidate = release(compile(source));
      try {
        const cases = [test, ...["US", "AP"].map(region => ({ region, expected: 200 }))];
        return await Promise.all(cases.map(async ({ region, expected }) => {
          const response = await fetch(new URL("?region=" + region, candidate.url),
            { headers: { trace: "test-" + region } });
          const amount = await response.text();
          const pass = response.status === expected && amount === "1200";
          return { region, expected, actual: response.status, pass };
        }));
      } finally {
        candidate.stop(true);
      }
    },
    async deploy(source: string) {
      green = release(compile(source));
      live = green;
      try {
        const canary = await batch(4, "C");
        if (canary.errors) throw new Error("Canary failed");
        const replay = await batch(48, "B");
        if (replay.errors) throw new Error("Replay failed");
        return { canary, replay };
      } catch (error) {
        live = blue;
        green.stop(true);
        green = undefined;
        throw error;
      }
    },
    stop() {
      for (const app of [gateway, blue, green, rates]) app?.stop(true);
    },
  };
}
