let templateBody = null;

export const TEMPLATES = (() => {
  const D = Math.PI / 180;
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const norm = v => { const n = Math.hypot(...v) || 1; return v.map(x => x / n); };
  const UP = [0, 1, 0], FWD = [0, 0, -1];
  function body(o) {
    const t = Object.assign({ trunk: 0, twist: 0, abd: 8, armFwd: 0, elbow: 10, hipR: 0, kneeR: 0, hipL: 0, kneeL: 0, footOut: 0, footDown: 0, guessed: [] }, o);
    const leg = (phi, kappa) => {
      const th = [0, -Math.cos(phi * D), -Math.sin(phi * D)], sh = [0, -Math.cos((phi - kappa) * D), -Math.sin((phi - kappa) * D)];
      return { th, sh, drop: -(0.43 * th[1] + 0.42 * sh[1]) };
    };
    const lr = leg(t.hipR, t.kneeR), ll = leg(t.hipL, t.kneeL);
    const yb = -0.84 + Math.max(lr.drop, ll.drop);   // ankles 8 cm above a floor at y = -0.92
    const P = new Array(25);
    P[0] = [0, yb, 2];
    const td = [0, Math.cos(t.trunk * D), -Math.sin(t.trunk * D)];
    P[1] = add(P[0], td, 0.28); P[20] = add(P[0], td, 0.53); P[2] = add(P[20], td, 0.08); P[3] = add(P[2], td, 0.15);
    const r = [Math.cos(t.twist * D), 0, Math.sin(t.twist * D)];
    P[8] = add(P[20], r, 0.19); P[4] = add(P[20], r, -0.19);
    for (const [s, sh, el, wr, ha, tip, th] of [[1, 8, 9, 10, 11, 23, 24], [-1, 4, 5, 6, 7, 21, 22]]) {
      const side = r.map(x => x * s);
      const a = norm(add(add(UP.map(x => -x * Math.cos(t.abd * D) * Math.cos(t.armFwd * D)), side, Math.sin(t.abd * D)), FWD, Math.sin(t.armFwd * D) * Math.cos(t.abd * D)));
      P[el] = add(P[sh], a, 0.30);
      const f = norm(add(a.map(x => x * Math.cos(t.elbow * D)), FWD, Math.sin(t.elbow * D)));
      P[wr] = add(P[el], f, 0.26); P[ha] = add(P[wr], f, 0.08); P[tip] = add(P[ha], f, 0.06); P[th] = add(add(P[ha], FWD, 0.03), side, -0.03);
    }
    for (const [s, hp, kn, an, ft, L] of [[1, 16, 17, 18, 19, lr], [-1, 12, 13, 14, 15, ll]]) {
      P[hp] = add(P[0], [0.09 * s, -0.02, 0]); P[kn] = add(P[hp], L.th, 0.43); P[an] = add(P[kn], L.sh, 0.42);
      const out = t.footOut * D * s;
      P[ft] = add(P[an], [0.13 * Math.sin(out), -0.05 - t.footDown, -0.13 * Math.cos(out)]);
    }
    const c = Math.cos((t.yaw || 0) * D), s = Math.sin((t.yaw || 0) * D), base = P[0].slice(), jit = () => (Math.random() * 2 - 1) * (t.noise || 0);
    for (let j = 0; j < 25; j++) {
      const dx = P[j][0] - base[0], dz = P[j][2] - base[2];
      P[j] = [base[0] + c * dx + s * dz + jit(), P[j][1] + jit(), base[2] - s * dx + c * dz + jit()];
    }
    const Q = P.map(() => 'ok');
    for (const j of t.guessed) Q[j] = 'inferred';
    return { P, Q, floor: [0, 1, 0, 0.92] };
  }
  templateBody = body;
  return {
    standing: body({}),
    't-pose': body({ abd: 90, elbow: 0 }),
    'half squat': body({ hipR: 50, kneeR: 90, hipL: 50, kneeL: 90, trunk: 25, armFwd: 60, abd: 5 }),
    'deep squat': body({ hipR: 100, kneeR: 130, hipL: 100, kneeL: 130, trunk: 40, armFwd: 80, abd: 5 }),
    'trunk bent 45': body({ trunk: 45, armFwd: 45, abd: 5, elbow: 5 }),
    'one knee behind (lunge)': body({ hipR: 40, kneeR: 60, hipL: -25, kneeL: 40, trunk: 5 }),
    seated: body({ hipR: 90, kneeR: 90, hipL: 90, kneeL: 90, trunk: 5, armFwd: 30, elbow: 60 }),
    'box at the floor': body({ hipR: 80, kneeR: 110, hipL: 80, kneeL: 110, trunk: 50, armFwd: 50, abd: 8, elbow: 5 }),
    'trunk twist 30': body({ twist: 30 }),
    'feet turned out 25': body({ footOut: 25 }),
    'Kinect-like noise': body({ twist: 55, footOut: 70, footDown: 0.08, guessed: [4, 8] }),
  };
})();

export const templateAt = t => {
  const S = p => Math.sin(2 * Math.PI * t / p), C = p => 0.5 - 0.5 * Math.cos(2 * Math.PI * t / p);
  const sq = C(7);
  return templateBody({ yaw: 50 * S(6), armFwd: 90 * C(4), abd: 10 + 60 * C(5), elbow: 10 + 70 * (0.5 + 0.5 * S(3)), twist: 25 * S(4.5),
    hipR: 60 * sq, kneeR: 100 * sq, hipL: 60 * sq, kneeL: 100 * sq, trunk: 20 * sq, noise: 0.015 });
};
