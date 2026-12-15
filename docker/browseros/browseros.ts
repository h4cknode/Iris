import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { closeSessions, extensionDir, fromHandle, newSession, rpc, sessionByKey, summary } from "./mcp.ts";
import type { Reply, Session } from "./mcp.ts";
import { catalog, nativeOutput, prefix } from "./native.ts";

type Args = Record<string, string>;
type Page = { page: number; url: string; title?: string };
function web(value: string): URL {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw Error("Use an absolute HTTP(S) address.");
  }
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
    throw Error("Use a web page address without embedded credentials.");
  return u;
}
function clipped(text: string, limit: number) {
  return text.length > limit
    ? text.slice(0, limit) + "\n[Partial view. Use browser_read with a phrase to search the page.]"
    : text;
}

async function call(s: Session, name: string, args: object): Promise<Reply> {
  const r = (await rpc(s, "tools/call", { name, arguments: args })) as Reply;
  if (r.isError) throw Error(clipped(summary(r), 1200));
  return r;
}
async function tabs(s: Session): Promise<Page[]> {
  const r = await call(s, "tabs", { action: "list" });
  const pages = r.structuredContent?.pages;
  if (!Array.isArray(pages)) throw Error("BrowserOS did not return its page list.");
  return pages.filter(
    (p: Page) => Number.isSafeInteger(p.page) && typeof p.url === "string" && /^https?:\/\//i.test(p.url),
  );
}
async function current(s: Session, page: number) {
  const tab = (await tabs(s)).find((t) => t.page === page);
  if (!tab) throw Error("This web tab has closed or changed. List tabs again.");
  return tab;
}
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function stamped(s: Session, tab: Page, line: string) {
  const ref = /\[ref=(e\d+)\]/.exec(line)?.[1];
  if (!ref) return;
  const digest = createHash("sha256")
    .update([s.key, tab.page, tab.url, line.trim()].join("\n"))
    .digest("hex")
    .slice(0, 10);
  return { ref, token: ref + "-" + digest };
}
async function view(s: Session, page: number, find = "") {
  const tab = await current(s, page);
  const target = find ? { page, pattern: escapeRegex(find), limit: 50 } : { page };
  const [controls, body] = await Promise.all([
    find ? call(s, "grep", { ...target, over: "ax" }) : call(s, "snapshot", { page, mode: "interactive" }),
    find ? call(s, "grep", { ...target, over: "content" }) : call(s, "read", { page, format: "text" }),
  ]);
  const after = await current(s, page);
  if (after.url !== tab.url) throw Error("The tab navigated during inspection. Read it again.");
  const lines = summary(controls)
    .split("\n")
    .map((line) => {
      const item = stamped(s, tab, line);
      return item ? line.replace("[ref=" + item.ref + "]", "[ref=" + item.token + "]") : line;
    });
  return {
    page: s.key + "." + page,
    url: tab.url,
    title: tab.title,
    controls: clipped(lines.join("\n"), 10000),
    text: clipped(summary(body), 14000),
  };
}
async function checked(s: Session, page: number, token: string) {
  const m = /^(e\d+)-[0-9a-f]{10}$/.exec(token);
  if (!m) throw Error("Use the complete reference returned by the current page view.");
  const tab = await current(s, page);
  const r = await call(s, "grep", { page, over: "ax", pattern: "\\[ref=" + m[1] + "\\]", limit: 8 });
  const row = summary(r)
    .split("\n")
    .find((line) => stamped(s, tab, line)?.token === token);
  if (!row || (await current(s, page)).url !== tab.url)
    throw Error("That control or document changed. Read the page again before acting.");
  return { ref: m[1], row, tab };
}
async function once(s: Session, name: string, args: object) {
  try {
    return await call(s, name, args);
  } catch (e) {
    throw Error(
      "BrowserOS did not confirm the action. Inspect the tab before repeating it. " +
        (e instanceof Error ? e.message : ""),
    );
  }
}
async function afterAction(s: Session, page: number) {
  try {
    return await view(s, page);
  } catch (e) {
    return {
      page: s.key + "." + page,
      status: "Action acknowledged. Read the tab to verify the outcome.",
      detail: e instanceof Error ? e.message : "",
    };
  }
}
type NativeArgs = Record<string, any>;
function scopedPage(value: unknown) {
  return typeof value === "string" && /^[a-f0-9]{12}\.\d{1,10}$/.test(value);
}
async function nativeCommand(name: string, input: Args) {
  const definitions = JSON.parse(readFileSync(join(import.meta.dir, "extension.json"), "utf8")).tools;
  const spec = definitions.find((entry: { name: string }) => entry.name === prefix + name);
  if (!spec) throw Error("This BrowserOS tool is not registered. Refresh its catalog.");
  const wantsHelp = input.args?.trim() === "?";
  let args: NativeArgs = {};
  if (!wantsHelp) {
    try {
      args = JSON.parse(input.args?.trim() || "{}");
    } catch {
      throw Error("args must be a native JSON object. Use ? to get this tool's schema.");
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) throw Error("args must be a JSON object.");
  }
  let context = (input.context ?? "").trim();
  // A page returned by the compact tools also identifies its original MCP connection.
  const handles = [args.page, ...(Array.isArray(args.pages) ? args.pages : [])].filter(
    scopedPage,
  ) as string[];
  if ((!context || context === "new") && handles[0]) context = fromHandle(handles[0]).s.key;
  const scoped = scopedPage(context) ? fromHandle(context) : null;
  const s = scoped?.s ?? (!context || context === "new" ? await newSession() : sessionByKey(context));
  if (wantsHelp) {
    const tools = await catalog((params) => rpc(s, "tools/list", params));
    const tool = tools.find((item) => item.name === name);
    if (!tool) throw Error("This BrowserOS version no longer advertises that tool.");
    return { browserContext: s.key, ...tool };
  }
  function pageId(value: unknown) {
    if (!scopedPage(value)) return value;
    const selected = fromHandle(value as string);
    if (selected.s.key !== s.key) throw Error("The supplied page handle belongs to another browser context.");
    return selected.page;
  }
  if (Object.hasOwn(args, "page")) args.page = pageId(args.page);
  else if (scoped && spec.pageContext && (name !== "tabs" || args.action === "close"))
    args.page = scoped.page;
  if (Array.isArray(args.pages)) args.pages = args.pages.map(pageId);
  // Existing chats can carry stamped refs from browser_read. Native snapshots already use eN.
  async function readRefs(item: NativeArgs) {
    for (const field of ["ref", "targetRef"]) {
      if (typeof item[field] === "string" && /^e\d+-[a-f0-9]{10}$/.test(item[field])) {
        if (!Number.isSafeInteger(args.page)) throw Error("Pass the page for this control reference.");
        item[field] = (await checked(s, args.page, item[field])).ref;
      }
    }
  }
  if (["act", "upload", "download"].includes(name)) {
    await readRefs(args);
    if (Array.isArray(args.fields))
      for (const field of args.fields) if (field && typeof field === "object") await readRefs(field);
  }
  const reply = await rpc(s, "tools/call", { name, arguments: args });
  const result = nativeOutput(extensionDir, s.key, reply);
  if (reply.isError) throw Error(JSON.stringify(result));
  return result;
}

async function main(tool: string, a: Args) {
  if (tool.startsWith(prefix)) return await nativeCommand(tool.slice(prefix.length), a);

  if (tool === "browser_tabs") {
    const s = await newSession();
    return {
      tabs: (await tabs(s)).map((p) => ({ page: s.key + "." + p.page, title: p.title, url: p.url })),
      newTab: "Use browser_open with page=new and an HTTP(S) address.",
    };
  }
  if (tool === "browser_open" && a.page === "new") {
    const url = web(a.target ?? "").href,
      s = await newSession();
    const r = await once(s, "tabs", { action: "new", url });
    const page = r.structuredContent?.page;
    if (!Number.isSafeInteger(page))
      throw Error("The tab may have opened. Use browser_tabs to locate it before retrying.");
    if (r.structuredContent?.loadError)
      return {
        page: s.key + "." + page,
        detail: "Tab opened, navigation failed: " + r.structuredContent.loadError,
      };
    return await afterAction(s, page);
  }
  const { s, page } = fromHandle(a.page ?? "");
  if (tool === "browser_read") return await view(s, page, (a.find ?? "").trim());
  if (tool === "browser_open") {
    const { row, tab } = await checked(s, page, a.target ?? "");
    const href = /\[url="([^"]+)"\]/.exec(row)?.[1];
    if (!/\blink\b/.test(row) || !href) throw Error("Select a web link from the current view.");
    await once(s, "navigate", { action: "url", page, url: web(new URL(href, tab.url).href).href });
  } else if (tool === "browser_act") {
    if (!["click", "fill", "select", "check", "uncheck"].includes(a.action ?? ""))
      throw Error("Unknown browser action.");
    const { ref } = await checked(s, page, a.ref ?? "");
    const result = await once(s, "act", {
      page,
      kind: a.action,
      ref,
      ...(a.action === "fill" || a.action === "select" ? { value: a.value } : {}),
      diff: "summary",
    });
    return { action: clipped(summary(result), 1400), view: await afterAction(s, page) };
  } else throw Error("Unknown browser tool.");
  return await afterAction(s, page);
}
try {
  console.log(
    JSON.stringify(await main(process.argv[2] ?? "", JSON.parse((await Bun.stdin.text()) || "{}"))),
  );
} catch (e) {
  console.error(e instanceof Error ? e.message : "Cannot reach BrowserOS neo.");
  process.exitCode = 1;
} finally {
  closeSessions();
}
