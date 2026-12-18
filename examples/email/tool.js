import {describe,delivery} from "./policy.js";
import {openTicket,bindRequest,reviewPolicy} from "./handoff.js";
import { existsSync, readFileSync, appendFileSync } from "node:fs";
const text = f => readFileSync(f,"utf8");
const scope=JSON.parse(process.env.IRIS_TOOL_SCOPE);
const action=process.argv[2];
const pilot=await import("./workflow.js");
const {bindTeam,teamAction}=await import("./team.js");
const specialist=bindTeam(scope,action);
const bound=pilot.bindPilot(scope);
const ticket=specialist?specialist.request:bound?bound.row.request:bindRequest(scope);
const evidence="/tmp/evidence-"+scope.runId;
const receipts=()=>existsSync(evidence)?text(evidence):"";
const input=JSON.parse((await Bun.stdin.text())||"{}");
// Only expected validation feedback belongs in the model context.
try {
if(specialist&&["write_file","run_tests","review_build","qa_checks","stage_build","exercise_load","probe_staging","submit_review"].includes(action)){
  console.log(JSON.stringify(await teamAction(specialist,action,input,receipts())));
}else if(bound?.notice&&["close_ticket","return_ticket","notify_customer"].includes(action)){
  console.log(action==="notify_customer"?await pilot.notifyCustomer(bound.row):
    JSON.stringify(await pilot.decide(bound.row,scope.runId,action,input.findings)));
}else if(bound?.notice&&(!pilot.canInspect(bound.row)||!["read_guide","list_source","search_source","read_source","sample_export","check_shipments","read_trace"].includes(action))){
  throw Error("Unavailable in this review");
}else if(bound&&["claim_issue","write_file","run_tests","deploy"].includes(action)){
  console.log(JSON.stringify(await pilot.engineering(bound.row,action,input)));
}else switch(action){
  case "read_guide":
    console.log(text("/guide.md"));
    appendFileSync(evidence,"guide\n");
    break;
  case "list_source":
  case "search_source":
  case "read_source": {
    if(reviewPolicy(ticket).review)throw Error("Privacy review only. No source access.");
    const result=Bun.spawnSync(["python3",import.meta.dir+"/source.py",action],{
      stdin:Buffer.from(JSON.stringify(input)),timeout:20000,
    });
    if(result.exitCode!==0) throw Error(result.stderr.toString().trim()||"Source lookup unavailable");
    const output=result.stdout.toString();
    if(action==="read_source") appendFileSync(evidence,"source "+output.split("\n",1)[0]+"\n");
    console.log(output);
    break;
  }
  case "sample_export": {
    if(reviewPolicy(ticket).review)throw Error("Privacy review only");
    const count=Number(input.count);
    if(!Number.isInteger(count)||count<1||count>2500)throw Error("Invalid synthetic selection");
    const result=await (await import("./release.js")).sample(count);
    if(bound?.notice&&count===2000)await pilot.recordCheck(bound.row,scope.runId,result);
    appendFileSync(evidence,"export "+JSON.stringify(result)+"\n");
    console.log(JSON.stringify(result));
    break;
  }
  case "read_trace": {
    if(reviewPolicy(ticket).review||!/^[a-f0-9-]{36}$/.test(input.trace)||!receipts().includes("trace "+input.trace+"\n"))
      throw Error("Only traces from this run are available");
    const result=await fetch("http://erp:8080/traces/"+input.trace,{signal:AbortSignal.timeout(3000)});
    if(!result.ok)throw Error("Trace no longer available");
    console.log(await result.text());
    break;
  }
  case "check_shipments": {
    if(reviewPolicy(ticket).review)throw Error("Privacy review only. No diagnostic access.");
    if(!specialist&&!bound&&!receipts().includes("guide\n"))throw Error("Read the guide first");
    if(!/^[1-9][0-9]{0,3}$/.test(String(input.count)) || Number(input.count)>2500)
      throw Error("Choose a count between 1 and 2500");
    const count=Number(input.count);
    const {shipments}=await import("./client/shipments.js");
    try {
      const {rows,status,trace}=await shipments(Array.from({length:count},(_,i)=>i+1));
      appendFileSync(evidence,"trace "+trace+"\n");
      console.log(JSON.stringify({count,status,returned:rows.length,trace}));
    } catch(error) {
      if(error.status!==422)throw Error("Shipment lookup unavailable");
      appendFileSync(evidence,"trace "+error.trace+"\n");
      console.log(JSON.stringify({count,status:error.status,code:error.message,detail:error.detail,trace:error.trace}));
    }
    break;
  }
  case "open_ticket": {
    const log=receipts();
    if(!log.includes("guide\n"))throw Error("Read the support guide before creating a ticket");
    const refs=log.split("\n").filter(s=>s.startsWith("source ")).map(s=>s.slice(7));
    const {receipt}=reviewPolicy(ticket);
    if(!receipt && input.kind==="Bug" && !refs.length)throw Error("Inspect the relevant implementation for a bug report");
    const result=await openTicket(ticket,input,refs,scope);
    console.log((receipt?"Verified receipt. ":"")+describe(result)+" Support message #"+ticket+".");
    break;
  }
  case "reply_email": {
    const log=receipts();
    if(!log.includes("guide\n"))throw Error("Read guide first");
    const {review,receipt}=reviewPolicy(ticket);
    const draft=delivery(input,review,receipt);
    if(!review&&receipt&&pilot.job(ticket)?.phase==="support"){
      const tested=log.split("\n").filter(s=>s.startsWith("export ")).map(s=>JSON.parse(s.slice(7)));
      const baseline=pilot.exportBaseline(tested);
      if(baseline)pilot.rememberBaseline(ticket,scope.runId,baseline);
      const detail=baseline?.maxRows?"Relay stopped because it could export only "+baseline.maxRows.toLocaleString("en-US")+" shipments at a time. ":
        baseline?"We confirmed that 2,000 shipments exceeded the size limit for one export. ":
        "We understand you need one file for the entire pickup. ";
      draft.body="Hello,\n\n"+detail+"I opened DM-"+receipt.id+" for engineering review. We will check whether the full pickup can be exported safely in one file.";
    }
    const {decision,reason,body}=draft;
    if(decision==="answer"&&!log.includes("source "))throw Error("Inspect the relevant code first");
    if(!["answer","clarify","escalate"].includes(decision) || typeof reason!=="string" || !reason.trim() || reason.length>650 ||
      typeof body!=="string" || body.length>2200 || !body.trim() || /https?:|@|```|\.js\b|\/source\/|\/tmp\/|\/Users\/|ViewModel|password\s*[:=]/i.test(body))throw Error("Use a short plain-text answer without links, addresses or internal material");
    const result=Bun.spawnSync(["python3",import.meta.dir+"/imap.py","reply"],{stdin:Buffer.from(JSON.stringify({ticket,decision,reason,body})),timeout:25000});
    if(result.exitCode)throw Error("Delivery needs human inspection. Do not retry.");
    console.log(result.stdout.toString().trim()+(receipt?" "+describe(receipt)+" Sent standard acknowledgement:\n"+body:""));
    break;
  }
  default: throw Error("Unknown operation");
}
} catch(error) {
  console.error(error instanceof Error && error.constructor===Error && !error.code
    ? error.message : "Support operation unavailable");
  process.exitCode=1;
}
