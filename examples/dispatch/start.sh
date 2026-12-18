#!/bin/sh
# Fresh disposable lab. Leave the business services, agent and viewer up for inspection.
set -eu
cd "$(dirname "$0")"
./init.sh
if [ -n "$(docker compose ps --all --quiet)" ]; then
  echo "A lab already exists. Inspect it at http://127.0.0.1:4187/ or see README.md." >&2
  exit 1
fi
docker compose build setup iris provider board gateway
docker compose -f compose.yaml -f release/incident.yaml up --no-build -d orders warehouse
# The host connector can refresh the session. Only the provider sees the read-only sign-in directory.
EXTENSION_DIR="${IRIS_HOME:-$HOME/.iris}/models/claude-code" \
  bun ../../models/claude-code/claude-code.ts claude_usage >/dev/null
trap 'docker compose rm -sf provider >/dev/null' EXIT
docker compose up --no-build --no-deps -d provider iris board gateway
echo 'Dispatch http://127.0.0.1:4187/ · Iris Observer http://127.0.0.1:4188/'
for i in $(seq 1 140); do
  if curl -fs --max-time 2 http://127.0.0.1:4188/api/all | bun -e '
    const snapshot = JSON.parse((await Bun.stdin.text()) || "{}");
    process.exit(snapshot.runs?.some(r => r.end) ? 0 : 1);
  '; then
    ./check.sh
    if [ "${1:-}" != "--triage-only" ]; then
      docker compose rm -sf provider
      trap - EXIT
      ./repair.sh
    fi
    exit 0
  fi
  sleep 2
done
echo "No finished run. Inspect docker compose logs iris provider." >&2
exit 1
