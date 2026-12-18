CREATE TABLE IF NOT EXISTS warehouse_releases (
  ticket_id integer PRIMARY KEY REFERENCES tickets,
  agent text NOT NULL,
  original_time timestamptz NOT NULL,
  original_units integer NOT NULL,
  original_sku text NOT NULL,
  original_row text NOT NULL,
  version text,
  tested timestamptz, deployed timestamptz, replayed timestamptz,
  verified timestamptz, closed timestamptz
);
GRANT SELECT ON warehouse_releases TO triage;
