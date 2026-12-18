#!/bin/sh
# Fresh temporary ledger, no network, no mail credentials, no access to the running desk.
set -eu
cd "$(dirname "$0")"
docker run --rm -i --read-only --network none --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /state:mode=1777 --tmpfs /tmp:mode=1777 --entrypoint bun iris-relay:local - <<'JS'
import {bindRequest} from "./handoff.js";
import {Database} from "bun:sqlite";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
const db = new Database("/state/desk.db");
db.exec(`CREATE TABLE cases(ticket INTEGER, sender TEXT, state TEXT);
  CREATE TABLE case_scope(request_id INTEGER,thread_id INTEGER,session_id TEXT,run_id TEXT);
  INSERT INTO cases VALUES(1,'a','working'),(2,'b','working'),(3,'a','working');
  INSERT INTO case_scope VALUES(1,1,'s1',null),(2,2,'s2',null),(3,3,'s3',null);`);
const good={runId:crypto.randomUUID(),customerId:createHash("sha256").update("a").digest("hex"),
  sessionId:"s1",ticketId:"1",requestId:"1"};
for(const patch of [{requestId:"2"},{requestId:"3"},{ticketId:"2"},{customerId:"different"},{sessionId:"s2"}]){
  assert.throws(()=>bindRequest({...good,...patch}),/Invalid case binding/);
}
assert.equal(bindRequest(good),1);
assert.throws(()=>bindRequest({...good,runId:crypto.randomUUID()}),/another run/);
const early=Bun.spawnSync([process.execPath,"tool.js","reply_email"],{
  env:{...process.env,IRIS_TOOL_SCOPE:JSON.stringify(good)},
  stdin:Buffer.from(JSON.stringify({decision:"answer",reason:"test",body:"test"})),
});
assert.equal(early.exitCode,1);
assert.match(early.stderr.toString(),/Read guide/);
assert.equal(db.query("SELECT COUNT(*) AS n FROM case_scope WHERE run_id IS NOT NULL").get().n,1);
db.exec("CREATE TABLE case_policy(request_id,review,issue,operation); INSERT INTO case_policy VALUES(1,'Restricted',NULL,NULL)");
const probe=count=>Bun.spawnSync([process.execPath,"tool.js","check_shipments"],{
  env:{...process.env,IRIS_TOOL_SCOPE:JSON.stringify(good)},
  stdin:Buffer.from(JSON.stringify({count})),
});
assert.match(probe(1).stderr.toString(),/Privacy review only/);
db.exec("UPDATE case_policy SET review=NULL");
assert.match(probe(1).stderr.toString(),/Read the guide/);
await Bun.write("/tmp/evidence-"+good.runId,"guide\n");
for(const value of ["0","-1","2501","1.5","bad"])assert.match(probe(value).stderr.toString(),/Choose a count/);
console.log("Restricted and invalid lookups rejected.");
console.log("Mismatched customer, ticket, request, session and run rejected. Valid binding accepted. Evidence required.");
const {init,bindPilot,recordCheck,decide,rememberBaseline}=await import("./workflow.js");
init(db);
db.exec(`UPDATE cases SET state='escalate' WHERE ticket=1;
  UPDATE case_policy SET issue=99 WHERE request_id=1;
  INSERT INTO pilot(mid,request,issue,phase,support_session,version) VALUES('mail',1,99,'support','s1','base');`);
rememberBaseline(1,"other-run",{maxRows:999});
rememberBaseline(2,good.runId,{maxRows:999});
assert.equal(db.query("SELECT * FROM export_baseline").get(),null);
rememberBaseline(1,good.runId,{maxRows:500});
db.exec("UPDATE pilot SET phase='review'");
rememberBaseline(1,good.runId,{maxRows:999});
assert.equal(db.query("SELECT max_rows FROM export_baseline WHERE request=1").get().max_rows,500);
const next={...good,requestId:"notice-1-1",runId:crypto.randomUUID()};
const {row}=bindPilot(next);
assert.equal(row.notice_run,next.runId);
assert.throws(()=>bindPilot({...next,runId:crypto.randomUUID()}));
assert.throws(()=>bindPilot({...next,customerId:"other"}));
const transitions=[];
globalThis.fetch=async (_,options)=>{
  transitions.push(JSON.parse(options.body).event);
  return Response.json({id:99});
};
await assert.rejects(decide(row,next.runId,"close_ticket","Premature"),/Reproduce/);
await recordCheck(row,next.runId,{version:"base",count:2000,rows:1999,uniqueIDs:1999,complete:false});
const failed=bindPilot(next).row;
await assert.rejects(decide(failed,next.runId,"close_ticket","Wrong"),/successful/);
assert.deepEqual(transitions,["failed"]);
console.log("First review bound. Other runs and premature or failed closure rejected.");
JS
# Exercise the mail adapter without the network or a real mailbox.
docker run --rm -i --read-only --network none --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /state:mode=1777 --tmpfs /tmp:mode=1777 -e SUPPORT_PASS=offline --entrypoint python3 iris-relay:local -B - <<'PY'
import imap,os,json,hashlib
from unittest.mock import MagicMock,patch
d=imap.db
d.executescript("""
CREATE TABLE pilot(request INTEGER,mid,issue,phase,support_session,notice_run,response,notice);
CREATE TABLE case_policy(request_id,issue,review);
CREATE TABLE export_baseline(request INTEGER PRIMARY KEY,run,max_rows);
INSERT INTO case_scope(request_id,thread_id,run_id) VALUES(7,7,'original');
INSERT INTO export_baseline VALUES(7,'original',500);
INSERT INTO cases(ticket,mid,sender,state,subject,response_id) VALUES(7,'<request@iris.test>','alice@iris.test','escalate','Hello','<reply@iris.test>');
INSERT INTO pilot VALUES(7,'<request@iris.test>',103,'review','support','review-run',NULL,NULL);
INSERT INTO case_policy VALUES(7,103,NULL);
""")
box=MagicMock()
assert "could not confirm" in imap.resolution_text(103,None)
assert "previous size limit" in imap.resolution_text(103,{"max_rows":None})
assert "123 shipments" in imap.resolution_text(103,{"max_rows":123})
box.append.return_value=("OK",[])
scope=dict(ticketId="7",sessionId="support",customerId=hashlib.sha256(b"alice@iris.test").hexdigest(),
           runId="review-run",requestId="notice-7-1")
def send(patch,expected):
    os.environ["IRIS_TOOL_SCOPE"]=json.dumps({**scope,**patch})
    try: imap.resolve(box,7)
    except ValueError: assert not expected
    else: assert expected
with patch("smtplib.SMTP") as smtp:
    send({},False)
    d.execute("UPDATE pilot SET phase='closed'")
    for key in ("ticketId","customerId","sessionId","runId","requestId"):
        send({key:"invalid"},False)
    assert smtp.call_count==0
    send({},True)
    send({},False)
    assert smtp.call_count==1 and box.append.call_count==1
    body=imap.BytesParser(policy=imap.email.policy.default).parsebytes(box.append.call_args.args[-1]).get_content()
    for phrase in ("because","500 shipments","2,000 test shipments","Export CSV","without merging"):
        assert phrase in body
print("Normal review ID accepted once. Wrong scope, pre-close mail and duplicate delivery rejected.")
PY
