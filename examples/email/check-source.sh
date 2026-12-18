#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker compose exec -T iris python3 -B - <<'PY'
import os
from source import paths,read
assert os.statvfs("/source").f_flag & os.ST_RDONLY
assert set(paths())=={"export.js","shipments.js","erp/server.js"}
if os.path.exists("/releases/current"):
    import hashlib
    from pathlib import Path
    live=Path("/releases") / Path("/releases/current").read_text()
    for name in ("export.js","shipments.js"):
        assert hashlib.sha256((live/name).read_bytes()).hexdigest()[:12] in read(name,1)
else:
    assert "MAX_ROWS = 500" in read("export.js",1)
for name in ("/etc/passwd","../guide.md",".git/config"):
    try:
        read(name,1)
    except ValueError:
        continue
    raise AssertionError(name)
print("Only the active Relay and ERP source is visible, read-only.")
PY
