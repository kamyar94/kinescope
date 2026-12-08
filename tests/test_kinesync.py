"""Tests of the Kinesync server against stand-in tracking services"""

import base64
import hashlib
import http.client
import json
import os
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import kinesync  # noqa: E402

SEEN = []
POSTED = {}
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
AVATAR = b"glTF" + bytes(range(60))
RIG_HEADERS = []
WAV = b"RIFF" + bytes(40)
LIVE = {"ready": False, "red": ["Kokoro speech"], "phone_url": "https://192.168.137.1:8443", "qr": "<svg></svg>",
        "network": {"name": "Mobile Hotspot", "hotspot": "192.168.137.1", "laptop": ["Mobile Hotspot 192.168.137.1"],
                    "host": "192.168.137.20", "host_label": "KBSATUCR", "gpu": "RTX"},
        "services": [{"key": "kokoro", "name": "Kokoro speech", "ok": False, "line": "", "fix": "Open Docker", "restart": True}],
        "phones": [], "cameras_port": 8444}
RIG_JSON = {"order": ["PEQCUFA", "KBSATUCR"], "target": "KBSATUCR",
            "hosts": {"PEQCUFA": {"label": "PEQCUFA", "user": "u", "hostname": "DESKTOP-PEQCUFA", "last_address": "10.0.0.3",
                                  "host_key": "ssh-ed25519 KEPT-IN-RIG-JSON-ONLY", "prepared": "2026-11-25 17:16:46",
                                  "gpu": {"name": "RTX"}},
                      "KBSATUCR": {"label": "KBSATUCR", "user": "", "hostname": "LAPTOP-KBSATUCR", "host_key": "",
                                   "last_address": "10.0.0.5", "prepared": ""}},
            "active": {"host": "KBSATUCR", "address": "192.168.137.20"}}
CHECK = {"time": "2026-11-26 01:00:00", "hotspot": "", "networks": [], "would_use": "PEQCUFA", "ssh_block": "$key = 'x'",
         "hosts": [{"label": "PEQCUFA", "found": {"address": "10.0.0.3"}}, {"label": "KBSATUCR", "found": None}]}


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class StandIn(BaseHTTPRequestHandler):
    """One handler for all four stand-in services"""

    def log_message(self, *a):
        pass

    def answer(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def ws_send(self, msg):
        data = json.dumps(msg).encode()
        head = bytes([0x81]) + (bytes([len(data)]) if len(data) < 126 else bytes([126]) + struct.pack(">H", len(data)))
        self.wfile.write(head + data)
        self.wfile.flush()

    def bridge(self):
        """The Kinect Live bridge's WebSocket"""
        accept = base64.b64encode(hashlib.sha1((self.headers["Sec-WebSocket-Key"] + WS_GUID).encode()).digest()).decode()
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.ws_send({"type": "body", "bodies": []})
        b1, b2 = self.rfile.read(2)
        n = b2 & 0x7F
        if n == 126:
            n = struct.unpack(">H", self.rfile.read(2))[0]
        mask = self.rfile.read(4)
        cmd = json.loads(bytes(b ^ mask[i % 4] for i, b in enumerate(self.rfile.read(n))))["cmd"]
        SEEN.append(("ws:" + cmd, "WS"))
        self.ws_send({"type": "status", "mode": "kinect" if cmd == "status" else cmd, "available": True})

    def do_GET(self):
        SEEN.append((self.path, "GET"))
        path = self.path.split("?")[0]
        if path == "/api/status":
            return self.answer(LIVE)
        if path == "/ws" and self.headers.get("Upgrade", "").lower() == "websocket":
            return self.bridge()
        if path == "/bodies":
            return self.answer({"bodies": {"kinect": {"P": [[0, 1, 2]]}}, "custom": {"ab12": {"P": [[0, 1, 2]]}}})
        if path == "/state":
            return self.answer({"cams": [{"name": "camera 1 (Note9)", "device": "Note9", "source": "phone:a", "state": "ready"},
                                         {"name": "camera 2 (Old)", "device": "Old", "source": "phone:b", "state": "disconnected"}]})
        if path == "/views":
            return self.answer({"status": "Cameras placed.", "vr": "Headset: placed from the floor board reading of 01:24.", "floor": [0, 1, 0, 0.55],
                                "phones": [], "bodies": []})
        if path == "/devices":
            return self.answer({"devices": {}, "headset": {"source": "quest", "state": "no head",
                                                "message": "The headset isn't sending its position: the trainer isn't running on it."}})
        self.answer({"error": "not found"}, 404)

    def do_POST(self):
        SEEN.append((self.path, "POST"))
        POSTED[self.path] = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        path = self.path.split("?")[0]
        if path.startswith("/api/"):
            RIG_HEADERS.append((self.path, self.headers.get("X-Rig")))
            if path == "/api/speak":
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(WAV)))
                self.end_headers()
                return self.wfile.write(WAV)
            return self.answer({"message": f"done: {self.path}"})
        if path in ("/custom", "/custom_drop"):
            return self.answer({"ok": True})
        if path == "/place_again":
            return self.answer({"ok": True, "message": "Placing again: Note9."})
        if path == "/wanted":
            return self.answer({"ok": True})
        self.answer({"error": "not found"}, 404)


class KinesyncTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        up = ThreadingHTTPServer(("127.0.0.1", 0), StandIn)
        threading.Thread(target=up.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{up.server_address[1]}"
        cls.port = free_port()
        cls.tmp = tempfile.mkdtemp()
        os.makedirs(os.path.join(cls.tmp, "03_Tools", "KinectLive", "assets"))
        with open(os.path.join(cls.tmp, "03_Tools", "KinectLive", "assets", "worker.glb"), "wb") as f:
            f.write(AVATAR)
        script = os.path.join(cls.tmp, "board.py")
        with open(script, "w", encoding="utf-8") as f:
            f.write('print("Note9: focal 560.7 px")\n'
                    'print("RESULT " + \'{"saved": true, "file": "x", "message": "Saved 1 of 1 cameras.", '
                    '"cameras": [{"name": "Note9", "found": true, "place_again": true}]}\')\n')
        cls.kit = os.path.join(cls.tmp, "03_Tools", "PortableRig")
        os.makedirs(cls.kit)
        with open(os.path.join(cls.kit, "rig.json"), "w", encoding="utf-8") as f:
            json.dump(RIG_JSON, f)
        for name in ("Start presentation.cmd", "Stop presentation.cmd", "Prepare GPU host.cmd"):
            open(os.path.join(cls.kit, name), "w").close()
        with open(os.path.join(cls.kit, "rig_check.py"), "w", encoding="utf-8") as f:
            f.write("import json, time\ntime.sleep(0.3)\nprint('a line before')\nprint('CHECK ' + json.dumps(%r))\n" % CHECK)
        cfg = dict(kinesync.DEFAULTS, port=cls.port, bridge=base, cameras=base, skeletons=base, devices=base,
                   model_python=sys.executable, project=cls.tmp, rig_status=base)
        cls.cfg = cfg
        cls.app = kinesync.App(cfg)
        cls.app.board = kinesync.Board(cfg, script=script)
        cls.launched, cls.windows = [], []
        cls.app.rig.launch = cls.launched.append                       # nothing real is opened
        cls.app.parts.window = lambda title, command, cwd: cls.windows.append(title)
        cls.server = kinesync.serve(cls.app)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def raw(self, method, path, headers=None, host=None, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Host": host or f"127.0.0.1:{self.port}"}
        h.update(headers or {})
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        return r, r.read()

    def request(self, method, path, headers=None, host=None, body=None):
        r, body = self.raw(method, path, headers, host, body)
        try:
            return r.status, json.loads(body)
        except ValueError:
            return r.status, body

    def post(self, path, body=None, **kw):
        return self.request("POST", path, headers={"X-Kinesync": "1", "Origin": f"http://127.0.0.1:{self.port}",
                                                   "Content-Type": "application/json"}, body=body, **kw)

    def test_status_reads_every_part(self):
        status, data = self.request("GET", "/api/status")
        self.assertEqual(status, 200)
        parts = {p["key"]: p for p in data["parts"]}
        self.assertTrue(all(p["running"] for p in parts.values()))
        self.assertEqual(parts["cameras"]["line"], "1 camera connected: Note9")
        self.assertEqual(parts["skeletons"]["line"], "Cameras placed.")
        self.assertEqual((parts["devices"]["name"], parts["devices"]["line"]),
                         ("Headset reader", "The headset isn't sending its position: the trainer isn't running on it."))
        self.assertEqual(parts["devices"]["head"], "no head", 'the chip is green only on the reader\'s state "in use"')
        self.assertEqual(parts["bridge"]["line"], "Kinect sees the floor")
        self.assertEqual(parts["skeletons"]["name"], "Camera skeletons (KBSATUCR)")

    def test_other_hosts_and_pages_are_refused(self):
        self.assertEqual(self.request("GET", "/api/status", host="example.com")[0], 403)
        self.assertEqual(self.request("POST", "/api/place_again?name=Note9")[0], 403)          # no app header
        status, _ = self.request("POST", "/api/place_again?name=Note9",
                                 headers={"X-Kinesync": "1", "Origin": "http://example.com"})
        self.assertEqual(status, 403)

    def test_place_again_and_lease_are_passed_on(self):
        status, data = self.post("/api/place_again?name=Galaxy%20Note9")
        self.assertEqual((status, data["ok"]), (200, True))
        self.assertIn(("/place_again?name=Galaxy%20Note9", "POST"), SEEN)
        status, data = self.post("/api/lease?seconds=15")
        self.assertTrue(data["ok"])
        self.assertIn(("/wanted?seconds=15&by=kinesync", "POST"), SEEN)

    def test_lease_is_held_by_the_server_and_given_back_by_a_beacon(self):
        status, data = self.post("/api/lease?seconds=120")
        self.assertEqual((status, data["ok"]), (200, True))
        self.assertTrue(self.app.holding)
        self.assertGreater(self.app.hold_until, time.time() + 100)
        self.assertEqual(self.request("POST", "/api/lease?seconds=120")[0], 403)
        self.assertEqual(self.request("POST", "/api/lease?seconds=0",
                                      headers={"Origin": "http://example.com"})[0], 403)
        status, data = self.request("POST", "/api/lease?seconds=0")
        self.assertEqual((status, data["ok"]), (200, True))
        self.assertFalse(self.app.holding)
        self.assertIn(("/wanted?seconds=0&by=kinesync", "POST"), SEEN)

    def test_unknown_part_is_refused(self):
        self.assertEqual(self.post("/api/start?part=toaster")[0], 400)

    def test_board_runs_and_its_result_is_read(self):
        status, data = self.post("/api/board")
        self.assertEqual((status, data["ok"]), (200, True))
        end = time.time() + 15
        while time.time() < end:
            data = self.request("GET", "/api/board")[1]
            if not data["running"]:
                break
            time.sleep(0.1)
        self.assertFalse(data["running"])
        self.assertEqual(data["lines"], ["Note9: focal 560.7 px"])
        self.assertEqual(data["result"]["cameras"][0]["name"], "Note9")

    def test_bodies_and_custom_views_are_passed_on(self):
        status, data = self.request("GET", "/api/bodies")
        self.assertEqual(status, 200)
        self.assertIn("ab12", data["custom"])
        view = json.dumps({"name": "Mine", "body": "cameras", "settings": {"kinect_weight": 0}}).encode()
        self.assertEqual(self.request("POST", "/api/custom?id=zz99", body=view)[0], 403)            # no app header
        self.assertNotIn(("/custom?id=zz99", "POST"), SEEN)
        status, data = self.post("/api/custom?id=ab12", body=view)
        self.assertEqual((status, data["ok"]), (200, True))
        self.assertEqual(json.loads(POSTED["/custom?id=ab12"]), json.loads(view))
        status, data = self.post("/api/custom_drop?id=ab12")
        self.assertEqual((status, data["ok"]), (200, True))
        self.assertIn(("/custom_drop?id=ab12", "POST"), SEEN)

    def test_avatar_is_served_from_the_project_and_kept(self):
        r, body = self.raw("GET", "/avatar/worker.glb")
        self.assertEqual((r.status, body), (200, AVATAR))
        self.assertEqual(r.getheader("Content-Type"), "model/gltf-binary")
        r, body = self.raw("GET", "/avatar/worker.glb", headers={"If-None-Match": r.getheader("ETag")})
        self.assertEqual((r.status, body), (304, b""))

    def test_kinect_sensor_goes_through_the_bridge(self):
        status, data = self.request("GET", "/api/sensor")
        self.assertEqual((status, data["mode"]), (200, "kinect"))
        self.assertEqual(self.post("/api/sensor?mode=toaster")[0], 400)
        self.assertEqual(self.request("POST", "/api/sensor?mode=off")[0], 403)                      # no app header
        self.assertNotIn(("ws:off", "WS"), SEEN)
        status, data = self.post("/api/sensor?mode=off")
        self.assertEqual((status, data["mode"]), (200, "off"))
        self.assertIn(("ws:off", "WS"), SEEN)

    def test_app_files_are_served_and_nothing_else(self):
        status, body = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b"<title>Kinesync</title>", body)
        self.assertEqual(self.request("GET", "/manifest.webmanifest")[0], 200)
        for name in ("app.js", "app.css", "sw.js", "js/stage.js", "js/views.js", "js/feeds.js", "js/posture.js"):
            r, _ = self.raw("GET", "/" + name)
            self.assertEqual(r.status, 200, name)
        self.assertEqual(self.request("GET", "/../kinesync.py")[0], 404)
        self.assertEqual(self.request("GET", "/%2e%2e/kinesync.py")[0], 404)

    def test_rig_state_reads_the_kit_and_its_status_page(self):
        status, data = self.request("GET", "/api/rig")
        self.assertEqual(status, 200)
        self.assertTrue(data["kit"])
        self.assertEqual([h["label"] for h in data["hosts"]], ["PEQCUFA", "KBSATUCR"])
        self.assertEqual([h["key_kept"] for h in data["hosts"]], [True, False])
        self.assertEqual([h["target"] for h in data["hosts"]], [False, True])
        self.assertNotIn("KEPT-IN-RIG-JSON-ONLY", json.dumps(data), "the host keys stay in rig.json")
        self.assertTrue(data["running"])
        self.assertEqual(data["live"]["network"]["host_label"], "KBSATUCR")

    def test_rig_check_runs_the_kits_look_around(self):
        status, data = self.post("/api/rig/check")
        self.assertEqual((status, data["ok"]), (200, True))
        end = time.time() + 20
        while time.time() < end:
            data = self.request("GET", "/api/rig")[1]["check"]
            if not data["running"]:
                break
            time.sleep(0.1)
        self.assertFalse(data["running"])
        self.assertEqual(data["result"]["would_use"], "PEQCUFA")
        self.assertEqual(data["result"]["ssh_block"], "$key = 'x'")
        self.assertEqual(self.request("POST", "/api/rig/check")[0], 403)                          # no app header

    def test_rig_steps_open_the_kits_own_files_only(self):
        self.launched.clear()
        start = os.path.join(self.kit, "Start presentation.cmd")
        status, data = self.post("/api/rig/open?step=start")
        self.assertEqual(status, 200, data)
        self.assertEqual(self.launched[-1], f'cmd /c start "Start presentation" cmd /c "{start}"')
        self.post("/api/rig/open?step=start&host=KBSATUCR")
        self.assertEqual(self.launched[-1], f'cmd /c start "Start presentation KBSATUCR" cmd /c "{start}" --host KBSATUCR')
        self.post("/api/rig/open?step=stop")
        self.assertTrue(self.launched[-1].endswith('Stop presentation.cmd" --keep kinesync'), self.launched[-1])
        self.post("/api/rig/open?step=check_ssh&host=KBSATUCR")
        self.assertTrue(self.launched[-1].endswith('Prepare GPU host.cmd" --host KBSATUCR --only ssh'), self.launched[-1])
        n = len(self.launched)
        for bad in ("step=format", "step=check_ssh", "step=prepare&host=NOTKNOWN", "step=prepare&host=KB%22%26calc",
                    "step=start&host=PEQCUFA%20--root%20C:%5C"):
            self.assertEqual(self.post(f"/api/rig/open?{bad}")[0], 400, bad)
        self.assertEqual(self.request("POST", "/api/rig/open?step=start")[0], 403)               # no app header
        self.assertEqual(len(self.launched), n, "nothing else was opened")

    def test_skeleton_buttons_go_to_the_presentations_computer(self):
        self.windows.clear()
        self.assertEqual(self.post("/api/start?part=skeletons")[0], 200)
        self.assertEqual(self.post("/api/stop?part=skeletons")[0], 200)
        self.assertIn(("/api/start?key=skeletons", "1"), RIG_HEADERS)
        self.assertIn(("/api/stop?key=skeletons", "1"), RIG_HEADERS)
        self.assertEqual(self.windows, [], "nothing was started for PEQCUFA")

    def test_without_a_presentation_skeletons_stay_with_peqcufa(self):
        cfg = dict(self.cfg, rig_status=f"http://127.0.0.1:{free_port()}")
        parts = kinesync.Parts(cfg)
        parts.rig = kinesync.Rig(cfg)
        started = []
        parts.window = lambda title, command, cwd: started.append(title)
        self.assertEqual(parts.rig.active_host(), "")
        self.assertEqual({p["key"]: p for p in parts.status()["parts"]}["skeletons"]["name"], "Camera skeletons (PEQCUFA)")
        parts.start("skeletons")
        self.assertEqual(started, ["Camera skeletons on PEQCUFA"])
        self.assertFalse(parts.rig.state()["running"])

    def test_status_page_buttons_are_passed_on(self):
        status, data = self.post("/api/rig/service?do=start&key=kokoro")
        self.assertEqual((status, data["message"]), (200, "done: /api/start?key=kokoro"))
        self.assertEqual(self.post("/api/rig/service?do=start&key=kinesync")[0], 400)              # not Kinesync itself
        self.assertEqual(self.post("/api/rig/service?do=restart&key=kokoro")[0], 400)
        self.assertEqual(self.post("/api/rig/selftest")[1]["message"], "done: /api/selftest")
        self.assertEqual(self.post("/api/rig/private")[1]["message"], "done: /api/private")
        r, body = self.raw("POST", "/api/rig/speak", headers={"X-Kinesync": "1"})
        self.assertEqual((r.status, r.getheader("Content-Type"), body), (200, "audio/wav", WAV))
        self.assertTrue(all(h == "1" for _, h in RIG_HEADERS), "every request carries the kit's header")
        self.assertEqual(self.request("POST", "/api/rig/private")[0], 403)                          # no app header

    def test_the_headset_reader_is_never_started_twice(self):
        cfg = dict(self.cfg, devices=f"http://127.0.0.1:{free_port()}", rig_status=f"http://127.0.0.1:{free_port()}")
        parts = kinesync.Parts(cfg)
        started, stopped = [], []
        parts.window = lambda title, command, cwd: started.append(title)
        parts.kill = lambda name, like, unless=None: stopped.append(like)
        row = {p["key"]: p for p in parts.status()["parts"]}["devices"]
        self.assertEqual((row["name"], row["running"], row["line"]), ("Headset reader", False, "Not running"))
        self.assertNotIn("waiting", row)
        parts.start("devices")
        self.assertEqual((stopped, started), (["*tracked_devices.py*"], ["Headset reader"]), "a silent copy is stopped first")

    def test_presentation_page_is_served(self):
        status, body = self.request("GET", "/")
        self.assertIn(b'data-tab="presentation"', body)
        self.assertEqual(self.raw("GET", "/js/presentation.js")[0].status, 200)


if __name__ == "__main__":
    unittest.main()
