CREATE TABLE orders (
  id integer GENERATED ALWAYS AS IDENTITY (START WITH 78420) PRIMARY KEY,
  created timestamptz NOT NULL DEFAULT clock_timestamp(),
  sku text NOT NULL, quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready'))
);
CREATE TABLE reservations (
  order_id integer PRIMARY KEY REFERENCES orders,
  created timestamptz NOT NULL DEFAULT clock_timestamp(),
  sku text NOT NULL, quantity integer NOT NULL
);
CREATE TABLE activity (
  seq integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  order_id integer NOT NULL REFERENCES orders, service text NOT NULL, message text NOT NULL
);
CREATE TABLE tickets (
  id integer GENERATED ALWAYS AS IDENTITY (START WITH 1001) PRIMARY KEY,
  opened timestamptz NOT NULL DEFAULT clock_timestamp(),
  order_id integer UNIQUE NOT NULL REFERENCES orders,
  priority text NOT NULL CHECK (priority IN ('P1','P2','P3','P4')),
  owner text NOT NULL, category text NOT NULL, diagnosis text NOT NULL, recommendation text NOT NULL,
  status text NOT NULL DEFAULT 'open'
);
CREATE VIEW discrepancies AS
  SELECT o.id,o.created,o.sku,o.quantity,o.status,r.created AS reserved_at,r.quantity AS reserved
  FROM orders o JOIN reservations r ON r.order_id=o.id WHERE o.status='pending';
GRANT SELECT,INSERT ON orders TO sales;
GRANT INSERT ON activity TO sales,warehouse;
GRANT SELECT,UPDATE(status) ON orders TO warehouse;
GRANT SELECT,INSERT ON reservations TO warehouse;
GRANT SELECT ON orders,reservations,activity,discrepancies,tickets TO triage;
GRANT INSERT (order_id,priority,owner,category,diagnosis,recommendation) ON tickets TO triage;
