"""Metadata only. IMAP remains the source of truth for mail under review."""
import re
import time
from email import policy
from email.parser import BytesHeaderParser
from email.utils import parseaddr

def init(db):
    db.executescript("""
      CREATE TABLE IF NOT EXISTS intake(
        validity TEXT, uid INTEGER, sender TEXT, mid TEXT, seen REAL, state TEXT,
        PRIMARY KEY(validity,uid));
      CREATE INDEX IF NOT EXISTS intake_sender ON intake(sender,seen);
      CREATE INDEX IF NOT EXISTS intake_mid ON intake(sender,mid);
      CREATE INDEX IF NOT EXISTS intake_state ON intake(state,seen);
    """)

def record(db,validity,uid,sender,mid,ok,now):
    if not ok:
        state="ignored"
        sender=mid=""
    elif (db.execute("SELECT 1 FROM intake WHERE sender=? AND mid=? LIMIT 1",(sender,mid)).fetchone()
          or db.execute("SELECT 1 FROM cases WHERE sender=? AND mid=?",(sender,mid)).fetchone()):
        state="duplicate"
    else:
        state="pending"
    db.execute("INSERT INTO intake VALUES(?,?,?,?,?,?)",(validity,uid,sender,mid,now,state))
    if state!="pending":
        return []
    # Count distinct messages, never copies. Use the desk clock, never the Date header.
    burst,minute=db.execute("""SELECT sum(seen>=?),count(*) FROM intake
        WHERE sender=? AND seen>=? AND state NOT IN ('duplicate','ignored')""",
        (now-10,sender,now-60)).fetchone()
    if burst<6 and minute<=10:
        return []
    return [r[0] for r in db.execute("""UPDATE intake SET state='quarantine'
        WHERE validity=? AND sender=? AND state='pending' AND seen>=? RETURNING uid""",
        (validity,sender,now-10))]

def scan(client,db,allowed):
    validity=client.response("UIDVALIDITY")[1][0].decode()
    last=db.execute("SELECT max(uid) FROM intake WHERE validity=?",(validity,)).fetchone()[0]
    if last is None:
        last=db.execute("SELECT max(CAST(substr(mailkey,instr(mailkey,':')+1) AS integer)) FROM cases WHERE mailkey LIKE ?",(validity+":%",)).fetchone()[0] or 0
    # Keep the page bounded even when the mailbox has a long backlog.
    found=client.uid("search",None,"UID",f"{last+1}:*")[1][0].split()
    uids=[int(x) for x in found[:64] if int(x)>last]
    if not uids:
        return
    status,parts=client.uid("fetch",",".join(map(str,uids)),
        "(UID BODY.PEEK[HEADER.FIELDS (FROM RETURN-PATH MESSAGE-ID AUTO-SUBMITTED LIST-ID)])")
    if status!="OK":
        raise RuntimeError("Cannot read inbox headers")
    records={}
    for part in parts:
        if isinstance(part,tuple):
            uid=int(re.search(rb"\bUID (\d+)",part[0])[1])
            records[uid]=BytesHeaderParser(policy=policy.default).parsebytes(part[1])
    hold=[]
    db.execute("BEGIN IMMEDIATE")
    try:
        for uid in uids:
            if uid not in records:
                break
            msg=records[uid]
            sender=parseaddr(str(msg.get("From","")))[1].lower()
            mid=str(msg.get("Message-ID",""))
            valid=(sender in allowed and len(msg.get_all("From",[]))==1 and
                parseaddr(str(msg.get("Return-Path","")))[1].lower()==sender and
                msg.get("Auto-Submitted","no").lower()=="no" and not msg.get("List-Id") and
                re.fullmatch(r"<[a-zA-Z0-9._+-]{1,200}@iris\.test>",mid))
            hold.extend(record(db,validity,uid,sender,mid,valid,time.time()))
        db.commit()
    except Exception:
        db.rollback()
        raise
    if hold:
        client.uid("store",",".join(map(str,hold)),"+FLAGS",r"(\Flagged)")
        print("Quarantined",len(hold),"new messages before inference",flush=True)

def eligible(db,validity,now):
    return db.execute("""SELECT uid FROM intake WHERE validity=? AND
        (state='released' OR (state='pending' AND seen<?)) ORDER BY uid LIMIT 32""",
        (validity,now-10)).fetchall()
