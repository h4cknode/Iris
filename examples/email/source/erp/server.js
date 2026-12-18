import {Database} from "bun:sqlite";

export function createStore() {
  const db=new Database(":memory:");
  db.exec(`CREATE TABLE shipments(id INTEGER PRIMARY KEY, tracking TEXT NOT NULL);
    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<2500)
    INSERT INTO shipments SELECT n,printf('TRK-%06d',n) FROM ids;`);
  db.exec("PRAGMA query_only=ON");
  return db;
}

export function lookup(db,ids) {
  // Preserve caller order and repeated IDs when joining the selection to the ledger.
  const selection=ids.map((_,position)=>`SELECT ${position}, ?`).join(" UNION ALL ");
  const query=db.prepare(`WITH selection(pos,id) AS (${selection})
    SELECT s.id,s.tracking FROM selection q JOIN shipments s ON s.id=q.id ORDER BY q.pos`);
  try { return query.all(...ids); }
  finally { query.finalize(); }
}

export function serveERP(db,port=8080,hostname="0.0.0.0") {
  const traces=new Map();
  return Bun.serve({port,hostname,maxRequestBodySize:32768,async fetch(req) {
    const path=new URL(req.url).pathname;
    if(path==="/health" && req.method==="GET")return new Response(null,{status:204});
    if(req.method==="GET" && path.startsWith("/traces/")){
      const record=traces.get(path.slice(8));
      return record?Response.json(record):new Response(null,{status:404});
    }
    if(path!=="/v1/shipments/lookup" || req.method!=="POST")return new Response(null,{status:404});
    const ids=(await req.json().catch(()=>null))?.ids;
    if(!Array.isArray(ids)||!ids.length||!ids.every(id=>Number.isSafeInteger(id)&&id>0))
      return Response.json({code:"INVALID_SELECTION"},{status:400});
    const trace=crypto.randomUUID();
    function reply(status,body) {
      const record={trace,count:ids.length,status,code:body.code,detail:body.detail,time:new Date().toISOString()};
      if(traces.size>=512)traces.delete(traces.keys().next().value);
      traces.set(trace,record);
      console.log(JSON.stringify(record));
      return Response.json(body,{status,headers:{"X-Request-ID":trace}});
    }
    try { return reply(200,{rows:lookup(db,ids)}); }
    catch(error) {
      if(error.message==="too many terms in compound SELECT")
        return reply(422,{code:"BATCH_QUERY_TOO_LARGE",detail:error.message});
      return reply(500,{code:"LOOKUP_FAILED"});
    }
  }});
}

if(import.meta.main)serveERP(createStore());
