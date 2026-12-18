#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ ! -e .env ]; then
  umask 077
  for key in DB_ADMIN BROKER_PASS API_PASS WORKER_PASS IRIS_PASS; do
    printf '%s=%s\n' "$key" "$(openssl rand -hex 24)"
  done > .env
  printf 'AUTH_UID=%s\nAUTH_GID=%s\n' "$(id -u)" "$(id -g)" >> .env
fi
