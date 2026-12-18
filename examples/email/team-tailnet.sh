#!/bin/sh
set -eu
cd "$(dirname "$0")"
ts=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
domain=$("$ts" status --json | python3 -c 'import json,sys;print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
owner=$("$ts" status --json | python3 -c 'import json,sys,hashlib;d=json.load(sys.stdin);login=d["User"][str(d["Self"]["UserID"])]["LoginName"];assert login;print(hashlib.sha256(login.encode()).hexdigest())')
docker run -d --name iris-team-review --network iris-team_edge --restart unless-stopped \
  --read-only --user bun --cap-drop ALL --security-opt no-new-privileges --pids-limit 48 --memory 128m \
  -v "$PWD/tailnet.js:/tailnet.js:ro" -p 127.0.0.1:14391:14391 -e OWNER_DIGEST="$owner" -e REVIEW_HOST="$domain" \
  oven/bun:1.4.2@sha256:9114c058aeae42162ee16dd5084b95fe9473970bb6bcb5b232ab1630f0546895 bun /tailnet.js
