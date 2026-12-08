# kinescope

A local web app that runs, watches and calibrates the Lift Trainer's body tracking: the Kinect, the phone cameras, the camera skeletons and the headset.

It is part of [konstruct](https://github.com/kamyar94/konstruct) and lives at `Quest3/03_Tools/Kinesync` there. Its script and settings files are named `kinesync.py`, `kinesync.json` and `Start Kinesync.cmd`.

## What it does

A small server on this computer (`kinesync.py`, port 8470) serves an installable web app from `web/`. It also does what a web page cannot do by itself: it starts and stops the tracking parts, runs the board calibration, and passes the page's requests on to the services.

| Page | What it shows and does |
|---|---|
| Setup | Each tracking part with its state, Start and Stop for each or for all, the Kinect sensor on and off, the bodies seen, the headset and the Kinect's floor |
| Camera feeds | A room view of the chosen body on the worker avatar with every camera where it is placed; for each camera its picture with the model's body, the room from the camera's place, and both laid over each other |
| Multiple views | The fused bodies side by side, views of your own (a fused body tuned with sliders, or a camera feed), and template subjects in place of the live person |
| Posture | The chosen body's joint angles (trunk, neck, upper arms, elbows, hips, knees) in the colour bands of the REBA (Rapid Entire Body Assessment) segment scores, with front and side stick figures |
| Calibration | Read the floor board, place the cameras in the Kinect's space again, place the headset again, and the Kinect's height and tilt |
| Presentation | A front for koffer, the presentation kit: its Prepare, Start and Stop in their own windows, its status page's state and buttons, and the GPU computers it knows |

While a presentation runs (koffer's status page answers on port 8490), Setup's camera skeletons start and stop on the presentation's GPU computer through koffer.

The parts it starts, each in its own minimised window, so they keep running when the server stops:

| Part | Address | Started as |
|---|---|---|
| Kinect bridge (kinekt) | `http://127.0.0.1:18500` | `03_Tools/KinectLive/bin/KinectBridge.exe --port 18500 --kinect` |
| Camera service (kamera) | `http://127.0.0.1:8444` | `pose_cams.py` in `03_Tools/PoseCams`, with `pose_python` |
| Camera skeletons (korpus) | `http://127.0.0.1:8452` | the skeleton service's start script in `03_Tools/InstantHMR_Test`, which runs it on the GPU computer through an SSH tunnel |
| Headset reader (korpus) | `http://127.0.0.1:8453` | `tracked_devices.py` in `03_Tools/InstantHMR_Test`, with `model_python` |

- The board calibration runs `03_Tools/InstantHMR_Test/board_verticals.py` with `model_python` and reads its `RESULT` line.
- Stopping the camera skeletons runs the skeleton service's stop script on the GPU computer over SSH, then ends the 8452 tunnel.
- The server holds the camera service's lease (`/wanted`, by `kinesync`) while the page asks for it, so the phones stay on even while the page is hidden.
- The worker avatar is served from konstruct (`03_Tools/KinectLive/assets/worker.glb`); it is not part of this repository.

## Requirements

- Windows.
- Python 3.9 or newer. The server uses the standard library only.
- `tools/make_icons.py` needs `numpy` and `opencv-python`.
- Edge or Chrome, to install the app. The page loads three.js 0.160.0 from `cdn.jsdelivr.net` and its fonts from Google Fonts; the app's service worker keeps them once fetched.
- konstruct's other tools in their folders beside this one: kinekt (`KinectLive`), kamera (`PoseCams`), korpus (`InstantHMR_Test`) and, for the Presentation page, koffer (`PortableRig`).
- Hardware: a Kinect v2, the phones running the camera page, the Quest 3, and a GPU computer reached over SSH for the camera skeletons.

## Run

Double-click `Start Kinesync.cmd`. It starts the server in its own minimised window and opens the app; when the server already runs, it only opens the app. It uses the konstruct Python environment when it is installed, otherwise `python` from the PATH.

The same by hand, from this folder:

```
python kinesync.py --open
```

| Option | Meaning |
|---|---|
| `--config <file>` | Settings file (default: `kinesync.json` beside `kinesync.py`) |
| `--open` | Open the app in the browser once the server runs |

Open `http://127.0.0.1:8470` and install the app from the browser's address bar. Afterwards it opens from the Start menu, and it needs the server running. The server listens on 127.0.0.1 only.

## HTTP endpoints

On `http://127.0.0.1:8470`. A request must name `127.0.0.1:8470` or `localhost:8470` as its host. Every POST must carry the header `X-Kinesync: 1` and, when it has an `Origin`, come from the app's own address. The one exception is `POST /api/lease?seconds=0`, which a closing page sends without headers.

| Method | Path | What it does |
|---|---|---|
| GET | `/`, and the files in `web/` | The app |
| GET | `/api/status` | Each tracking part's state, the skeleton service's views and the cameras |
| GET | `/api/config` | The version and the services' addresses |
| GET | `/api/board` | The board calibration's state, printed lines and result |
| GET | `/api/views`, `/api/bodies` | The skeleton service's `/views` and `/bodies`, passed on |
| GET | `/api/sensor` | The Kinect sensor's state, asked of the bridge over its WebSocket |
| GET | `/api/rig` | koffer's GPU computers (without their host keys), its target, its status page's state and the last look-around |
| GET | `/avatar/worker.glb` | The worker avatar, cached by the browser for a day |
| POST | `/api/start?part=<part>`, `/api/stop?part=<part>` | Starts or stops `bridge`, `cameras`, `skeletons`, `devices`, or `all` |
| POST | `/api/board` | Runs the board calibration (409 while one runs) |
| POST | `/api/place_again?name=<camera>` | Places a camera again (`all` for every camera); passed to the skeleton service |
| POST | `/api/place_vr_again` | Places the headset again; passed to the skeleton service |
| POST | `/api/lease?seconds=<0-600>` | Keeps the phones on for that long; 0 gives them back |
| POST | `/api/sensor?mode=kinect\|off` | Turns the Kinect sensor on or off through the bridge |
| POST | `/api/custom?id=<id>`, `/api/custom_drop?id=<id>` | Sends or drops a view of your own (JSON body up to 64 KB); passed to the skeleton service |
| POST | `/api/rig/check` | Runs koffer's `rig_check.py`, which only looks (409 while one runs) |
| POST | `/api/rig/open?step=<step>&host=<label>` | Opens koffer's `start`, `stop` (with `--keep kinesync`), `prepare` or `check_ssh` in its own window; a host must be one in koffer's `rig.json` |
| POST | `/api/rig/service?do=start\|stop&key=<key>` | Starts again or stops one presentation service (`skeletons`, `kokoro`, `bridge`, `cameras`, `devices`, `markers`) |
| POST | `/api/rig/selftest`, `/api/rig/private`, `/api/rig/speak` | Passed to koffer's status page with its `X-Rig: 1` header |

## Configuration

Settings go in `kinesync.json` beside `kinesync.py`. Copy `kinesync.example.json` to `kinesync.json` and change what differs; a missing key keeps its default. `kinesync.json` is ignored by git.

The one environment variable is `GPU_HOST`, the GPU computer's `user@address` for SSH (for example `set GPU_HOST=me@192.0.2.10`). It is the default of the SSH key below when `kinesync.json` does not set that key.

| Key | Default | Meaning |
|---|---|---|
| `port` | 8470 | The server's port |
| `project` | two folders up | konstruct's `Quest3` folder, where the other tools are found |
| `bridge` | `http://127.0.0.1:18500` | Kinect bridge |
| `cameras` | `http://127.0.0.1:8444` | Camera service |
| `skeletons` | `http://127.0.0.1:8452` | Camera skeleton service (through its tunnel) |
| `devices` | `http://127.0.0.1:8453` | Headset reader |
| `pose_python` | a fixed path | The camera service's `python.exe` |
| `model_python` | a fixed path | The `python.exe` for the board calibration, the headset reader and koffer's look-around |
| the two GPU computer keys | `GPU_HOST`, and a fixed path | The GPU computer's `user@address` for SSH, and the full path of the skeleton service's stop script on it (the two keys after `model_python` in `kinesync.example.json`) |
| `lease_by` | `kinesync` | The name on the camera service's lease |
| `rig` | `<project>/03_Tools/PortableRig` | koffer's folder |
| `rig_status` | `http://127.0.0.1:8490` | koffer's status page |

## Files

| File | What it is |
|---|---|
| `kinesync.py` | The server |
| `Start Kinesync.cmd` | Starts the server minimised and opens the app |
| `kinesync.example.json` | Settings to copy to `kinesync.json` |
| `web/index.html`, `web/app.js`, `web/app.css` | The app's page, its main script and its style |
| `web/js/` | The app's parts: `data.js` (bodies), `stage.js` (the shared 3D canvas), `avatar.js`, `feeds.js`, `views.js`, `posture.js`, `templates.js` (template subjects), `presentation.js` |
| `web/manifest.webmanifest`, `web/sw.js` | The install manifest and the service worker |
| `web/icons/` | The app's icons (`icon.svg` and its PNGs) |
| `tools/make_icons.py` | Draws the PNG icons from the icon's design |
| `tests/test_kinesync.py` | Tests |
| `.gitignore` | Leaves out `kinesync.json` and caches |
| `LICENSE.md` | Licence |

## Tests

From this folder:

```
python -m unittest discover -s tests
```

The tests use unittest. They run the server against stand-in services, including a stand-in Kinect bridge and a stand-in koffer status page; nothing real is started or stopped.

## Licence

All rights reserved. See LICENSE.md.
