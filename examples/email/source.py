"""Live read-only source tools. User input is matched against enumerated paths, never opened."""
import hashlib
import json
import os
import re
import stat
import sys

ROOT = "/source"
SKIP = {"bin", "obj", "node_modules", "packages", "logs", "licenses", "testresults", "secrets"}
PRIVATE = re.compile(
    r"(?i)(?:^\.|^id_(?:rsa|ed25519)|^(?:credentials|secrets)(?:\.|$)|"
    r"\.(?:key|pfx|p12|snk|cer|pem|lic|enc|keystore|log|db|sqlite|lscache|backup|pkg|zip|dll|exe|user)$)"
)
SENSITIVE = re.compile(
    r"""(?ix)-----BEGIN[^\n]*PRIVATE.KEY|(?:password|passwd|api[_-]?key|secret|access[_-]?token|"""
    r"""connectionstring|authorization|signingkey)["'\s]*[:=]\s*["']?[^\s;]+|"""
    r"""(?:ghp_|sk-|AKIA)[a-z\d_-]{14,}|bearer\s+[\w.-]{8,}|://[^/\s:]+:[^/\s@]+@|[a-z\d+/=_-]{72,}"""
)

def inventory():
    # Use exactly the application revision selected by the live service.
    overlay = set()
    if os.path.exists("/releases/current"):
        with open("/releases/current", encoding="ascii") as pointer:
            revision = pointer.read()
        if not re.fullmatch("[0-9a-f]{64}", revision):
            raise ValueError("Invalid release")
        fd = os.open("/releases/" + revision, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            for name in ("export.js", "shipments.js"):
                overlay.add(name)
                yield name, fd, name
        finally:
            os.close(fd)
    for directory, dirs, names, fd in os.fwalk(ROOT, follow_symlinks=False):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d.lower() not in SKIP)
        for name in sorted(names):
            if PRIVATE.search(name) or not name.isprintable():
                continue
            entry = os.stat(name, dir_fd=fd, follow_symlinks=False)
            if not stat.S_ISREG(entry.st_mode):
                continue
            path = os.path.relpath(os.path.join(directory, name), ROOT)
            if path not in overlay:
                yield path, fd, name

def content(fd, name):
    # The directory descriptor anchors the open even if a parent is renamed on the host.
    with os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd), "rb") as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            return None
        data = f.read(4096)
        encoding = "utf-16" if data.startswith((b"\xff\xfe",b"\xfe\xff")) else "utf-8-sig"
        if encoding != "utf-16" and b"\0" in data:
            return None
        data += f.read()
    try:
        lines = data.decode(encoding).splitlines()
    except UnicodeError:
        return None
    return lines, hashlib.sha256(data).hexdigest()[:12]

def safe(line):
    if len(line)>4096 or SENSITIVE.search(line):
        return "[sensitive or long line omitted]"
    return line[:240]

def paths():
    return [path for path,fd,name in inventory() if content(fd,name) is not None]

def listing(folder):
    prefix = "" if folder in ("", ".", "/") else folder.rstrip("/") + "/"
    items = set()
    for path, _, _ in inventory():
        if path.startswith(prefix):
            first, slash, _ = path[len(prefix):].partition("/")
            items.add(first+slash)
    if not items:
        raise ValueError("No such source folder. Use . for the root.")
    return "\n".join(sorted(items))

def search(term):
    term = term.strip()
    scope, sep, query = term.partition("::")
    if not sep:
        scope, query = "", term
    query = query.strip().casefold()
    if not 2 <= len(query) <= 120:
        raise ValueError("Use a literal search of 2–120 characters")
    names, hits = [], []
    for path, fd, name in inventory():
        if not path.startswith(scope):
            continue
        if query in name.casefold():
            names.append(path)
        if len(hits) >= 24:
            continue
        item = content(fd, name)
        if not item:
            continue
        for number, line in enumerate(item[0],1):
            if query in line.casefold():
                excerpt = safe(line)
                if query in excerpt.casefold():
                    hits.append(f"{path}:{number} {excerpt.strip()}")
                    if len(hits)>=24:
                        break
    result = names[:16]+hits
    if len(names)>16 or len(hits)==24:
        result.append("Results limited. Narrow with relative/path::term.")
    return "\n".join(result) or "No matches in this scope."

def read(file, number):
    if number < 1:
        raise ValueError("Use a positive line number")
    if "/" not in file:
        matches=[p for p,_,name in inventory() if name==file]
        if len(matches)>1:
            raise ValueError("Use a complete path. Matches include "+", ".join(matches[:8]))
    for path, fd, name in inventory():
        if file not in (path, name):
            continue
        item = content(fd,name)
        if not item:
            break
        lines, digest = item
        block = lines[number-1:number+31]
        if not block:
            raise ValueError("Line outside file")
        ref = f"{path}:{number}-{number+len(block)-1} sha256={digest}"
        return ref+"\n"+"\n".join(f"{i} {safe(line)}" for i,line in enumerate(block,number))
    raise ValueError("Choose a text file from the source tree")

if __name__ == "__main__":
    action = sys.argv[1]
    data = json.load(sys.stdin)
    try:
        if action == "list_source":
            print(listing(data["folder"]))
        elif action == "search_source":
            print(search(data["term"]))
        elif action == "read_source":
            print(read(data["file"], int(data["line"])))
        else:
            raise ValueError("Unknown operation")
    except (KeyError, ValueError, TypeError, OSError) as e:
        sys.exit(str(e) if isinstance(e,ValueError) else "Invalid request or unavailable file")
