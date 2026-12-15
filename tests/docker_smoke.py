"""Run from the checkout with python3 tests/docker_smoke.py after docker compose build."""
import base64
import json
import os
import re
import socket
import subprocess
import sys
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen

PORT = 18765
URL = f"http://127.0.0.1:{PORT}/ticket"
ROOT = Path(__file__).resolve().parent.parent


class Fixture(BaseHTTPRequestHandler):
    """A local ticket page and a deterministic model that uses real Iris tool results."""

    def do_GET(self):
        if self.path.partition("?")[0] == "/save":
            self.send_response(303)
            self.send_header("Set-Cookie", f"ticket={self.server.ticket}; Path=/; Max-Age=3600; HttpOnly")
            self.send_header("Location", "/ticket")
            self.end_headers()
            return
        saved = self.headers.get("Cookie", "") == f"ticket={self.server.ticket}"
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        body = f"<p>Saved receipt {self.server.ticket}</p>" if saved else '<form action="/save"><button>Save ticket</button></form>'
        self.wfile.write(f"<!doctype html><title>Iris ticket</title><main>{body}</main>".encode())

    def do_POST(self):
        try:
            messages = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["messages"]
            results = [msg["content"] for msg in messages if msg["role"] == "tool"]
            check = any("Check existing ticket" in str(msg["content"]) for msg in messages if msg["role"] == "user")
            response = self.next_reply(results, check)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"choices": [{"message": response, "finish_reason":
                              "tool_calls" if response.get("tool_calls") else "stop"}]}).encode())
        except (ValueError, KeyError, AssertionError) as exc:
            self.send_error(400, str(exc)[:400])

    def next_reply(self, results, check):
        receipt = self.server.ticket
        if not results:
            name, args = "browser_open", {"page": "new", "target": URL}
        elif check:
            assert receipt in results[-1], "Saved session cookie missing"
            return {"content": f"Profile restored: {receipt}"}
        elif len(results) == 1:
            page = json.loads(results[-1])
            ref = re.search(r"Save ticket[^\n]*?\[ref=([^\]]+)\]", page["controls"])
            assert ref, "Save button missing: " + str(page)[:250]
            name, args = "browser_act", {"page": page["page"], "ref": ref[1], "action": "click", "value": ""}
        elif len(results) == 2:
            action = json.loads(results[-1])
            name, args = "browser_read", {"page": action["view"]["page"], "find": ""}
        elif len(results) == 3:
            assert receipt in results[-1], "Receipt missing from browser readback"
            name, args = "remember", {"about": "notes", "text": "Ticket receipt " + receipt}
        else:
            assert len(results) == 4
            return {"content": "Saved ticket " + receipt}
        return {"tool_calls": [{"id": "call_" + str(len(results)), "type": "function", "function":
                {"name": name, "arguments": json.dumps(args)}}]}


def serve(ticket):
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Fixture)
    server.ticket = ticket
    server.serve_forever()


def check_viewer(address):
    with urlopen("http://" + address + "/vnc.html", timeout=5) as page:
        assert page.status == 200 and b"noVNC" in page.read(), "Viewer unavailable"
    host, port = address.rsplit(":", 1)
    key = base64.b64encode(os.urandom(16)).decode()
    with socket.create_connection((host, int(port)), timeout=5) as sock, sock.makefile("rb") as stream:
        sock.sendall((f"GET /websockify HTTP/1.1\r\nHost: {address}\r\nUpgrade: websocket\r\n"
                      f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
                      "Sec-WebSocket-Protocol: binary\r\n\r\n").encode())
        assert b" 101 " in stream.readline(), "Viewer WebSocket handshake failed"
        while stream.readline() not in (b"\r\n", b""):
            pass
        frame = stream.read(2)
        assert len(frame) == 2 and frame[0] & 15 == 2 and stream.read(4) == b"RFB ", "VNC display unavailable"


def smoke():
    project = "iris-smoke-" + uuid.uuid4().hex[:10]
    ticket = uuid.uuid4().hex
    env = {**os.environ, "IRIS_VIEWER_PORT": "0"}

    def compose(*args, timeout=150):
        result = subprocess.run(["docker", "compose", "-p", project, *args], cwd=ROOT, env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
        if result.returncode:
            raise RuntimeError(f"{args[0]} failed: {result.stdout[-1600:]}")
        return result.stdout.strip()

    def iris(*args):
        return compose("exec", "-T", "iris", "iris", *args)

    def start_fixture():
        compose("cp", str(Path(__file__).resolve()), "iris:/tmp/iris_test.py")
        compose("exec", "-d", "-u", "iris", "iris", "python3", "/tmp/iris_test.py", "serve", ticket)
        compose("exec", "-T", "iris", "curl", "-fsS", "--retry", "5", "--retry-connrefused", URL)

    def start(*flags):
        compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "120", *flags)
        check_viewer(compose("port", "iris", "6080"))
        assert json.loads(iris("status"))["awake"]
        start_fixture()
        return compose("ps", "-q", "iris")

    try:
        first = start()
        catalog_check = """
            import assert from "node:assert/strict";
            import {newSession,rpc,closeSessions} from "/opt/iris/extensions/browseros/mcp.ts";
            import {catalog} from "/opt/iris/extensions/browseros/native.ts";
            const session = await newSession();
            const actual = await catalog(params => rpc(session, "tools/list", params));
            const {tools} = await Bun.file("/opt/iris/extensions/browseros/extension.json").json();
            assert.deepEqual(tools.map(t => t.name).filter(n => n.startsWith("browseros_")).sort(),
              actual.map(t => "browseros_" + t.name).sort());
            closeSessions();
        """
        compose("exec", "-T", "-u", "iris", "-e", "EXTENSION_DIR=/tmp", "iris", "bun", "--eval", catalog_check)
        for key, value in {"LOCAL_URL": f"http://127.0.0.1:{PORT}/v1", "LOCAL_MODEL": "fixture",
                           "LOCAL_CONTEXT": "32000"}.items():
            iris("set", "local", key, value)
        iris("model", "iris", "local/model")
        answer = iris("send", "iris", "Save a ticket through the browser and remember its receipt.")
        assert "Saved ticket " + ticket in answer, answer[-1200:]
        assert ticket in iris("memory", "iris")
        iris("tools", "iris", "remove", "extension/browseros/browser_tabs")
        print("Real BrowserOS page opened, button clicked, receipt read and saved in Iris memory.", flush=True)
        second = start("--force-recreate")
        assert first != second and ticket in iris("memory", "iris"), "Iris memory did not survive recreation"
        assert "extension/browseros/browser_tabs" not in iris("tools", "iris", "assigned")
        answer = iris("send", "iris", "Check existing ticket through the browser.")
        assert "Profile restored: " + ticket in answer, answer[-1200:]
        print("New container, same Iris memory, tool settings and HTTP-only browser session cookie.")
    finally:
        compose("down", "--volumes")


if __name__ == "__main__":
    if sys.argv[1:2] == ["serve"]:
        serve(sys.argv[2])
    else:
        smoke()
