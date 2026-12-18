/** A bounded release runner. The Iris specialist chooses the SQL and requests each operation. */
import { createInterface } from "node:readline";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { dir, docker, live, lab, probe, sql, validate, build, expect, deploy, until } from "./commands.js";
import { test } from "./test.js";

const read = file => readFileSync(join(dir,file),"utf8");
const query = q=>sql(live,q);
const clean = "waiting=0 consumers=1 dead=0";
const failed = "waiting=0 consumers=1 dead=1";
const worker = async()=>docker([...live,"ps","-q","warehouse"]);
const image = async()=>docker(["inspect",await worker(),"--format","{{.Image}}"]);
const active = "warehouse-engineer";
let ticket, order, patch, candidate, tested;
let step = "claim_ticket";

async function audit() {
  const row = await query(read("release/audit.sql").replace(":ticket", String(ticket)));
  const fields = row.split("|");
  expect(fields[3]==="ready" && fields.slice(9).join("|")==="1|t|t|t",
    "Reservation or replay evidence failed: "+row);
  const broker = await probe(live,"inspect");
  expect(broker===clean && await image()===tested,"Broker or deployment verification failed");
  const [id,number,state,status,created,sku,units,xmin,ctid] = fields;
  return `INC-${id} ${state}, order ${number} ${status}. Exactly one reservation, ${units} x ${sku}.
Unchanged creation ${created} and row ${xmin}:${ctid}. Replay consumed and stock reused.
RabbitMQ: ${broker}. Running image ${tested}.`;
}

async function claim() {
  expect(await probe(live,"inspect")===failed,"Expected one dead letter and one consumer");
  const claimed = await query(read("release/claim.sql"));
  if (claimed) ticket=Number(claimed);
  else ticket=Number(await query(`SELECT id FROM tickets JOIN warehouse_releases w ON w.ticket_id=id
    WHERE status='in_progress' AND w.agent='${active}' AND w.deployed IS NULL;`));
  expect(Number.isSafeInteger(ticket) && ticket>0,"No eligible warehouse ticket");
  order=Number(await query(`SELECT order_id FROM tickets WHERE id=${ticket};`));
  const details=await query(`SELECT priority,owner,diagnosis,recommendation FROM tickets WHERE id=${ticket};`);
  step="stage_fix";
  return `Claimed INC-${ticket}, order ${order}. ${details}
Original warehouse:
${read("release/broken.js")}
The prepared worker has two SQL slots. Supply real PostgreSQL, one statement each using $1.
Tables orders(id,sku,quantity,status), reservations(order_id PRIMARY KEY,sku,quantity,created).
reserve: INSERT INTO reservations(order_id,sku,quantity) SELECT ... FROM orders WHERE ...
Use ON CONFLICT on order_id, keep an existing row unmodified. RETURNING order_id for new rows.
complete: UPDATE orders AS o SET status='ready' FROM reservations AS r WHERE ...
Require o.id=$1 and a matching reservation by order ID, SKU and quantity. RETURNING o.id even on a repeat.
The worker acknowledges only on a returned ID. Otherwise it rejects without requeue.
Plain SQL, aliases o and r only, no comments or extra statements. No need to output SQL in chat.`;
}

async function perform(name,input) {
  expect(name===step,"Expected "+step);
  switch(name) {
    case "claim_ticket": return claim();
    case "stage_fix":
      patch=validate(input);
      step="test_fix";
      return "Staged reserve.sql and complete.sql in memory. Request test_fix.";
    case "test_fix": {
      candidate=await build(patch);
      tested=await test(candidate.image);
      await query(`UPDATE warehouse_releases SET tested=clock_timestamp(),version='${candidate.version}'
        WHERE ticket_id=${ticket};`);
      step="deploy_warehouse";
      return `RED: original hit SQLSTATE 23505 after lost ACK. GREEN: ${candidate.version} recovered it.
Two duplicate deliveries left the same row. A fresh order passed. Mismatched SKU and quantity were both rejected.
Isolated PostgreSQL and RabbitMQ. Live warehouse unchanged.`;
    }
    case "deploy_warehouse": {
      expect(await probe(live,"inspect")===failed,"Unexpected queue state");
      expect(await docker(["image","inspect",candidate.image,"--format","{{.Id}}"])===tested,"Tag changed");
      const old = await image();
      const entry = await docker(["inspect",await worker(),"--format","{{index .Config.Cmd 0}}"]);
      expect(["broken.js","warehouse.js"].includes(entry),"Unknown previous entrypoint");
      try {
        expect(await deploy(live,candidate.image)===tested,"Deployment identity mismatch");
        expect(await probe(live,"inspect")===failed,"Delivery changed before recovery");
      } catch (e) {
        await docker(["tag",old,"iris-dispatch-worker:rollback"]);
        await deploy(live,"iris-dispatch-worker:rollback",entry);
        throw e;
      }
      for (const [name,text] of Object.entries(patch)) writeFileSync(join(dir,name+".sql"),text+"\n");
      await query(`UPDATE warehouse_releases SET deployed=clock_timestamp() WHERE ticket_id=${ticket};`);
      step="recover_delivery";
      return "Only warehouse replaced. One active consumer. Tested image "+tested;
    }
    case "recover_delivery": {
      expect(await image()===tested,"Unexpected consumer image");
      const before = await query(read("release/audit.sql").replace(":ticket",String(ticket)));
      expect(before.split("|")[3]==="pending" && before.split("|")[10]==="t","Original stock mismatch");
      const receipt=await probe(live,"recover",order);
      await until(async()=>await query(`SELECT status FROM orders WHERE id=${order};`)==="ready","ready order");
      await query(`UPDATE warehouse_releases SET replayed=clock_timestamp() WHERE ticket_id=${ticket};`);
      step="audit_order";
      return receipt;
    }
    case "audit_order": {
      const result=await audit();
      await query(`UPDATE warehouse_releases SET verified=clock_timestamp() WHERE ticket_id=${ticket};`);
      step="resolve_ticket";
      return result;
    }
    case "resolve_ticket": {
      await audit();
      const done=await query(`WITH finished AS (
        UPDATE warehouse_releases SET closed=clock_timestamp()
        WHERE ticket_id=${ticket} AND verified IS NOT NULL RETURNING ticket_id
      ) UPDATE tickets SET status='closed' FROM finished WHERE id=finished.ticket_id RETURNING id;`);
      expect(Number(done)===ticket,"Closure not confirmed");
      step="done";
      return `Closed INC-${ticket} after verification.`;
    }
    default: throw Error("No such operation");
  }
}

async function run() {
  await query(read("release/ticket.sql"));
  expect(await probe(lab,"inspect")===failed,"Prepare the isolated lab first");
  const child=Bun.spawn(["docker",...live,"exec","-T","iris","bun","-e",read("release/specialist.js")],
    {cwd:dir,stdin:"pipe",stdout:"pipe",stderr:"inherit",timeout:540000});
  const lines=createInterface({input:require("node:stream").Readable.fromWeb(child.stdout)});
  try {
    for await (const line of lines) {
      const {name,input,done,error,outcome}=JSON.parse(line);
      if (done) {
        expect(outcome==="message" && step==="done" && !error,error||"Release stopped at "+step);
        console.log(await audit());
        break;
      }
      console.log(new Date().toISOString(),name);
      try {
        const text=await perform(name,input);
        console.log(text.slice(0,300));
        child.stdin.write(JSON.stringify({text})+"\n");
      } catch(e) {
        console.error(e.message);
        child.stdin.write(JSON.stringify({error:true,text:e.message})+"\n");
      }
      await child.stdin.flush();
    }
    expect(await child.exited===0 && step==="done","Specialist stopped at "+step);
  } finally { child.stdin.end(); }
}
await run();
