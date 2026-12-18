"""Local mail adapter. The model never chooses an address or receives credentials."""
import intake
import email.policy
import hashlib
import imaplib
import json
import os
import re
import smtplib
import sqlite3
import sys
import time
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import formatdate, parseaddr

address = "support@iris.test"
password = os.environ["SUPPORT_PASS"]
allowed = {"alice@iris.test", "ben@iris.test"}
db = sqlite3.connect("/state/desk.db", isolation_level=None)
db.row_factory = sqlite3.Row
db.execute("""CREATE TABLE IF NOT EXISTS cases (
  ticket INTEGER PRIMARY KEY, mailkey TEXT UNIQUE, mid TEXT, sender TEXT, subject TEXT,
  question TEXT, state TEXT, reply TEXT, response_id TEXT UNIQUE, reason TEXT, parent TEXT)""")

# Only the authenticated sender and transport Message-ID identify a redelivery.
db.execute("CREATE UNIQUE INDEX IF NOT EXISTS sender_message ON cases(sender,mid)")
db.execute("""CREATE TABLE IF NOT EXISTS case_scope (
    request_id INTEGER PRIMARY KEY REFERENCES cases(ticket), thread_id INTEGER NOT NULL REFERENCES cases(ticket),
    session_id TEXT, event_id TEXT UNIQUE, run_id TEXT UNIQUE)""")

intake.init(db)

def claim(client):
    retry = db.execute("UPDATE cases SET state='working' WHERE state='retry' AND response_id IS NULL RETURNING ticket,subject,question,mailkey").fetchone()
    if retry:
        client.uid("store", retry["mailkey"].split(":")[1], "-FLAGS", r"(\Flagged)")
        db.execute("INSERT OR IGNORE INTO case_scope(request_id,thread_id) VALUES(?,?)",(retry["ticket"],retry["ticket"]))
        return dict(ticket=retry["ticket"],subject=retry["subject"],question=retry["question"],prior=None)
    # BODY.PEEK preserves the human's unread state. Reading an email cannot suppress assistance.
    validity = client.response("UIDVALIDITY")[1][0].decode()
    for (number,) in intake.eligible(db,validity,time.time()):
        uid=str(number).encode()
        if db.execute("SELECT 1 FROM cases WHERE mailkey=?",(validity+":"+str(number),)).fetchone():
            db.execute("UPDATE intake SET state='admitted' WHERE validity=? AND uid=?",(validity,number))
            continue
        status,parts=client.uid("fetch",uid,"(BODY.PEEK[])")
        if status!="OK": raise RuntimeError("IMAP fetch failed")
        if not parts or not isinstance(parts[0],tuple):
            db.execute("UPDATE intake SET state='missing' WHERE validity=? AND uid=?",(validity,number))
            continue
        raw=parts[0][1]
        msg = BytesParser(policy=email.policy.default).parsebytes(raw)
        sender = parseaddr(str(msg.get("From", "")))[1].lower()
        mid = str(msg.get("Message-ID", ""))
        if (sender not in allowed or parseaddr(str(msg.get("Return-Path","")))[1].lower() != sender
            or msg.get("Auto-Submitted","no").lower() != "no" or msg.get("List-Id")
            or not re.fullmatch(r"<[a-zA-Z0-9._+-]+@iris\.test>", mid)
            or db.execute("SELECT 1 FROM cases WHERE mid=? AND sender=?", (mid,sender)).fetchone()):
            db.execute("UPDATE intake SET state='ignored' WHERE validity=? AND uid=?",(validity,number))
            continue
        part = msg.get_body(preferencelist=("plain",))
        text = part.get_content().strip() if part else ""
        subject = " ".join(str(msg.get("Subject", "")).split())[:150] or "Support"
        parent = str(msg.get("In-Reply-To",""))
        previous = db.execute("""SELECT c.ticket,c.question,c.reply,s.thread_id,s.session_id
           FROM cases c LEFT JOIN case_scope s ON s.request_id=c.ticket
           WHERE c.response_id=? AND c.sender=? AND c.state IN ('answer','clarify','escalate')""",
           (parent,sender)).fetchone()
        if parent and not previous and db.execute("SELECT 1 FROM sqlite_master WHERE name='pilot'").fetchone():
            previous=db.execute("""SELECT c.ticket,c.question,c.reply,s.thread_id,s.session_id FROM pilot j
                JOIN cases c ON c.ticket=j.request JOIN case_scope s ON c.ticket=s.request_id
                WHERE j.response=? AND c.sender=? AND j.phase='complete'""",(parent,sender)).fetchone()
        hold = not text or len(text)>3500 or any(msg.iter_attachments()) or re.search(
            r"(?i)(password|secret|api.key|token)\s*[:=]|-----BEGIN .*PRIVATE KEY", subject+" "+text)
        state = "manual" if hold else "working"
        inserted = db.execute("""INSERT INTO cases(mailkey,mid,sender,subject,question,state,parent)
          VALUES(?,?,?,?,?,?,?) ON CONFLICT(sender,mid) DO NOTHING RETURNING ticket""",
          (validity+":"+uid.decode(),mid,sender,subject if not hold else "",
           text if not hold else "",state,parent if previous else "")).fetchone()
        if not inserted:
            continue
        ticket = inserted["ticket"]
        db.execute("UPDATE intake SET state=? WHERE validity=? AND uid=?",("manual" if hold else "admitted",validity,number))
        if hold:
            client.uid("store",uid,"+FLAGS",r"(\Flagged)")
            continue
        # Only a verified same-sender reply may reuse a ticket. Never route by subject or DM number.
        thread = (previous["thread_id"] or previous["ticket"]) if previous else ticket
        db.execute("INSERT INTO case_scope(request_id,thread_id) VALUES(?,?)",(ticket,thread))
        # Old agents used separate histories. Carry one same-sender exchange only on the first migration.
        prior = dict(question=previous["question"],reply=previous["reply"]) if previous and not previous["session_id"] else None
        return dict(ticket=ticket,subject=subject,question=text,prior=prior,unverifiedParent=bool(parent and not previous))
    return None

def resolution_text(issue,baseline):
    if baseline and baseline["max_rows"]:
        cause=f"Your export stopped because Relay could export only {baseline['max_rows']:,} shipments at a time."
    elif baseline:
        cause="Your selection exceeded the previous size limit for a single export."
    else:
        cause="We could not confirm the original cause of the export failure."
    return (f"Hello,\n\n{cause} We resolved DM-{issue} in the Relay Dispatch lab and verified that one CSV now contains all 2,000 test shipments in the requested order.\n\n"
            "In Shipments, select your full pickup and choose Export CSV. You can use that file without merging separate exports. Please check the record count before submitting it to your carrier.\n\nIris | Relay Dispatch support · local lab")

def resolve(client,ticket):
    scope=json.loads(os.environ["IRIS_TOOL_SCOPE"])
    row=db.execute("""SELECT j.*,c.sender,c.subject,c.response_id FROM pilot j JOIN cases c ON c.ticket=j.request
        JOIN case_policy p ON p.request_id=c.ticket WHERE j.request=? AND j.phase='closed'
        AND c.state='escalate' AND j.issue=p.issue AND p.review IS NULL""",(ticket,)).fetchone()
    if (not row or row["sender"] not in allowed or row["support_session"]!=scope["sessionId"]
        or row["notice_run"]!=scope["runId"] or not re.fullmatch(f"notice-{ticket}-[123]",scope["requestId"])
        or scope["ticketId"]!=str(ticket) or scope["customerId"]!=hashlib.sha256(row["sender"].encode()).hexdigest()):
        raise ValueError("Resolution not authorized")
    reply=EmailMessage()
    reply["From"],reply["To"],reply["Date"]=address,row["sender"],formatdate(localtime=False)
    reply["Subject"]="Re: "+row["subject"]
    reply["Message-ID"]="<resolved-"+hashlib.sha256(row["response_id"].encode()).hexdigest()+"@iris.test>"
    reply["In-Reply-To"]=row["response_id"]
    reply["References"]=row["mid"]+" "+row["response_id"]
    reply["Auto-Submitted"]="auto-replied"
    baseline=db.execute("""SELECT b.max_rows FROM export_baseline b JOIN case_scope s
        ON s.request_id=b.request AND s.run_id=b.run WHERE b.request=?""",(ticket,)).fetchone()
    text=resolution_text(row["issue"],baseline)
    reply.set_content(text)
    raw=reply.as_bytes(policy=email.policy.SMTP)
    if not db.execute("UPDATE pilot SET phase='sending',response=?,notice=? WHERE request=? AND phase='closed'",
                      (reply["Message-ID"],text,ticket)).rowcount:
        raise ValueError("Already claimed")
    with smtplib.SMTP("mail",25,timeout=10) as smtp:
        smtp.login(address,password)
        smtp.sendmail(address,[row["sender"]],raw)
    if client.append("Sent",r"(\Seen)",imaplib.Time2Internaldate(time.time()),raw)[0]!="OK":
        raise ValueError("Sent copy uncertain")
    db.execute("UPDATE pilot SET phase='complete' WHERE request=?",(ticket,))
    return f"DM-{row['issue']} resolution accepted by SMTP. IMAP Sent copy saved. {text}"

def deliver(client, data):
    ticket = data["ticket"]
    row = db.execute("SELECT * FROM cases WHERE ticket=? AND state='working'", (ticket,)).fetchone()
    scope = json.loads(os.environ["IRIS_TOOL_SCOPE"])
    binding = db.execute("SELECT * FROM case_scope WHERE request_id=?", (ticket,)).fetchone()
    if (not row or not binding or row["sender"] not in allowed
        or scope["requestId"] != str(ticket) or scope["ticketId"] != str(binding["thread_id"])
        or scope["customerId"] != hashlib.sha256(row["sender"].encode()).hexdigest()
        or binding["session_id"] != scope["sessionId"] or binding["run_id"] != scope["runId"]):
        raise ValueError("No eligible ticket")
    policy = db.execute("SELECT review,issue FROM case_policy WHERE request_id=?", (ticket,)).fetchone()
    if (not policy or (policy["review"] and not policy["issue"])
        or bool(policy["issue"]) != (data["decision"] == "escalate")
        or (policy["issue"] and f"DM-{policy['issue']}" not in data["body"])):
        raise ValueError("Review receipt required")
    reply = EmailMessage()
    reply["From"] = address
    reply["To"] = row["sender"]
    reply["Date"] = formatdate(localtime=False)
    reply["Subject"] = re.sub(r"^(Re:\s*)*", "Re: ", row["subject"], flags=re.I, count=1)
    digest = hashlib.sha256((row["sender"]+row["mid"]).encode()).hexdigest()
    reply["Message-ID"] = f"<iris-{digest}@iris.test>"
    reply["In-Reply-To"] = row["mid"]
    reply["References"] = " ".join(filter(None,[row["parent"],row["mid"]]))
    reply["Auto-Submitted"] = "auto-replied"
    reply.set_content(data["body"].strip()+"\n\nIris | Relay Dispatch support · local lab")
    raw = reply.as_bytes(policy=email.policy.SMTP)
    # No blind retries across a crash or an ambiguous SMTP receipt.
    changed = db.execute("""UPDATE cases SET state='sending',reply=?,response_id=?,reason=?
        WHERE ticket=? AND state='working'""",(data["body"],reply["Message-ID"],data["reason"],ticket))
    if changed.rowcount != 1:
        raise ValueError("Already claimed")
    with smtplib.SMTP("mail",25,timeout=10) as smtp:
        smtp.login(address,password)
        smtp.sendmail(address,[row["sender"]],raw)
    db.execute("UPDATE cases SET state=? WHERE ticket=?",(data["decision"],ticket))
    client.create("Sent")
    client.subscribe("Sent")
    if client.append("Sent",r"(\Seen)",imaplib.Time2Internaldate(time.time()),raw)[0] != "OK":
        raise ValueError("SMTP accepted, Sent copy failed")
    flags = r"(\Answered \Flagged)" if data["decision"]=="escalate" else r"(\Answered)"
    client.uid("store",row["mailkey"].split(":")[1],"+FLAGS",flags)
    return f"SMTP accepted for {row['sender']}. IMAP Sent copy saved. Case {ticket} · {data['decision']}."

if __name__ == "__main__":
    if sys.argv[1]=="init":
        sys.exit(0)
    with imaplib.IMAP4("mail",timeout=10) as client:
        client.login(address,password)
        if client.select("INBOX")[0] != "OK":
            raise RuntimeError("Inbox unavailable")
        if sys.argv[1]=="scan":
            intake.scan(client,db,allowed)
        elif sys.argv[1]=="poll":
            print(json.dumps(claim(client)))
        elif sys.argv[1]=="resolution":
            print(resolve(client,json.load(sys.stdin)["ticket"]))
        elif sys.argv[1]=="reply":
            print(deliver(client,json.load(sys.stdin)))
        elif sys.argv[1]=="hold":
            key = db.execute("SELECT mailkey FROM cases WHERE ticket=? AND state='working'",(sys.argv[2],)).fetchone()
            if key:
                db.execute("UPDATE cases SET state='manual' WHERE ticket=?",(sys.argv[2],))
                client.uid("store",key[0].split(":")[1],"+FLAGS",r"(\Flagged)")
