import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

export const K = { SpineBase: 0, SpineMid: 1, Neck: 2, Head: 3, ShoulderLeft: 4, ElbowLeft: 5, WristLeft: 6, HandLeft: 7,
  ShoulderRight: 8, ElbowRight: 9, WristRight: 10, HandRight: 11, HipLeft: 12, KneeLeft: 13, AnkleLeft: 14, FootLeft: 15,
  HipRight: 16, KneeRight: 17, AnkleRight: 18, FootRight: 19, SpineShoulder: 20 };
export const BONES = [[3, 2], [2, 20], [20, 1], [1, 0], [20, 4], [4, 5], [5, 6], [6, 7], [20, 8], [8, 9], [9, 10], [10, 11],
  [0, 12], [12, 13], [13, 14], [14, 15], [0, 16], [16, 17], [17, 18], [18, 19]];
export const SOURCE_COLOR = { kinect: 0x3fcf8e, cameras: 0x4fd6ff, vr: 0xc77dff, combined: 0xf5b942 };

const CHAIN = [
  ['Spine', 'Spine1', K.SpineBase, K.SpineMid],
  ['Spine2', 'Neck', K.SpineMid, K.SpineShoulder],
  ['Neck', 'Head', K.SpineShoulder, K.Neck, null, 'head'],
  ['Head', 'HeadTop_End', K.Neck, K.Head, null, 'head'],
  ['LeftArm', 'LeftForeArm', K.ShoulderLeft, K.ElbowLeft, K.WristLeft, 'arm'],
  ['LeftForeArm', 'LeftHand', K.ElbowLeft, K.WristLeft],
  ['RightArm', 'RightForeArm', K.ShoulderRight, K.ElbowRight, K.WristRight, 'arm'],
  ['RightForeArm', 'RightHand', K.ElbowRight, K.WristRight],
  ['LeftUpLeg', 'LeftLeg', K.HipLeft, K.KneeLeft, K.AnkleLeft, 'leg'],
  ['LeftLeg', 'LeftFoot', K.KneeLeft, K.AnkleLeft],
  ['LeftFoot', 'LeftToeBase', K.AnkleLeft, K.FootLeft],
  ['RightUpLeg', 'RightLeg', K.HipRight, K.KneeRight, K.AnkleRight, 'leg'],
  ['RightLeg', 'RightFoot', K.KneeRight, K.AnkleRight],
  ['RightFoot', 'RightToeBase', K.AnkleRight, K.FootRight],
];
const HEAD_FOLLOW = 0.6, SMOOTH = 0.5, CHEST_TWIST_MAX = THREE.MathUtils.degToRad(35);

export const v3 = p => new THREE.Vector3(p[0], p[1], p[2]);
const frame = (right, up) => {
  const u = up.clone().normalize(), r = right.clone().sub(u.clone().multiplyScalar(right.dot(u))).normalize();
  const f = new THREE.Vector3().crossVectors(r, u);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, f));
};

let gltfPromise = null;
export function loadAvatar() {
  if (!gltfPromise) {
    gltfPromise = new Promise(resolve => new GLTFLoader().load('/avatar/worker.glb', gltf => {
      gltf.scene.traverse(o => { if (o.isMesh) { o.frustumCulled = false; o.material.side = THREE.DoubleSide; } });
      resolve(gltf);
    }, undefined, () => resolve(null)));
  }
  return gltfPromise;
}

// One avatar to pose
export async function newAvatar(scene) {
  const gltf = await loadAvatar();
  if (!gltf) return null;
  const rig = makeRig(clone(gltf.scene));
  rig.avatar.visible = false;
  scene.add(rig.avatar);
  return rig;
}

function makeRig(avatar) {
  const rig = { avatar, hips: null, bones: {}, rest: {}, restHipsFrame: null, restHipsQ: null,
    baseScale: avatar.scale.x, restLegs: 0, sizeRatio: 0, chestTwist: 0 };
  const { bones, rest } = rig;
  const find = n => avatar.getObjectByName('mixamorig1:' + n) || avatar.getObjectByName('mixamorig1' + n);
  const hips = rig.hips = find('Hips');
  for (const [b, c] of CHAIN) { bones[b] = find(b); bones[c] = bones[c] || find(c); }
  for (const n of ['LeftUpLeg', 'RightUpLeg', 'Spine', 'LeftToeBase', 'RightToeBase']) bones[n] = bones[n] || find(n);
  avatar.updateMatrixWorld(true);
  const pos = o => o.getWorldPosition(new THREE.Vector3());
  const hipRight = pos(bones.RightUpLeg).sub(pos(bones.LeftUpLeg)), hipUp = pos(bones.Spine).sub(pos(hips));
  rig.restHipsFrame = frame(hipRight, hipUp);
  rig.restHipsQ = hips.getWorldQuaternion(new THREE.Quaternion());
  const forward = new THREE.Vector3().crossVectors(hipUp.clone().normalize(), hipRight.clone().normalize()).normalize();
  for (const [b, c, , , , kind] of CHAIN) {
    const dir = pos(bones[c]).sub(pos(bones[b])).normalize();
    let bend = null;
    if (kind === 'leg') bend = new THREE.Vector3().crossVectors(dir, forward.clone().negate()).normalize();
    if (kind === 'arm') bend = new THREE.Vector3().crossVectors(dir, forward).normalize();
    rest[b] = { dir, q: bones[b].getWorldQuaternion(new THREE.Quaternion()), bend, current: null };
  }
  rig.restLegs = (pos(bones.LeftUpLeg).distanceTo(pos(bones.LeftLeg)) + pos(bones.LeftLeg).distanceTo(pos(bones.LeftFoot))
                + pos(bones.RightUpLeg).distanceTo(pos(bones.RightLeg)) + pos(bones.RightLeg).distanceTo(pos(bones.RightFoot))) / 2;
  rest.Spine2.chestFrame = frame(pos(bones.RightArm).sub(pos(bones.LeftArm)), pos(bones.Neck).sub(pos(bones.Spine2)));
  const upW = new THREE.Vector3(0, 1, 0).applyQuaternion(avatar.getWorldQuaternion(new THREE.Quaternion()));
  for (const f of ['LeftFoot', 'RightFoot']) {
    const h = rest[f].dir.clone().projectOnPlane(upW).normalize();
    rest[f].sole = frame(new THREE.Vector3().crossVectors(h, upW), upW);
  }
  for (const [b] of CHAIN) rest[b].parentInv = bones[b].parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  return rig;
}

function setWorldQuaternion(obj, q) {
  const parentQ = obj.parent.getWorldQuaternion(new THREE.Quaternion());
  obj.quaternion.copy(parentQ.invert().multiply(q));
  obj.updateMatrixWorld(true);
}

// The floor plane n·x + w = 0 from the Kinect, or under the lowest foot when it is unknown
export function floorPlane(body, P) {
  const f = body.floor || [0, 0, 0, 0];
  let n = new THREE.Vector3(f[0], f[1], f[2]), w = f[3];
  if (n.length() < 0.5) { n = new THREE.Vector3(0, 1, 0); w = -Math.min(P[K.FootLeft].y, P[K.FootRight].y) + 0.03; }
  return { n: n.normalize(), w };
}
// A floor grid laid on the floor plane under a point
export function placeFloor(grid, point, plane) {
  const base = point.clone();
  grid.position.copy(base.sub(plane.n.clone().multiplyScalar(plane.n.dot(base) + plane.w)));
  grid.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), plane.n);
}

export function pose(rig, body) {
  const { avatar, hips, bones, rest } = rig;
  const P = body.P.map(v3);
  const legsSeen = [K.HipLeft, K.KneeLeft, K.AnkleLeft, K.HipRight, K.KneeRight, K.AnkleRight].every(k => body.Q[k] === 'ok');
  if (legsSeen && rig.restLegs > 0) {
    const legs = (P[K.HipLeft].distanceTo(P[K.KneeLeft]) + P[K.KneeLeft].distanceTo(P[K.AnkleLeft])
                + P[K.HipRight].distanceTo(P[K.KneeRight]) + P[K.KneeRight].distanceTo(P[K.AnkleRight])) / 2;
    const ratio = Math.min(1.3, Math.max(0.7, legs / rig.restLegs));
    rig.sizeRatio = rig.sizeRatio ? rig.sizeRatio * 0.97 + ratio * 0.03 : ratio;
    avatar.scale.setScalar(rig.baseScale * rig.sizeRatio);
    avatar.updateMatrixWorld(true);
  }
  const target = frame(P[K.HipRight].clone().sub(P[K.HipLeft]), P[K.SpineMid].clone().sub(P[K.SpineBase]));
  const hq = target.multiply(rig.restHipsFrame.clone().invert()).multiply(rig.restHipsQ);
  setWorldQuaternion(hips, hips.getWorldQuaternion(new THREE.Quaternion()).slerp(hq, SMOOTH));
  hips.position.copy(hips.parent.worldToLocal(P[K.SpineBase].clone()));
  hips.updateMatrixWorld(true);
  for (const [b, , from, to, next, kind] of CHAIN) {
    const bone = bones[b], r = rest[b];
    const carry = bone.parent.getWorldQuaternion(new THREE.Quaternion()).multiply(r.parentInv);
    const q = carry.clone().multiply(r.q);
    const have = r.dir.clone().applyQuaternion(carry);
    let want = P[to].clone().sub(P[from]);
    if (want.lengthSq() < 1e-6) continue;
    want.normalize();
    if (kind === 'head') want = have.clone().lerp(want, HEAD_FOLLOW).normalize();
    let goal = new THREE.Quaternion().setFromUnitVectors(have, want).multiply(q);
    if (r.chestFrame) {
      const up = P[K.SpineShoulder].clone().sub(P[K.SpineMid]), u = up.clone().normalize();
      const hipsSide = P[K.HipRight].clone().sub(P[K.HipLeft]).projectOnPlane(u).normalize();
      const side = P[K.ShoulderRight].clone().sub(P[K.ShoulderLeft]).projectOnPlane(u).normalize();
      let twist = 0;
      if (body.Q[K.ShoulderLeft] === 'ok' && body.Q[K.ShoulderRight] === 'ok' && side.lengthSq() > 0.5 && hipsSide.lengthSq() > 0.5)
        twist = Math.atan2(new THREE.Vector3().crossVectors(hipsSide, side).dot(u), hipsSide.dot(side));
      twist = Math.max(-CHEST_TWIST_MAX, Math.min(CHEST_TWIST_MAX, twist));
      rig.chestTwist += (twist - rig.chestTwist) * 0.2;
      if (up.length() > 0.05 && hipsSide.lengthSq() > 0.5)
        goal = frame(hipsSide.clone().applyAxisAngle(u, rig.chestTwist), up).multiply(r.chestFrame.clone().invert()).multiply(r.q.clone());
    }
    if (r.sole) {
      const fl = floorPlane(body, P).n, hipsSide = P[K.HipRight].clone().sub(P[K.HipLeft]).projectOnPlane(fl).normalize();
      const forward = new THREE.Vector3().crossVectors(fl, hipsSide).normalize();
      const measured = P[to].clone().sub(P[from]).projectOnPlane(fl);
      let heading = forward;
      if (body.Q[to] === 'ok' && measured.lengthSq() > 1e-4 && measured.normalize().angleTo(forward) < THREE.MathUtils.degToRad(40)) heading = measured;
      goal = frame(new THREE.Vector3().crossVectors(heading, fl), fl).multiply(r.sole.clone().invert()).multiply(r.q.clone());
      want = r.dir.clone().applyQuaternion(goal.clone().multiply(r.q.clone().invert()));
    }
    if (r.bend && next != null) {
      const bendWant = new THREE.Vector3().crossVectors(P[to].clone().sub(P[from]), P[next].clone().sub(P[to]));
      if (bendWant.length() > 0.02) {
        const axis = want, haveAxis = r.bend.clone().applyQuaternion(goal.clone().multiply(r.q.clone().invert()));
        const a = haveAxis.projectOnPlane(axis).normalize(), w = bendWant.normalize().projectOnPlane(axis).normalize();
        const angle = Math.atan2(new THREE.Vector3().crossVectors(a, w).dot(axis), a.dot(w));
        goal = new THREE.Quaternion().setFromAxisAngle(axis, angle).multiply(goal);
      }
    }
    r.current = r.current ? r.current.slerp(goal, SMOOTH) : goal;
    setWorldQuaternion(bone, r.current);
  }
  return floorPlane(body, P);
}

const dotGeo = new THREE.SphereGeometry(0.022, 10, 8);
const mats = {};
const mat = color => mats[color] || (mats[color] = new THREE.MeshBasicMaterial({ color }));
export function makeDots(color = null) {
  const g = new THREE.Group();
  for (let k = 0; k < 21; k++) g.add(new THREE.Mesh(dotGeo, mat(color ?? SOURCE_COLOR.kinect)));
  g.userData.color = color;
  return g;
}
export function setDots(g, body, fallback = 'kinect') {
  g.visible = !!body;
  if (!body) return;
  g.children.forEach((d, k) => {
    const p = body.P[k];
    d.position.set(p[0], p[1], p[2]);
    if (g.userData.color == null) {
      const s = body.src ? body.src[k] : fallback;
      d.material = mat(s === 'headset' || s === 'wand' ? SOURCE_COLOR.vr : s === 'kinect' ? SOURCE_COLOR.kinect : SOURCE_COLOR.cameras);
    }
    d.scale.setScalar(body.Q[k] === 'ok' ? 1 : 0.6);
  });
}
// A stick figure in one colour
export function makeSkeleton(color) {
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(BONES.length * 6), 3)),
    new THREE.LineBasicMaterial({ color }));
  lines.frustumCulled = false;
  const dots = makeDots(color), group = new THREE.Group();
  group.add(lines, dots);
  return { group, lines, dots };
}
export function setSkeleton(s, body) {
  s.group.visible = !!body;
  if (!body) return;
  const pos = s.lines.geometry.attributes.position;
  BONES.forEach(([i, j], n) => { pos.setXYZ(2 * n, ...body.P[i]); pos.setXYZ(2 * n + 1, ...body.P[j]); });
  pos.needsUpdate = true;
  setDots(s.dots, body);
}

// A camera of the room from a placed camera
export function cameraFrom(model) {
  const [w, h] = model.size, k = model.K, near = 0.05, far = 50;
  const cam = new THREE.PerspectiveCamera();
  cam.projectionMatrix.set(2 * k[0][0] / w, 0, 1 - 2 * k[0][2] / w, 0,
                           0, 2 * k[1][1] / h, 2 * k[1][2] / h - 1, 0,
                           0, 0, -(far + near) / (far - near), -2 * far * near / (far - near),
                           0, 0, -1, 0);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  cam.userData.fixedProjection = true;
  const R = model.R, t = model.t;
  const view = new THREE.Matrix4().set(R[0][0], R[0][1], R[0][2], t[0],
                                       -R[1][0], -R[1][1], -R[1][2], -t[1],
                                       -R[2][0], -R[2][1], -R[2][2], -t[2],
                                       0, 0, 0, 1);
  cam.matrixAutoUpdate = false;
  cam.matrix.copy(view.clone().invert());
  cam.matrixWorld.copy(cam.matrix);
  cam.matrixWorldInverse.copy(view);
  return cam;
}

// Each placed camera drawn where it is
export function markCameras(group, phones) {
  for (const c of [...group.children]) { group.remove(c); c.geometry?.dispose?.(); c.material?.map?.dispose?.(); c.material?.dispose?.(); }
  for (const p of phones || []) {
    if (!p.pose) continue;
    const { R, t, K: L, size: [w, h] } = p.pose;
    const toWorld = (x, y, z) => {
      const q = [x - t[0], y - t[1], z - t[2]];
      return new THREE.Vector3(R[0][0] * q[0] + R[1][0] * q[1] + R[2][0] * q[2],
                               R[0][1] * q[0] + R[1][1] * q[1] + R[2][1] * q[2],
                               R[0][2] * q[0] + R[1][2] * q[1] + R[2][2] * q[2]);
    };
    const d = 0.35, corner = (u, v) => toWorld((u - L[0][2]) / L[0][0] * d, (v - L[1][2]) / L[1][1] * d, d);
    const o = toWorld(0, 0, 0), a = corner(0, 0), b = corner(w, 0), c = corner(w, h), e = corner(0, h);
    const color = p.source && p.source.startsWith('kinect:') ? SOURCE_COLOR.kinect : SOURCE_COLOR.cameras;
    group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([o, a, o, b, o, c, o, e, a, b, b, c, c, e, e, a]),
      new THREE.LineBasicMaterial({ color })));
    const label = document.createElement('canvas'); label.width = 256; label.height = 48;
    const g = label.getContext('2d');
    g.fillStyle = 'rgba(14,17,22,.82)'; g.fillRect(0, 0, 256, 48);
    g.fillStyle = '#e5ecf2'; g.font = '600 24px Inter, Segoe UI, sans-serif'; g.textBaseline = 'middle'; g.fillText(p.name, 10, 25);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(label), depthTest: false }));
    sprite.scale.set(0.5, 0.094, 1);
    sprite.position.copy(toWorld(0, -L[1][2] / L[1][1] * d - 0.08, 0));
    group.add(sprite);
  }
}
