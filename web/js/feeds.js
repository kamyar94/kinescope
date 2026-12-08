import * as THREE from 'three';
import { addView, removeView, makeRoom, roomCamera } from './stage.js';
import { newAvatar, pose, placeFloor, makeDots, setDots, cameraFrom, markCameras, v3, K, BONES } from './avatar.js';
import { live, need, bodyOf, BODY_NAMES, BODY_ORDER } from './data.js';

const room = makeRoom();
const marks = new THREE.Group();
room.scene.add(marks);
const dots = makeDots();
room.scene.add(dots);
let rig = null, body = null, lastMarks = 0;
const cams = new Map();                       // source -> camera
const rows = new Map();                       // source -> its row on this page
const tiles = new Set();
const select = document.getElementById('feedBody');
select.innerHTML = `<option value="auto">Best available</option>` + BODY_ORDER.map(k => `<option value="${k}">${BODY_NAMES[k]}</option>`).join('');
try { select.value = localStorage.getItem('kinesync.feedBody') || 'auto'; } catch (e) {  }
select.addEventListener('change', () => { try { localStorage.setItem('kinesync.feedBody', select.value); } catch (e) {  } });

const freeEl = document.getElementById('freeView'), note = document.getElementById('freeNote');
const freeCam = roomCamera();
freeCam.position.set(-2.3, 1.75, -0.4);
let seen = false;
const show = (grid, d, m) => { room.grid.visible = grid; dots.visible = d && !!body; marks.visible = m; };
addView({ el: freeEl, scene: room.scene, camera: freeCam, orbit: true, target: new THREE.Vector3(0, 0.6, 2.0),
  before: (v, w, h, now) => {
    update(now);
    if (body && !seen) { seen = true; const at = v3(body.P[K.SpineBase]); v.camera.position.add(at.clone().sub(v.controls.target)); v.controls.target.copy(at); }
    if (body) v.controls.target.lerp(v3(body.P[K.SpineBase]), 0.05);
    show(true, true, true);
  } });
newAvatar(room.scene).then(r => { rig = r; note.textContent = r ? '' : 'The avatar could not be loaded (03_Tools/KinectLive/assets/worker.glb).'; });

let lastUpdate = 0;
function update(now) {
  if (now === lastUpdate) return;
  lastUpdate = now;
  body = bodyOf(select.value);
  if (rig) {
    rig.avatar.visible = !!body;
    if (body) placeFloor(room.grid, v3(body.P[K.SpineBase]), pose(rig, body));
  }
  setDots(dots, body);
  if (rig && !body) note.textContent = live.ok ? 'Nobody is seen.' : 'The camera skeleton service is not running.';
  else if (rig) note.textContent = '';
  if (now - lastMarks > 1000 && live.bodies) { lastMarks = now; markCameras(marks, live.bodies.phones); }
  const phones = (live.bodies && live.bodies.phones) || [];
  for (const cam of cams.values()) {
    cam.phone = phones.find(x => x.source === cam.source) || null;
    const key = cam.phone && cam.phone.pose ? JSON.stringify(cam.phone.pose) : null;
    if (key !== cam.poseKey) { cam.poseKey = key; cam.camera = key ? cameraFrom(cam.phone.pose) : null; }
  }
  for (const t of tiles) tileUpdate(t);
}

const LABELS = { picture: "Picture and the model's body", room: 'The room from its place', both: 'Both' };

// A camera tile
export function feedTile(host, { source, mode = 'picture', fit = false, labels = true }) {
  const el = document.createElement('div');
  el.className = 'ftile';
  el.innerHTML = '<canvas class="pic"></canvas><div class="over"></div><div class="note"></div>';
  host.append(el);
  const t = { el, host, source, mode, fit, labels, canvas: el.querySelector('canvas'), noteEl: el.querySelector('.note'),
    labelEl: el.querySelector('.over'), shape: '', box: '', drawnImage: null, drawnPhone: undefined };
  t.view = addView({ el, scene: room.scene, camera: freeCam, transparent: mode === 'both',
    before: (v, w, h, now) => {
      update(now);
      const cam = cams.get(t.source);
      if (t.mode === 'picture' || !cam || !cam.camera) return false;
      v.camera = cam.camera;
      v.transparent = t.mode === 'both';
      show(t.mode === 'room', t.mode === 'room', false);
      return true;
    } });
  t.set = (src, m) => {
    t.source = src; t.mode = m; t.drawnImage = null; t.shape = '';
    t.canvas.hidden = m === 'room';
    t.labelEl.textContent = t.labels ? LABELS[m] : '';
    t.labelEl.hidden = !t.labels;
    tileUpdate(t);
  };
  t.dispose = () => { removeView(t.view); tiles.delete(t); el.remove(); };
  tiles.add(t);
  t.set(source, mode);
  const cam = cams.get(source);
  if (cam) startPictures(cam);
  return t;
}

function tileUpdate(t) {
  const cam = cams.get(t.source);
  const p = cam && cam.phone;
  const size = p && p.pose ? p.pose.size : cam && cam.image ? [cam.image.naturalWidth, cam.image.naturalHeight] : [540, 720];
  const shape = `${size[0]}/${size[1]}`;
  if (t.fit) {
    const W = t.host.clientWidth, H = t.host.clientHeight, a = size[0] / size[1];
    let w = W, h = W / a;
    if (h > H) { h = H; w = H * a; }
    const box = `${Math.floor(w)}x${Math.floor(h)}`;
    if (box !== t.box) { t.box = box; t.el.style.width = `${Math.floor(w)}px`; t.el.style.height = `${Math.floor(h)}px`; }
  } else if (shape !== t.shape) { t.shape = shape; t.el.style.aspectRatio = `${size[0]} / ${size[1]}`; }
  const text = !cam || !cam.connected ? 'This camera is not connected'
    : t.mode !== 'room' && !cam.image ? (cam.picNote || 'Waiting for a picture')
    : t.mode !== 'picture' && !cam.camera ? 'Not placed yet' : '';
  if (t.noteEl.textContent !== text) t.noteEl.textContent = text;
  if (t.mode !== 'room' && cam && cam.image && (t.drawnImage !== cam.image || t.drawnPhone !== cam.phone)) draw(t, cam);
}

function draw(t, cam) {
  t.drawnImage = cam.image; t.drawnPhone = cam.phone;
  const img = cam.image, canvas = t.canvas;
  if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) { canvas.width = img.naturalWidth; canvas.height = img.naturalHeight; }
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  g.drawImage(img, 0, 0, W, H);
  const p = cam.phone;
  if (t.mode !== 'picture' || !p || !p.uv || p.uv.length !== 25) return;
  const at = j => [p.uv[j][0] * W, p.uv[j][1] * H];
  const lw = Math.max(2, W / 160);
  g.lineCap = 'round';
  for (const [a, b] of BONES) {
    g.strokeStyle = p.vis[a] && p.vis[b] ? 'rgba(79,214,255,.95)' : 'rgba(79,214,255,.35)';
    g.lineWidth = lw;
    const [x0, y0] = at(a), [x1, y1] = at(b);
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  }
  for (let j = 0; j < 21; j++) {
    const [x, y] = at(j);
    g.fillStyle = p.vis[j] ? '#4fd6ff' : 'rgba(255,255,255,.45)';
    g.beginPath(); g.arc(x, y, lw * 1.4, 0, Math.PI * 2); g.fill();
  }
}

function startPictures(cam) {
  if (cam.loading) return;
  cam.loading = true;
  pictures(cam);
}
function pictures(cam) {
  if (cams.get(cam.source) !== cam) { cam.loading = false; return; }
  let wanted = false;
  for (const t of tiles) if (t.source === cam.source && t.mode !== 'room' && t.el.offsetParent !== null) { wanted = true; break; }
  if (!wanted || !cam.connected || document.hidden) { setTimeout(() => pictures(cam), 400); return; }
  const img = new Image();
  img.onload = () => { cam.image = img; cam.picNote = ''; for (const t of tiles) if (t.source === cam.source) tileUpdate(t); setTimeout(() => pictures(cam), 160); };
  img.onerror = () => { cam.picNote = cam.phone && cam.phone.standby ? 'On standby' : 'No picture right now'; setTimeout(() => pictures(cam), 1000); };
  img.src = `${window.kinesync.cfg.cameras}/camera/${cam.n}.jpg?w=480&t=${Date.now()}`;
}

// The cameras the camera service has, by name, for the camera choice in Multiple views
export function cameraList() {
  return [...cams.values()].filter(c => c.connected).map(c => ({ source: c.source, name: c.name }));
}
export function cameraLine(source) {
  const cam = cams.get(source);
  if (!cam || !cam.connected) return 'not connected';
  const p = cam.phone, bits = [];
  if (p) {
    bits.push(p.standby ? 'on standby' : `${Math.round(p.fps)} pictures/s`);
    bits.push(p.aligned ? (p.placed_by === 'board' ? 'placed from the board' : 'placed') + (p.fit_cm != null && p.fit_cm >= 0 ? `, joints within ${p.fit_cm.toFixed(1)} cm` : '') : 'not placed yet');
    if (p.delay_ms != null) bits.push(`${p.delay_ms} ms behind the Kinect`);
    if (p.focal) bits.push(`lens ${Math.round(p.focal)} px`);
  } else bits.push('the model is not reading this camera yet');
  const s = cam.sensors || {};
  if (s.battery && s.battery.level != null) bits.push(`battery ${s.battery.level}%${s.battery.charging ? ' charging' : ''}`);
  return bits.join(' · ');
}

// One row per connected camera on this page
function makeRow(cam) {
  const el = document.createElement('div');
  el.className = 'camrow';
  el.innerHTML = `<div class="info"><i class="dot"></i><span class="name"></span><span class="meta"></span>
      <div class="acts"><button class="small place">Place again</button></div></div>
    <div class="tiles"><div></div><div></div><div></div></div>`;
  const hosts = el.querySelectorAll('.tiles > div');
  const row = { el, source: cam.source, tiles: ['picture', 'room', 'both'].map((m, i) => feedTile(hosts[i], { source: cam.source, mode: m })) };
  el.querySelector('.place').addEventListener('click', () => window.kinesync.placeAgain(cams.get(row.source).name));
  return row;
}

// The cameras from the app's status
export function syncCameras(list) {
  const box = document.getElementById('camRows');
  const now = (list || []).map((c, i) => ({ ...c, n: i + 1 })).filter(c => c.state !== 'disconnected');
  const on = new Set(now.map(c => c.source));
  for (const c of now) {
    let cam = cams.get(c.source);
    if (!cam) { cam = { source: c.source, image: null, phone: null, camera: null, poseKey: null, picNote: '' }; cams.set(c.source, cam); }
    Object.assign(cam, { n: c.n, name: c.device || c.name, connected: true, sensors: c.sensors || {} });
    startPictures(cam);
    let row = rows.get(c.source);
    if (!row) { row = makeRow(cam); rows.set(c.source, row); box.append(row.el); }
    row.el.querySelector('.name').textContent = cam.name;
    row.el.querySelector('.meta').textContent = cameraLine(c.source);
    const p = cam.phone;
    row.el.querySelector('.dot').className = `dot ${!p ? 'bad' : p.standby ? 'warn' : p.aligned ? 'ok' : 'warn'}`;
  }
  for (const cam of cams.values()) if (!on.has(cam.source)) cam.connected = false;
  for (const [src, row] of rows) if (!on.has(src)) { row.tiles.forEach(t => t.dispose()); row.el.remove(); rows.delete(src); }
  document.getElementById('camEmpty').hidden = now.length > 0;
}

export function setActive(on) {
  need('feeds', on);
}
