#!/bin/sh
# Replay the duplicate delivery or submit a fresh product request.
set -eu
cd "$(dirname "$0")"
scenario=${1:-duplicate}
project=${COMPOSE_PROJECT_NAME:-iris-relay}
case "$project" in
  iris-team) env_file=.env.team; test "$scenario" = release ;;
  iris-relay) env_file=.env ;;
  *) echo "Unknown lab" >&2; exit 1 ;;
esac
case "$scenario" in
  duplicate) copies=2 ;;
  upgrade|release) copies=1 ;;
  *) echo "Usage: ./demo.sh [duplicate|upgrade|release]" >&2; exit 2 ;;
esac
docker compose exec -T iris bun -e '
  import {active} from "./release.js";
  if(active()!=="base") throw Error("This lab is already upgraded. Run ./check-release.sh to inspect it.");
'
bun test export.test.js
./check-source.sh
docker compose exec -T iris bun -e '
  const response=await fetch("http://provider:3001/health");
  if(!response.ok) throw Error("Model window closed. Run ./start.sh first.");
'
# Only this temporary mail client needs Alice's password.
ALICE_PASS=$(sed -n 's/^ALICE_PASS=//p' "$env_file")
export ALICE_PASS
message_id="<$(openssl rand -hex 16)@iris.test>"
if [ "$scenario" = release ]; then
  PILOT=$(docker compose exec -T iris bun workflow.js "$message_id")
  export PILOT
fi
docker run --rm -i -e PILOT --network "${project}_inbox" --read-only --cap-drop ALL \
  --security-opt no-new-privileges -e ALICE_PASS --entrypoint python3 "$project:local" - "$message_id" "$scenario" "$copies" <<'PY'
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import formatdate
import json, imaplib, os, smtplib, sys, time

user="alice@iris.test"
msg=EmailMessage()
msg["From"]=user
msg["To"]="support@iris.test"
upgrade=sys.argv[2]!="duplicate"
msg["Subject"]="One file for our nightly carrier upload" if upgrade else "CSV export blocked"
msg["Date"]=formatdate(localtime=False)
msg["Message-ID"]=sys.argv[1]
if sys.argv[2]=="release":
    pilot=json.loads(os.environ["PILOT"])
    msg.replace_header("Subject",pilot["subject"])
    msg.set_content(pilot["question"])
elif upgrade:
    msg.set_content("Our carrier accepts a single CSV per pickup. On busy days we have 2,000 shipments and Relay says ‘Export limit exceeded’. Merging files by hand every evening has already led to missed shipments. Can you raise the limit for our account so we can download everything in one go? What is stopping us today?")
else:
    msg.set_content("I need to export 623 shipments before pickup. Relay says “Export limit exceeded”. How do I get every row exactly once?")
raw=msg.as_bytes(policy=policy.SMTP)
with imaplib.IMAP4("mail",timeout=10) as box:
    box.login(user,os.environ["ALICE_PASS"])
    box.create("Sent")
    box.subscribe("Sent")
    with smtplib.SMTP("mail",timeout=10) as smtp:
        smtp.login(user,os.environ["ALICE_PASS"])
        for _ in range(int(sys.argv[3])):
            smtp.sendmail(user,["support@iris.test"],raw)
    box.append("Sent",r"(\Seen)",imaplib.Time2Internaldate(time.time()),raw)
    print(msg["Message-ID"],sys.argv[3],"deliveries submitted. Waiting for one reply.",flush=True)
    for _ in range(90):
        box.select("INBOX",readonly=True)
        found=box.uid("search",None,"HEADER","In-Reply-To",msg["Message-ID"])[1][0].split()
        if found:
            assert len(found)==1
            received=box.uid("fetch",found[0],"(BODY.PEEK[])")[1][0][1]
            reply=BytesParser(policy=policy.default).parsebytes(received)
            assert reply["To"]==user and reply["From"]=="support@iris.test"
            print(reply.get_content())
            if not upgrade: assert all(n in reply.get_content() for n in ("500","501","623")), "Review the proposed ranges"
            break
        time.sleep(2)
    else:
        raise SystemExit("No confirmed response. Inspect the desk before sending more mail.")
PY
unset ALICE_PASS
docker compose exec -T iris python3 - "$message_id" "$scenario" <<'PY'
import sqlite3,sys,time
d=sqlite3.connect("file:/state/desk.db?mode=ro",uri=True)
j=sqlite3.connect("file:/state/iris/iris.db?mode=ro",uri=True)
for _ in range(60):
    rows=d.execute("""SELECT state,event_id FROM cases JOIN case_scope ON ticket=request_id
        WHERE sender='alice@iris.test' AND mid=?""",(sys.argv[1],)).fetchall()
    assert len(rows)==1, "Expected exactly one request"
    if j.execute("SELECT 1 FROM events WHERE id=? AND state='done'",(rows[0][1],)).fetchone():
        print("Desk decision:",rows[0][0])
        if sys.argv[2]=="duplicate": assert rows[0][0]=="answer"
        break
    time.sleep(1)
else:
    raise SystemExit("The desk is still working. Run ./check.sh once it finishes.")
PY
count_mail() {
  docker compose exec -T mail doveadm search -u "$1" mailbox INBOX header "$2" "$message_id" | wc -l
}
test "$(count_mail support Message-ID)" -eq "$copies"
test "$(count_mail alice In-Reply-To)" -eq 1
echo "Verified inbound copies ($copies), one request and one reply."
if [ "$scenario" = release ]; then
  if [ "$project" = iris-team ]; then
    echo "Track the handoffs at http://127.0.0.1:4391/staging"
    exit 0
  fi
  ./check-release.sh "$message_id"
fi
./check.sh
if [ "$scenario" = upgrade ]; then
  ./check-upgrade.sh "$message_id"
fi
