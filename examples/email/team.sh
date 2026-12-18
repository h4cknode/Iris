#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
if [ ! -f .env.team ]; then
  openssl rand -hex 8 > .env.team-key
  {
    for var in ALICE_PASS SUPPORT_PASS BEN_PASS TICKET_ADMIN TICKET_APP TICKET_TOKEN; do
      echo "$var=$(openssl rand -hex 24)"
    done
    echo "AUTH_UID=$(id -u)"
    echo "AUTH_GID=$(id -g)"
    echo "APPROVAL_DIGEST=$(tr -d '\n' <.env.team-key | openssl dgst -sha256 | awk '{print $NF}')"
  } >.env.team
fi
export COMPOSE_FILE=compose.yaml:compose.team.yaml COMPOSE_PROJECT_NAME=iris-team COMPOSE_ENV_FILES=.env.team
case "${1:-start}" in
  compose) shift; exec docker compose "$@";;
  demo) exec ./demo.sh release;;
  retry-analysis) exec docker compose exec -T iris bun retry-analysis.js;;
  start) ;;
  *) echo "Use ./team.sh [start|demo|compose ...]" >&2; exit 2;;
esac
test -s .env.team-key
docker compose build mail provider iris
EXTENSION_DIR="${IRIS_HOME:-$HOME/.iris}/models/claude-code" bun ../../models/claude-code/claude-code.ts claude_usage >/dev/null
docker compose up -d --no-build --wait tickets-db
docker compose exec -T tickets-db psql -X -v ON_ERROR_STOP=1 -U postgres -d engineering < tickets/team.sql
docker compose up --no-start --no-build --no-deps iris
docker compose up -d --no-build --wait erp preview staging relay export-router mail webmail tickets gateway
docker compose up -d --no-build --no-deps --force-recreate provider
docker compose up -d --no-build --no-deps iris
echo "Review http://127.0.0.1:4391/staging · Tickets http://127.0.0.1:4392/ · Run ./team.sh demo once on a fresh lab."

