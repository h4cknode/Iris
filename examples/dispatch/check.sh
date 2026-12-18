#!/bin/sh
set -eu
cd "$(dirname "$0")"
if docker compose exec -T db psql -U postgres store -XqAtc \
    "SELECT count(*) FROM tickets WHERE status='closed'" | grep -qx 1; then
  exec bun release/verify.js
fi
docker compose exec -T db psql -U postgres -d store -v ON_ERROR_STOP=1 <<'SQL'
BEGIN READ ONLY;
SELECT o.id,o.status,o.quantity,r.quantity AS reserved,t.id AS ticket,t.status AS incident
FROM orders o LEFT JOIN reservations r ON r.order_id=o.id
LEFT JOIN tickets t ON t.order_id=o.id ORDER BY o.id;
SELECT at,message FROM activity WHERE order_id IN (SELECT id FROM discrepancies) ORDER BY seq;
DO $$
BEGIN
  IF (SELECT count(*) FROM discrepancies d JOIN tickets t ON d.id=t.order_id
      WHERE d.quantity=d.reserved AND t.status='open') <> 1
    OR (SELECT count(*) FROM tickets) <> 1
    OR NOT EXISTS(SELECT FROM activity a JOIN discrepancies d ON a.order_id=d.id
                  WHERE a.message LIKE '%redelivered=true%')
    OR NOT EXISTS(SELECT FROM activity a JOIN discrepancies d ON a.order_id=d.id
                  WHERE a.message LIKE '%23505%')
    THEN RAISE EXCEPTION 'Expected one blocked order, a redelivery, a conflict and an open ticket';
  END IF;
END $$;
COMMIT;
SQL
docker compose exec -T broker rabbitmqctl -q list_queues name messages_ready messages_unacknowledged consumers |
  awk '{print} $1=="warehouse.failed" && $2==1 && $3==0 {dead=1}
       $1=="warehouse.reserve" && $2==0 && $3==0 && $4==1 {live=1} END{exit !(dead && live)}'
curl -fsS http://127.0.0.1:4188/api/all | bun -e '
  const {ops,runs} = await Bun.stdin.json();
  if (!runs.some(r=>r.outcome==="message") || !ops.some(o=>o.model==="claude-opus-5-5")) {
    throw Error("Missing completed Opus 5.5 run");
  }
  for (const name of ["order_audit","delivery_log","queue_depth","open_incident","send"]) {
    if(!ops.some(o=>o.kind==="tool" && o.text===name && o.ended && !o.error)) throw Error(name);
  }
  console.log("Verified Claude Opus 5.5, live evidence, ticket and local message.");
'
