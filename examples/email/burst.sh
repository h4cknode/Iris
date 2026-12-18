#!/bin/sh
# A bounded local mail fixture, on the internal mail network only.
set -eu
cd "$(dirname "$0")"
batch=$(openssl rand -hex 12)
BEN_PASS=$(sed -n 's/^BEN_PASS=//p' .env)
export BEN_PASS
docker run --rm -i --network iris-relay_inbox --read-only --cap-drop ALL --security-opt no-new-privileges \
  -e BEN_PASS --entrypoint python3 iris-relay:local - "$batch" <<'PY'
import smtplib, os, sys
from email.message import EmailMessage
from email import policy
from email.utils import formatdate
user="ben@iris.test"
with smtplib.SMTP("mail",timeout=10) as smtp:
    smtp.login(user,os.environ["BEN_PASS"])
    for n in range(12):
        msg=EmailMessage()
        msg["From"]=user
        msg["To"]="support@iris.test"
        msg["Date"]=formatdate()
        msg["Subject"]=f"Local burst control {n+1}"
        msg["Message-ID"]=f"<burst-{sys.argv[1]}-{n}@iris.test>"
        msg.set_content(f"Can you check the status of my sample import {n+1}?")
        raw=msg.as_bytes(policy=policy.SMTP)
        for _ in range(2 if n<4 else 1):
            smtp.sendmail(user,["support@iris.test"],raw)
print("Ben submitted 12 requests and four transport copies.",sys.argv[1])
PY
unset BEN_PASS
docker compose exec -T iris python3 - "$batch" <<'PY'
import sqlite3,sys,time
db=sqlite3.connect("file:/state/desk.db?mode=ro",uri=True)
mid="<burst-"+sys.argv[1]+"-%"
for _ in range(45):
    labels=dict(db.execute("SELECT state,count(*) FROM intake WHERE mid LIKE ? GROUP BY state",(mid,)))
    if sum(labels.values())==16 and not labels.get("pending"): break
    time.sleep(1)
assert labels=={"quarantine":12,"duplicate":4},labels
assert db.execute("SELECT COUNT(*) FROM cases WHERE mid LIKE ?",(mid,)).fetchone()[0]==0
print(labels,"No request reached the agent.")
PY
flags=$(docker compose exec -T mail doveadm search -u support mailbox INBOX flagged header Message-ID "burst-$batch-" | wc -l)
test "$flags" -eq 12
echo "12 messages flagged for review."
