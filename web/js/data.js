export const live = { bodies: null, ok: false, at: 0, status: null };
export const BODY_NAMES = { combined_vr: 'Combined + headset', combined: 'Combined', cameras_vr: 'Cameras + headset',
  cameras: 'Cameras only', kinect: 'Kinect only' };
export const BODY_ORDER = ['combined_vr', 'combined', 'cameras_vr', 'cameras', 'kinect'];

const wanted = new Set();
let running = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function need(who, on) {
  if (on) wanted.add(who); else wanted.delete(who);
  if (on && !running) poll();
}
async function poll() {
  running = true;
  while (wanted.size) {
    try {
      const r = await fetch('/api/bodies', { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      live.bodies = await r.json(); live.ok = true; live.at = performance.now();
    } catch (e) { live.ok = false; }
    await sleep(document.hidden ? 500 : 40);
  }
  running = false;
}

// The Kinect's floor, also while it sees nobody
export function floorNow() {
  const b = live.bodies;
  const f = b && (b.floor && b.floor.some(x => x) ? b.floor : b.bodies && b.bodies.kinect && b.bodies.kinect.floor);
  return f || [0, 0, 0, 0];
}
// A body {P, Q, src, floor} by its key, or null
export function bodyOf(key, data = live.bodies) {
  if (!data || !data.bodies) return null;
  if (key === 'auto') { for (const k of BODY_ORDER) { const b = bodyOf(k, data); if (b) return Object.assign(b, { key: k }); } return null; }
  const b = key.startsWith('custom:') ? (data.custom || {})[key.slice(7)] : data.bodies[key];
  if (!b || !Array.isArray(b.P) || b.P.length < 25 || !Array.isArray(b.Q)) return null;
  return { P: b.P, Q: b.Q, src: b.src, floor: b.floor || floorNow(), key };
}
export const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
