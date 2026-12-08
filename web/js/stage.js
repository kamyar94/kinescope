import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const canvas = document.getElementById('stage');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(1);
renderer.setScissorTest(true);
renderer.autoClear = false;
const views = new Set();
export const stats = { frames: 0, drawn: 0, resizes: 0, views };
window.kinesyncStage = stats;
const clip = document.getElementById('main');
let viewBg = new THREE.Color(0x0f151c), lastBgRead = 0;

function readBg(now) {
  if (now - lastBgRead < 1000) return;
  lastBgRead = now;
  const v = getComputedStyle(document.documentElement).getPropertyValue('--view-bg').trim();
  if (v) viewBg = new THREE.Color(v);
}

export function addView({ el, scene, camera, transparent = false, before = null, orbit = false, target = null }) {
  const view = { el, scene, camera, transparent, before, controls: null };
  if (orbit) {
    view.controls = new OrbitControls(camera, el);
    view.controls.enableDamping = true;
    if (target) view.controls.target.copy(target);
  }
  views.add(view);
  return view;
}
document.addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  for (const v of views) if (v.controls && v.el.contains(e.target)) { e.stopPropagation(); return; }
}, { capture: true, passive: true });
export function removeView(view) {
  if (!view) return;
  if (view.controls) view.controls.dispose();
  views.delete(view);
}

// A room scene
export function makeRoom() {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3f4a, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(1, 4, -1);
  scene.add(sun);
  const grid = new THREE.GridHelper(8, 16, 0x4b5a70, 0x243040);
  scene.add(grid);
  const kinect = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.07, 0.07), new THREE.MeshStandardMaterial({ color: 0x2a2f36 }));
  scene.add(kinect);
  return { scene, grid, kinect };
}
export function roomCamera() {
  const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 50);
  camera.position.set(-1.6, 1.4, 0.6);
  return camera;
}

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  readBg(now);
  const dpr = window.devicePixelRatio || 1, cr = canvas.getBoundingClientRect();
  if (cr.width < 1 || cr.height < 1) return;
  const bw = Math.round(cr.width * dpr), bh = Math.round(cr.height * dpr);
  if (canvas.width !== bw || canvas.height !== bh) { renderer.setSize(bw, bh, false); stats.resizes++; }
  const sx = bw / cr.width, sy = bh / cr.height;
  const X = x => Math.round((x - cr.left) * sx), Y = y => Math.round((cr.bottom - y) * sy);
  renderer.setScissor(0, 0, bw, bh);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  const box = clip.getBoundingClientRect();
  stats.frames++; stats.drawn = 0;
  for (const v of views) {
    if (!v.el.isConnected || v.el.offsetParent === null) continue;
    const r = v.el.getBoundingClientRect();
    const left = Math.max(r.left, box.left), right = Math.min(r.right, box.right);
    const top = Math.max(r.top, box.top), bottom = Math.min(r.bottom, box.bottom);
    if (right <= left || bottom <= top || r.width < 2 || r.height < 2) continue;
    const cx = X(left), cy = Y(bottom), cw = X(right) - cx, ch = Y(top) - cy;
    if (cw < 1 || ch < 1) continue;
    if (v.before && v.before(v, r.width, r.height, now) === false) continue;
    if (v.camera.isPerspectiveCamera && !v.camera.userData.fixedProjection) {
      v.camera.aspect = r.width / r.height;
      v.camera.updateProjectionMatrix();
    }
    if (v.controls) v.controls.update();
    const vx = X(r.left), vy = Y(r.bottom);
    renderer.setViewport(vx, vy, X(r.right) - vx, Y(r.top) - vy);
    renderer.setScissor(cx, cy, cw, ch);
    if (!v.transparent) { renderer.setClearColor(viewBg, 1); renderer.clear(); } else renderer.clearDepth();
    renderer.render(v.scene, v.camera);
    stats.drawn++;
  }
}
requestAnimationFrame(frame);
