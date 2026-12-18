#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ ! -f .env ]; then
  umask 077
  for name in SUPPORT_PASS ALICE_PASS BEN_PASS; do
    echo "$name=$(openssl rand -hex 24)"
  done >.env
  echo "AUTH_UID=$(id -u)" >>.env
  echo "AUTH_GID=$(id -g)" >>.env
fi
for name in TICKET_ADMIN TICKET_APP TICKET_TOKEN; do
  if ! grep -q "^$name=" .env; then
    echo "$name=$(openssl rand -hex 24)" >> .env
  fi
done
