UPDATE orders AS o SET status='ready' FROM reservations AS r WHERE o.id=$1 AND r.order_id=o.id AND r.sku=o.sku AND r.quantity=o.quantity RETURNING o.id
