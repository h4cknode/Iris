#!/bin/sh
# Read-only audit. Supply two request numbers and the expected delivery count for the first.
set -eu
cd "$(dirname "$0")"
test "$#" -eq 3 || { echo "Usage: ./check-repeat.sh FIRST SECOND FIRST_DELIVERIES" >&2; exit 2; }
python3 - "$@" <<'PY'
import json, subprocess, sys
from email import policy
from email.parser import Parser

first,second,copies=map(int,sys.argv[1:])
assert first<second and copies>=1

def service(*args,code=None):
    return subprocess.check_output(["docker","compose","exec","-T",*args],text=True,input=code)

rows=json.loads(service("iris","python3","-",str(first),str(second),code="""
import sqlite3, json, sys
desk=sqlite3.connect("file:/state/desk.db?mode=ro",uri=True)
desk.row_factory=sqlite3.Row
journal=sqlite3.connect("file:/state/iris/iris.db?mode=ro",uri=True)
rows=[]
for request in map(int,sys.argv[1:]):
    row=desk.execute('''SELECT c.*,s.thread_id,s.session_id,s.run_id,s.event_id,p.review,p.issue
        FROM cases c JOIN case_scope s ON c.ticket=s.request_id JOIN case_policy p ON c.ticket=p.request_id
        WHERE c.ticket=?''',(request,)).fetchone()
    assert row and row["state"]=="answer" and not row["review"] and not row["issue"]
    assert desk.execute("SELECT count(*) FROM cases WHERE sender=? AND mid=?",(row["sender"],row["mid"])).fetchone()[0]==1
    event=journal.execute('''SELECT e.payload FROM events e JOIN agents a ON e.agent_id=a.id
        WHERE e.id=? AND e.session_id=? AND e.run_id=? AND e.state='done' AND a.name='dispatch-support' AND a.isolated=1''',
        (row["event_id"],row["session_id"],row["run_id"])).fetchone()
    assert event and json.loads(event[0])["scope"]["requestId"]==str(request)
    rows.append(dict(row))
print(json.dumps(rows))
"""))
a,b=rows
assert all(a[k]==b[k] for k in ("sender","subject","question","thread_id","session_id"))
assert all(a[k]!=b[k] for k in ("mid","response_id","run_id","event_id"))
for row,count in zip(rows,(copies,1)):
    recipient=row["sender"].split("@")[0]
    assert recipient in ("alice","ben")
    def matches(user,header):
        return service("mail","doveadm","search","-u",user,"mailbox","INBOX","header",header,row["mid"]).splitlines()
    assert len(matches("support","Message-ID"))==count
    assert len(matches(recipient,"In-Reply-To"))==1
    assert not matches("alice" if recipient=="ben" else "ben","In-Reply-To")
    raw=service("mail","doveadm","fetch","-u",recipient,"text","mailbox","INBOX","header","In-Reply-To",row["mid"])
    msg=Parser(policy=policy.default).parsestr(raw.split("text:\n",1)[1])
    assert msg["Message-ID"]==row["response_id"] and msg["To"]==row["sender"]
    assert row["reply"].strip() in msg.get_content()
    print("Request",row["ticket"],"thread",row["thread_id"],"inbound copies",count,"delivered replies",1)
PY
