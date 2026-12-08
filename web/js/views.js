import * as THREE from 'three';
import { addView, removeView, makeRoom, roomCamera } from './stage.js';
import { newAvatar, pose, placeFloor, floorPlane, makeDots, setDots, makeSkeleton, setSkeleton, v3, K, SOURCE_COLOR } from './avatar.js';
import { live, need, bodyOf, floorNow, esc } from './data.js';
import { TEMPLATES, templateAt } from './templates.js';
import { feedTile, cameraList, cameraLine } from './feeds.js';

const LEGEND = { kinect: ['--kinect', 'Kinect'], cams: ['--cams', 'cameras'], vr: ['--vr', 'headset'], comb: ['--comb', 'combined'] };
const BUILT_IN = [
  { key: 'kinect', name: 'Kinect only', legend: ['kinect'] },
  { key: 'cameras', name: 'Cameras only', legend: ['cams'] },
  { key: 'combined', name: 'Combined', legend: ['kinect', 'cams'] },
  { key: 'cameras_vr', name: 'Cameras + headset', legend: ['cams', 'vr'] },
  { key: 'combined_vr', name: 'Combined + headset', legend: ['kinect', 'cams', 'vr'] },
  { key: 'all', name: 'Kinect, cameras and combined overlaid', legend: ['kinect', 'cams', 'comb'], overlay: true },
];

// The fusion's settings as the service starts them
const DEFAULTS = { kinect_weight: 1, phone_seen: 1.0, phone_hidden: 0.15, kinect_tracked: 0.5, kinect_inferred: 0.05, kinect_feet: 0.1,
  weight_rate: 0.25, phone_out: [0.30, 0.50], kinect_out: [0.30, 0.50], stretch: 0.15, smooth_min_hz: 0.7, smooth_beta: 1.5,
  belong_band: [0.35, 0.60], belong_rate: 0.15 };
const pct = v => `${Math.round(v * 100)}%`, cm = v => `${Math.round(v * 100)} cm`, x2 = v => v.toFixed(2), hz = v => `${v.toFixed(1)} Hz`;
const GROUPS = [
  ['How much each joint counts', [
    ['phone_seen', null, 'Camera, joint seen', 'a joint the camera sees itself', 0, 2, 0.05, x2],
    ['phone_hidden', null, 'Camera, joint hidden', 'behind a limb or the trunk, or at the picture edge', 0, 1, 0.01, x2],
    ['kinect_tracked', null, 'Kinect, joint tracked', '', 0, 2, 0.05, x2],
    ['kinect_inferred', null, 'Kinect, joint guessed', '', 0, 1, 0.01, x2],
    ['kinect_feet', null, 'Kinect, feet', 'its weakest joints', 0, 1, 0.01, x2],
    ['weight_rate', null, 'Weight change per step', 'how fast a joint moves to a new source (30 steps a second)', 0.02, 1, 0.01, x2]]],
  ['Disagreement and limits', [
    ['phone_out', 0, 'Camera fades out from', 'a camera far from the other cameras counts less', 0.05, 1, 0.01, cm],
    ['phone_out', 1, 'Camera left out from', '', 0.06, 1.5, 0.01, cm],
    ['kinect_out', 0, 'Kinect fades out from', 'the Kinect far from the cameras counts less', 0.05, 1, 0.01, cm],
    ['kinect_out', 1, 'Kinect left out from', '', 0.06, 1.5, 0.01, cm],
    ['belong_band', 0, 'Camera follows the subject within', 'pelvis from the subject, along the floor', 0.05, 1, 0.01, cm],
    ['belong_band', 1, 'Camera left out beyond', '', 0.06, 1.5, 0.01, cm],
    ['stretch', null, 'Bone length limit', 'bones stay this close to the person\'s own lengths', 0, 0.6, 0.01, pct]]],
  ['Timing and smoothing', [
    ['smooth_min_hz', null, 'Smoothing of slow joints', 'lower is calmer, and later', 0.1, 5, 0.1, hz],
    ['smooth_beta', null, 'Less smoothing when fast', 'cutoff rise per m/s', 0, 6, 0.1, x2],
    ['belong_rate', null, 'Camera fade speed', 'share of the way per step when a camera joins or leaves', 0.02, 1, 0.01, x2],
    ['delay', null, 'Delay', 'how long ago the view shows; 0 uses the service\'s own', 0, 0.8, 0.01, v => v ? `${Math.round(v * 1000)} ms` : 'service']]],
];

const grid = document.getElementById('vgrid');
const subject = document.getElementById('subject');
for (const name of [...Object.keys(TEMPLATES), 'moving']) {
  const o = document.createElement('option');
  o.value = name; o.textContent = name === 'moving' ? 'Template: moving (turns, squats, arm circles)' : `Template: ${name}`;
  subject.append(o);
}
let active = false;
const cards = [], feedCards = [];
let customs = load();
const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {  } },
};
let feedViews = store.get('kinesync.feedViews', []);
if (!Array.isArray(feedViews)) feedViews = [];
const saveFeeds = () => store.set('kinesync.feedViews', feedViews);

const sizeInput = document.getElementById('viewSize');
sizeInput.value = Number(store.get('kinesync.viewSize', 300)) || 300;
const applySize = () => grid.style.setProperty('--card-w', `${sizeInput.value}px`);
applySize();
sizeInput.addEventListener('input', () => { applySize(); checkCols(); store.set('kinesync.viewSize', Number(sizeInput.value)); });
const bigs = store.get('kinesync.largerViews', {}) || {};
function sizeButton(card, key) {
  const b = document.createElement('button');
  b.className = 'small ghost';
  const mark = () => { const on = !!bigs[key]; card.el.classList.toggle('big', on); b.textContent = on ? 'Smaller' : 'Larger'; b.setAttribute('aria-pressed', String(on)); };
  b.addEventListener('click', () => { if (bigs[key]) delete bigs[key]; else bigs[key] = true; store.set('kinesync.largerViews', bigs); mark(); });
  mark();
  return b;
}
const forget = key => { if (bigs[key]) { delete bigs[key]; store.set('kinesync.largerViews', bigs); } };
// A larger card spans two columns
const checkCols = () => grid.classList.toggle('one-col', grid.clientWidth < 2 * (Number(sizeInput.value) || 300) + 12);
new ResizeObserver(checkCols).observe(grid);

function load() {
  try { const v = JSON.parse(localStorage.getItem('kinesync.customViews') || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function save() { try { localStorage.setItem('kinesync.customViews', JSON.stringify(customs)); } catch (e) {  } }
const newId = () => Math.random().toString(36).slice(2, 10);
function fresh(name) {
  return { id: newId(), name, body: 'combined', show: 'avatar', headset: true, wands: true, delay: 0, settings: JSON.parse(JSON.stringify(DEFAULTS)), open: true };
}

async function post(path, body) {
  try {
    const r = await fetch(path, { method: 'POST', cache: 'no-store', headers: { 'X-Kinesync': '1', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
}
function register(c) {
  return post(`/api/custom?id=${encodeURIComponent(c.id)}`, { name: c.name, body: c.body, headset: c.headset, wands: c.wands,
    delay: c.delay || null, settings: c.settings });
}

function templateBody(now) {
  const name = subject.value;
  if (!name) return null;
  const b = name === 'moving' ? templateAt(now / 1000) : TEMPLATES[name];
  return b ? { P: b.P, Q: b.Q, src: b.P.map(() => 'kinect'), floor: b.floor } : null;
}
function cardBody(card, now) {
  const tpl = templateBody(now);
  if (tpl) return tpl;
  return card.custom ? bodyOf(`custom:${card.custom.id}`) : bodyOf(card.def.key);
}

function legendHtml(keys) {
  return keys.map(k => `<span><i style="background:var(${LEGEND[k][0]})"></i>${LEGEND[k][1]}</span>`).join('');
}

async function makeCard(def, custom = null) {
  const el = document.createElement('article');
  el.className = 'vcard' + (custom ? ' custom' : '');
  el.innerHTML = `<header>${custom ? `<input class="name" type="text" aria-label="View name">` : `<span class="title"></span>`}
      <div class="acts"></div></header>
    <div class="view"><div class="note"></div></div>
    <footer><div class="sub"></div><div class="key"></div></footer>`;
  const card = { el, def, custom, view: null, scene: null, rig: null, dots: null, skels: null, line: el.querySelector('.sub'),
    note: el.querySelector('.note'), seen: false, knobsEl: null, cameraSig: '' };
  if (custom) {
    const name = el.querySelector('input.name');
    name.value = custom.name;
    name.addEventListener('change', () => { custom.name = name.value.trim() || 'My view'; changed(card); });
    const acts = el.querySelector('.acts');
    acts.innerHTML = `<button class="small ghost" data-a="settings">Settings</button><button class="small ghost" data-a="copy">Duplicate</button>
      <button class="small ghost danger" data-a="remove">Remove</button>`;
    acts.addEventListener('click', e => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'settings') { custom.open = !custom.open; card.knobsEl.hidden = !custom.open; save(); }
      if (a === 'copy') addCustom(Object.assign(JSON.parse(JSON.stringify(custom)), { id: newId(), name: `${custom.name} (copy)` }));
      if (a === 'remove') removeCustom(card);
    });
    acts.prepend(sizeButton(card, `custom:${custom.id}`));
  } else {
    el.querySelector('.title').textContent = def.name;
    el.querySelector('.acts').append(sizeButton(card, def.key));
  }
  el.querySelector('.key').innerHTML = legendHtml(custom ? ['kinect', 'cams', 'vr'] : def.legend);
  grid.insertBefore(el, grid.querySelector('.addcard'));
  const room = makeRoom();
  card.scene = room.scene; card.grid = room.grid;
  const camera = roomCamera();
  card.view = addView({ el: el.querySelector('.view'), scene: room.scene, camera, orbit: true, target: new THREE.Vector3(0, 0.6, 2.0),
    before: (v, w, h, now) => frame(card, now) });
  await setDisplay(card);
  if (custom) { card.knobsEl = knobs(card); el.append(card.knobsEl); card.knobsEl.hidden = !custom.open; }
  return card;
}

// Avatar or stick figure, by the card's kind and choice
async function setDisplay(card) {
  const s = card.scene;
  if (card.rig) { s.remove(card.rig.avatar); card.rig = null; }
  if (card.skels) { for (const k in card.skels) s.remove(card.skels[k].group); card.skels = null; }
  if (card.dots) { s.remove(card.dots); card.dots = null; }
  if (card.def.overlay) {
    card.skels = { kinect: makeSkeleton(SOURCE_COLOR.kinect), cameras: makeSkeleton(SOURCE_COLOR.cameras), combined: makeSkeleton(SOURCE_COLOR.combined) };
    for (const k in card.skels) s.add(card.skels[k].group);
    return;
  }
  if (card.custom && card.custom.show === 'skeleton') {
    card.skels = { line: makeSkeleton(SOURCE_COLOR.combined) };
    card.skels.line.dots.visible = false;
    s.add(card.skels.line.group);
  } else {
    card.note.textContent = 'Loading the avatar…';
    card.rig = await newAvatar(s);
    card.note.textContent = card.rig ? '' : 'The avatar could not be loaded.';
  }
  card.dots = makeDots();
  s.add(card.dots);
}

function frame(card, now) {
  const live_ok = live.ok;
  let shown = null;
  if (card.def.overlay) {
    const tpl = templateBody(now);
    const bodies = tpl ? { kinect: tpl, cameras: tpl, combined: tpl } : { kinect: bodyOf('kinect'), cameras: bodyOf('cameras'), combined: bodyOf('combined') };
    for (const k in card.skels) setSkeleton(card.skels[k], bodies[k]);
    shown = bodies.combined || bodies.kinect || bodies.cameras;
  } else {
    const body = cardBody(card, now);
    shown = body;
    if (card.rig) { card.rig.avatar.visible = !!body; if (body) placeFloor(card.grid, v3(body.P[K.SpineBase]), pose(card.rig, body)); }
    if (card.skels) { const s = card.skels.line; s.group.visible = !!body; if (body) { setSkeleton(s, body); s.dots.visible = false; } }
    if (card.dots) setDots(card.dots, body);
  }
  if (shown && card.def.overlay) placeFloor(card.grid, v3(shown.P[K.SpineBase]), floorPlane(shown, shown.P.map(v3)));
  if (shown) {
    if (!card.seen) { card.seen = true; card.view.camera.position.add(v3(shown.P[K.SpineBase]).sub(card.view.controls.target)); card.view.controls.target.copy(v3(shown.P[K.SpineBase])); }
    card.view.controls.target.lerp(v3(shown.P[K.SpineBase]), 0.05);
  }
  const line = subject.value ? 'Template subject' : !live_ok ? 'The camera skeleton service is not running.'
    : shown ? '' : card.custom ? 'Waiting for the service to fuse this view (it needs a person in view).' : 'Nobody in this body right now.';
  if (card.line.textContent !== line) card.line.textContent = line;
  if (card.custom && now - (card.lastSig || 0) > 2000) { card.lastSig = now; refreshCameraKnobs(card); }
  return true;
}

// The settings panel of a custom view
function knobs(card) {
  const c = card.custom;
  const el = document.createElement('div');
  el.className = 'knobs';
  el.innerHTML = `<div class="knobgroup"><h3>Sources</h3>
      <div class="knobrow">
        <span class="seg" data-k="body"><button data-v="combined">Combined</button><button data-v="cameras">Cameras only</button></span>
        <label class="switch"><input type="checkbox" data-k="headset"> Headset</label>
        <span class="seg" data-k="show"><button data-v="avatar">Avatar</button><button data-v="skeleton">Stick figure</button></span>
      </div>
      <div class="sources"></div></div>` +
    GROUPS.map(([title, list]) => `<div class="knobgroup"><h3>${esc(title)}</h3>${list.map(k => knobHtml(k)).join('')}</div>`).join('') +
    `<div class="knobrow"><button class="small" data-a="reset">Back to the service's settings</button></div>`;
  for (const seg of el.querySelectorAll('.seg')) {
    const key = seg.dataset.k;
    const mark = () => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', c[key] === b.dataset.v));
    mark();
    seg.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      c[key] = b.dataset.v; mark();
      if (key === 'show') { save(); await setDisplay(card); } else changed(card);
    });
  }
  for (const box of el.querySelectorAll('input[type="checkbox"]')) {
    box.checked = !!c[box.dataset.k];
    box.addEventListener('change', () => { c[box.dataset.k] = box.checked; changed(card); });
  }
  wireRanges(el, card);
  el.querySelector('[data-a="reset"]').addEventListener('click', () => {
    c.settings = JSON.parse(JSON.stringify(DEFAULTS)); c.delay = 0;
    const fresh = knobs(card); card.knobsEl.replaceWith(fresh); card.knobsEl = fresh; card.cameraSig = '';
    changed(card);
  });
  return el;
}
function knobHtml([key, part, label, help, min, max, step]) {
  const id = `${key}${part ?? ''}`;
  return `<div class="knob"><label>${esc(label)}${help ? `<small>${esc(help)}</small>` : ''}</label>
    <input type="range" data-key="${key}" data-part="${part ?? ''}" min="${min}" max="${max}" step="${step}" aria-label="${esc(label)}" data-id="${id}">
    <output></output></div>`;
}
function knobSpec(key, part) {
  for (const [, list] of GROUPS) for (const k of list) if (k[0] === key && String(k[1] ?? '') === String(part)) return k;
  return null;
}
function getVal(c, key, part) {
  if (key === 'delay') return c.delay || 0;
  if (key.startsWith('cam:')) return (c.settings.camera_weights || {})[key.slice(4)] ?? 1;
  const v = c.settings[key] ?? DEFAULTS[key];
  return part === '' ? v : v[Number(part)];
}
function setVal(c, key, part, v) {
  if (key === 'delay') { c.delay = v; return; }
  if (key.startsWith('cam:')) { c.settings.camera_weights = Object.assign({}, c.settings.camera_weights, { [key.slice(4)]: v }); return; }
  if (part === '') { c.settings[key] = v; return; }
  const pair = (c.settings[key] || DEFAULTS[key]).slice();
  pair[Number(part)] = v;
  if (pair[1] <= pair[0]) { if (Number(part) === 0) pair[1] = +(pair[0] + 0.01).toFixed(2); else pair[0] = +(pair[1] - 0.01).toFixed(2); }
  c.settings[key] = pair;
}
function wireRanges(root, card) {
  const c = card.custom;
  for (const r of root.querySelectorAll('input[type="range"]')) {
    const key = r.dataset.key, part = r.dataset.part;
    const fmt = key.startsWith('cam:') || key === 'kinect_weight' ? (v => v ? x2(v) : 'off') : (knobSpec(key, part) || [])[7] || x2;
    const out = r.nextElementSibling;
    const show = () => { const v = getVal(c, key, part); r.value = v; out.textContent = fmt(Number(v)); r.parentElement.classList.toggle('off', Number(v) === 0 && (key.startsWith('cam:') || key === 'kinect_weight')); };
    show();
    r.addEventListener('input', () => { setVal(c, key, part, Number(r.value)); show(); if (key.endsWith('_out') || key === 'belong_band') root.querySelectorAll(`input[data-key="${key}"]`).forEach(o => { o.value = getVal(c, key, o.dataset.part); o.nextElementSibling.textContent = fmt(Number(o.value)); }); changed(card); });
  }
}
// One weight per source
function refreshCameraKnobs(card) {
  const names = ((live.bodies && live.bodies.phones) || []).map(p => p.name);
  const sig = names.join('|');
  if (sig === card.cameraSig || !card.knobsEl) return;
  card.cameraSig = sig;
  const box = card.knobsEl.querySelector('.sources');
  const rows = [['kinect_weight', 'Kinect', 'its body, beside the cameras']].concat(names.map(n => [`cam:${n}`, n, 'camera']));
  box.innerHTML = rows.map(([key, label, help]) => `<div class="knob"><label>${esc(label)}<small>${esc(help)}; 0 leaves it out</small></label>
    <input type="range" data-key="${esc(key)}" data-part="" min="0" max="3" step="0.05" aria-label="${esc(label)} weight"><output></output></div>`).join('');
  wireRanges(box, card);
}

// A changed custom view
function changed(card) {
  save();
  clearTimeout(card.timer);
  card.timer = setTimeout(() => register(card.custom), 250);
}
async function addCustom(c) {
  customs.push(c); save();
  const card = await makeCard({ key: `custom:${c.id}`, name: c.name }, c);
  cards.push(card);
  register(c);
  card.el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function removeCustom(card) {
  customs = customs.filter(c => c !== card.custom); save();
  forget(`custom:${card.custom.id}`);
  post(`/api/custom_drop?id=${encodeURIComponent(card.custom.id)}`);
  removeView(card.view);
  card.el.remove();
  cards.splice(cards.indexOf(card), 1);
}

// A camera feed card
const MODES = [['picture', 'Picture'], ['room', 'From its place'], ['both', 'Both']];
function makeFeedCard(f) {
  const el = document.createElement('article');
  el.className = 'vcard feed';
  el.innerHTML = `<header><select class="small cam" aria-label="Camera"></select>
      <div class="acts"><button class="small ghost danger" data-a="remove">Remove</button></div></header>
    <div class="feedbox"></div>
    <footer><span class="seg" role="group" aria-label="Show">${MODES.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('')}</span>
      <div class="sub"></div></footer>`;
  const card = { el, feed: f, line: el.querySelector('.sub'), sel: el.querySelector('select.cam'), sig: '' };
  card.tile = feedTile(el.querySelector('.feedbox'), { source: f.source, mode: f.mode, fit: true, labels: false });
  el.querySelector('.acts').prepend(sizeButton(card, `feed:${f.id}`));
  const seg = el.querySelector('.seg');
  const mark = () => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === f.mode));
  mark();
  seg.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    f.mode = b.dataset.v; mark(); saveFeeds(); card.tile.set(f.source, f.mode);
  });
  card.sel.addEventListener('change', () => {
    f.source = card.sel.value;
    f.name = (cameraList().find(c => c.source === f.source) || {}).name || f.name;
    saveFeeds(); card.tile.set(f.source, f.mode); refreshFeedCard(card, true);
  });
  el.querySelector('[data-a="remove"]').addEventListener('click', () => removeFeed(card));
  grid.insertBefore(el, grid.querySelector('.addcard'));
  refreshFeedCard(card, true);
  return card;
}
function refreshFeedCard(card, force = false) {
  const list = cameraList(), f = card.feed;
  const sig = list.map(c => `${c.source}=${c.name}`).join('|') + '#' + f.source;
  if (force || sig !== card.sig) {
    card.sig = sig;
    const opts = list.map(c => [c.source, c.name]);
    if (!list.some(c => c.source === f.source)) opts.push([f.source, `${f.name || 'Camera'} (not connected)`]);
    card.sel.innerHTML = opts.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('');
    card.sel.value = f.source;
  }
  const line = cameraLine(f.source);
  if (card.line.textContent !== line) card.line.textContent = line;
}
setInterval(() => { if (active) feedCards.forEach(c => refreshFeedCard(c)); }, 1000);
function addFeed() {
  const list = cameraList(), used = new Set(feedViews.map(f => f.source));
  const cam = list.find(c => !used.has(c.source)) || list[0];
  if (!cam) { window.kinesync.toast('No camera is connected yet.'); return; }
  const f = { id: newId(), source: cam.source, name: cam.name, mode: 'picture' };
  feedViews.push(f); saveFeeds();
  const card = makeFeedCard(f);
  feedCards.push(card);
  card.el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function removeFeed(card) {
  feedViews = feedViews.filter(f => f !== card.feed); saveFeeds();
  forget(`feed:${card.feed.id}`);
  card.tile.dispose();
  card.el.remove();
  feedCards.splice(feedCards.indexOf(card), 1);
}

// Adding a view
function addKind(kind) {
  if (kind === 'feed') addFeed(); else addCustom(fresh(`My view ${customs.length + 1}`));
}
const menu = document.getElementById('addMenu'), addBtn = document.getElementById('addView');
const openMenu = on => { menu.hidden = !on; addBtn.setAttribute('aria-expanded', String(on)); };
addBtn.addEventListener('click', e => { e.stopPropagation(); openMenu(menu.hidden); });
menu.addEventListener('click', e => { const b = e.target.closest('button[data-add]'); if (b) { openMenu(false); addKind(b.dataset.add); } });
document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target)) openMenu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { openMenu(false); addBtn.focus(); } });

const add = document.createElement('div');
add.className = 'addcard';
add.innerHTML = `<b>Add a view</b>
  <button data-add="fused">A fused body<small>pick its sources and tune the fusion</small></button>
  <button data-add="feed">A camera feed<small>its picture, the room from its place, or both</small></button>`;
add.addEventListener('click', e => { const b = e.target.closest('button[data-add]'); if (b) addKind(b.dataset.add); });
grid.append(add);
(async () => {
  for (const def of BUILT_IN) cards.push(await makeCard(def));
  for (const c of customs) cards.push(await makeCard({ key: `custom:${c.id}`, name: c.name }, c));
  for (const f of feedViews) feedCards.push(makeFeedCard(f));
})();

setInterval(() => { if (active) customs.forEach(register); }, 30000);
export function setActive(on) {
  const was = active;
  active = on;
  need('views', on);
  if (on && !was) customs.forEach(register);
}
