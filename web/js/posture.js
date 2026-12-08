import { live, need, bodyOf, BODY_NAMES, BODY_ORDER } from './data.js';

const J = { SpineBase: 0, SpineMid: 1, Neck: 2, Head: 3, ShoulderLeft: 4, ElbowLeft: 5, WristLeft: 6, HandLeft: 7,
  ShoulderRight: 8, ElbowRight: 9, WristRight: 10, HandRight: 11, HipLeft: 12, KneeLeft: 13, AnkleLeft: 14, FootLeft: 15,
  HipRight: 16, KneeRight: 17, AnkleRight: 18, FootRight: 19, SpineShoulder: 20 };
const BONES = [[3, 2], [2, 20], [20, 1], [1, 0], [20, 4], [4, 5], [5, 6], [6, 7], [20, 8], [8, 9], [9, 10], [10, 11],
  [0, 12], [12, 13], [13, 14], [14, 15], [0, 16], [16, 17], [17, 18], [18, 19]];
const LEFT_SIDE = new Set([4, 5, 6, 7, 12, 13, 14, 15]);

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const reject = (a, n) => sub(a, mul(n, dot(a, n)));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const deg = r => r * 180 / Math.PI;
const between = (a, b) => deg(Math.acos(clamp(dot(norm(a), norm(b)), -1, 1)));
const QRANK = { ok: 0, guess: 1 };
const worstQ = (...q) => q.reduce((m, x) => (QRANK[x] > QRANK[m] ? x : m), 'ok');

// Body frame
function computeAngles(P, Q, U) {
  const st = (...ids) => worstQ(...ids.map(i => Q[i]));
  const Rh = norm(reject(sub(P[J.HipRight], P[J.HipLeft]), U));
  const F = cross(U, Rh);
  const T = sub(P[J.SpineShoulder], P[J.SpineBase]);
  const Ut = norm(T), Rt = norm(reject(Rh, Ut)), Ft = cross(Ut, Rt);
  const trunkSt = st(J.SpineBase, J.SpineMid, J.SpineShoulder, J.HipLeft, J.HipRight);
  const shoulders = norm(reject(sub(P[J.ShoulderRight], P[J.ShoulderLeft]), U));
  const N = sub(P[J.Head], P[J.Neck]);
  const a = {
    trunkFlex: { v: deg(Math.atan2(dot(T, F), dot(T, U))), st: trunkSt },
    trunkSide: { v: deg(Math.atan2(dot(T, Rh), dot(T, U))), st: trunkSt },
    trunkTwist: { v: deg(Math.atan2(dot(cross(Rh, shoulders), U), dot(Rh, shoulders))), st: st(J.ShoulderLeft, J.ShoulderRight, J.HipLeft, J.HipRight) },
    neckFlex: { v: deg(Math.atan2(dot(N, Ft), dot(N, Ut))), st: st(J.Neck, J.Head, J.SpineShoulder) },
    uaFlex: {}, uaAbd: {}, elbow: {}, hipFlex: {}, knee: {}
  };
  for (const [k, sgn, sh, el, wr, hp, kn, an] of [['L', -1, 4, 5, 6, 12, 13, 14], ['R', 1, 8, 9, 10, 16, 17, 18]]) {
    const A = sub(P[el], P[sh]);
    a.uaFlex[k] = { v: deg(Math.atan2(dot(A, Ft), -dot(A, Ut))), st: st(sh, el, J.SpineShoulder, J.SpineBase) };
    a.uaAbd[k] = { v: deg(Math.asin(clamp(dot(norm(A), mul(Rt, sgn)), -1, 1))), st: st(sh, el, J.SpineShoulder) };
    a.elbow[k] = { v: 180 - between(sub(P[sh], P[el]), sub(P[wr], P[el])), st: st(sh, el, wr) };
    const Th = sub(P[kn], P[hp]);
    a.hipFlex[k] = { v: deg(Math.atan2(dot(Th, Ft), -dot(Th, Ut))), st: st(hp, kn, J.SpineBase, J.SpineShoulder) };
    a.knee[k] = { v: 180 - between(sub(P[hp], P[kn]), sub(P[an], P[kn])), st: st(hp, kn, an) };
  }
  return a;
}
const BAND = {
  trunkFlex: v => (v > 60 ? 'bad' : v > 20 || v < -20 ? 'warn' : 'good'),
  trunkSide: v => (Math.abs(v) > 10 ? 'warn' : 'good'),
  trunkTwist: v => (Math.abs(v) > 10 ? 'warn' : 'good'),
  neckFlex: v => (v > 20 || v < -5 ? 'warn' : 'good'),
  uaFlex: v => (v > 90 ? 'bad' : v > 45 ? 'warn' : 'good'),
  uaAbd: v => (v > 20 ? 'warn' : 'good'),
  elbow: v => (v >= 60 && v <= 100 ? 'good' : 'warn'),
  hipFlex: () => 'neutral',
  knee: v => (v > 60 ? 'bad' : v > 30 ? 'warn' : 'good'),
};
const bandOf = (key, r) => (r ? BAND[key](r.v) : 'neutral');
const RANK = { neutral: 0, good: 1, warn: 2, bad: 3 };
const worst = (...b) => b.reduce((m, x) => (RANK[x] > RANK[m] ? x : m), 'neutral');
const MEASURES = [
  { key: 'trunkFlex', label: 'Trunk flexion', hint: '+ forward' },
  { key: 'trunkSide', label: 'Trunk side bend', dir: ['L', 'R'] },
  { key: 'trunkTwist', label: 'Trunk twist', dir: ['R', 'L'] },
  { key: 'neckFlex', label: 'Neck flexion', hint: 'relative to the trunk, + forward' },
  { key: 'uaFlex', label: 'Upper arm flexion', paired: true, hint: 'relative to the trunk' },
  { key: 'uaAbd', label: 'Upper arm abduction', paired: true },
  { key: 'elbow', label: 'Elbow flexion', paired: true },
  { key: 'hipFlex', label: 'Hip flexion', paired: true, hint: 'thigh relative to the trunk' },
  { key: 'knee', label: 'Knee flexion', paired: true },
];

const rowsEl = document.getElementById('angleRows'), cells = {};
for (const m of MEASURES) {
  const tr = document.createElement('tr');
  const name = `<td>${m.label}${m.hint ? `<small>${m.hint}</small>` : ''}</td>`;
  const cell = id => `<span class="val" id="a-${id}"><b class="chip"></b><span>–</span></span>`;
  tr.innerHTML = m.paired ? `${name}<td class="num">${cell(m.key + 'L')}</td><td class="num">${cell(m.key + 'R')}</td>`
    : `${name}<td class="num" colspan="2">${cell(m.key)}</td>`;
  rowsEl.append(tr);
}
for (const el of rowsEl.querySelectorAll('.val')) cells[el.id.slice(2)] = { root: el, chip: el.querySelector('.chip'), text: el.querySelector('span') };
const fmt = (m, v) => (m.dir ? (Math.abs(v) < 0.5 ? '0°' : `${Math.abs(v).toFixed(0)}° ${v > 0 ? m.dir[1] : m.dir[0]}`) : `${v.toFixed(0)}°`);
function setCell(id, m, r) {
  const c = cells[id];
  c.root.classList.toggle('gone', !r);
  c.root.classList.toggle('low', !!r && r.st === 'guess');
  c.root.title = !r ? '' : r.st === 'guess' ? 'Uses a joint no source sees directly' : '';
  c.text.textContent = r ? fmt(m, r.v) : '–';
  c.chip.className = 'chip ' + (r ? BAND[m.key](r.v) : '');
}
function updateTable(a) {
  for (const m of MEASURES) {
    if (m.paired) { setCell(m.key + 'L', m, a && a[m.key].L); setCell(m.key + 'R', m, a && a[m.key].R); }
    else setCell(m.key, m, a && a[m.key]);
  }
}

// Drawing, in the page's own colours
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
let COLORS = {};
function readColors() { COLORS = { good: css('--ok'), warn: css('--warn'), bad: css('--bad'), neutral: css('--muted'), line: css('--line-strong'), text: css('--text'), bg: css('--surface') }; }
function fit(c) {
  const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: r.width, h: r.height };
}
function jointBands(a) {
  const b = new Array(25).fill('neutral');
  if (!a) return b;
  b[0] = b[1] = b[20] = worst(bandOf('trunkFlex', a.trunkFlex), bandOf('trunkSide', a.trunkSide), bandOf('trunkTwist', a.trunkTwist));
  b[2] = b[3] = bandOf('neckFlex', a.neckFlex);
  b[4] = worst(bandOf('uaFlex', a.uaFlex.L), bandOf('uaAbd', a.uaAbd.L));
  b[8] = worst(bandOf('uaFlex', a.uaFlex.R), bandOf('uaAbd', a.uaAbd.R));
  b[5] = bandOf('elbow', a.elbow.L); b[9] = bandOf('elbow', a.elbow.R);
  b[13] = bandOf('knee', a.knee.L); b[17] = bandOf('knee', a.knee.R);
  return b;
}
function boneBand(i, j, b) {
  const has = (x, y) => (i === x && j === y) || (i === y && j === x);
  if (has(3, 2) || has(2, 20)) return b[2];
  if (has(20, 1) || has(1, 0)) return b[0];
  if (has(4, 5)) return b[4]; if (has(8, 9)) return b[8];
  if (has(5, 6)) return b[5]; if (has(9, 10)) return b[9];
  if (has(13, 14)) return b[13]; if (has(17, 18)) return b[17];
  return 'neutral';
}
function label(ctx, x, y, text, band, align) {
  ctx.font = '600 12px Inter, "Segoe UI", system-ui, sans-serif';
  const w = ctx.measureText(text).width + 12, h = 20;
  const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
  ctx.fillStyle = COLORS.bg; ctx.strokeStyle = COLORS[band] || COLORS.neutral; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(left, y - h / 2, w, h, 5); ctx.fill(); ctx.stroke();
  ctx.fillStyle = COLORS.text; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillText(text, left + 6, y + 0.5);
}
function drawSkeleton(ctx, pts, Q, bands, depthOf) {
  ctx.lineCap = 'round';
  const order = BONES.slice();
  if (depthOf) order.sort((p, q) => depthOf(q) - depthOf(p));
  for (const bone of order) {
    const [i, j] = bone;
    const guess = Q[i] !== 'ok' || Q[j] !== 'ok', far = depthOf ? depthOf(bone) > 0 : false;
    ctx.strokeStyle = COLORS[boneBand(i, j, bands)];
    ctx.globalAlpha = (guess ? 0.55 : 1) * (far ? 0.45 : 1);
    ctx.lineWidth = guess ? 3 : 5;
    ctx.setLineDash(guess ? [6, 5] : []);
    ctx.beginPath(); ctx.moveTo(pts[i][0], pts[i][1]); ctx.lineTo(pts[j][0], pts[j][1]); ctx.stroke();
  }
  ctx.setLineDash([]);
  for (let k = 0; k < 21; k++) {
    ctx.globalAlpha = Q[k] === 'ok' ? 1 : 0.6;
    ctx.beginPath(); ctx.arc(pts[k][0], pts[k][1], k === 3 ? 9 : 5, 0, Math.PI * 2);
    ctx.fillStyle = COLORS[bands[k]]; ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function floorLine(ctx, w, y) {
  ctx.strokeStyle = COLORS.line; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
}
const angleText = (r, prefix = '') => (r ? `${prefix}${r.v.toFixed(0)}°` : null);
function drawFront(v, sel, a, mirror) {
  const { ctx, w, h } = v;
  ctx.clearRect(0, 0, w, h);
  const floorY = h - 28, scale = (h - 70) / 2.0;
  floorLine(ctx, w, floorY);
  if (!sel) return;
  const { P, Q, ground } = sel;
  const H = norm(reject([1, 0, 0], ground.U));
  const baseX = dot(P[0], H);
  const toScreen = p => { const x = dot(p, H) - baseX; return [w / 2 + (mirror ? x : -x) * scale, floorY - ground.height(p) * scale]; };
  const pts = P.map(toScreen), bands = jointBands(a), sb = pts[0];
  drawSkeleton(ctx, pts, Q, bands);
  if (!a) return;
  const at = (k, r, band, dx, dy = 0) => {
    const t = angleText(r); if (!t) return;
    const side = pts[k][0] >= sb[0] ? 'left' : 'right';
    label(ctx, pts[k][0] + (side === 'left' ? dx : -dx), pts[k][1] + dy, t, band, side);
  };
  at(4, a.uaFlex.L, bands[4], 14, -14); at(8, a.uaFlex.R, bands[8], 14, -14);
  at(5, a.elbow.L, bands[5], 14); at(9, a.elbow.R, bands[9], 14);
  at(13, a.knee.L, bands[13], 14); at(17, a.knee.R, bands[17], 14);
  const neck = angleText(a.neckFlex, 'Neck '); if (neck) label(ctx, pts[3][0], pts[3][1] - 26, neck, bands[2], 'center');
  const trunk = angleText(a.trunkFlex, 'Trunk '); if (trunk) label(ctx, sb[0] + 12, pts[1][1], trunk, bands[0], 'left');
}
function drawSide(v, sel, a) {
  const { ctx, w, h } = v;
  ctx.clearRect(0, 0, w, h);
  const floorY = h - 18, scale = (h - 44) / 2.0;
  floorLine(ctx, w, floorY);
  if (!sel) return;
  const { P, Q, ground } = sel, U = ground.U;
  const Rh = norm(reject(sub(P[16], P[12]), U)), F = cross(U, Rh), base = P[0];
  const toScreen = p => [w / 2 + dot(sub(p, base), F) * scale, floorY - ground.height(p) * scale];
  const pts = P.map(toScreen), bands = jointBands(a), sb = pts[0];
  drawSkeleton(ctx, pts, Q, bands, ([i, j]) => (LEFT_SIDE.has(i) || LEFT_SIDE.has(j) ? 1 : -1));
  if (!a) return;
  const ss = pts[20], r = Math.max(28, Math.hypot(ss[0] - sb[0], ss[1] - sb[1]) * 0.45);
  const a0 = -Math.PI / 2, a1 = Math.atan2(ss[1] - sb[1], ss[0] - sb[0]);
  ctx.strokeStyle = COLORS[bands[0]]; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(sb[0], sb[1], r, Math.min(a0, a1), Math.max(a0, a1)); ctx.stroke();
  label(ctx, sb[0] - 12, sb[1] - r - 10, `Trunk ${a.trunkFlex.v.toFixed(0)}°`, bands[0], 'right');
}

const select = document.getElementById('postureBody'), mirror = document.getElementById('mirror');
select.innerHTML = `<option value="auto">Best available</option>` + BODY_ORDER.map(k => `<option value="${k}">${BODY_NAMES[k]}</option>`).join('');
try { select.value = localStorage.getItem('kinesync.postureBody') || 'auto'; } catch (e) {  }
select.addEventListener('change', () => { try { localStorage.setItem('kinesync.postureBody', select.value); } catch (e) {  } });
const front = document.getElementById('frontCanvas'), side = document.getElementById('sideCanvas'), note = document.getElementById('postureNote');
let active = false, lastTable = 0;

function ground(body) {
  const f = body.floor || [0, 0, 0, 0], n = [f[0], f[1], f[2]];
  if (len(n) > 0.5) { const U = norm(n); return { U, height: p => dot(U, p) + f[3] }; }
  const floorY = Math.min(body.P[15][1], body.P[19][1]) - 0.03;
  return { U: [0, 1, 0], height: p => p[1] - floorY };
}
function tick(now) {
  requestAnimationFrame(tick);
  if (!active || document.hidden) return;
  readColors();
  const body = bodyOf(select.value);
  let sel = null, a = null;
  if (body) {
    const Q = body.Q.map(q => (q === 'ok' ? 'ok' : 'guess'));
    const g = ground(body);
    a = computeAngles(body.P, Q, g.U);
    sel = { P: body.P, Q, ground: g };
  }
  drawFront(fit(front), sel, a, mirror.checked);
  drawSide(fit(side), sel, a);
  note.textContent = body ? '' : !live.ok ? 'The camera skeleton service is not running.' : 'Nobody is seen.';
  if (now - lastTable > 150) { lastTable = now; updateTable(a); }
}
requestAnimationFrame(tick);
export function setActive(on) { active = on; need('posture', on); }
