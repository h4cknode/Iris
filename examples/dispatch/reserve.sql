INSERT INTO reservations(order_id,sku,quantity) SELECT id,sku,quantity FROM orders WHERE id=$1 ON CONFLICT (order_id) DO NOTHING RETURNING order_id
