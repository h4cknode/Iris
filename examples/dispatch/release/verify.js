/** Read the store, RabbitMQ and agent journal independently after a release. */
import {readFileSync} from "node:fs";
import {live,sql,docker,expect} from "./commands.js";

const [id,version] = (await sql(live,`SELECT t.id,w.version FROM tickets t
  JOIN warehouse_releases w ON w.ticket_id=t.id WHERE t.status='closed'
  AND w.tested<=w.deployed AND w.deployed<=w.replayed AND w.replayed<=w.verified
  AND w.verified<=w.closed AND w.agent='warehouse-engineer';`)).split("|");
expect(/^\d+$/.test(id) && /^[0-9a-f]{16}$/.test(version),"Expected one completed release");
const query=readFileSync(import.meta.dir+"/audit.sql","utf8").replace(":ticket",id);
const audit=await sql(live,query);
const fields=audit.split("|");
console.log("incident|order|ticket|order state|created|sku|units|xmin|ctid|copies|intact|replay|reused");
console.log(audit);
expect(fields[3]==="ready" && fields.slice(9).join("|")==="1|t|t|t","Failed recovery check");
const queues=await docker([...live,"exec","-T","broker","rabbitmqctl","-q","list_queues",
  "name","messages_ready","messages_unacknowledged","consumers"]);
console.log(queues);
expect(/^warehouse\.reserve\s+0\s+0\s+1$/m.test(queues) && /^warehouse\.failed\s+0\s+0\s+0$/m.test(queues),
  "Expected both queues drained and the warehouse online");
const observer = await (await fetch("http://127.0.0.1:4188/api/all")).json();
for (const [agent,actions] of Object.entries({
  dispatch:["order_audit","delivery_log","queue_depth","open_incident","send"],
  "warehouse-engineer":["claim_ticket","stage_fix","test_fix","deploy_warehouse","recover_delivery",
    "audit_order","resolve_ticket","send"],
})) {
  const {id:run,outcome}=observer.runs.filter(r=>r.agent===agent).at(-1) ?? {};
  expect(outcome==="message","Incomplete run for "+agent);
  const calls=observer.ops.filter(o=>o.agent===agent && o.kind==="tool" && o.run===run && o.ended && !o.error);
  expect(calls.some(o=>o.model==="claude-opus-5-5"),"No Opus 5.5 result");
  for(const action of actions) expect(calls.some(o=>o.text===action),"Missing "+action);
  if(agent==="warehouse-engineer") {
    const current=await docker(["inspect",await docker([...live,"ps","-q","warehouse"]),"--format","{{.Image}}"]);
    expect(calls.some(o=>o.text==="deploy_warehouse" && o.output.includes(current)),"Deployment changed");
  }
  console.log(agent, actions.length,"operations verified");
}
