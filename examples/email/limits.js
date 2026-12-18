const positive=(key,n)=>{
  const v=Number(process.env[key]??n);
  if(!Number.isSafeInteger(v)||v<1)throw Error("Invalid "+key);
  return v;
};
export const limits={
  hour:positive("DESK_HOURLY_CALLS",60),
  case:positive("DESK_CASE_CALLS",40),
  output:positive("DESK_CASE_OUTPUT",20000)
};
export function initializeMeter(db){
  db.exec(`CREATE TABLE IF NOT EXISTS model_calls(
    id INTEGER PRIMARY KEY, stamp INTEGER NOT NULL, thread INTEGER NOT NULL, run TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS team_runs(
      request INTEGER,role TEXT, agent TEXT, session TEXT, run TEXT UNIQUE, decision TEXT, findings TEXT, evidence TEXT,
      PRIMARY KEY(request,role));
    CREATE TABLE IF NOT EXISTS previous_reviews AS SELECT * FROM team_runs WHERE 0;
    CREATE INDEX IF NOT EXISTS meter_time ON model_calls(stamp);
    CREATE INDEX IF NOT EXISTS meter_thread ON model_calls(thread);`);
}
export function hourly(db,now=Date.now()){
  return db.query("SELECT count(*) n FROM model_calls WHERE stamp>?").get(now-3600000).n;
}
// Reserve a small tail for support only after a human has promoted the exact build.
export function approvedFollowup(db,scope){
  if(!/^notice-\d+-[123]$/.test(scope.requestId))return false;
  return !!db.query(`SELECT 1 FROM approvals a JOIN pilot j USING(request)
    WHERE j.request=? AND a.decision='approved' AND a.version=j.version AND j.tested=j.version
    AND j.phase IN ('review','checked','failed','closed','sending','complete')`).get(scope.ticketId);
}
export function reserve(db,thread,run,output,now=Date.now(),followup=false){
  db.transaction(()=>{
    if(hourly(db,now)>=limits.hour)throw Error("Desk hourly budget exhausted");
    if(db.query("SELECT count(*) n FROM model_calls WHERE thread=?").get(thread).n>=limits.case+(followup?5:0)||
        output>=limits.output)throw Error("Case budget exhausted. Manual review required.");
    db.query("INSERT INTO model_calls(stamp,thread,run) VALUES(?,?,?)").run(now,thread,run);
  }).immediate();
}

export const diagnostics=["read_guide","list_source","read_source","search_source","sample_export","check_shipments","read_trace"];
export function phaseTools(stage){
  const read=diagnostics.filter(t=>t!=="read_guide");
  switch(stage){
    case "inbound":return [...diagnostics,"open_ticket","reply_email","send"];
    case "privacy":return ["read_guide","open_ticket","reply_email","send"];
    case "engineering":return [...read,"claim_issue","send"];
    case "claimed":return [...read,"write_file","run_tests","send"];
    case "tested":return [...read,"deploy","send"];
    case "deployed":return [...read,"send"];
    case "review":return [...diagnostics,"send"];
    case "checked":return [...diagnostics,"close_ticket","return_ticket","send"];
    case "failed":return [...diagnostics,"return_ticket","send"];
    case "closed":return ["notify_customer","send"];
    default:return ["send"];
  }
}
export function phase(db,scope){
  const id=scope.requestId;
  if(/^\d+$/.test(id)){
    const p=db.query("SELECT p.review,c.state FROM case_policy p JOIN cases c ON c.ticket=p.request_id WHERE request_id=?").get(id);
    return p?.state==="working"?(p.review?"privacy":"inbound"):"finished";
  }
  const row=db.query("SELECT phase FROM pilot WHERE request=?").get(scope.ticketId);
  if(id.startsWith("engineering-"))return ["engineering","claimed","tested","deployed"].includes(row?.phase)?row.phase:"finished";
  return id.startsWith("notice-")&&["review","checked","failed","closed"].includes(row?.phase)?row.phase:"finished";
}
export function usage(db,journal){
  const groups=new Map();
  for(const row of db.query(`SELECT s.thread_id AS thread,s.run_id AS run,p.issue FROM case_scope s
      LEFT JOIN case_policy p ON p.request_id=s.request_id
      UNION ALL SELECT t.request,t.run,j.issue FROM team_runs t JOIN pilot j USING(request)
      UNION ALL SELECT t.request,t.run,j.issue FROM previous_reviews t JOIN pilot j USING(request)
      UNION ALL SELECT request,engineer_run,issue FROM pilot
      UNION ALL SELECT request,notice_run,issue FROM pilot
      UNION ALL SELECT request,original_run,issue FROM recovery
      UNION ALL SELECT request,engineer_run,issue FROM returned
      UNION ALL SELECT request,notice_run,issue FROM returned`).all()){
    if(!groups.has(row.thread))groups.set(row.thread,{thread:row.thread,issue:null,agents:{},output:0,calls:0});
    const group=groups.get(row.thread);
    if(row.issue)group.issue=row.issue;
    if(!row.run)continue;
    const stats=journal.query(`SELECT a.name agent,count(*) calls,
      sum(json_extract(e.payload,'$.usage.input')) input,sum(json_extract(e.payload,'$.usage.output')) output,
      sum(json_extract(e.payload,'$.usage.cacheRead')) cacheRead,sum(json_extract(e.payload,'$.usage.cacheWrite')) cacheWrite
      FROM events e JOIN agents a ON a.id=e.agent_id WHERE e.type='model' AND e.run_id=? GROUP BY a.name`).get(row.run);
    if(!stats)continue;
    const target=group.agents[stats.agent]??={};
    for(const k of ["calls","input","output","cacheRead","cacheWrite"])target[k]=(target[k]||0)+(stats[k]||0);
    group.output+=stats.output;
    group.calls+=stats.calls;
  }
  for(const row of db.query("SELECT thread,count(*) attempts FROM model_calls GROUP BY thread").all()){
    const group=groups.get(row.thread);
    if(group)group.attempts=row.attempts;
  }
  return [...groups.values()].sort((a,b)=>b.thread-a.thread);
}
