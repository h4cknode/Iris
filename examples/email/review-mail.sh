#!/bin/sh
# Operator only. Release one previously reviewed message by exact mailbox key.
set -eu
cd "$(dirname "$0")"
docker compose exec -T iris python3 - "$@" <<'PY'
import sqlite3,sys
db=sqlite3.connect("/state/desk.db",isolation_level=None)
if len(sys.argv)==1:
    for validity,uid,sender,mid in db.execute("SELECT validity,uid,sender,mid FROM intake WHERE state='quarantine' ORDER BY seen DESC LIMIT 100"):
        print(f"{validity}:{uid}",sender,mid)
elif len(sys.argv)==3 and sys.argv[1]=="release":
    validity,uid=sys.argv[2].split(":")
    if not validity.isdecimal() or not uid.isdecimal(): raise SystemExit("Invalid mailbox key")
    row=db.execute("""UPDATE intake SET state='released' WHERE validity=? AND uid=? AND state='quarantine'
        RETURNING sender,mid""",(validity,int(uid))).fetchone()
    if not row: raise SystemExit("Not quarantined")
    print("Returned to normal intake for privacy and budget checks.",*row)
else: raise SystemExit("Usage: ./review-mail.sh [release UIDVALIDITY:UID]")
PY
