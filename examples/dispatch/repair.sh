#!/bin/sh
# Single-ticket handoff, scoped to the local Dispatch Compose project.
set -eu
cd "$(dirname "$0")"
if ! docker compose exec -T db psql -U postgres -d store -XqAtc \
    "SELECT count(*) FROM tickets WHERE status='open' AND lower(owner) LIKE '%warehouse%'" | grep -qx 1; then
  echo 'Expected exactly one open warehouse ticket. No new model session started.' >&2
  exit 1
fi
lab() {
  docker compose -p iris-warehouse-check -f compose.yaml -f release/lab.yaml "$@"
}
if [ -n "$(lab ps -aq)" ]; then
  echo "An existing regression lab is still running. Inspect it before starting another." >&2
  exit 1
fi
docker build -f Dockerfile -t iris-dispatch-worker:base ../..
trap 'docker compose rm -sf provider >/dev/null; lab down' EXIT
lab up --no-build -d orders warehouse
for i in $(seq 1 40); do
  if lab exec -T db psql -U postgres -d store -XqAtc \
      "SELECT count(*) FROM activity WHERE message LIKE '%23505%'" | grep -qx 1; then break; fi
  sleep 1
done
EXTENSION_DIR="${IRIS_HOME:-$HOME/.iris}/models/claude-code" \
  bun ../../models/claude-code/claude-code.ts claude_usage >/dev/null
docker compose up -d --no-deps --no-build --force-recreate provider
bun release/controller.js
./check.sh
