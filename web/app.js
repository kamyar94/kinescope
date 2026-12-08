import { live } from './js/data.js';

const $ = s => document.querySelector(s);
const PART_ORDER = ['bridge', 'cameras', 'skeletons', 'devices'];
const CAMERA_TABS = ['feeds', 'views', 'posture', 'calibration'];
const state = { cfg: { cameras: 'http://127.0.0.1:8444', bridge: 'http://127.0.0.1:18500' }, status: null, views: null,
  tab: 'setup', board: null, leased: false, server: true, modules: {}, sensor: null };

async function api(path, post = false) {
  try {
    const r = await fetch(path, post ? { method: 'POST', headers: { 'X-Kinesync': '1' }, cache: 'no-store' } : { cache: 'no-store' });
    let data = null;
    try { data = await r.json(); } catch (e) {  }
    state.server = true;
    return { ok: r.ok, status: r.status, data };
  } catch (e) {
    state.server = false;
    return { ok: false, status: 0, data: null };
  }
}
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : String(k));
  return e;
}
let toastTimer = 0;
function toast(text) {
  const t = $('#toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
}
// A question inside the page
function ask(text, yes = 'Go ahead') {
  return new Promise(resolve => {
    const t = $('#toast');
    t.replaceChildren(el('span', {}, text), ' ',
      el('button', { class: 'small primary', onclick: () => { t.hidden = true; resolve(true); } }, yes), ' ',
      el('button', { class: 'small', onclick: () => { t.hidden = true; resolve(false); } }, 'Cancel'));
    clearTimeout(toastTimer); t.hidden = false;
  });
}
const deg = r => r * 180 / Math.PI;
const vrText = s => { const t = (s || '').replace(/^Headset( and wands)?:\s*/, ''); return t.charAt(0).toUpperCase() + t.slice(1); };
function floorText(f) {
  if (!f || !f.some(x => x)) return 'The Kinect has not found the floor yet.';
  const [a, b, c, d] = f;
  return `The Kinect is ${d.toFixed(2)} m above the floor, tilted ${Math.abs(deg(Math.atan2(c, b))).toFixed(1)}° forward or back and ${Math.abs(deg(Math.atan2(a, b))).toFixed(1)}° to the side.`;
}
function placedText(p) {
  const how = p.placed_by === 'board' ? 'placed from the board' : 'placed';
  return p.fit_cm >= 0 ? `${how}, joints agree within ${p.fit_cm.toFixed(1)} cm` : `${how}, size not refined yet`;
}

async function setTab(tab) {
  if (!document.getElementById(`tab-${tab}`)) tab = 'setup';
  state.tab = tab;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== `tab-${tab}`; });
  if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  lease();
  for (const [name, m] of Object.entries(state.modules)) if (m && m.setActive) m.setActive(name === tab);
  if (['feeds', 'views', 'posture', 'presentation'].includes(tab) && !state.modules[tab]) await loadPage(tab);
}
async function loadPage(tab) {
  const file = { feeds: './js/feeds.js', views: './js/views.js', posture: './js/posture.js',
    presentation: './js/presentation.js' }[tab];
  try {
    if (tab === 'views' && !state.modules.feeds) await loadPage('feeds');
    state.modules[tab] = await import(file);
    state.modules[tab].setActive(state.tab === tab);
    if (tab === 'feeds' && state.status) state.modules.feeds.syncCameras(state.status.cams);
  } catch (e) {
    state.modules[tab] = null;
    const note = tab === 'feeds' ? $('#freeNote') : null;
    const text = tab === 'presentation' ? `The Presentation page could not start (${e.message}).`
      : 'The 3D views could not start: they need the three.js library from the internet (cdn.jsdelivr.net).';
    if (note) note.textContent = text; else toast(text);
  }
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
window.addEventListener('hashchange', () => setTab(location.hash.slice(1)));

async function pollStatus() {
  const r = await api('/api/status');
  if (r.ok && r.data) { state.status = r.data; state.views = r.data.views || null; }
  render();
  if (state.modules.feeds && state.status) state.modules.feeds.syncCameras(state.status.cams);
  setTimeout(pollStatus, 1000);
}
const partOf = key => (state.status?.parts || []).find(p => p.key === key);
function render() { renderLive(); renderParts(); renderCards(); renderCalibration(); }

function renderLive() {
  const s = $('#live');
  if (!state.server) { s.replaceChildren(el('span', {}, el('i', { class: 'dot bad' }), 'Kinesync server not running')); return; }
  const v = state.views, k = partOf('bridge'), sk = partOf('skeletons'), d = partOf('devices');
  const cams = (state.status?.cams || []).filter(c => c.state !== 'disconnected').length;
  const placed = (v?.phones || []).filter(p => p.placed).length;
  const kinectSees = !!(v?.bodies || []).find(b => b.name === 'kinect');
  const item = (cls, text, title) => el('span', { title }, el('i', { class: `dot ${cls}` }), text);
  s.replaceChildren(
    item(k?.running ? (kinectSees ? 'ok' : 'warn') : 'bad', k?.running ? (kinectSees ? 'Kinect sees a person' : 'Kinect') : 'Kinect off'),
    item(cams ? 'ok' : 'bad', `${cams} camera${cams === 1 ? '' : 's'}`),
    item(sk?.running ? (placed ? 'ok' : 'warn') : 'bad', sk?.running ? `${placed} placed` : 'Skeletons off'),
    item(d?.running ? (d.head === 'in use' ? 'ok' : 'warn') : 'bad', 'Headset'));
}
function renderParts() {
  const host = $('#parts');
  const parts = state.status?.parts || [];
  host.replaceChildren(...PART_ORDER.map(key => {
    const p = parts.find(x => x.key === key);
    if (!p) return el('div', { class: 'part' }, el('i', { class: 'dot' }), el('div', { class: 'name' }, key), el('div', { class: 'line' }, '–'), el('span'));
    const cls = p.waiting ? 'warn' : p.running ? 'ok' : p.starting ? 'warn' : 'bad';
    const btn = el('button', { class: 'small', disabled: p.starting || undefined,
      onclick: () => act(p.running ? 'stop' : 'start', key, p.name) }, p.running ? 'Stop' : 'Start');
    return el('div', { class: 'part' }, el('i', { class: `dot ${cls}` }), el('div', { class: 'name' }, p.name),
      el('div', { class: 'line' }, p.line), el('div', { class: 'acts' }, btn));
  }));
}
function renderCards() {
  const v = state.views;
  const bodies = (v?.bodies || []).map(b => b.name);
  const names = { kinect: 'Kinect', cameras: 'cameras', combined: 'combined', cameras_vr: 'cameras with headset', combined_vr: 'combined with headset' };
  $('#bodyLine').textContent = !v ? 'The camera skeleton service is not running.' : bodies.length ? `Seen now: ${bodies.map(n => names[n] || n).join(', ')}.` : 'Nobody is seen.';
  $('#vrLine').textContent = v ? vrText(v.vr) : '–';
  $('#floorLine').textContent = v ? floorText(v.floor) : '–';
  const s = state.sensor;
  $('#sensorLine').textContent = !partOf('bridge')?.running ? 'The Kinect Live bridge is not running; start it above.'
    : !s ? 'The bridge does not answer.' : s.mode === 'off' ? 'Off.' : s.mode === 'kinect' ? (s.available ? 'Streaming.' : (s.note || 'Starting the sensor…')) : `Mode: ${s.mode}.`;
}
async function act(what, key, name) {
  if (what === 'stop' && key === 'all' && !(await ask('Stop every tracking part?', 'Stop all'))) return;
  const r = await api(`/api/${what}?part=${key}`, true);
  toast(r.ok ? `${what === 'start' ? 'Starting' : 'Stopping'} ${name}.` : (r.data?.error || 'That did not work.'));
  setTimeout(async () => { const s = await api('/api/status'); if (s.ok) { state.status = s.data; state.views = s.data.views; render(); } }, 1500);
}
$('#startAll').addEventListener('click', () => act('start', 'all', 'every part'));
$('#stopAll').addEventListener('click', () => act('stop', 'all', 'every part'));

// The Kinect sensor on and off
async function pollSensor() {
  const r = await api('/api/sensor');
  state.sensor = r.ok ? r.data : null;
  renderCards();
  setTimeout(pollSensor, 3000);
}
async function sensor(mode) {
  if (mode === 'off' && !(await ask('Turn the Kinect off? Its body, its colour camera and the trainer\'s body from them stop for every app until the Kinect is turned on again.', 'Turn off'))) return;
  const r = await api(`/api/sensor?mode=${mode}`, true);
  if (r.ok) { state.sensor = r.data; renderCards(); toast(mode === 'off' ? 'The Kinect is off.' : 'The Kinect is on.'); }
  else toast(r.data?.error || 'The Kinect Live bridge did not answer.');
}
$('#sensorOn').addEventListener('click', () => sensor('kinect'));
$('#sensorOff').addEventListener('click', () => sensor('off'));

async function lease() {
  const want = CAMERA_TABS.includes(state.tab);
  if (want) await api('/api/lease?seconds=120', true);
  else if (state.leased) await api('/api/lease?seconds=60', true);
  state.leased = want;
}
setInterval(lease, 30000);
window.addEventListener('pagehide', () => { if (navigator.sendBeacon) navigator.sendBeacon('/api/lease?seconds=0'); });

async function placeAgain(name) {
  if (!(await ask(`Place ${name} again? Its present placement is set aside; right after a board reading it is placed from that reading.`, 'Place again'))) return;
  const r = await api(`/api/place_again?name=${encodeURIComponent(name)}`, true);
  toast(r.data?.message || 'That did not work.');
}
$('#placeAll').addEventListener('click', async () => {
  if (!(await ask('Place every camera again? Their present placements are set aside.', 'Place all again'))) return;
  const r = await api('/api/place_again?name=all', true);
  toast(r.data?.message || 'That did not work.');
});
$('#placeVr').addEventListener('click', async () => {
  if (!(await ask('Place the headset again from the board, as the cameras see it now?', 'Place the headset again'))) return;
  const r = await api('/api/place_vr_again', true);
  toast(r.data?.message || 'That did not work.');
});
$('#boardRun').addEventListener('click', async () => {
  const r = await api('/api/board', true);
  if (r.status === 409) toast('The board is being read already.');
  else if (!r.ok) toast('The board reading could not start.');
  pollBoard();
});
async function pollBoard() {
  const r = await api('/api/board');
  if (r.ok) { state.board = r.data; renderBoard(); }
  if (state.board?.running) setTimeout(pollBoard, 700);
}
const num = (x, digits, unit) => (x === -1 || x === null || x === undefined) ? '–' : `${Number(x).toFixed(digits)}${unit}`;
function renderBoard() {
  const b = state.board, out = $('#boardOut');
  $('#boardRun').disabled = !!b?.running;
  $('#boardRun').textContent = b?.running ? 'Reading the board…' : 'Read the board';
  if (!b || (!b.running && !b.result && !b.lines.length)) { out.replaceChildren(); return; }
  const kids = [];
  if (b.lines.length) kids.push(el('div', { class: 'log' }, b.lines.join('\n')));
  const res = b.result;
  if (res) {
    const when = b.finished ? new Date(b.finished * 1000).toLocaleTimeString() : '';
    kids.push(el('p', { class: 'muted', style: 'margin-top:10px' }, `${res.message}${when ? ` (read at ${when})` : ''}`));
    if (res.cameras.length) {
      kids.push(el('div', { class: 'tablewrap' }, el('table', {},
        el('thead', {}, el('tr', {}, ...['Camera', 'Board', 'Lens', 'Height', 'Tilt sensor off by', 'Turned', 'Moved', 'Placement'].map(h => el('th', {}, h)))),
        el('tbody', {}, ...res.cameras.map(c => el('tr', {},
          el('td', {}, c.name),
          el('td', {}, el('span', { class: `tag ${c.found ? 'ok' : 'warn'}` }, c.found ? 'seen' : 'not seen')),
          el('td', { class: 'num' }, num(c.focal, 1, ' px')),
          el('td', { class: 'num' }, num(c.height_m, 2, ' m')),
          el('td', { class: 'num' }, num(c.sensor_differs_deg, 1, '°')),
          el('td', { class: 'num' }, num(c.turned_deg, 1, '°')),
          el('td', { class: 'num' }, num(c.moved_cm, 0, ' cm')),
          el('td', {}, c.found ? el('span', { class: `tag ${c.place_again ? 'warn' : 'ok'}` }, c.place_again ? 'place again' : 'still placed') : '–')))))));
      const moved = res.cameras.filter(c => c.found && c.place_again);
      if (moved.length) {
        kids.push(el('div', { class: 'result-actions' },
          el('button', { class: 'primary', onclick: async () => {
            const done = [];
            for (const c of moved) { const r = await api(`/api/place_again?name=${encodeURIComponent(c.name)}`, true); if (r.data?.ok) done.push(c.name); }
            toast(done.length ? `Placed again from this reading: ${done.join(', ')}.` : 'None of them could be placed again; is the camera skeleton service running?');
          } }, `Place again the ${moved.length === 1 ? 'camera' : `${moved.length} cameras`} that moved`),
          el('span', { class: 'muted' }, moved.map(c => c.name).join(', '))));
      }
    }
  }
  out.replaceChildren(...kids);
}
function renderCalibration() {
  const v = state.views, rows = $('#placeRows');
  if (!v) rows.replaceChildren(el('p', { class: 'muted' }, 'The camera skeleton service is not running.'));
  else if (!v.phones.length) rows.replaceChildren(el('p', { class: 'muted' }, 'No camera is sending pictures.'));
  else rows.replaceChildren(...v.phones.map(p => el('div', { class: 'row' },
    el('i', { class: `dot ${p.standby ? 'warn' : p.placed ? 'ok' : 'warn'}` }),
    el('span', { class: 'grow' }, el('b', {}, p.name), ' · ', p.standby ? 'on standby' : p.placed ? placedText(p) : (p.seen ? 'sees the person; hold still to place it' : 'does not see the person')),
    el('button', { class: 'small', onclick: () => placeAgain(p.name) }, 'Place again'))));
  $('#placeAll').disabled = !v || !v.phones.length;
  $('#vrStep').textContent = v ? vrText(v.vr) : 'The camera skeleton service is not running.';
  $('#placeVr').disabled = !v;
  $('#floorStep').textContent = v ? floorText(v.floor) : '';
}

window.kinesync = { cfg: state.cfg, placeAgain, toast, live, api, el, ask };
(async () => {
  const c = await api('/api/config');
  if (c.ok && c.data) Object.assign(state.cfg, c.data);
  pollSensor();
  pollStatus();
  pollBoard();
  setTab(location.hash.slice(1) || 'setup');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
