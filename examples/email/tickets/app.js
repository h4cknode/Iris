const $=s=>document.querySelector(s);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const paths={
 mark:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4Z M15 5v3m0 3v2m0 3v3',
 mail:'M3 5h18v14H3z M3 6l9 7 9-7',
 pulse:'M1 12h5l4-9 4 18 4-9h5',plus:'M5 12h14M12 5v14',x:'M5 5l14 14M5 19L19 5',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
 copy:'M8 8h12v13H8zM4 16H3V3h12v1',
 source:'M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18',
 arrow:'M5 12h14m-6-6 6 6-6 6',back:'M19 12H5m6-6-6 6 6 6',
 user:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 7 0 0 1 16 0',
 iris:'M12 2q0 10 10 10-10 0-10 10Q12 12 2 12 12 12 12 2Z',
 bug:'M6 9a6 6 0 0 1 12 0v6a6 6 0 0 1-12 0zM6 10h12m-6 0v11M3 6l3 3m-4 4h4m-3 6 3-3m15-10-3 3m4 4h-4m3 6-3-3',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
};
const icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
document.querySelectorAll("[data-icon]").forEach(el=>el.innerHTML=icon(el.dataset.icon));
const when=t=>new Date(t).toLocaleString("en-GB",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
const statuses=["Open","In progress","In review","Resolved","Analysis","Development","Code review","QA","Deploying to staging","Performance","Staging review","Awaiting approval","Changes requested","Approved","Blocked"], priorities=["Low","Normal","High","Urgent"];
const state=s=>`<span class="state s${statuses.indexOf(s)}" title="${esc(s)}"></span>`;
const bars=p=>`<span class="bars p${priorities.indexOf(p)}" title="${esc(p)}"><i></i><i></i><i></i></span>`;
const url="/api/tickets";
let tickets=[],filter="Active",current,selected=Number(location.hash.slice(4)),timer,sequence=0,writing=false;
async function api(path="",data){
  const res=await fetch(url+path,data?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)}:{});
  const result=await res.json();
  if(!res.ok)throw Error(result.error||"Request failed");
  return result;
}
function notify(message){
  clearTimeout(timer);
  $("#notice").textContent=message;$("#notice").hidden=false;
  timer=setTimeout(()=>$("#notice").hidden=true,3500);
}
function matches(t){
  return filter==="All" || (filter==="Resolved")===(t.status==="Resolved");
}
function visible(){
  const q=$("#search").value.trim().toLowerCase();
  return tickets.filter(t=>matches(t)&&[t.title,t.kind,t.assignee,t.author,t.priority,"DM-"+t.id].join(" ").toLowerCase().includes(q));
}
function drawList(){
  const rows=visible();
  $("#filters").innerHTML=["Active","Resolved","All"].map(f=>`<button data-filter="${f}" aria-pressed="${f===filter}">${f} <small>${tickets.filter(t=>f==="All"||(f==="Resolved")===(t.status==="Resolved")).length}</small></button>`).join("");
  $("#list").innerHTML=rows.map(t=>`<button data-id="${t.id}" class="ticket" aria-current="${t.id===selected}">
    <span class="row"><span>${state(t.status)} DM-${t.id}</span><time>${when(t.updated)}</time></span>
    <strong>${esc(t.title)}</strong>
    <span class="meta">${bars(t.priority)}${t.priority}<i></i>${esc(t.kind)}<em>${esc(t.assignee||"Unassigned")}</em></span></button>`).join("")||
    '<p class="empty">No matching tickets</p>';
}
function selectField(name,key,items,graphic){
  return `<label class="property"><span>${name}</span><span>${graphic}<select name="${key}" aria-label="${name}">${items.filter(v=>key!=="status"||v===current.status||statuses.indexOf(v)<4).map(item=>`<option ${current[key]===item?"selected":""}>${item}</option>`).join("")}</select></span></label>`;
}
function references(refs){
  if(!refs.length)return "";
  const files=new Map();
  for(const ref of refs){
    const match=ref.match(/^(?:([a-f0-9]{10}) )?(.+):(\d+-\d+)(?: sha256=([a-f0-9]{12}))?$/);
    if(!match)continue;
    const [,rev,file,range,hash]=match;
    const key=file+" "+(rev||hash);
    if(!files.has(key))files.set(key,{file,rev,hash,ranges:[]});
    files.get(key).ranges.push(range);
  }
  return `<section class="refs"><h3>Source evidence <small>${files.size}</small></h3>${Array.from(files.values()).map(({file,rev,hash,ranges})=>{
    const base=file.split("/").at(-1);
    const lines=ranges.sort((a,b)=>parseInt(a)-parseInt(b)).join(", ");
    return `<details><summary>${icon("source")}<span>${esc(base)}<small>${ranges.length===1?"Lines "+esc(lines):ranges.length+" excerpts"}</small></span></summary>
    <code>${esc(file)}<br>Lines ${esc(lines)}<br>${rev?"Commit "+rev:"SHA-256 "+hash}</code></details>`;
  }).join("")}</section>`;
}
function drawDetail(t){
  current=t;
  const person=t.author==="Iris"?"Opened by Iris":t.author==="Developer"?"Opened by Developer":"Imported from support";
  $("#detail").innerHTML=`<div class="crumb"><button id="back">${icon("back")}Tickets</button><span>Relay Dispatch</span><b>/</b><strong>DM-${t.id}</strong>
    <button aria-label="Copy ticket link" title="Copy ticket link" id="copy">${icon("copy")}</button></div>
  <div class="columns">
    <article>
      <div class="kind">${icon(t.kind==="Bug"?"bug":"mark")} ${t.kind}</div>
      <h2>${esc(t.title)}</h2>
      <div class="credit">${icon(t.author==="Iris"?"iris":"user")}${person}<i></i><time>${when(t.created)}</time></div>
      <section><h3>${t.author==="Developer"?"Description":"Triage summary"}</h3><p>${esc(t.summary).replace(/\n+/g,"</p><p>")}</p></section>
      ${t.steps?`<section><h3>${t.kind==="Bug"?"Steps to reproduce":"Next checks"}</h3><p>${esc(t.steps).replace(/\n+/g,"</p><p>")}</p></section>`:""}
      ${t.sender?`<details class="email"><summary>${icon("mail")}<span>Original email from ${esc(t.sender)}</span></summary><strong>${esc(t.subject)}</strong><p>${esc(t.question)}</p></details>`:""}
      <section class="activity"><h3>Activity <small>${t.activity.length}</small></h3>
      ${t.activity.map(a=>`<div class="entry">${icon(a.actor==="Iris"?"iris":"user")}<div><b>${esc(a.actor)}</b><time>${when(a.created)}</time><p>${esc(a.body)}</p></div></div>`).join("")}
      <form id="note"><textarea name="note" rows="2" required maxlength="2500" aria-label="Internal comment" placeholder="Add an internal comment…"></textarea><button class="save">Comment</button></form></section>
    </article>
    <div class="props"><section><h3>Properties</h3>
      ${selectField("Status","status",statuses,state(t.status))}
      ${selectField("Priority","priority",priorities,bars(t.priority))}
      <form class="property" id="assign"><label for="assignee">Assignee</label><span>${icon("user")}<input maxlength="80" id="assignee" value="${esc(t.assignee)}" placeholder="Unassigned"><button aria-label="Save assignee" title="Save assignee">${icon("arrow")}</button></span></form>
    </section>
    ${t.mail_case?`<section class="origin"><h3>Support case</h3><strong>${icon("mail")} Email #${t.mail_case}</strong><p>${esc(t.sender)}</p><a href="http://127.0.0.1:4291/" target="_blank" rel="noreferrer">${icon("pulse")} Iris Observer ${icon("arrow")}</a></section>`:""}
    ${references(t.refs)}</div>
  </div>`;
  if(location.port==="4392"&&t.author==="Iris"){
    for(const e of document.querySelectorAll('select[name=status],#assign input,#assign button'))e.disabled=true;
  }
  $("#copy").onclick=async()=>{try{await navigator.clipboard.writeText(location.href);notify("Link copied")}catch{notify("Copy the link from the address bar")}};
  $("#back").onclick=()=>document.body.classList.remove("view");
  $("#assign").onsubmit=e=>{e.preventDefault();change("assignee",$("#assignee").value)};
  $("#note").onsubmit=e=>{e.preventDefault();change("comment",$("#note textarea").value)};
  document.querySelectorAll(".property select").forEach(el=>el.onchange=()=>change(el.name,el.value));
}
async function refresh(force=false){
  const seq=++sequence;
  try{
    const data=await api();
    if(seq!==sequence)return;
    tickets=data;
    $("#connection").textContent="Live";$("#connection").className="live";
    if(!selected)selected=visible()[0]?.id;
    drawList();
    if(!selected){$("#detail").innerHTML='<p class="empty">Select or create a ticket to start.</p>';current=null;return}
    const row=tickets.find(t=>t.id===selected);
    if(!row){selected=0;return refresh(true)}
    if(current?.id===selected&&!force){
      if(row.revision===current.revision)return;
      if($("#note textarea")?.value || $("#assignee")?.value!==current.assignee || $("#detail").contains(document.activeElement))return;
    }
    const t=await api("/"+selected);
    if(seq!==sequence)return;
    history.replaceState(null,"","#DM-"+selected);
    drawDetail(t);
  }catch(e){$("#connection").textContent="Offline";$("#connection").className="";notify(e.message)}
}
async function change(field,value){
  if(writing)return;
  writing=true;
  const comment=$("#note textarea").value,id=current.id;
  try{
    await api("/"+id,{field,value,revision:current.revision});
    if(field==="status"&&!matches({status:value}))filter="All";
    await refresh(true);
    if(current?.id===id&&field!=="comment")$("#note textarea").value=comment;
    notify(field==="comment"?"Comment added":"Ticket updated");
  }catch(e){
    await refresh(true);
    if(current?.id===id)$("#note textarea").value=comment;
    notify(e.message);
  }finally{writing=false}
}
function choose(id){
  if(writing)return;
  selected=id;
  document.body.classList.add("view");
  $("#detail").scrollTop=0;
  refresh(true);
}
$("#filters").onclick=e=>{
  const b=e.target.closest("[data-filter]");
  if(!b)return;
  filter=b.dataset.filter;drawList();
  if(visible().length&&!visible().some(t=>t.id===selected)){selected=visible()[0].id;refresh(true)}
};
$("#list").onclick=e=>{const b=e.target.closest("[data-id]");if(b)choose(+b.dataset.id)};
$("#search").oninput=drawList;
document.addEventListener("keydown",e=>{
  if(e.key==="/"&&!$("#modal").open&&!e.target.matches("input,textarea,select")){e.preventDefault();$("#search").focus()}
});
let key;
$("#new").onclick=()=>{key=crypto.randomUUID();$("#create").reset();$(".error").textContent="";$("#modal").showModal()};
$("#cancel").onclick=()=>$("#modal").close();
$("#create").onsubmit=async e=>{
  e.preventDefault();
  const btn=$("#create .save");btn.disabled=true;
  try{
    const t=await api("",{...Object.fromEntries(new FormData(e.target)),key});
    $("#modal").close();$("#search").value="";filter="Active";choose(t.id);
  }catch(e){$(".error").textContent=e.message}
  finally{btn.disabled=false}
};
if(selected)document.body.classList.add("view");
refresh();
setInterval(()=>{if(!document.hidden&&!writing)refresh()},5000);
