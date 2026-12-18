import {createHash,timingSafeEqual} from "node:crypto";
import {unlinkSync} from "node:fs";
import {active,ids,original,promote} from "./release.js";
import {advance} from "./workflow.js";
import {roles,staged,verifyArtifact,stagedExport} from "./team.js";

const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
  "Content-Security-Policy":"default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"};
const json=(data,status=200)=>Response.json(data,{headers,status});
const digest=s=>createHash("sha256").update(s).digest("hex");
function requireThat(value,message,status=409){if(!value)throw json({error:message},status)}

export function ready(row,runs,version,production,pointer){
  return !!row&&row.phase==="awaiting"&&production==="base"&&row.tested===version&&pointer===version&&
    /^[a-f0-9]{64}$/.test(version)&&Object.keys(roles).every(role=>runs.some(r=>r.role===role&&
      r.decision==="pass"&&r.evidence?.version===(role==="analyst"?"base":version)));
}
export function takeDecision(db,row,data){
  const {version,decision,reason,key,trial}=data;
  const expected=process.env.APPROVAL_DIGEST;
  requireThat(typeof key==="string"&&/^[a-f0-9]{64}$/.test(expected)&&
    timingSafeEqual(Buffer.from(digest(key.trim())),Buffer.from(expected)),"Incorrect owner key.",403);
  requireThat(["approved","rejected"].includes(decision)&&typeof reason==="string"&&reason.trim()&&reason.length<=500,"Record the reason for your decision.",400);
  return db.transaction(()=>{
    const a=db.query("SELECT * FROM approvals WHERE request=? AND version=? AND decision IS NULL").get(row.request,version);
    requireThat(a&&row.tested===version,"Approval is stale or already used.");
    if(decision==="approved")requireThat(trial&&digest(trial)===a.trial,"Run the full staging export before approval.");
    requireThat(db.query("UPDATE pilot SET phase='deciding' WHERE request=? AND tested=? AND phase='awaiting'").run(row.request,version).changes,"Not awaiting a decision.");
    db.query("UPDATE approvals SET decision=?,reason=?,decided_at=datetime('now'),trial=NULL WHERE request=?").run(decision,reason.trim(),row.request);
  }).immediate();
}
export async function releasePage(req,db){
  const path=new URL(req.url).pathname;
  try{
    const assets={"/staging":"index.html","/staging/":"index.html","/staging/app.js":"app.js","/staging/style.css":"style.css"};
    if(req.method==="GET"&&Object.hasOwn(assets,path))return new Response(Bun.file("/staging-ui/"+assets[path]),{headers});
    const row=db.query("SELECT * FROM pilot ORDER BY rowid DESC LIMIT 1").get();
    const runs=row?.request?db.query("SELECT role,run,decision,findings,evidence FROM team_runs WHERE request=? ORDER BY rowid").all(row.request).map(r=>({...r,evidence:JSON.parse(r.evidence)})):[];
    if(req.method==="GET"&&path==="/staging/status"){
      const approval=row?.request?db.query("SELECT decision,reason,decided_at FROM approvals WHERE request=?").get(row.request):null;
      const version=row?.tested;
      return json({issue:row?.issue,phase:row?.phase??"idle",runs,approval,version,production:active(),staging:staged(),
        ready:ready(row,runs,version,active(),staged()),before:version?original():null,after:version?verifyArtifact(version):null});
    }
    requireThat(req.method==="POST"&&req.headers.get("origin")==="http://"+req.headers.get("host")&&
      req.headers.get("content-type")==="application/json","Local review page required.",403);
    const data=await req.json();
    const {version}=data;
    requireThat(ready(row,runs,version,active(),staged())&&row.issue===data.issue,"Staging not ready or build changed.");
    verifyArtifact(version);
    if(path==="/staging/export"){
      const {count,start}=data;
      requireThat(Number.isInteger(count)&&Number.isInteger(start)&&start>0&&count>0&&start+count<=2501,"Select a range within 1–2,500.",400);
      const selection=ids(count).map(n=>n+start-1);
      if(data.reverse)selection.reverse();
      const csv=await stagedExport(version,selection);
      let trial;
      if(start===1&&count===2000&&!data.reverse){
        trial=crypto.randomUUID();
        db.query("UPDATE approvals SET trial=? WHERE request=? AND version=? AND decision IS NULL").run(digest(trial),row.request,version);
      }
      return json({version,csv,trial});
    }
    requireThat(path==="/staging/decision","Unknown route",404);
    takeDecision(db,row,data);
    const {decision,reason}=data;
    await advance(row,decision,"Build "+version+". "+reason.trim());
    if(decision==="rejected"){
      db.query("UPDATE pilot SET phase='rejected' WHERE request=?").run(row.request);
      return json({phase:"rejected"});
    }
    verifyArtifact(version);
    requireThat(staged()===version&&active()==="base","Changed after review.");
    try{
      const proof=await promote(version);
      await advance(row,"deployed","Local production simulator. "+version+". "+proof);
      db.query("UPDATE pilot SET phase='promoted',version=?,proof=? WHERE request=?").run(version,proof,row.request);
      return json({phase:"promoted"});
    }catch(error){
      if(active()===version)unlinkSync("/releases/current");
      db.query("UPDATE pilot SET phase='held' WHERE request=?").run(row.request);
      throw error;
    }
  }catch(error){
    if(error instanceof Response)return error;
    console.error("Release review failed",error.message);
    return json({error:"Review unavailable. Check ticket history and deployment status before continuing."},503);
  }
}
