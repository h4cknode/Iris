const $=id=>document.getElementById(id);
const node=(tag,content)=>{const el=document.createElement(tag);el.textContent=content;return el};
const format=n=>Number(n).toLocaleString("en-US");
const names={analyst:"Technical analyst",developer:"Developer",reviewer:"Code reviewer",qa:"Quality assurance",devops:"DevOps",performance:"Performance",support:"Support verification"};
const phases={idle:"Waiting for a request",armed:"Mail received",support:"Support",awaiting:"Awaiting approval",deciding:"Recording decision",promoted:"Production check pending",review:"Checking production",checked:"Production verified",closed:"Ticket closed",complete:"Resolved",blocked:"Blocked",held:"On hold",rejected:"Changes requested"};
let state={},trial=null,rows=[],page=0,blob,choice,signature="",busy=false,online=false;
function note(id,text,error=false){$(id).textContent=text;$(id).classList.toggle("error",error)}
function enable(){
  const ready=online&&state.ready&&!busy;
  $("run").disabled=!ready;
  $("approve").disabled=!ready||!trial;
  $("reject").disabled=!ready;
  $("key").disabled=$("reason").disabled=!ready;
}
function draw(){
  const d=state;
  if(d.issue){
    $("case").textContent="DM-"+d.issue+"  /  Relay Dispatch";
    $("ticket").textContent="DM-"+d.issue+" ↗";
    $("ticket").href="http://127.0.0.1:4392/#DM-"+d.issue;
  }
  $("prod").textContent="Local production · "+(d.production==="base"?"Original version":d.production.slice(0,12));
  $("status").textContent=phases[d.phase]||names[d.phase]||d.phase;
  $("version").textContent=d.staging?d.staging.slice(0,12):"Not staged yet";
  $("steps").replaceChildren();
  const stages=[["triage","Support intake"],...Object.entries(names)];
  for(const [role,label] of stages){
    const item=node("li",""),head=node("div","");
    head.className="row";
    const r=d.runs.find(r=>r.role===role);
    const done=role==="triage"?d.issue:r?.decision==="pass";
    const active=role==="triage"?!d.issue:d.phase===role;
    const blocked=r?.decision==="block"||d.phase==="blocked"&&r&&!r.decision;
    item.className=done?"pass":blocked?"block":active?"active":"";
    head.append(node("b",label),node("small",done?"Passed":blocked?"Blocked":active?"In progress":"Pending"));item.append(head);
    if(r?.findings){
      const detail=node("details","");
      detail.append(node("summary","Findings"),node("p",r.findings),node("pre",JSON.stringify(r.evidence,null,2)));
      item.append(detail);
    }
    $("steps").append(item);
  }
  $("summary").textContent=$("steps").querySelectorAll(".pass").length+" / "+stages.length+" passed";
  $("files").replaceChildren();
  $("code").hidden=!d.after;
  if(d.after){
    $("files").append(node("code","SHA-256 · "+d.version));
    for(const [label,code] of [["Staged",d.after],["Original",d.before]])for(const [name,source] of Object.entries(code)){
      const det=node("details","");det.append(node("summary",label+" · "+name),node("pre",source));$("files").append(det);
    }
  }
  if(!d.ready)note("message",d.approval?.decision?"Review complete. See ticket activity for the outcome.":d.phase==="blocked"?"The team stopped for review. Check the ticket.":"Waiting for the team to finish staging checks.");
  else if(!rows.length)note("message","Run Alice’s export to check the full selection, then download the CSV.");
  note("hint",d.approval?.decision?"Owner decision · "+d.approval.decision+" — "+d.approval.reason:
    trial?"Full staging export verified. Review the file before deciding.":"Approval requires a successful test of IDs 1–2,000 in ascending order.");
}
async function refresh(){
  try{
    const response=await fetch("/staging/status");
    if(!response.ok)throw Error("Offline");
    const data=await response.json();
    const key=JSON.stringify(data);
    if(key!==signature||!online){
      if(data.version!==state.version||!data.ready){trial=null;clearResult()}
      signature=key;state=data;draw();
    }
    online=true;
  }catch{online=false;note("status","Connection unavailable",true)}
  enable();
}
async function post(action,input){
  const response=await fetch("/staging/"+action,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({issue:state.issue,version:state.version,...input})});
  const result=await response.json();
  if(!response.ok)throw Error(result.error);
  return result;
}
function clearResult(){
  rows=[];$("result").hidden=true;
  if(blob)URL.revokeObjectURL(blob);
  $("save").removeAttribute("href");
}
function renderRows(){
  const first=page*8;
  $("rows").replaceChildren(...rows.slice(first,first+8).map((r,i)=>{
    const tr=node("tr","");for(const v of [format(first+i+1),...r.split(",")])tr.append(node("td",v));return tr;
  }));
  $("prev").disabled=page===0;$("next").disabled=first+8>=rows.length;
  $("page").textContent=format(first+1)+"–"+format(Math.min(first+8,rows.length))+" of "+format(rows.length);
}
$("prev").onclick=()=>{page--;renderRows()};
$("next").onclick=()=>{page++;renderRows()};
function changed(){
  clearResult();
  for(const b of document.querySelectorAll("[data-n]"))b.setAttribute("aria-pressed",b.dataset.n===$("count").value&&$("start").value==="1"&&$("order").value==="asc");
  note("message","Run the export to see the new selection.");
}
$("test").oninput=changed;
for(const b of document.querySelectorAll("[data-n]"))b.onclick=()=>{
  $("start").value=1;$("count").value=b.dataset.n;$("order").value="asc";changed();
};
$("test").onsubmit=async e=>{
  e.preventDefault();if(!state.ready||busy)return;
  clearResult();busy=true;enable();note("message","Checking every ID and tracking code…");
  const count=Number($("count").value),start=Number($("start").value),reverse=$("order").value==="desc";
  try{
    const data=await post("export",{count,start,reverse});
    if(data.version!==state.version)throw Error("Build changed. Retry.");
    if(data.trial){trial=data.trial;note("hint","Full staging export verified. Review the file before deciding.")}
    rows=data.csv.split("\n").slice(1);page=0;
    blob=URL.createObjectURL(new Blob([data.csv],{type:"text/csv"}));$("save").href=blob;
    note("message","IDs "+format(start)+"–"+format(start+count-1)+" · "+(reverse?"Descending":"Ascending")+" · All tracking codes matched");
    $("matched").textContent=format(rows.length)+" / "+format(count)+" rows verified";
    $("result").hidden=false;renderRows();
  }catch(error){note("message",error.message,true)}
  finally{busy=false;enable()}
};
$("decision").onsubmit=e=>{
  e.preventDefault();if(!e.submitter||!state.ready||busy)return;
  choice=e.submitter.value;
  const approve=choice==="approved";
  $("confirmTitle").textContent=approve?"Promote this build?":"Return this change?";
  $("confirmText").textContent=approve?"This updates the local Docker production simulator. Support will check the result before replying to Alice.":"No deployment will take place. Your reason will be recorded on the ticket.";
  $("full").textContent=state.version;$("commitDecision").textContent=approve?"Approve and promote":"Request changes";
  $("confirm").showModal();
};
$("cancel").onclick=()=>$("confirm").close();
$("commitDecision").onclick=async()=>{
  $("confirm").close();
  if(!state.ready||busy||$("full").textContent!==state.version)return;
  busy=true;enable();note("hint","Recording your decision…");
  try{
    await post("decision",{decision:choice,key:$("key").value,reason:$("reason").value,trial});
    await refresh();
  }catch(error){note("hint",error.message,true)}
  finally{$("key").value="";busy=false;enable()}
};
refresh();setInterval(refresh,4000);

