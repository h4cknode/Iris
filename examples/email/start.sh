#!/bin/sh
set -eu
cd "$(dirname "$0")"
./init.sh
docker compose build mail provider iris
EXTENSION_DIR="${IRIS_HOME:-$HOME/.iris}/models/claude-code" \
  bun ../../models/claude-code/claude-code.ts claude_usage >/dev/null
docker compose up -d --no-build --wait tickets-db
docker compose exec -T tickets-db psql -X -v ON_ERROR_STOP=1 -U postgres -d engineering < tickets/receipts.sql
docker compose up --no-start --no-build --no-deps iris
docker compose up -d --no-build --wait erp preview relay export-router mail webmail tickets gateway
docker compose up -d --no-build --no-deps --force-recreate provider
docker compose up -d --no-build --no-deps iris
echo "Roundcube http://127.0.0.1:4290/ · Observer http://127.0.0.1:4291/ · Tickets http://127.0.0.1:4292/"
echo "Sign in with alice@iris.test or support@iris.test and the corresponding password from .env."
