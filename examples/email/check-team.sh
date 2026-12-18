#!/bin/sh
# Inspect an already running stack without performing the release owner's export or decision.
set -eu
cd "$(dirname "$0")"
./team.sh compose exec -T iris bun - <<'JS'
import {Database} from "bun:sqlite";
import {active,call,ids,matches} from "./release.js";
import {verifyArtifact,staged,roles} from "./team.js";
import assert from "node:assert/strict";
const db=new Database("/state/desk.db",{readonly:true});
const row=db.query("SELECT * FROM pilot ORDER BY rowid DESC LIMIT 1").get();
assert.equal(row.phase,"awaiting");
assert.equal(row.response,null);
assert.equal(active(),"base");
assert.equal(staged(),row.tested);
verifyArtifact(row.tested);
const decision=db.query("SELECT decision,version FROM approvals WHERE request=?").get(row.request);
assert.equal(decision.version,row.tested);
assert.equal(decision.decision,null);
const initial=db.query("SELECT session_id FROM case_scope WHERE request_id=?").get(row.request);
const runs=db.query("SELECT * FROM team_runs WHERE request=? ORDER BY rowid").all(row.request);
assert.deepEqual(runs.map(r=>r.role),Object.keys(roles));
assert.equal(new Set(runs.map(r=>r.session)).size,runs.length);
assert.equal(runs.at(-1).session,initial.session_id);
for(const r of runs){
  const evidence=JSON.parse(r.evidence);
  assert.equal(r.decision,"pass");
  assert.equal(evidence.version,r.role==="analyst"?"base":row.tested);
  if(r.role==="qa")assert.ok(evidence.regression.reproduced>0&&evidence.regression.failedAfter===0);
  if(r.role==="performance")assert.ok(evidence.requests.length===4&&evidence.requests.every(r=>r.matched));
  console.log(r.role,r.decision,r.run);
}
const selection=ids(2000);
const before=await call("live",{ids:selection});
assert.equal(before.error,"Export limit exceeded");
const after=await call("staging",{ids:selection,version:row.tested});
assert(matches(after.csv,selection));
console.log("DM-"+row.issue,"verified in staging only",row.tested);
JS
curl -fsS http://127.0.0.1:4392/api/tickets | bun -e '
const list=await Bun.stdin.json();
const issue=list.find(t=>t.status==="Awaiting approval"&&t.assignee==="Release owner");
if(!issue)throw Error("Ticket is not awaiting its owner");
console.log("DM-"+issue.id,issue.status);'
./team.sh compose exec -T mail doveadm mailbox status -u alice@iris.test messages INBOX

