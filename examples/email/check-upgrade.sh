#!/bin/sh
# Audit a completed run without sending mail or creating a ticket.
set -eu
cd "$(dirname "$0")"
request=${1:?Pass the support message number or its Message-ID}
binding=$(docker compose exec -T iris python3 - "$request" <<'PY'
import json,sqlite3,sys
db=sqlite3.connect("file:/state/desk.db?mode=ro",uri=True)
row=db.execute("""SELECT ticket,thread_id,run_id,state,review,issue,operation,reply
    FROM cases JOIN case_scope ON request_id=ticket JOIN case_policy USING(request_id)
    WHERE ticket=? OR mid=?""",(sys.argv[1],sys.argv[1])).fetchone()
assert row, "Unknown message"
number,thread,run,state,review,issue,operation,reply=row
assert thread==number and review is None, "Expected a new, unrestricted request"
assert state=="escalate" and operation=="created" and issue, "No new engineering ticket for this request"
assert f"DM-{issue}" in reply, "Missing acknowledgement"
print(json.dumps(dict(number=number,run=run,issue=issue)))
PY
)
export binding
docker compose logs --no-log-prefix --no-color erp | bun -e '
import assert from "node:assert/strict";
const {number,run,issue}=JSON.parse(process.env.binding);
const logs=new Map();
for(const line of (await Bun.stdin.text()).split("\n")){
  if(!line.startsWith("{")) continue;
  const receipt=JSON.parse(line);
  logs.set(receipt.trace,receipt);
}
const {runs,ops}=await (await fetch("http://127.0.0.1:4291/api/all")).json();
const ticket=await (await fetch("http://127.0.0.1:4292/api/tickets/"+issue)).json();
assert.ok(runs.some(r=>r.id===run && r.agent==="dispatch-support" && r.outcome==="message"));
assert.equal(ticket.author,"Iris");
assert.equal(ticket.kind,"Request");
assert.equal(ticket.mail_case,number);
assert.equal(ticket.activity.filter(a=>a.event==="created"&&a.mail_request===number).length,1);
const calls=ops.filter(o=>o.run===run && o.kind==="tool" && o.ended && !o.error);
const opened=calls.findIndex(o=>o.text==="open_ticket" && o.output.includes("Opened DM-"+issue+"."));
assert.ok(opened>0 && opened<calls.findIndex(o=>o.text==="reply_email"),"Missing agent decision or out-of-order receipt");
const evidence=calls.slice(0,opened);
assert.ok(evidence.some(o=>o.text==="read_source" && ticket.refs.includes(o.output.split("\n")[0])));
const probes=evidence.filter(o=>o.text==="check_shipments").map(o=>{
  const probe=JSON.parse(o.output);
  const log=logs.get(probe.trace);
  assert.ok(log,"ERP trace unavailable. Check log retention.");
  assert.equal(Number(o.input.count),log.count);
  assert.equal(probe.count,log.count);
  assert.equal(probe.status,log.status);
  assert.equal(probe.code,log.code);
  console.log("ERP",log.count,"IDs, HTTP",log.status,log.trace);
  return probe;
});
assert.ok(probes.some(p=>p.status===200&&p.returned===p.count) &&
  probes.some(p=>p.status===422&&p.code==="BATCH_QUERY_TOO_LARGE"),"No live comparison before escalation");
console.log("Message",number,"run",run,"→ DM-"+issue,ticket.title);
console.log(ticket.summary,"\n",ticket.steps);
'
