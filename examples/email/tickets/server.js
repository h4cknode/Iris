import {SQL} from "bun";
const db=new SQL(`postgres://desk:${process.env.TICKET_APP}@tickets-db:5432/engineering`);
const token=process.env.TICKET_TOKEN;
if(!token || token.length<32)throw Error("Initialize the local ticket credentials");
await db`SELECT id FROM tickets LIMIT 1`;

const team=process.env.TEAM_LAB==="1";
const transitions={
  reanalyze:["blocked","Blocked","Analysis","Iris","relay-analyst"],
  analysis:["created","Open","Analysis","dispatch-support","relay-analyst"],
  development:["analysis","Analysis","Development","relay-analyst","relay-developer"],
  review_code:["development","Development","Code review","relay-developer","relay-reviewer"],
  testing:["review_code","Code review","QA","relay-reviewer","relay-qa"],
  staging:["testing","QA","Deploying to staging","relay-qa","relay-devops"],
  performance:["staging","Deploying to staging","Performance","relay-devops","relay-performance"],
  signoff:["performance","Performance","Staging review","relay-performance","dispatch-support"],
  awaiting:["signoff","Staging review","Awaiting approval","dispatch-support","Release owner"],
  approved:["awaiting","Awaiting approval","Approved","Release owner","Release service"],
  rejected:["awaiting","Awaiting approval","Changes requested","Release owner","relay-developer"],
  deployed:["approved","Approved","In review","Release service","dispatch-support"]
};
const policy={
  "Content-Security-Policy":"default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  "X-Content-Type-Options":"nosniff","Cache-Control":"no-store","Referrer-Policy":"no-referrer",
};
const json=(body,status=200)=>Response.json(body,{headers:policy,status});
function requireValid(ok,message="Invalid ticket data",status=400){
  if(!ok)throw json({error:message},status);
}
function field(value,max,optional=false){
  requireValid(typeof value==="string" && value.length<=max && (optional||value.trim()) && !value.includes("\0"));
  return value.trim();
}
function choice(value,options){
  requireValid(options.includes(value));
  return value;
}
async function input(req){
  requireValid(req.headers.get("content-type")?.split(";")[0]==="application/json");
  const data=await req.json().catch(()=>null);
  requireValid(data && typeof data==="object");
  return data;
}
const priority=v=>choice(v,["Low","Normal","High","Urgent"]);
async function create(data,fromMail){
  const title=field(data.title,160),summary=field(data.summary,2400),steps=field(data.steps||"",1800,true);
  const kind=choice(data.kind,["Bug","Access","Request","Investigation"]);
  const urgency=priority(data.priority);
  const author=fromMail?(data.imported?"Support import":"Iris"):"Developer";
  const mail=fromMail?data.mail:null;
  if(fromMail){
    requireValid(mail && Number.isSafeInteger(mail.id)&&mail.id>0 && /^[0-9a-f]{64}$/.test(mail.key));
    requireValid(["alice@iris.test","ben@iris.test"].includes(mail.sender));
    requireValid(Number.isSafeInteger(mail.request) && mail.request>=mail.id && mail.request<=2147483647);
    field(mail.subject,150);
    field(mail.question,3500);
    requireValid(Array.isArray(mail.refs)&&mail.refs.length<=40);
    for(const ref of mail.refs)requireValid(!/[\r\n]/.test(field(ref,420)));
  }else requireValid(/^[a-f0-9-]{36}$/.test(data.key));
  const origin=fromMail?"mail-"+mail.key:"ui-"+data.key;
  return db.begin(async sql=>{
    const [row]=await sql`INSERT INTO tickets(origin,title,kind,priority,author,summary,steps,mail_case,sender,subject,question,refs)
      VALUES(${origin},${title},${kind},${urgency},${author},${summary},${steps},${mail?.id??null},${mail?.sender??null},
        ${mail?.subject??null},${mail?.question??null},string_to_array(${mail?.refs.join("\n")??""},chr(10)))
      ON CONFLICT(origin) DO NOTHING RETURNING id`;
    const receipt=(id,operation)=>({id,operation,thread:mail.id,request:mail.request});
    if(!row){
      const [old]=await sql`SELECT id,mail_case,sender FROM tickets WHERE origin=${origin} FOR UPDATE`;
      if(!fromMail)return {id:old.id,created:false};
      requireValid(old.mail_case===mail.id && old.sender===mail.sender,"Ticket binding mismatch",409);
      if(mail.request===mail.id)return receipt(old.id,"existing");
      const [entry]=await sql`INSERT INTO activity(ticket,actor,event,body,mail_request)
        VALUES(${old.id},${author},'follow-up',${"Support message #"+mail.request+"\n"+summary},${mail.request})
        ON CONFLICT(ticket,mail_request) DO NOTHING RETURNING id`;
      if(!entry)return receipt(old.id,"existing");
      await sql`UPDATE tickets SET updated=now(),revision=revision+1,
        status=CASE WHEN status='Resolved' THEN 'Open' ELSE status END WHERE id=${old.id}`;
      return receipt(old.id,"appended");
    }
    const event=fromMail?`Created from support case #${mail.id}, message #${mail.request}`:"Created manually";
    await sql`INSERT INTO activity(ticket,actor,event,body,mail_request)
      VALUES(${row.id},${author},'created',${event},${mail?.request??null})`;
    return fromMail?receipt(row.id,"created"):{id:row.id,created:true};
  });
}
async function update(id,data){
  return db.begin(async sql=>{
    const [t]=await sql`SELECT * FROM tickets WHERE id=${id} FOR UPDATE`;
    requireValid(t,"Ticket not found",404);
    requireValid(data.revision===t.revision,"This ticket changed. Reload before saving.",409);
    let event="changed",body;
    if(data.field==="comment"){
      event="comment";
      body=field(data.value,2500);
    }else{
      const f=choice(data.field,["status","priority","assignee"]);
      requireValid(!team||t.author!=="Iris"||f==="priority","The release workflow controls status and ownership.",409);
      const value=f==="priority"?priority(data.value):f==="assignee"?field(data.value,80,true):
        choice(data.value,["Open","In progress","In review","Resolved"]);
      if(f==="status"&&value==="Resolved"){
        const [step]=await sql`SELECT event FROM activity WHERE ticket=${id} AND event NOT IN ('comment','changed') ORDER BY id DESC LIMIT 1`;
        requireValid(!["claimed","tested","deployed","checked","failed","returned"].includes(step?.event),"Awaiting support verification",409);
      }
      if(value===t[f])return {id};
      body=`${f[0].toUpperCase()+f.slice(1)} changed from ${t[f]||"Unassigned"} to ${value||"Unassigned"}`;
      t[f]=value;
    }
    await sql`UPDATE tickets SET priority=${t.priority},status=${t.status},assignee=${t.assignee},
      updated=now(),revision=revision+1 WHERE id=${id}`;
    await sql`INSERT INTO activity(ticket,actor,event,body) VALUES(${id},'Developer',${event},${body})`;
    return {id};
  });
}
async function advance({id,request,event,body}){
  const steps={
    claimed:["Open","In progress"], tested:["In progress","In review"],
    deployed:["In review","In review"], checked:["In review","In review"],
    failed:["In review","In review"], returned:["In review","Open"],
    closed:["In review","Resolved"], notified:["Resolved","Resolved"]
  };
  if(team&&event==="blocked"){
    field(body,1800);
    return db.begin(async sql=>{
      const [t]=await sql`SELECT status,assignee FROM tickets WHERE id=${id} AND mail_case=${request} AND author='Iris' FOR UPDATE`;
      requireValid(t&&Object.values(transitions).some(x=>x[2]===t.status&&x[3]!=="Release owner"&&x[3]!=="Release service"&&x[2]!=="Awaiting approval"),"Cannot block",409);
      await sql`UPDATE tickets SET status='Blocked',assignee='Release owner',updated=now(),revision=revision+1 WHERE id=${id}`;
      await sql`INSERT INTO activity(ticket,actor,event,body) VALUES(${id},${t.assignee},'blocked',${body})`;
      return {id,status:"Blocked"};
    });
  }
  if(team&&Object.hasOwn(transitions,event)){
    const [expected,previous,status,actor,owner]=transitions[event];
    field(body,1800);
    return db.begin(async sql=>{
      const [t]=await sql`SELECT status FROM tickets WHERE id=${id} AND mail_case=${request} AND author='Iris' FOR UPDATE`;
      const [last]=await sql`SELECT event FROM activity WHERE ticket=${id} AND event NOT IN ('comment','changed') ORDER BY id DESC LIMIT 1`;
      requireValid(t?.status===previous&&(last?.event===expected||event==="development"&&last?.event==="reanalyze"),"Unexpected release state",409);
      await sql`UPDATE tickets SET status=${status},assignee=${owner},updated=now(),revision=revision+1 WHERE id=${id}`;
      await sql`INSERT INTO activity(ticket,actor,event,body) VALUES(${id},${actor},${event},${body})`;
      return {id,status};
    });
  }
  if(team)requireValid(["checked","failed","closed","returned","notified"].includes(event),"Unavailable",409);
  requireValid(Object.hasOwn(steps,event));
  const [previous,status]=steps[event];
  const actor=["claimed","tested","deployed"].includes(event)?"relay-engineer":"dispatch-support";
  const owner=["claimed","tested","returned"].includes(event)?"relay-engineer":"dispatch-support";
  field(body,1800);
  return db.begin(async sql=>{
    const [row]=await sql`SELECT status FROM tickets WHERE id=${id} AND mail_case=${request}
      AND author='Iris' AND kind IN ('Request','Bug','Investigation') FOR UPDATE`;
    requireValid(row && row.status===previous,"Ticket changed",409);
    const [last]=await sql`SELECT event FROM activity WHERE ticket=${id} AND event NOT IN ('comment','changed') ORDER BY id DESC LIMIT 1`;
    const allowed={claimed:["created","returned"],tested:["claimed"],deployed:["tested"],checked:["deployed","failed","checked"],
      failed:["deployed","failed","checked"],returned:["deployed","failed","checked"],closed:["checked"],notified:["closed"]};
    requireValid(allowed[event].includes(last?.event),"Out of order",409);
    await sql`UPDATE tickets SET status=${status},assignee=${owner},updated=now(),revision=revision+1 WHERE id=${id}`;
    await sql`INSERT INTO activity(ticket,actor,event,body) VALUES(${id},${actor},${event},${body})`;
    return {id,status};
  });
}
async function serve(req,internal){
  const url=new URL(req.url),path=url.pathname;
  if(internal){
    requireValid(req.method==="POST"&&["/open","/advance"].includes(path)&&req.headers.get("authorization")==="Bearer "+token,"Forbidden",403);
    if(path==="/advance")return json(await advance(await input(req)));
    return json(await create(await input(req),true));
  }
  const host=req.headers.get("host");
  requireValid((team?["localhost:4392","127.0.0.1:4392"]:["localhost:4292","127.0.0.1:4292"]).includes(host),"Local browser required",403);
  if(req.method==="GET"){
    if(team&&(path==="/"||path==="/app.js")){
      let contents=await Bun.file(import.meta.dir+(path==="/"?"/index.html":path)).text();
      contents=contents.replaceAll(":429",":439");
      if(path==="/")contents=contents.replace("<nav>",'<nav><a href="http://127.0.0.1:4391/staging">Staging ↗</a>');
      return new Response(contents,{headers:{...policy,"Content-Type":path==="/"?"text/html; charset=utf-8":"text/javascript; charset=utf-8"}});
    }
    if(["/","/app.js","/style.css"].includes(path))
      return new Response(Bun.file(import.meta.dir+(path==="/"?"/index.html":path)),{headers:policy});
    if(path==="/api/tickets"){
      const tickets=await db`SELECT id,title,kind,status,priority,assignee,updated,author,revision,mail_case
        FROM tickets ORDER BY updated DESC,id DESC`;
      return json(tickets);
    }
  }
  if(req.method==="POST"){
    requireValid(req.headers.get("origin")==="http://"+host,"Same origin required",403);
    if(path==="/api/tickets")return json(await create(await input(req),false));
  }
  const id=Number(path.match(/^\/api\/tickets\/(\d{1,9})$/)?.[1]);
  if(id&&req.method==="GET"){
    const [ticket]=await db`SELECT * FROM tickets WHERE id=${id}`;
    requireValid(ticket,"Ticket not found",404);
    delete ticket.origin;
    ticket.activity=await db`SELECT actor,event,body,created,mail_request FROM activity WHERE ticket=${id} ORDER BY id`;
    return json(ticket);
  }
  if(id&&req.method==="POST")return json(await update(id,await input(req)));
  return json({error:"Not found"},404);
}
for(const port of [4292,4293])Bun.serve({port,maxRequestBodySize:32768,async fetch(req){
  try{return await serve(req,port===4293)}
  catch(e){
    if(e instanceof Response)return e;
    console.error("Ticket operation failed",e.code??e.name);
    return json({error:"Ticket service unavailable"},503);
  }
}});
console.log("Engineering tickets online");
