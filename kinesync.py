import argparse
import base64
import json
import mimetypes
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
VERSION = "2.2.2"

DEFAULTS = {
    "port": 8470,
    "project": os.path.abspath(os.path.join(HERE, "..", "..")),      # the group project folder
    "bridge": "http://127.0.0.1:18500",
    "cameras": "http://127.0.0.1:8444",
    "skeletons": "http://127.0.0.1:8452",
    "devices": "http://127.0.0.1:8453",
    "pose_python": r"D:\Caches\Python\xre-pose-quest3\Scripts\python.exe",   # the camera service's Python
    "model_python": r"D:\Caches\venvs\instanthmr_quest3\Scripts\python.exe",
    "peqcufa": os.environ.get("GPU_HOST", "user@gpu-host"),
    "peqcufa_stop": r"E:\XRE_InstantHMR_Quest3\app\peqcufa_stop.cmd",
    "lease_by": "kinesync",
    "rig": "",
    "rig_status": "http://127.0.0.1:8490",
}

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def load_config(path=None):
    cfg = dict(DEFAULTS)
    path = path or os.path.join(HERE, "kinesync.json")
    try:
        with open(path, encoding="utf-8") as f:
            cfg.update(json.load(f))
    except (OSError, ValueError):
        pass
    return cfg


def fetch(url, timeout=1.5, data=None):
    """GET an address"""
    try:
        req = urllib.request.Request(url, data=data, method="POST" if data is not None else "GET")
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read() if e.fp else b""
    except (OSError, ValueError):
        return 0, b""


def bridge_command(base, cmd, timeout=2.0):
    """One command to the Kinect Live bridge over its WebSocket"""
    u = urllib.parse.urlparse(base)
    host, port = u.hostname or "127.0.0.1", u.port or 80
    try:
        with socket.create_connection((host, port), timeout) as sock:
            sock.settimeout(timeout)
            key = base64.b64encode(os.urandom(16)).decode()
            sock.sendall((f"GET /ws HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                          f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
            head = b""
            while b"\r\n\r\n" not in head:
                part = sock.recv(1024)
                if not part:
                    return None
                head += part
            if b" 101 " not in head.split(b"\r\n", 1)[0]:
                return None
            rest = head.split(b"\r\n\r\n", 1)[1]
            data = json.dumps({"cmd": cmd}).encode()
            mask = os.urandom(4)
            frame = bytes([0x81]) + (bytes([0x80 | len(data)]) if len(data) < 126 else bytes([0x80 | 126]) + struct.pack(">H", len(data)))
            sock.sendall(frame + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
            buf, end = rest, time.time() + timeout

            def take(n):
                nonlocal buf
                while len(buf) < n:
                    part = sock.recv(65536)
                    if not part:
                        raise OSError("closed")
                    buf += part
                out, buf = buf[:n], buf[n:]
                return out

            while time.time() < end:
                b1, b2 = take(2)
                n = b2 & 0x7F
                if n == 126:
                    n = struct.unpack(">H", take(2))[0]
                elif n == 127:
                    n = struct.unpack(">Q", take(8))[0]
                payload = take(n)
                if b1 & 0x0F != 1:
                    continue
                try:
                    msg = json.loads(payload)
                except ValueError:
                    continue
                if msg.get("type") == "status" and (cmd == "status" or msg.get("mode") == cmd):
                    return msg
    except (OSError, ValueError, struct.error):
        return None
    return None


def fetch_json(url, timeout=1.5):
    status, body = fetch(url, timeout)
    if status != 200:
        return None
    try:
        return json.loads(body)
    except ValueError:
        return None


class Parts:
    """Starting, stopping and checking the tracking parts"""

    def __init__(self, cfg):
        self.cfg = cfg
        p = cfg["project"]
        self.kinect_live = os.path.join(p, "03_Tools", "KinectLive")
        self.pose_cams = os.path.join(p, "03_Tools", "PoseCams")
        self.model = os.path.join(p, "03_Tools", "InstantHMR_Test")
        self.starting = {}
        self.rig = None

    # what runs
    def status(self):
        c = self.cfg
        out = []
        state = fetch_json(c["cameras"] + "/state")
        views = fetch_json(c["skeletons"] + "/views")
        devices = fetch_json(c["devices"] + "/devices")
        bridge_up = fetch(c["bridge"] + "/kinesync-check", 1.0)[0] != 0        # any answer means it runs

        out.append(self.row("bridge", "Kinect", bridge_up,
                            ("Kinect sees the floor" if views and any(views.get("floor") or []) else "Running")
                            if bridge_up else "Not running"))
        if state is not None:
            cams = [x for x in state.get("cams", []) if x.get("state") != "disconnected"]
            names = ", ".join(x.get("device") or x.get("name") or "camera" for x in cams)
            line = f"{len(cams)} camera{'s' if len(cams) != 1 else ''} connected" + (f": {names}" if names else
                   ". Open the camera page on the phones.")
        else:
            line = "Not running"
        out.append(self.row("cameras", "Camera service", state is not None, line))
        host = self.rig.active_host() if self.rig else ""
        out.append(self.row("skeletons", f"Camera skeletons ({host or 'PEQCUFA'})", views is not None,
                            views.get("status", "Running") if views else "Not running"))
        if devices is not None:
            head = devices.get("headset") or {}
            line = "Headset: in use" if head.get("state") == "in use" else (head.get("message") or "Running")
        else:
            line = "Not running"
        out.append(self.row("devices", "Headset reader", devices is not None, line))
        out[-1]["head"] = head.get("state", "") if devices is not None else ""
        return {"parts": out, "views": views, "cams": (state or {}).get("cams", []), "time": time.time()}

    @staticmethod
    def alive(name, like):
        """Whether a process with that image name and a matching command line runs"""
        script = (f"@(Get-CimInstance Win32_Process | Where-Object {{ $_.Name -like '{name}' -and $_.CommandLine -like '{like}' "
                  "-and $_.ProcessId -ne $PID }).Count")
        try:
            r = subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True, timeout=30,
                               creationflags=NO_WINDOW)
        except (OSError, subprocess.SubprocessError):
            return False
        return r.stdout.strip() not in ("", "0")

    def row(self, key, name, running, line):
        asked = self.starting.get(key)
        starting = not running and asked is not None and time.time() - asked < 90
        if running:
            self.starting.pop(key, None)
        return {"key": key, "name": name, "running": running, "starting": starting,
                "line": "Starting..." if starting else line}

    # starting and stopping
    def start(self, key):
        c = self.cfg
        if key == "bridge":
            port = str(urllib.parse.urlparse(c["bridge"]).port or 18500)
            self.window("Kinect Live bridge", [os.path.join(self.kinect_live, "bin", "KinectBridge.exe"),
                                               "--port", port, "--kinect"], self.kinect_live)
        elif key == "cameras":
            self.window("Camera service", [c["pose_python"], "pose_cams.py"], self.pose_cams)
        elif key == "skeletons" and self.rig and self.rig.active_host():
            self.rig.service("start", "skeletons")
        elif key == "skeletons":
            self.window("Camera skeletons on PEQCUFA",
                        [os.path.join(self.model, "Start camera skeletons on PEQCUFA.cmd")], self.model)
        elif key == "devices":
            self.kill("python*.exe", "*tracked_devices.py*")
            self.window("Headset reader", [c["model_python"], "tracked_devices.py"], self.model)
        else:
            raise KeyError(key)
        self.starting[key] = time.time()

    def stop(self, key):
        if key == "bridge":
            self.kill("KinectBridge.exe", "*")
        elif key == "cameras":
            self.kill("python*.exe", "*pose_cams.py*", unless="*--state-port*")
        elif key == "skeletons" and self.rig and self.rig.active_host():
            self.rig.service("stop", "skeletons")
        elif key == "skeletons":
            subprocess.run(["ssh", "-o", "ConnectTimeout=5", self.cfg["peqcufa"], self.cfg["peqcufa_stop"]],
                           capture_output=True, timeout=30, creationflags=NO_WINDOW)
            time.sleep(2)
            self.kill("ssh.exe", "*8452:127.0.0.1:8452*")
        elif key == "devices":
            self.kill("python*.exe", "*tracked_devices.py*")
        else:
            raise KeyError(key)
        self.starting.pop(key, None)

    def window(self, title, command, cwd):
        """Starts a command in its own minimised window, so it keeps running when Kinesync stops"""
        subprocess.Popen(["cmd", "/c", "start", title, "/min"] + command, cwd=cwd, creationflags=NO_WINDOW)

    @staticmethod
    def kill(name, like, unless=None):
        """Stops the processes with that image name whose command line matches"""
        cond = f"$_.CommandLine -like '{like}'" + (f" -and $_.CommandLine -notlike '{unless}'" if unless else "")
        script = (f"Get-CimInstance Win32_Process | Where-Object {{ $_.Name -like '{name}' -and {cond} }} | "
                  "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }")
        subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, timeout=30,
                       creationflags=NO_WINDOW)


class Board:
    """The board calibration run once at a time, with its printed lines and result"""

    def __init__(self, cfg, script=None):
        self.cfg = cfg
        self.script = script or os.path.join(cfg["project"], "03_Tools", "InstantHMR_Test", "board_verticals.py")
        self.lock = threading.Lock()
        self.running, self.lines, self.result, self.started, self.finished = False, [], None, 0.0, 0.0

    def run(self):
        with self.lock:
            if self.running:
                return False
            self.running, self.lines, self.result, self.started, self.finished = True, [], None, time.time(), 0.0
        threading.Thread(target=self._run, daemon=True).start()
        return True

    def _run(self):
        try:
            with subprocess.Popen([self.cfg["model_python"], "-u", self.script], cwd=os.path.dirname(self.script),
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                                  errors="replace", creationflags=NO_WINDOW) as p:
                for line in p.stdout:
                    line = line.rstrip()
                    if line.startswith("RESULT "):
                        try:
                            self.result = json.loads(line[7:])
                        except ValueError:
                            self.lines.append("The result could not be read.")
                    elif line and (not line.startswith(("Traceback", "  ")) or "Error" in line):
                        self.lines.append(line)
            if self.result is None:
                self.lines.append("The calibration stopped without a result.")
        except OSError as e:
            self.lines.append(f"The calibration could not start: {e}")
        finally:
            self.running, self.finished = False, time.time()

    def state(self):
        return {"running": self.running, "lines": list(self.lines), "result": self.result,
                "started": self.started, "finished": self.finished}


class Rig:
    """Wraps the start kit: reads rig.json, runs its check, opens its steps in windows"""

    STEPS = {"start": ("Start presentation", "Start presentation.cmd", []),
             "stop": ("Stop presentation", "Stop presentation.cmd", ["--keep", "kinesync"]),   # Kinesync stays open
             "prepare": ("Prepare GPU host", "Prepare GPU host.cmd", []),
             "check_ssh": ("Check SSH and GPU", "Prepare GPU host.cmd", ["--only", "ssh"])}
    SERVICES = ("skeletons", "kokoro", "bridge", "cameras", "devices", "markers")          # not Kinesync itself
    LABEL = re.compile(r"^[A-Za-z0-9_.-]{1,40}$")

    def __init__(self, cfg):
        self.cfg = cfg
        self.folder = cfg.get("rig") or os.path.join(cfg["project"], "03_Tools", "PortableRig")
        self.status_url = cfg["rig_status"].rstrip("/")
        self.lock = threading.Lock()
        self.checking, self.checked, self.check_result = False, 0.0, None
        self._up, self._up_t = False, 0.0
        self.launch = lambda line: subprocess.Popen(line, cwd=self.folder, creationflags=NO_WINDOW)

    def settings(self):
        """The kit's rig.json, or None when the kit is not there"""
        try:
            with open(os.path.join(self.folder, "rig.json"), encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else None
        except (OSError, ValueError):
            return None

    def running(self):
        if time.time() - self._up_t > 3:
            u = urllib.parse.urlparse(self.status_url)
            try:
                with socket.create_connection((u.hostname or "127.0.0.1", u.port or 80), 0.5):
                    self._up = True
            except OSError:
                self._up = False
            self._up_t = time.time()
        return self._up

    def active_host(self):
        if not self.running():
            return ""
        return ((self.settings() or {}).get("active") or {}).get("host", "")

    @staticmethod
    def hosts(s):
        keep = ("label", "hostname", "user", "last_address", "root", "gpu", "docker", "prepared", "selftest", "speech_test")
        out = []
        for label in s.get("order", []):
            h = (s.get("hosts") or {}).get(label) or {}
            row = {k: h.get(k) for k in keep}
            row.update(label=label, key_kept=bool(h.get("host_key")), target=label == s.get("target"))
            out.append(row)
        return out

    def state(self):
        s = self.settings()
        live = fetch_json(self.status_url + "/api/status", 8.0) if self.running() else None
        return {"kit": s is not None, "folder": self.folder, "hosts": self.hosts(s or {}), "target": (s or {}).get("target", ""),
                "running": live is not None, "live": live, "status_page": self.status_url + "/",
                "check": {"running": self.checking, "time": self.checked, "result": self.check_result}}

    def check(self):
        with self.lock:
            if self.checking:
                return False
            self.checking = True
        threading.Thread(target=self._check, daemon=True).start()
        return True

    def _check(self):
        try:
            p = subprocess.run([self.cfg["model_python"], "-u", os.path.join(self.folder, "rig_check.py")], cwd=self.folder,
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120,
                               creationflags=NO_WINDOW)
            line = next((x for x in p.stdout.splitlines() if x.startswith("CHECK ")), "")
            last = (p.stdout + p.stderr).strip().splitlines()
            self.check_result = json.loads(line[6:]) if line else {"error": last[-1] if last else "The kit gave no answer."}
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            self.check_result = {"error": f"The kit's check could not run: {e}"}
        finally:
            self.checking, self.checked = False, time.time()

    # the kit's steps, each in its own window
    def open(self, step, host=""):
        title, script, extra = self.STEPS[step]
        args = []
        if host:
            if not self.LABEL.match(host) or host not in ((self.settings() or {}).get("hosts") or {}):
                raise KeyError(host)
            args = ["--host", host]
        elif step == "check_ssh":
            raise KeyError("host")
        path = os.path.join(self.folder, script)
        if not os.path.isfile(path):
            raise OSError(f"{script} is not in {self.folder}")
        name = f"{title} {host}".strip()
        self.launch(f'cmd /c start "{name}" cmd /c ' + subprocess.list2cmdline([path] + args + extra))
        return name

    def post(self, path, timeout=10.0):
        req = urllib.request.Request(self.status_url + path, data=b"", method="POST", headers={"X-Rig": "1"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read(), r.headers.get("Content-Type", "application/json")
        except urllib.error.HTTPError as e:
            return e.code, e.read() if e.fp else b"", "application/json"
        except (OSError, ValueError):
            return 0, b"", "application/json"

    def service(self, do, key):
        if do not in ("start", "stop") or key not in self.SERVICES:
            raise KeyError(key)
        status, body, _ = self.post(f"/api/{do}?key={key}", 60.0)
        try:
            return json.loads(body).get("message", "") if status == 200 else ""
        except ValueError:
            return ""


class App:
    def __init__(self, cfg):
        self.cfg = cfg
        self.parts = Parts(cfg)
        self.board = Board(cfg)
        self.rig = Rig(cfg)
        self.parts.rig = self.rig
        self.hold_until, self.holding = 0.0, False
        threading.Thread(target=self._keep_lease, daemon=True).start()

    def lease(self, seconds):
        q = urllib.parse.urlencode({"seconds": seconds, "by": self.cfg["lease_by"]})
        return fetch(f"{self.cfg['cameras']}/wanted?{q}", 2.0, data=b"")[0]

    def hold(self, seconds):
        """Keeps the phones on for the next seconds"""
        self.hold_until = time.time() + seconds
        if seconds <= 0:
            self.holding = False
            return self.lease(0) == 200
        self.holding = True
        return self.lease(15) == 200

    def _keep_lease(self):
        while True:
            time.sleep(5)
            if time.time() < self.hold_until:
                self.lease(15)
            elif self.holding:
                self.holding = False
                self.lease(0)


def handler(app):
    port = app.cfg["port"]
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    origins = {f"http://{h}" for h in hosts}

    class Handler(BaseHTTPRequestHandler):
        server_version = f"Kinesync/{VERSION}"

        def log_message(self, *a):
            pass

        def allowed(self, write=False):
            if self.headers.get("Host") not in hosts:
                self.reply(403, {"error": "Kinesync answers only on this computer."})
                return False
            if write:
                origin = self.headers.get("Origin")
                if self.headers.get("X-Kinesync") != "1" or (origin and origin not in origins):
                    self.reply(403, {"error": "Requests must come from the Kinesync app."})
                    return False
            return True

        def do_GET(self):
            if not self.allowed():
                return
            url = urllib.parse.urlparse(self.path)
            path = url.path
            if path == "/api/status":
                return self.reply(200, app.parts.status())
            if path == "/api/board":
                return self.reply(200, app.board.state())
            if path == "/api/config":
                c = app.cfg
                return self.reply(200, {"version": VERSION, "bridge": c["bridge"], "cameras": c["cameras"],
                                        "skeletons": c["skeletons"], "devices": c["devices"], "lease_by": c["lease_by"],
                                        "rig_status": c["rig_status"]})
            if path == "/api/rig":
                return self.reply(200, app.rig.state())
            if path in ("/api/views", "/api/bodies"):
                status, body = fetch(app.cfg["skeletons"] + path[4:], 1.5)
                return self.reply(200 if status == 200 else 503, body if status == 200 else {"error": "not running"})
            if path == "/avatar/worker.glb":
                return self.avatar()
            if path == "/api/sensor":
                msg = bridge_command(app.cfg["bridge"], "status")
                return self.reply(200 if msg else 503, msg or {"error": "The Kinect Live bridge is not running."})
            if path.startswith("/api/"):
                return self.reply(404, {"error": "no such address"})
            self.static(path)

        def do_POST(self):
            url = urllib.parse.urlparse(self.path)
            q = {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()}
            path = url.path
            release = path == "/api/lease" and q.get("seconds") == "0"
            if not (self.allowed() if release else self.allowed(write=True)):
                return
            if release and self.headers.get("Origin") not in (None, *origins):
                return self.reply(403, {"error": "Requests must come from the Kinesync app."})
            try:
                if path in ("/api/start", "/api/stop"):
                    keys = ["bridge", "cameras", "skeletons"] if q.get("part") == "all" and path == "/api/start" else \
                           ["skeletons", "devices", "cameras", "bridge"] if q.get("part") == "all" else [q.get("part", "")]
                    for key in keys:
                        (app.parts.start if path == "/api/start" else app.parts.stop)(key)
                    return self.reply(200, {"ok": True})
                if path == "/api/board":
                    started = app.board.run()
                    return self.reply(200 if started else 409, {"ok": started})
                if path == "/api/place_again":
                    name = urllib.parse.quote(q.get("name", ""))
                    status, body = fetch(f"{app.cfg['skeletons']}/place_again?name={name}", 3.0, data=b"")
                    return self.reply(200 if status else 503, body if status else {"ok": False, "message": "The camera skeleton service is not running."})
                if path == "/api/place_vr_again":
                    status, body = fetch(f"{app.cfg['skeletons']}/place_vr_again", 3.0, data=b"")
                    return self.reply(200 if status else 503, body if status else {"ok": False, "message": "The camera skeleton service is not running."})
                if path == "/api/lease":
                    seconds = max(0, min(600, int(q.get("seconds", "15"))))
                    return self.reply(200, {"ok": app.hold(seconds)})
                if path == "/api/sensor":
                    mode = q.get("mode", "")
                    if mode not in ("kinect", "off"):
                        return self.reply(400, {"error": "mode is kinect or off"})
                    msg = bridge_command(app.cfg["bridge"], mode, 4.0)
                    return self.reply(200 if msg else 503, msg or {"error": "The Kinect Live bridge did not answer."})
                if path == "/api/rig/check":
                    started = app.rig.check()
                    return self.reply(200 if started else 409, {"ok": started})
                if path == "/api/rig/open":
                    name = app.rig.open(q.get("step", ""), q.get("host", ""))
                    return self.reply(200, {"ok": True, "message": f"\"{name}\" is open in its own window."})
                if path == "/api/rig/service":
                    message = app.rig.service(q.get("do", ""), q.get("key", ""))
                    return self.reply(200 if message else 503, {"ok": bool(message), "message": message or
                                      "The presentation's status page did not answer: is the presentation started?"})
                if path in ("/api/rig/selftest", "/api/rig/private", "/api/rig/speak"):
                    status, body, kind = app.rig.post("/api" + path[8:], 45.0)
                    if not status:
                        return self.reply(503, {"error": "The presentation's status page did not answer."})
                    return self.send_body(status, body, kind)
                if path in ("/api/custom", "/api/custom_drop"):
                    cid = urllib.parse.quote(q.get("id", "")[:40])
                    data = self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 65536)) if path == "/api/custom" else b""
                    status, body = fetch(f"{app.cfg['skeletons']}{path[4:]}?id={cid}", 3.0, data=data)
                    return self.reply(200 if status else 503, body if status else {"ok": False, "message": "The camera skeleton service is not running."})
            except KeyError:
                return self.reply(400, {"error": "no such part"})
            except (ValueError, subprocess.SubprocessError, OSError) as e:
                return self.reply(500, {"error": str(e)})
            self.reply(404, {"error": "no such address"})

        def avatar(self):
            """The worker avatar of the group project, served from there"""
            full = os.path.join(app.cfg["project"], "03_Tools", "KinectLive", "assets", "worker.glb")
            try:
                stat = os.stat(full)
            except OSError:
                return self.reply(404, {"error": "The avatar (03_Tools/KinectLive/assets/worker.glb) is missing."})
            tag = f'"{int(stat.st_mtime)}-{stat.st_size}"'
            if self.headers.get("If-None-Match") == tag:
                self.send_response(304)
                self.end_headers()
                return
            with open(full, "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "model/gltf-binary")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "max-age=86400")
            self.send_header("ETag", tag)
            self.end_headers()
            self.wfile.write(body)

        def static(self, path):
            rel = "index.html" if path in ("", "/") else path.lstrip("/")
            full = os.path.normpath(os.path.join(WEB, rel))
            if not full.startswith(WEB + os.sep) or not os.path.isfile(full):
                return self.reply(404, {"error": "not found"})
            with open(full, "rb") as f:
                body = f.read()
            kind = {".webmanifest": "application/manifest+json", ".js": "text/javascript"}.get(
                os.path.splitext(full)[1]) or mimetypes.guess_type(full)[0] or "application/octet-stream"
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            if rel == "sw.js":
                self.send_header("Service-Worker-Allowed", "/")
            self.end_headers()
            self.wfile.write(body)

        def reply(self, status, data):
            body = data if isinstance(data, bytes) else json.dumps(data).encode()
            self.send_body(status, body, "application/json")

        def send_body(self, status, body, kind):
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

    return Handler


def serve(app, port=None):
    server = ThreadingHTTPServer(("127.0.0.1", port or app.cfg["port"]), handler(app))
    server.daemon_threads = True
    return server


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--config", help="settings file (default: kinesync.json beside this file)")
    p.add_argument("--open", action="store_true", help="open the app in the browser once it runs")
    args = p.parse_args()
    cfg = load_config(args.config)
    app = App(cfg)
    try:
        server = serve(app)
    except OSError:
        print(f"Kinesync is already running at http://127.0.0.1:{cfg['port']}", flush=True)
        if args.open:
            os.startfile(f"http://127.0.0.1:{cfg['port']}/")
        return
    print(f"Kinesync {VERSION} at http://127.0.0.1:{cfg['port']}  (close this window to stop it)", flush=True)
    if args.open:
        threading.Timer(0.5, lambda: os.startfile(f"http://127.0.0.1:{cfg['port']}/")).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    sys.exit(main())
