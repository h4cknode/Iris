/** A live view of PostgreSQL, a passive AMQP check and the real Iris Observer. */
import { db } from "./store.js";
import { queues, stuck, events, summary } from "./evidence.js";
const safe = v => Bun.escapeHTML(String(v ?? ""));
const clock = t => new Date(t).toISOString().slice(11,23);
const logo = `<svg viewBox="0 0 60 60" width="37" height="37" aria-hidden="true">
  ${Array.from({length:22},(_,i)=>`<path d="M30 3Q47 13 39 26" fill="none" stroke="currentColor"
   stroke-width="2" transform="rotate(${i*360/22} 30 30)"/>`).join("")}</svg>`;
const title = {
  claim_ticket:"Claimed incident", stage_fix:"Wrote SQL changes", test_fix:"Ran regression tests",
  deploy_warehouse:"Deployed warehouse", recover_delivery:"Recovered delivery",
  audit_order:"Verified original stock", resolve_ticket:"Closed incident",
  order_audit:"Checked order and reservation", delivery_log:"Read delivery logs",
  queue_depth:"Checked both queues", open_incident:"Filed incident", send:"Reported to local inbox",
};
function action(o) {
  return `<details id="op-${safe(o.id)}"><summary><time>${clock(o.t).slice(0,8)}</time>
    <b>${safe(title[o.text] || o.text)}</b>
    <span>${o.error?"failed":o.ended?"view":"running"}</span></summary>
    <pre>${safe(o.text)}\n${safe(o.input ? Object.entries(o.input).map(([k,v])=>k+" · "+v).join("\n"):"")}
${safe(o.output)}</pre></details>`;
}

async function board(observer, selected) {
  const [q,counts,problem,history,[release]] = await Promise.all([
    queues(), summary(), stuck(), fetch("http://iris:4188/api/all", {headers:{host:"127.0.0.1:4188"}}).then(r=>r.json()),
    db`SELECT w.*, t.order_id, r.created::text AS stored_at, r.quantity, r.sku,
      (r.created=w.original_time AND r.quantity=w.original_units AND r.sku=w.original_sku AND
       r.xmin::text || ':' || r.ctid::text=w.original_row) AS unchanged
      FROM warehouse_releases w JOIN tickets t ON t.id=w.ticket_id
      JOIN reservations r ON r.order_id=t.order_id ORDER BY w.ticket_id DESC LIMIT 1`,
  ]);
  const affected=problem?.id ?? release?.order_id;
  const id = selected || affected;
  const [orders, [order], logs, [ticket]] = await Promise.all([
    db`SELECT id, sku, quantity, status, created FROM orders ORDER BY id DESC LIMIT 200`,
    db`SELECT o.*,r.quantity AS reserved,r.created AS booked FROM orders o
      LEFT JOIN reservations r ON r.order_id=o.id WHERE o.id=${id ?? 0}`,
    id ? events(id) : [],
    db`SELECT * FROM tickets WHERE order_id=${affected ?? 0}`,
  ]);
  if (!order) return "<p>Waiting for the first reservation…</p>";
  const recovered = release?.order_id===order.id && release.verified && release.unchanged;
  const incident = problem?.id === order.id;
  const tools = history.ops.filter(o=>o.kind==="tool");
  const model = history.ops.find(o=>o.model)?.model;
  const run = history.runs.at(-1);
  const pending = run?.error ? "Run failed" : run?.end ? "Run finished" : run ? "Investigating" : "Monitoring";
  const redelivered = logs.some(r=>r.message.includes("redelivered=true"));
  const flag = incident ? "alert" : "ok";
  return `<section class="headline">
    <div><div class="tag">Fulfilment · Order #${order.id} &nbsp; / &nbsp; ${safe(order.sku)}</div>
    <h1>${recovered?"Order recovered. Stock unchanged.":incident?"Stock reserved. Order stuck.":order.status==="ready"?"Ready for packing.":"Waiting for stock."}</h1>
    <p>${order.quantity} unit${order.quantity===1?"":"s"} ordered · ${order.reserved ?? 0} reserved · ${clock(order.created)} UTC</p></div>
    <form action="/test" method="post"><button>＋ &nbsp; Place test order</button>
    <small>1 unit · local only · no model call</small></form>
  </section>
  <div class="strip">
    <div><small>Orders · PostgreSQL</small><strong>${counts.ready} / ${counts.total}</strong> ready</div>
    <div><small>warehouse.reserve</small><strong>${q.ready}</strong> waiting · ${q.consumers} consumer</div>
    <div><small>warehouse.failed</small><strong class="${q.dead?"alert":""}">${q.dead}</strong> dead letter${q.dead===1?"":"s"}</div>
    <div><small>Iris · ${safe(pending)}</small><strong>${tools.length}</strong> tool calls</div>
  </div>
  ${release && release.order_id===order.id?`<section class="card progress">
    <div class="row"><h2>${safe(release.agent)}</h2><small>${safe(release.version || "Testing")}</small></div>
    <div class="milestones">${["tested","deployed","replayed","verified","closed"].map(k=>
      `<div><b class="${release[k]?"ok":""}">${release[k]?"✓": "·"} ${k}</b>
      <time>${release[k]?clock(release[k]).slice(0,8)+" UTC":"Waiting"}</time></div>`).join("")}</div>
    <p>${release.unchanged?"Original reservation intact":"Check reservation"} · ${safe(release.sku)}
      × ${release.quantity} · ${safe(release.stored_at)} · PostgreSQL row ${safe(release.original_row)}</p>
  </section>`:""}
  <div class="grid"><section class="card">
    <div class="row"><h2>Order trace</h2><span class="pill ${flag}">${safe(order.status)}</span></div>
    <div class="trace">
      <div><small>Sales</small><b>#${order.id}</b></div><i>→</i>
      <div><small>RabbitMQ</small><b>${redelivered?"Redelivered":"Delivery"}</b></div><i>→</i>
      <div><small>Warehouse</small><b class="${flag}">${recovered?"Ready":logs.some(r=>r.message.includes("23505"))?"SQL 23505":safe(order.status)}</b></div>
    </div>
    <div class="row"><h3>Service logs</h3><small>UTC</small></div>
    ${logs.map(r=>`<div class="entry"><time>${clock(r.at)}</time><div>
      <small>${safe(r.service)}</small><div>${safe(r.message)}</div></div></div>`).join("")}
    <details id="postgres"><summary>PostgreSQL rows <span>inspect</span></summary>
    <pre>orders.id       ${order.id}
orders.status   ${safe(order.status)}
orders.quantity ${order.quantity}

reservations.order_id  ${order.booked?order.id:"—"}
reservations.quantity  ${order.reserved ?? "—"}
reservations.created   ${safe(order.booked?.toISOString())}</pre></details>
  </section>
  <section class="card agent">
    <div class="row"><h2>${logo} Iris activity</h2><a href="http://127.0.0.1:4188/" target="_blank" rel="noopener">Observer ↗</a></div>
    <div class="model">${safe(model || pending)} · ${run?.end ? ((run.end-run.start)/1000).toFixed(1)+" s": "automatic"}</div>
    ${affected && affected!==order.id ? `<a href="/">← View incident on #${affected}</a>`:""}
    ${ticket?.status==="closed"?"<h3>Original diagnosis</h3>":""}
    ${ticket?`<div class="ticket"><div class="row"><a href="/">INC-${ticket.id} · #${ticket.order_id}</a>
      <span class="pill ${ticket.status==="closed"?"ok":"alert"}">${safe(ticket.priority)} · ${safe(ticket.status)}</span></div>
      <h3>${safe(ticket.category)}</h3>
      <p>${safe(ticket.diagnosis)}</p>
      <small>Recommended action · ${safe(ticket.owner)}</small><p>${safe(ticket.recommendation)}</p>
      <small>PostgreSQL · tickets · ${clock(ticket.opened)} UTC</small></div>`:
      `<p>${safe(run?.error || "Waiting for the investigation. No ticket recorded yet.")}</p>`}
    ${["warehouse-engineer","dispatch"].map(a=>{
      const calls=tools.filter(o=>o.agent===a);
      return calls.length?`<h3>${a} · ${calls.length} tools</h3>${calls.map(action).join("")}`:"";
    }).join("")}
    <div class="note">Dispatch handles triage. Only the warehouse specialist can request a tested release and a verified recovery.</div>
  </section></div>
  <section class="card orders"><div class="row"><h2>All orders</h2><small>Choose a row to inspect</small></div>
  <div class="list">${orders.map(r=>`<a class="order ${r.id===order.id?"active":""}" href="/?order=${r.id}">
    <b>#${r.id}</b><time>${clock(r.created)}</time><span>${safe(r.sku)} × ${r.quantity}</span>
    <b class="${r.status==="ready"?"ok":"alert"}">${safe(r.status)} ↗</b></a>`).join("")}</div></section>`;
}

const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dispatch · Iris</title><link rel="stylesheet" href="/report.css">
<header><a class="brand" href="/">${logo} Iris <span>/ &nbsp; Dispatch</span></a>
<div>Docker lab &nbsp; · &nbsp; Sample orders &nbsp; <b id="live">Connecting</b></div></header>
<main>Connecting to the store…</main><script src="/poll.js"></script></html>`;
const headers = {
  "Content-Security-Policy":"default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff",
};
function local(req, port) {
  const host = req.headers.get("host");
  return [`127.0.0.1:${port}`,`localhost:${port}`].includes(host)
    && ["none","same-origin","same-site",null].includes(req.headers.get("sec-fetch-site"));
}
export function serve(observer) {
  if (observer) return Bun.serve({port:4188, idleTimeout:90, fetch(req) {
    if (!local(req,4188) || req.method!=="GET") return new Response(null,{status:403});
    const url = new URL(req.url);
    return fetch(observer.slice(0,-1)+url.pathname+url.search, {redirect:"error",signal:req.signal});
  }});
  let last = 0;
  Bun.serve({port:4187, async fetch(req) {
    if (!local(req,4187)) return new Response(null,{status:403});
    const url = new URL(req.url);
    if (req.method==="POST" && url.pathname==="/test" && req.headers.get("origin")===url.origin) {
      if (Date.now()-last<800) return Response.redirect("/",303);
      last=Date.now();
      const response=await fetch("http://orders:3000/orders",{method:"POST"});
      if (!response.ok) return new Response("Unable to place a test order", {status:response.status});
      const id=Number(await response.text());
      return Response.redirect("/?order="+id,303);
    }
    if (req.method!=="GET") return new Response(null,{status:405});
    if (["/poll.js","/report.css"].includes(url.pathname)) {
      return new Response(Bun.file("."+url.pathname),{headers});
    }
    if (!["/","/board"].includes(url.pathname)) return new Response(null,{status:404});
    const selected = Number(url.searchParams.get("order"));
    if (!Number.isInteger(selected)||selected<0||selected>99999999) return new Response(null,{status:400});
    return new Response(url.pathname==="/" ? html : await board(observer,selected), {
      headers:{...headers,"content-type":"text/html; charset=utf-8"},
    });
  }});
}

if (import.meta.main) serve();
