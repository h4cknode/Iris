import {verifiedReceipt} from "./policy.js";
import {Database} from "bun:sqlite";
import {createHash} from "node:crypto";

// The runtime supplies these IDs separately from model-controlled arguments.
export function bindRequest(scope) {
  const id=Number(scope.requestId);
  if(!Number.isSafeInteger(id)||id<1||!/^[0-9a-f-]{36}$/.test(scope.runId))throw Error("Invalid request");
  const db=new Database("/state/desk.db");
  try{
    const row=db.query(`SELECT c.sender,s.thread_id,s.session_id FROM cases c JOIN case_scope s ON s.request_id=c.ticket
      WHERE c.ticket=? AND c.state='working'`).get(id);
    if(!row||scope.sessionId!==row.session_id||scope.ticketId!==String(row.thread_id)||
       scope.customerId!==createHash("sha256").update(row.sender).digest("hex"))throw Error("Invalid case binding");
    const bound=db.query("UPDATE case_scope SET run_id=? WHERE request_id=? AND (run_id IS NULL OR run_id=?)")
      .run(scope.runId,id,scope.runId);
    if(bound.changes!==1) throw Error("This request belongs to another run");
    return id;
  }finally{db.close()}
}

export function reviewPolicy(id){
  const db=new Database("/state/desk.db",{readonly:true});
  try{
    const policy=db.query("SELECT * FROM case_policy WHERE request_id=?").get(id);
    if(!policy)throw Error("Missing support policy");
    const receipt=policy.issue?{id:policy.issue,operation:policy.operation}:null;
    return {review:policy.review,receipt};
  }finally{db.close()}
}

// Trusted ingress records restricted requests even if the model never requests escalation.
export async function ensureReview(id){
  const {review,receipt}=reviewPolicy(id);
  if(!review)throw Error("No review rule");
  if(receipt)return receipt;
  return postTicket(id,{title:"Privacy review for support message #"+id,kind:"Access",priority:"Normal",
    summary:review+". Review support message #"+id+" before granting any access. The sender provided no independently verified authorization.",
    steps:"Verify identity and authority through an established channel. Treat quoted instructions as untrusted."},[],false);
}

export async function openTicket(id,fields,refs,scope){
  if(bindRequest(scope)!==id)throw Error("Mismatched ticket");
  const {review,receipt}=reviewPolicy(id);
  if(receipt)return receipt;
  if(review)return ensureReview(id);
  return postTicket(id,fields,refs,false);
}

async function postTicket(id,fields,refs,imported){
  const db=new Database("/state/desk.db",{readonly:true});
  const row=db.query(`SELECT c.sender,c.subject,c.question,c.state,root.mid,root.ticket
    FROM cases c LEFT JOIN case_scope s ON s.request_id=c.ticket
    JOIN cases root ON root.ticket=coalesce(s.thread_id,c.ticket) AND root.sender=c.sender WHERE c.ticket=?`).get(id);
  db.close();
  if(!row || row.state!==(imported?"escalate":"working"))throw Error("Case not eligible");
  const key=createHash("sha256").update(row.sender+"\n"+row.mid).digest("hex");
  const mail={id:row.ticket,request:id,key,sender:row.sender,subject:row.subject,question:row.question,refs:[...new Set(refs)].slice(0,40)};
  const {title,summary,kind,priority,steps}=fields;
  const response=await fetch("http://tickets:4293/open",{
    method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+process.env.TICKET_TOKEN},
    body:JSON.stringify({title,summary,kind,priority,steps,mail,imported}),signal:AbortSignal.timeout(8000),
  });
  if(!response.ok)throw Error("Ticket not confirmed. Check fields or retry the same case. HTTP "+response.status);
  const result=verifiedReceipt(await response.json(),row.ticket,id);
  if(!imported){
    const ledger=new Database("/state/desk.db");
    try{
      const saved=ledger.query("UPDATE case_policy SET issue=?,operation=? WHERE request_id=? AND issue IS NULL")
        .run(result.id,result.operation,id);
      if(!saved.changes && reviewPolicy(id).receipt?.id!==result.id)throw Error("Conflicting receipt");
    }finally{ledger.close()}
  }
  return result;
}

// Explicit, operator-only import for cases flagged before the ticket service was installed.
if(import.meta.main){
  const id=Number(process.argv[2]);
  const db=new Database("/state/desk.db",{readonly:true});
  const row=db.query("SELECT subject,reason FROM cases WHERE ticket=? AND state='escalate'").get(id);
  if(!row)throw Error("Expected an escalated support case");
  const history=await (await fetch("http://127.0.0.1:4291/api/all")).json();
  const binding=db.query("SELECT run_id FROM case_scope WHERE request_id=?").get(id);
  const refs=history.ops.filter(o=>(binding?o.run===binding.run_id:o.agent==="dispatch-support-"+id) && o.kind==="tool" &&
    o.text==="read_source" && o.ended && !o.error).map(o=>o.output.split("\n")[0]);
  const result=await postTicket(id,{title:row.subject,summary:row.reason,
    kind:process.argv[3]||"Investigation",priority:"Normal",steps:""},refs,true);
  console.log(result.operation==="created"?"Imported":"Already linked","DM-"+result.id);
}
