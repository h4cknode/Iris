SELECT t.id,t.order_id,t.status,o.status,r.created,r.sku,r.quantity,r.xmin,r.ctid,
  (SELECT count(*) FROM reservations WHERE order_id=o.id) AS copies,
  (r.created=w.original_time AND r.quantity=w.original_units AND r.sku=w.original_sku
   AND r.quantity=o.quantity AND r.sku=o.sku AND r.xmin::text || ':' || r.ctid::text=w.original_row) AS intact,
  EXISTS(SELECT FROM activity WHERE order_id=o.id AND at>=w.deployed AND message LIKE '%replay=true%') AS replay,
  EXISTS(SELECT FROM activity WHERE order_id=o.id AND at>=w.deployed
         AND message LIKE 'Ready for packing%reused original%') AS reused
FROM tickets t JOIN warehouse_releases w ON t.id=w.ticket_id JOIN orders o ON o.id=t.order_id
JOIN reservations r ON r.order_id=o.id WHERE t.id=:ticket;
