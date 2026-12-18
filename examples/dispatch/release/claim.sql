WITH candidate AS (
  SELECT t.id,r.created,r.quantity,r.sku,r.xmin::text || ':' || r.ctid::text AS original_row
  FROM tickets t JOIN orders o ON o.id=t.order_id JOIN reservations r ON r.order_id=o.id
  WHERE t.status='open' AND lower(t.owner) LIKE '%warehouse%' AND o.status='pending'
    AND o.quantity=r.quantity AND o.sku=r.sku
  ORDER BY t.opened LIMIT 1 FOR UPDATE OF t
), claimed AS (
  INSERT INTO warehouse_releases(ticket_id,agent,original_time,original_units,original_sku,original_row)
    SELECT id,'warehouse-engineer',created,quantity,sku,original_row FROM candidate RETURNING ticket_id
)
UPDATE tickets SET status='in_progress' FROM claimed WHERE id=claimed.ticket_id RETURNING id;
