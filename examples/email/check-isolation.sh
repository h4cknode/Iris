#!/bin/sh
# Read-only check of three new requests and one follow-up, using synthetic shipment counts.
set -eu
cd "$(dirname "$0")"
docker compose exec -T iris python3 - "$@" <<'PY'
import hashlib, json, re, sqlite3, sys
if len(sys.argv)!=5:
    sys.exit("Usage: ./check-isolation.sh first:marker second:marker third:marker followup")
requests = [int(arg.split(":")[0]) for arg in sys.argv[1:]]
markers = [arg.split(":")[1].casefold() for arg in sys.argv[1:4]]
assert len(set(requests))==4 and len(set(markers))==3 and all(markers)
db = sqlite3.connect("file:/state/desk.db?mode=ro",uri=True)
db.row_factory=sqlite3.Row
journal = sqlite3.connect("file:/state/iris/iris.db?mode=ro",uri=True)
agent, = journal.execute("SELECT id FROM agents WHERE name='dispatch-support' AND isolated=1").fetchone()
sessions, senders = [], []
for request, index in zip(requests,[0,1,2,0]):
    case=db.execute("SELECT * FROM cases JOIN case_scope ON ticket=request_id WHERE ticket=?",(request,)).fetchone()
    assert case and case["state"]=="answer" and case["thread_id"]==requests[index]
    session=case["session_id"]
    sessions.append(session)
    senders.append(case["sender"])
    payload, = journal.execute("""SELECT payload FROM events WHERE id=? AND agent_id=? AND session_id=?
        AND run_id=? AND kind='in' AND type='news' AND state='done'""",
        (case["event_id"],agent,session,case["run_id"])).fetchone()
    expected={"customerId":hashlib.sha256(case["sender"].encode()).hexdigest(),
              "ticketId":str(case["thread_id"]),"requestId":str(request)}
    assert json.loads(payload)["scope"]==expected
    if request==requests[-1]:
        assert markers[0] not in json.loads(payload)["text"].casefold()
    else:
        assert markers[index] in case["question"].casefold()
    assert markers[index] in case["reply"].casefold()
    history="\n".join(p for p, in journal.execute(
        "SELECT payload FROM events WHERE agent_id=? AND session_id=?",(agent,session))).casefold()
    # An incidental substring inside a request hash is not a shipment count.
    assert all(not re.search(r"(?<!\w)"+re.escape(m)+r"(?!\w)",history)
               for i,m in enumerate(markers) if i!=index)
    print("Message",request,"ticket",case["thread_id"],session[:14],"verified")
assert senders[0]==senders[2]==senders[3] and senders[0]!=senders[1]
assert len(set(sessions))==3 and sessions[0]==sessions[3]
print("One agent, two customers, three separate histories, one follow-up recalled.")
PY
