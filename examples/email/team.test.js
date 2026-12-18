import {test,expect} from "bun:test";
import {Database} from "bun:sqlite";
import {createHash} from "node:crypto";
import {initializeMeter} from "./limits.js";
import {init} from "./workflow.js";
import {roles,teamInit,teamRun,teamTools} from "./team.js";
import {ready,takeDecision} from "./approval.js";

const sha=s=>createHash("sha256").update(s).digest("hex");
const version=sha("candidate");
const row={phase:"awaiting",request:17,tested:version};
const runs=Object.keys(roles).map(role=>({role,decision:"pass",evidence:{version:role==="analyst"?"base":version}}));
function create(){
  const db=new Database(":memory:");
  initializeMeter(db);init(db);teamInit(db);
  db.query("INSERT INTO pilot(mid,request,issue,phase,tested) VALUES('mid',17,101,'awaiting',?)").run(version);
  db.query("INSERT INTO approvals(request,version,trial) VALUES(17,?,?)").run(version,sha("trial"));
  return db;
}

test("stage access requires every sign-off and an unchanged customer service",()=>{
  expect(ready(row,runs,version,"base",version)).toBe(true);
  expect(ready(row,runs,version,version,version)).toBe(false);
  expect(ready(row,runs,version,"base","old")).toBe(false);
  for(const r of runs){
    expect(ready(row,runs.filter(x=>x!==r),version,"base",version)).toBe(false);
    expect(ready(row,runs.map(x=>x===r?{...x,decision:"block"}:x),version,"base",version)).toBe(false);
    expect(ready(row,runs.map(x=>x===r?{...x,evidence:{version:"wrong"}}:x),version,"base",version)).toBe(false);
  }
});
test("review decisions require the owner, version and trial and cannot be replayed",()=>{
  const old=process.env.APPROVAL_DIGEST;
  process.env.APPROVAL_DIGEST=sha("test-only");
  const req={key:"test-only",decision:"approved",reason:"Verified",trial:"trial",version};
  const db=create();
  try{
    for(const patch of [{key:"wrong"},{trial:""},{trial:"stale"},{version:"other"},{reason:" "},{decision:"send"}])
      expect(()=>takeDecision(db,row,{...req,...patch})).toThrow();
    expect(db.query("SELECT decision FROM approvals").get().decision).toBeNull();
    takeDecision(db,row,req);
    expect(db.query("SELECT decision FROM approvals").get().decision).toBe("approved");
    expect(()=>takeDecision(db,row,req)).toThrow();
    const reject=create();
    takeDecision(reject,row,{...req,trial:null,decision:"rejected"});
    expect(reject.query("SELECT decision FROM approvals").get().decision).toBe("rejected");
    expect(()=>takeDecision(reject,row,req)).toThrow();
    reject.close();
  }finally{
    db.close();
    if(old===undefined)delete process.env.APPROVAL_DIGEST;
    else process.env.APPROVAL_DIGEST=old;
  }
});
test("no specialist has a production, mail or approval tool",()=>{
  for(const role in roles){
    const tools=teamTools({role});
    for(const t of ["deploy","approve","notify_customer","reply_email","close_ticket","shell"])expect(tools).not.toContain(t);
    expect(tools.includes("stage_build")).toBe(role==="devops");
    expect(tools.includes("write_file")).toBe(role==="developer");
    expect(teamTools({role,decision:"pass"})).toEqual(["send"]);
  }
  expect(teamTools({role:"developer",tested:version})).not.toContain("write_file");
});
test("a specialist is bound to one customer, issue, session and run",()=>{
  const db=create();
  db.exec("CREATE TABLE cases(ticket,sender,state); INSERT INTO cases VALUES(17,'alice','escalate'); CREATE TABLE case_policy(request_id,issue,review); INSERT INTO case_policy VALUES(17,101,NULL); UPDATE pilot SET phase='reviewer'; INSERT INTO team_runs(request,role,agent,session) VALUES(17,'reviewer','A','S')");
  const scope={requestId:"team-reviewer-17",ticketId:"17",customerId:sha("alice"),sessionId:"S",agentId:"A",runId:"R"};
  expect(teamRun(db,scope).role).toBe("reviewer");
  for(const key of Object.keys(scope))expect(()=>teamRun(db,{...scope,[key]:"other"})).toThrow();
  db.close();
});

import {approvedFollowup,limits,reserve} from "./limits.js";
test("only the approved version gets the support reserve and hourly limits still apply",()=>{
  const db=create(),scope={ticketId:"17",requestId:"notice-17-1"};
  expect(approvedFollowup(db,scope)).toBe(false);
  db.exec("UPDATE pilot SET phase='review',version=tested; UPDATE approvals SET decision='approved'");
  expect(approvedFollowup(db,scope)).toBe(true);
  expect(approvedFollowup(db,{...scope,requestId:"team-support-17"})).toBe(false);
  db.exec("UPDATE approvals SET version='old'");
  expect(approvedFollowup(db,scope)).toBe(false);
  for(let i=0;i<limits.case;i++)reserve(db,17,"support",0,0);
  expect(()=>reserve(db,17,"support",0,0)).toThrow();
  for(let i=0;i<5;i++)reserve(db,17,"support",0,0,true);
  expect(()=>reserve(db,17,"support",0,0,true)).toThrow();
  for(let i=limits.case+5;i<limits.hour;i++)reserve(db,18,"other",0,0);
  expect(()=>reserve(db,19,"support",0,0,true)).toThrow("hourly");
  db.close();
});
