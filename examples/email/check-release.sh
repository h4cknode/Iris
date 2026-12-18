#!/bin/sh
set -eu
cd "$(dirname "$0")"
release=$(docker compose exec -T iris python3 - "${1:-}" <<'PY'
import sqlite3,sys,time,json
db=sqlite3.connect("file:/state/desk.db?mode=ro",uri=True)
db.row_factory=sqlite3.Row
previous=None
for _ in range(330):
    row=db.execute("""SELECT j.*,c.response_id,s.run_id FROM pilot j LEFT JOIN cases c ON c.ticket=j.request
        LEFT JOIN case_scope s ON s.request_id=j.request WHERE j.mid=? OR ?='' ORDER BY j.rowid DESC LIMIT 1""",(sys.argv[1],sys.argv[1])).fetchone()
    assert row, "Unknown release"
    if row["phase"]!=previous:
        previous=row["phase"]
        print("Release",row["issue"],previous,file=sys.stderr,flush=True)
    if previous=="complete": break
    time.sleep(2)
else: raise SystemExit("Incomplete. Inspect the Observer before taking action.")
assert row["version"]==row["tested"] and row["notice_run"] and row["engineer_run"]
retry=db.execute("SELECT original_run FROM recovery WHERE request=?",(row["request"],)).fetchone()
print(json.dumps({"review_run":retry[0] if retry else row["notice_run"],**{k:row[k] for k in ("version","issue","run_id","notice_run","engineer_run","response_id","response","mid")}}))
PY
)
export release
ALICE_PASS=$(sed -n 's/^ALICE_PASS=//p' .env)
export ALICE_PASS
docker run --rm -i --network iris-relay_inbox --read-only --cap-drop ALL --security-opt no-new-privileges \
  -e release -e ALICE_PASS --entrypoint python3 iris-relay:local - <<'PY'
import imaplib,os,json
data=json.loads(os.environ["release"])
with imaplib.IMAP4("mail",timeout=10) as box:
    box.login("alice@iris.test",os.environ["ALICE_PASS"])
    box.select("INBOX",readonly=True)
    for key,parent in [("response_id","mid"),("response","response_id")]:
        ids=box.uid("search",None,"HEADER","Message-ID",data[key],"HEADER","In-Reply-To",data[parent])[1][0].split()
        assert len(ids)==1, "Missing or duplicate threaded email"
print("Alice received one acknowledgement and one resolution.")
PY
unset ALICE_PASS
bun -e '
import assert from "node:assert/strict";
import {matches,ids} from "./release.js";
const r=JSON.parse(process.env.release);
const ticket=await (await fetch("http://127.0.0.1:4292/api/tickets/"+r.issue)).json();
assert.equal(ticket.status,"Resolved");
assert.deepEqual(ticket.activity.filter(a=>a.actor!=="Developer").map(a=>a.event),["created","claimed","tested","deployed","checked","closed","notified"]);
const res=await fetch("http://127.0.0.1:4291/shipments.csv");
assert.equal(res.headers.get("X-Relay-Version"),r.version);
assert.ok(matches(await res.text(),ids(2000)));
for(let n=0;n<60;n++){
  const {runs,ops}=await (await fetch("http://127.0.0.1:4291/api/all")).json();
  const group=[...new Set([r.run_id,r.engineer_run,r.review_run,r.notice_run])].map(id=>runs.find(run=>run.id===id));
  if(!group.every(run=>run?.end)){await Bun.sleep(1000);continue;}
  assert.equal(group[0].session,group[2].session);
  assert.equal(group[0].session,group.at(-1).session);
  assert.notEqual(group[1].session,group[0].session);
  for(const run of group){
    assert.equal(run.outcome,"message");
    const calls=ops.filter(o=>o.run===run.id&&o.kind==="tool"&&o.ended&&!o.error);
    const names=calls.map(o=>o.text);
    const expected=run===group[0]?["open_ticket","reply_email"]:run===group[1]?
      ["claim_issue","write_file","run_tests","deploy"]:run===group[2]?
      ["sample_export","close_ticket",...(group.length===3?["notify_customer"]:[])]:["notify_customer"];
    let last=-1;
    for(const name of expected){
      const index=names.indexOf(name);
      assert.ok(index>last,"Missing or out-of-order operation "+name);
      last=index;
    }
    if(run===group[1]){
      const test=JSON.parse(calls.find(o=>o.text==="run_tests").output);
      const deploy=JSON.parse(calls.find(o=>o.text==="deploy").output);
      assert.equal(test.version,r.version);
      const {tests,failedBefore,reproduced,failedAfter}=test.regression;
      assert.ok(tests>=failedBefore&&failedBefore>=reproduced&&reproduced>0);
      assert.equal(failedAfter,0);
      console.log("Regression checks",test.regression);
      assert.equal(deploy.version,r.version);
      assert.equal(deploy.receipt.id,r.issue);
      assert.equal(deploy.receipt.status,"In review");
    }
    if(run===group[2]){
      const check=calls.find(o=>o.text==="sample_export"&&Number(o.input.count)===2000);
      assert.ok(check&&calls.indexOf(check)<names.indexOf("close_ticket"));
      const proof=JSON.parse(check.output);
      assert.equal(proof.version,r.version);
      assert.ok(proof.complete&&proof.rows===2000&&proof.uniqueIDs===2000);
      assert.equal(JSON.parse(calls.find(o=>o.text==="close_ticket").output).status,"Resolved");
      assert.equal(ticket.activity.find(a=>a.event==="closed").actor,"dispatch-support");
      assert.equal(ticket.activity.find(a=>a.event==="checked").actor,"dispatch-support");
    }
    assert.ok(calls.some(o=>o.model==="claude-opus-5-5"));
    console.log(run.agent,run.id,calls.map(o=>o.text).join(" → "));
  }
  console.log("DM-"+r.issue,"live receipt",r.version,"2000 IDs matched");
  process.exit(0);
}
throw Error("Missing completion in Observer");'
