#!/bin/sh
# Evidence from the mailboxes, the support ledger, SMTP policy and Iris.
set -eu
cd "$(dirname "$0")"
curl -fsS http://127.0.0.1:4290/ | grep -i 'Roundcube Webmail' >/dev/null
docker compose exec -T iris python3 - <<'PY'
import os, sqlite3, smtplib, imaplib
db=sqlite3.connect("file:/state/desk.db?mode=ro",uri=True)
user="support@iris.test"
with smtplib.SMTP("mail",timeout=8) as smtp:
    smtp.login(user,os.environ["SUPPORT_PASS"])
    assert smtp.mail(user)[0]==250
    # RCPT only, never submit any message here.
    assert smtp.rcpt("nobody@outside.invalid")[0] in (454,550,554)
    assert smtp.rcpt("nobody@iris.test")[0] in (550,554)
    print("SMTP rejected relay and unknown local recipient")
with imaplib.IMAP4("mail",timeout=8) as imap:
    imap.login(user,os.environ["SUPPORT_PASS"])
    assert imap.select("Sent",readonly=True)[0]=="OK"
    results=db.execute("select ticket,state,mid,response_id from cases order by ticket").fetchall()
    assert results, "No mail processed"
    for no,state,mid,ref in results:
        print("Ticket", no, state)
        if state=="manual": continue
        assert state in ("escalate","answer","clarify")
        found=imap.uid("search",None,"HEADER","Message-ID",ref,"HEADER","In-Reply-To",mid)[1][0].split()
        assert len(found)==1, "Expected one threaded response"
PY
# The desk owns the mapping. Legacy per-message agents remain in the journal.
CASE_RUNS=$(docker compose exec -T iris python3 - <<'SCOPES'
import json, sqlite3
db=sqlite3.connect("file:/state/desk.db?mode=ro",uri=True)
sessions,threads,runs={},{},{}
for request,thread,session,run,sender,owner,state in db.execute('''
    SELECT request_id,thread_id,session_id,run_id,c.sender,root.sender,c.state FROM case_scope
    JOIN cases c ON c.ticket=request_id JOIN cases root ON root.ticket=thread_id'''):
    if state=="manual" and not run: continue
    assert session and run and sender==owner
    assert sessions.setdefault(session,(sender,thread))==(sender,thread)
    assert threads.setdefault((sender,thread),session)==session
    policy=db.execute("SELECT review,issue,operation FROM case_policy WHERE request_id=?",(request,)).fetchone()
    if policy and state!="manual":
        review,issue,operation=policy
        assert (not review or issue) and (state=="escalate")==bool(issue)
        if issue:
            reply=db.execute("SELECT reply FROM cases WHERE ticket=?",(request,)).fetchone()[0]
            action={"created":"I opened","appended":"I added your follow-up to","existing":"Your request is already linked to"}[operation]
            assert f"{action} DM-{issue}" in reply
    runs[run]=[thread,session,request,state,policy]
if db.execute("SELECT 1 FROM sqlite_master WHERE name='pilot'").fetchone():
    for request,engineer,engsession,notice,session,issue in db.execute(
        "SELECT request,engineer_run,engineer_session,notice_run,support_session,issue FROM pilot"):
        if engineer: runs[engineer]=[request,engsession,request,"engineering",issue]
        if notice: runs[notice]=[request,session,request,"resolution",issue]
if db.execute("SELECT 1 FROM sqlite_master WHERE name='recovery'").fetchone():
    for request,run,session,issue in db.execute(
        "SELECT r.request,r.original_run,p.support_session,r.issue FROM recovery r JOIN pilot p USING(request)"):
        runs[run]=[request,session,request,"review",issue]
print(json.dumps(runs))
SCOPES
)
export CASE_RUNS
curl -fsS http://127.0.0.1:4291/api/all | bun -e '
  const {runs,ops} = await Bun.stdin.json();
  const scopes=JSON.parse(process.env.CASE_RUNS);
  const board=await (await fetch("http://127.0.0.1:4292/api/tickets")).json();
  if(!runs.length)throw Error("No Iris run");
  for(const run of runs){
    const scope=scopes[run.id];
    const calls=ops.filter(o=>o.run===run.id && o.kind==="tool" && o.ended && !o.error);
    if(scope?.[1]!==run.session)throw Error("Unexpected session "+run.id);
    if(scope[3]==="review"){
      if(run.agent!=="dispatch-support"||!calls.some(o=>o.text==="close_ticket")||
          calls.some(o=>o.text==="notify_customer"))throw Error("Expected only closure before recovery");
      continue;
    }
    if(scope[3]==="engineering"||scope[3]==="resolution"){
      const engineering=scope[3]==="engineering";
      if(run.agent!==(engineering?"relay-engineer":"dispatch-support")||run.outcome!=="message"||
         calls.filter(o=>o.text===(engineering?"deploy":"notify_customer")).length!==1)
        throw Error("Incomplete release for DM-"+scope[4]);
      console.log(run.agent,scope[3],"DM-"+scope[4]);
      continue;
    }
    if(run.agent!=="dispatch-support")throw Error("Unexpected agent");
    const sent=calls.filter(o=>o.text==="reply_email");
    const decision=scope?.[3] ?? sent[0]?.input.decision;
    if(decision==="manual"){
      if(sent.length)throw Error("Unexpected delivery during manual review");
      console.log(run.agent,"Message",scope[2],"held for manual review");
      continue;
    }
    if(run.outcome!=="message" || sent.length!==1 || !calls.some(o=>o.text==="read_guide")
        || !calls.some(o=>o.model==="claude-opus-5-5")
        || (decision==="answer" && !calls.some(o=>o.text==="read_source")))throw Error(run.agent);
    if(decision==="escalate"){
      const id=scope?.[0] ?? Number(run.agent.split("-").at(-1));
      const found=board.filter(t=>t.mail_case===id);
      if(found.length!==1)throw Error("Expected exactly one engineering ticket for "+run.agent);
      const ticket=found[0];
      const policy=scope?.[4];
      if(policy){
        const [review,issue,operation]=policy;
        const actual=await (await fetch("http://127.0.0.1:4292/api/tickets/"+ticket.id)).json();
        const events=actual.activity.filter(a=>a.mail_request===scope[2]);
        if(ticket.id!==issue || !sent[0].output.includes("DM-"+issue) || events.length!==1 ||
            (operation==="appended"&&events[0].event!=="follow-up") ||
            (operation==="created"&&events[0].event!=="created"))
          throw Error("Receipt mismatch for message "+scope[2]);
        if(review&&calls.some(o=>o.text.endsWith("_source")||["check_shipments","sample_export","read_trace"].includes(o.text)))throw Error("Product access during privacy review");
      }else if(ticket.author==="Iris"&&!calls.some(o=>o.text==="open_ticket"&&o.output.includes("DM-"+ticket.id)))
        throw Error("Missing ticket receipt for "+run.agent);
      console.log(ticket.author,"DM-"+ticket.id);
    }
    console.log(run.agent,sent[0].output.trim());
  }
'
