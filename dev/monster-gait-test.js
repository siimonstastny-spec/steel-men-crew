// STEEL MEN: Crew - test of block C153 (src/view/monsterGait.js) by numbers, no model and no renderer: made-up skeletons
// with 4, 5 (one hind leg), 6 and 8 legs (paws / tips, mammal / sprawl / spider) walk, turn on the spot, circle, stop, leap and die.
// Checked every frame: link lengths, what a standing foot stands on does not slide (<= 1 % of a step), the lowest point of
// every paw (claws too, whatever its heel does) is neither under the ground nor over it while it stands, the knee stays on its
// rest side, no NaN, rest = the rest pose. Open dev/monster-gait-test.html; every line says ok / BAD.
import { ARENA_DEFENSE, DEFENSE_VIEW } from '../src/config.js';
import { MONSTER_SHAPES, MONSTER_BONES } from '../src/view/assets/monsterShapes.js';
import { MonsterGait, compileLimbs, isLimbed, FEET, FRAME, MAX_LEGS } from '../src/view/monsterGait.js';

import { MonsterCurl, compileCurl, curlPoint, PIECE } from '../src/view/monsterCurl.js';   // [C156]
import { SIG } from '../src/sim/monsterSig.js';
import { stepCurl } from '../src/sim/monsterPose.js';   // [C157] the simulation curls it up and rolls it, MonsterCurl draws it

const T = Object.freeze({
  dt: 1 / 60, w: 18,           // frame, metres per unit (an 18 m monster)
  slipShare: 0.01,             // a standing foot may move at most this share of the step (the block's limit)
  lengthTol: 1e-6, restTol: 1e-6,
  underTol: 1e-3,              // the lowest point of a foot (toes, claws) may be at most this far under the ground (x the height)
  floatTol: 1e-3,              // ... and a standing one at most this far over it (a leg that does not reach)
  touch: 1e-4,                 // points of a standing paw this near its lowest one carry it: they must not slide
  holdMin: 0,                  // wave5 walking: the middle of the body more than this inside the outline of the standing feet (unit)
  claws: 0.14,                 // the made-up paws: claws this far ahead of the pivot (unit)
  attackPitch: -6,             // deg: body of the attack pose of the made-up families
  radius: 6, windup: 0.45, recover: 0.6,   // m, s: a bite of the Twinmaw (data/hunter.json)
});
const G = DEFENSE_VIEW.animalGait;
const BI = {};
MONSTER_BONES.forEach((b, i) => { BI[b] = i; });

/** Skeleton: pairs [infix, z of the hip, hip x, knee (dx, y, dz), end (dx, y, dz)], paw or tip */
function rig(hipY, pairs, extra) {
  const bones = { body: { at: [0, hipY + 0.1, 0], parent: 'root' }, head: { at: [0, hipY + 0.2, -0.6], parent: 'body' } };
  for (const [infix, z, x, knee, end, paw] of pairs) {
    for (const [S, s] of [['L', -1], ['R', 1]]) {
      bones[`leg${infix}${S}`] = { at: [s * x, hipY, z], parent: 'root' };
      bones[`shin${infix}${S}`] = { at: [s * (x + knee[0]), knee[1], z + knee[2]], parent: `leg${infix}${S}` };
      if (paw) bones[`paw${infix}${S}`] = { at: [s * (x + end[0]), end[1], z + end[2]], parent: `shin${infix}${S}` };
    }
  }
  for (const k of Object.keys(extra || {})) bones[k] = extra[k];
  return bones;
}
const tipsOf = (hipY, pairs) => {
  const t = {};
  for (const [infix, z, x, , end, paw] of pairs) {
    if (!paw) for (const [S, s] of [['L', -1], ['R', 1]]) t[`shin${infix}${S}`] = [s * (x + end[0]), end[1], z + end[2]];
  }
  return t;
};
/** Undersides of the paws as MonsterModels.js measures them: claws to all sides, toes a little higher, the instep */
function solesOf(bones, reach) {
  const t = {};
  for (const name of Object.keys(bones)) {
    if (!name.startsWith('paw')) continue;
    const [x, y, z] = bones[name].at;
    const r = Array.isArray(reach) ? reach[name.length === 4 ? 0 : 1] : reach;
    t[name] = [[x, 0.004, z - r], [x - 0.8 * r, 0.004, z - 0.6 * r], [x + 0.8 * r, 0.004, z - 0.6 * r], [x, 0.003, z + 0.3 * r],
      [x - 0.03, 0.055, z - r], [x + 0.03, 0.055, z - r], [x, y + 0.02, z - 0.4 * r]];
  }
  return t;
}

const CASES = [
  { name: '4 legs, mammal', hip: 0.5, speed: 12,
    pairs: [['', -0.35, 0.2, [0.02, 0.28, 0.07], [0.02, 0.08, 0.0], true], ['B', 0.35, 0.2, [0.02, 0.3, -0.08], [0.02, 0.1, 0.05], true]],
    an: { gait: 'walk4', legs: { F: { style: 'mammal' }, B: { style: 'mammal' } }, stride: [0.5, 0.8, 1.1], duty: [0.68, 0.5, 0.4],
      gaitAt: [0.6, 0.9], lift: [0.06, 0.08, 0.1], fold: [-60, -35], toe: [0.1, 0.08], roll: 2, yaw: 3, headNod: 3, weight: 0.4 },
    extra: { neck: { at: [-0.1, 0.65, -0.4], parent: 'body' }, head: { at: [-0.1, 0.75, -0.6], parent: 'neck' },
      neck2: { at: [0.1, 0.65, -0.4], parent: 'body' }, head2: { at: [0.1, 0.75, -0.6], parent: 'neck2' },
      tail: { at: [0, 0.6, 0.5], parent: 'body' }, tail2: { at: [0, 0.6, 0.7], parent: 'tail' }, tail3: { at: [0, 0.6, 0.9], parent: 'tail2' } } },
  { name: '4 legs, heavy and short, straight', hip: 0.24, speed: 10,
    pairs: [['', -0.4, 0.5, [0.0, 0.14, 0], [0, 0.05, 0], true], ['B', 0.35, 0.5, [0, 0.14, 0], [0, 0.05, 0], true]],
    an: { gait: 'walk4', stride: 0.4, duty: 0.72, lift: 0.04, toe: [0.06, 0.05], fold: [-10, -10], weight: 1, bob: 0.01 } },
  { name: '6 legs, spider (tips), tripod', hip: 0.35, speed: 10,
    pairs: [['', -0.3, 0.2, [0.2, 0.6, -0.1], [0.5, 0, -0.25], false], ['M', 0, 0.22, [0.25, 0.62, 0], [0.6, 0, 0], false],
      ['B', 0.3, 0.2, [0.2, 0.6, 0.1], [0.5, 0, 0.25], false]],
    an: { gait: 'tripod', legs: { F: { style: 'spider' }, M: { style: 'spider' }, B: { style: 'spider' } }, stride: 0.5, duty: 0.58, lift: 0.12 } },
  { name: '6 legs, mammal (paws), tripod', hip: 0.42, speed: 12,   // the measures of the Twinmaw (C154), fore legs at their reach
    pairs: [['', -0.28, 0.15, [0.075, 0.245, -0.088], [0.084, 0.095, -0.17], true], ['M', -0.005, 0.15, [0.082, 0.26, 0.005], [0.112, 0.1, 0.025], true],
      ['B', 0.185, 0.135, [0.087, 0.265, 0.115], [0.118, 0.11, 0.287], true]],
    an: { gait: 'tripod', legs: { F: { toe: [0.01, 0.1], fold: -45, lift: 0.07 }, M: { toe: [0.02, 0.09], fold: -40 }, B: { toe: [0.02, 0.09], fold: -35 } },
      stride: 0.42, duty: 0.6, lift: 0.06, bob: 0.012, roll: 1.5, yaw: 3, weight: 0.5 } },
  // the real one: pivots and walk as the game has them, how far its claws reach ahead of the paw pivot [fore, others]
  { name: 'Twinmaw (monsterShapes.js)', speed: 12, w: 16, reach: [0.14, 0.16], bones: MONSTER_SHAPES.twinmaw.bones,
    an: MONSTER_SHAPES.twinmaw.anim.animal, attack: MONSTER_SHAPES.twinmaw.anim.attack.body },
  { name: '8 legs, sprawl (paws), wave8', hip: 0.3, speed: 11,
    pairs: [['', -0.45, 0.2, [0.2, 0.3, 0.03], [0.28, 0.07, -0.02], true], ['M', -0.15, 0.22, [0.22, 0.3, 0.02], [0.3, 0.07, 0], true],
      ['N', 0.15, 0.22, [0.22, 0.3, -0.02], [0.3, 0.07, 0], true], ['B', 0.45, 0.2, [0.2, 0.3, -0.03], [0.28, 0.07, 0.04], true]],
    an: { gait: 'wave8', legs: { F: { style: 'sprawl', toe: [0.04, 0.05] }, M: { style: 'sprawl', toe: [0.06, 0] }, N: { style: 'sprawl', toe: [0.06, 0] },
      B: { style: 'sprawl', toe: [0.05, -0.02] } }, stride: 0.45, duty: 0.75, lift: 0.06, fold: -20, yaw: 6, roll: 2 } },
  { name: '8 legs, spider (tips), wave8', hip: 0.4, speed: 8,
    pairs: [['', -0.3, 0.2, [0.15, 0.65, -0.12], [0.4, 0, -0.35], false], ['M', -0.1, 0.22, [0.22, 0.68, -0.04], [0.55, 0, -0.12], false],
      ['N', 0.1, 0.22, [0.22, 0.68, 0.04], [0.55, 0, 0.12], false], ['B', 0.3, 0.2, [0.15, 0.65, 0.12], [0.4, 0, 0.35], false]],
    an: { gait: 'wave8', legs: { F: { style: 'spider' }, M: { style: 'spider' }, N: { style: 'spider' }, B: { style: 'spider' } },
      stride: 0.45, duty: 0.75, lift: 0.1 } },
  // the Beakmaw (C154): the feet and the body of its model of C111, one hind leg, the left one; hips and knees made up
  { name: '5 legs, spider (tips), wave5', speed: 10, w: 23,
    bones: { body: { at: [0.05, 0.5, 0], parent: 'root' }, head: { at: [0.07, 0.62, -0.26], parent: 'body' },
      legL: { at: [-0.1, 0.46, -0.16], parent: 'root' }, shinL: { at: [-0.2, 0.66, -0.32], parent: 'legL' },
      legR: { at: [0.2, 0.46, -0.16], parent: 'root' }, shinR: { at: [0.31, 0.66, -0.36], parent: 'legR' },
      legML: { at: [-0.15, 0.47, 0.04], parent: 'root' }, shinML: { at: [-0.35, 0.67, 0.09], parent: 'legML' },
      legMR: { at: [0.25, 0.47, 0.05], parent: 'root' }, shinMR: { at: [0.41, 0.67, 0.15], parent: 'legMR' },
      legBL: { at: [0, 0.47, 0.2], parent: 'root' }, shinBL: { at: [-0.12, 0.67, 0.38], parent: 'legBL' } },
    tips: { shinL: [-0.254, 0, -0.405], shinR: [0.363, 0, -0.463], shinML: [-0.45, 0, 0.116], shinMR: [0.482, 0, 0.191], shinBL: [-0.188, 0, 0.462] },
    an: { gait: 'wave5', legs: { F: { style: 'spider' }, M: { style: 'spider' }, B: { style: 'spider' } }, stride: 0.35, duty: 0.78, lift: 0.08,
      roll: 2, yaw: 2, bob: 0.01 }, attack: -10 },
  // [C162] two legs: the pivots of docs/notes/c162-rig.md, box feet, the walk of the Warden's candidate
  { name: '2 legs (Warden, monsterShapesNext.js)', speed: 3.2, w: 22, bones: bipedRig(), soles: bipedSoles(),
    an: MONSTER_SHAPES.tyrant.anim.animal, attack: -8 },
];
function bipedRig() {
  const b = { body: { at: [0, 0.5, 0.03], parent: 'root' }, spine: { at: [0, 0.555, 0.03], parent: 'body' }, chest: { at: [0, 0.66, 0.04], parent: 'spine' },
    neck: { at: [0, 0.8, 0.03], parent: 'chest' }, head: { at: [0, 0.855, 0.01], parent: 'neck' } };
  for (const [S, s] of [['L', -1], ['R', 1]]) {
    for (const [n, x, y, z, up] of [['clav', 0.06, 0.775, 0.04, 'chest'], ['arm', 0.155, 0.755, 0.04, 'clav'], ['fore', 0.185, 0.625, 0.04, 'arm'], ['hand', 0.24, 0.485, 0.02, 'fore'],
      ['leg', 0.08, 0.49, 0.03, 'root'], ['shin', 0.11, 0.295, 0.01, 'leg'], ['paw', 0.14, 0.08, 0.04, 'shin'], ['toe', 0.145, 0.03, -0.03, 'paw']]) {
      b[n + S] = { at: [s * x, y, z], parent: up === 'root' || up === 'chest' ? up : up + S };
    }
  }
  return b;
}
function bipedSoles() {
  const box = (s, w, h, z0, z1) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [s * 0.142 + (i & 1 ? w : -w), i & 2 ? h : 0, i & 4 ? z1 : z0]);
  const t = {};
  for (const [S, s] of [['L', -1], ['R', 1]]) {   // the skin of the ball before the joint belongs to the toes
    t[`paw${S}`] = box(s, 0.035, 0.06, -0.018, 0.085);
    t[`toe${S}`] = box(s, 0.042, 0.035, -0.11, -0.03); }
  return t;
}

/** How far the point (x, z) lies inside the outline of the points [x, z] (< 0 = outside) */
function inside(x, z, pts) {
  if (pts.length < 3) return -1;
  let best = Infinity;
  for (const a of pts) {
    for (const b of pts) {   // an edge of the outline: all the others on its left
      const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez);
      if (a === b || el < 1e-9 || pts.some((q) => ex * (q[1] - a[1]) - ez * (q[0] - a[0]) < -1e-9)) continue;
      best = Math.min(best, (ex * (z - a[1]) - ez * (x - a[0])) / el);
    }
  }
  return best;
}

/**
 * Runs a monster through a path (t -> { x, z, yaw, mode?, free?, tuck?, splay?, low?, lift?, fwd?, pitch? }), checks every
 * frame. fwd = the bite's thrust (m), pitch = the attack pose of the body (rad). L.soles = undersides of the paws
 */
function drive(L, speed, seconds, path, slot) {
  const g = new MonsterGait(4, G);
  const px = new Float32Array(MONSTER_BONES.length), py = new Float32Array(MONSTER_BONES.length),
    pz = new Float32Array(MONSTER_BONES.length), pr = new Float32Array(MONSTER_BONES.length);
  const n = L.legs.length, w = L.w;
  const r = { slip: 0, far: 0, length: 0, knee: 1, kneeLow: 1, nan: 0, steps: 0, drop: 0, airMost: 0, jump: 0, under: 0, over: 0, heel: 0, hold: 9, sway: 0 };
  let lx = 0, lz = 0;
  const was = new Uint8Array(n);
  const held = L.legs.map(() => new Map());   // standing paw: point of its underside -> where it touched the ground (m)
  const last = new Float64Array(MONSTER_BONES.length * FRAME);
  const o = g.out;
  for (let f = 0; f * T.dt < seconds; f++) {
    const t = f * T.dt;
    const p = path(t);
    const mode = p.mode === undefined ? FEET.GROUND : p.mode;
    g.beginFrame();
    g.step(L, slot, f === 0 ? 0 : T.dt, p.x, p.z, p.yaw, w, speed, mode, 5, t);
    px.fill(0); py.fill(0); pz.fill(0); pr.fill(0);
    g.lookAt(L, slot, T.dt, t, true, p.x + 20, 8, p.z - 30, p.x, p.z, p.yaw, w);
    g.bodyPose(L, slot, Math.min(1, g.go[slot]), 0.04, 1, t, px, py, pz, pr);
    const fwd = p.fwd || 0, bx = p.x - Math.sin(p.yaw) * fwd, bz = p.z - Math.cos(p.yaw) * fwd;   // as MonstersView
    px[BI.body] += p.pitch || 0;
    g.solve(L, slot, bx, bz, p.yaw, w, w, p.lift || 0, p.low || 0, p.free || 0, p.tuck || 0, p.splay || 0, px, py, pz, pr);
    r.drop = Math.max(r.drop, g.drop);
    const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
    let air = 0;
    for (let i = 0; i < n; i++) {
      const l = L.legs[i], a = l.leg * FRAME, b = l.shin * FRAME;
      // end of the shin from the shin's frame: pivot + R (W - K)
      const K = [o[b + 9], o[b + 10], o[b + 11]], H = [o[a + 9], o[a + 10], o[a + 11]];
      const d = [l.W[0] - l.K[0], l.W[1] - l.K[1], l.W[2] - l.K[2]];
      const E = [0, 1, 2].map((j) => K[j] + o[b + j * 3] * d[0] + o[b + j * 3 + 1] * d[1] + o[b + j * 3 + 2] * d[2]);
      for (const v of K.concat(H, E)) if (!(Math.abs(v) < 1e3)) r.nan++;
      r.length = Math.max(r.length, Math.abs(Math.hypot(K[0] - H[0], K[1] - H[1], K[2] - H[2]) - l.L1),
        Math.abs(Math.hypot(E[0] - K[0], E[1] - K[1], E[2] - K[2]) - l.L2));
      // the thigh's frame must put the knee where the shin's pivot is (the links hang together)
      const u = [l.K[0] - l.P[0], l.K[1] - l.P[1], l.K[2] - l.P[2]];
      for (let j = 0; j < 3; j++) r.length = Math.max(r.length, Math.abs(H[j] + o[a + j * 3] * u[0] + o[a + j * 3 + 1] * u[1] + o[a + j * 3 + 2] * u[2] - K[j]));
      // knee side: offset of the knee from the line hip - end against the leg plane's rest side carried by the thigh
      const e = [E[0] - H[0], E[1] - H[1], E[2] - H[2]], el = Math.hypot(e[0], e[1], e[2]);
      const q = ((K[0] - H[0]) * e[0] + (K[1] - H[1]) * e[1] + (K[2] - H[2]) * e[2]) / (el * el);
      const k = [K[0] - H[0] - e[0] * q, K[1] - H[1] - e[1] * q, K[2] - H[2] - e[2] * q];
      const kl = Math.hypot(k[0], k[1], k[2]);
      if (kl > 1e-3) {
        r.knee = Math.min(r.knee, (k[0] * l.n0[0] + k[1] * l.n0[1] + k[2] * l.n0[2]) / kl);
        if (l.style === 'spider') r.kneeLow = Math.min(r.kneeLow, K[1] - E[1]);
      }
      // the foot as drawn: the points of the paw's underside turned with the paw, or the tip
      const standing = mode === FEET.GROUND && g.v[slot * MAX_LEGS + i] < 0;
      if (!standing) air++;
      if (standing && !was[i]) { if (f > 0) r.steps++; held[i].clear(); }
      was[i] = standing ? 1 : 0;
      const pts = l.paw ? L.soles[MONSTER_BONES[l.pawBone]].concat(l.toe >= 0 ? [] : [l.F]) : [l.W];
      const m = l.pawBone * FRAME;
      let low = Infinity;
      const at = pts.map((q) => {
        let Q = E;
        if (l.paw) {
          const d0 = q[0] - l.W[0], d1 = q[1] - l.W[1], d2 = q[2] - l.W[2];
          Q = [0, 1, 2].map((j) => o[m + 9 + j] + o[m + j * 3] * d0 + o[m + j * 3 + 1] * d1 + o[m + j * 3 + 2] * d2);
        }
        low = Math.min(low, Q[1]);
        return Q;
      });
      if (l.toe >= 0) {   // [C162] toes with a joint of their own carry it too
        const q = l.toe * FRAME, J = L.bones[MONSTER_BONES[l.toe]].at;
        for (const p0 of L.soles[MONSTER_BONES[l.toe]]) {
          const Q = [0, 1, 2].map((j) => o[q + 9 + j] + o[q + j * 3] * (p0[0] - J[0]) + o[q + j * 3 + 1] * (p0[1] - J[1]) + o[q + j * 3 + 2] * (p0[2] - J[2]));
          low = Math.min(low, Q[1]);
          at.push(Q);
        }
      }
      const ground = -(p.lift || 0) / w;
      r.under = Math.min(r.under, low - ground);
      if (l.paw) r.heel = Math.max(r.heel, Math.acos(Math.max(-1, Math.min(1, o[m + 4]))) * 180 / Math.PI);
      if (standing) {
        r.over = Math.max(r.over, low - ground);
        at.forEach((Q, j) => {   // the points that carry it stay where they touched the ground (a rolling foot: one after another)
          if (Q[1] > low + T.touch) { held[i].delete(j); return; }
          const gx = bx + w * (Q[0] * c + Q[2] * s), gz = bz + w * (-Q[0] * s + Q[2] * c);
          const h = held[i].get(j);
          if (h) r.slip = Math.max(r.slip, Math.hypot(gx - h[0], gz - h[1])); else held[i].set(j, [gx, gz]);
        });
      }
      for (let j = 9; j < 12; j++) { if (f > 1) r.jump = Math.max(r.jump, Math.abs(o[b + j] - last[b + j])); }
      for (let j = 0; j < 12; j++) last[b + j] = o[b + j];
    }
    r.airMost = Math.max(r.airMost, air);
    if (mode === FEET.GROUND) {   // the middle of the body over the standing feet, how fast it moves sideways under its drawn root
      const feet = L.legs.map((l, i) => i).filter((i) => was[i]).map((i) => [g.contact[i * 3], g.contact[i * 3 + 2]]);
      r.hold = Math.min(r.hold, inside(o[9], o[11], feet));
      if (f > 1) r.sway = Math.max(r.sway, Math.hypot(o[9] - lx, o[11] - lz));
      lx = o[9]; lz = o[11];
    }
    r.bodyLow = Math.min(r.bodyLow === undefined ? 9 : r.bodyLow, o[10]);
    if (p.mark) r[p.mark] = { air, body: o[10], err: restError(L, g, slot, p) };
  }
  r.g = g;
  return r;
}
function restError(L, g, slot, p) {
  let e = 0;
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
  L.legs.forEach((l, i) => {
    const k = slot * MAX_LEGS + i;
    e = Math.max(e, Math.hypot(g.x[k] - p.x - L.w * (l.F[0] * c + l.F[2] * s), g.z[k] - p.z - L.w * (-l.F[0] * s + l.F[2] * c)) / L.w);
  });
  return e;
}

// ---- [C156] curling up and rolling (src/view/monsterCurl.js, docs/notes/c156-cragback-roll.md) ------------------------------
export const CURL_T = Object.freeze({
  size: 17, w: 18,             // m per unit up / sideways
  ground: 0.02,                // the ball's lowest point at most this far over the ground (x the height; the block's limit)
  dig: 0.12,                   // ... and the bumps (plate corners, chin) at most this deep in it
  keep: 1e-4,                  // plates, crystals, head: no edge changes its length by more than this share
  slip: 0.02,                  // sliding at the level of the ground while rolling, at most this share of the way
  jump: 0.25,                  // curling up / opening: no point moves farther than this in a frame (x the height)
  hop: 0.035,                  // the middle of the rolling ball goes up and down by at most this (x the height; config hopShare)
  sig: { curlSeconds: 0.9, crashSeconds: 2, uncurlSeconds: 0.8, speed: 28 },   // data/hunter.json cragback
  pose: { center: [0.3, 0.085], radius: 0.55, shell: [0.95, 0.56] },          // a trial anim.curl (fits the Cragback of C154)
});
/**
 * A made-up monster: the skin = half an ellipsoid over a flat belly, separate plates on it, crystals, a head, a leg.
 * { pts: [x, y, z, bone index, role index], tris: [a, b, c, ...], bones } as a model's attributes
 */
export function trialShell() {
  const pts = [], tris = [], body = MONSTER_BONES.indexOf('body'), head = MONSTER_BONES.indexOf('head'), leg = MONSTER_BONES.indexOf('legL');
  const at = (a, up, x, bone = body, role = 0) => pts.push([x, 0.3 + 0.56 * up * Math.cos(a), 0.085 + 0.95 * up * Math.sin(a), bone, role]) - 1;
  const quad = (a, b, c, d) => tris.push(a, b, c, b, d, c);
  const N = 60;
  for (let i = 0; i <= N; i++) {   // the skin, connected from the front to the rear
    const a = ((i / N) * 2 - 1) * Math.PI / 2;
    at(a, 0.9, -0.5); at(a, 0.9, 0.5);
    if (i > 0) quad(i * 2 - 2, i * 2 - 1, i * 2, i * 2 + 1);
  }
  for (let i = 0; i < 14; i++) {    // the plates
    const a = ((i + 0.5) / 14 * 2 - 1) * Math.PI / 2, o = 0.1;
    quad(at(a - o, 1, -0.3), at(a - o, 1, 0.3), at(a + o, 0.95, -0.3), at(a + o, 0.95, 0.3));
  }
  for (const a of [-0.5, -0.1, 0.3]) { const n = at(a - 0.05, 0.9, 0, body, 2); at(a + 0.05, 0.9, 0, body, 2); at(a, 1.3, 0, body, 2); tris.push(n, n + 1, n + 2); }
  for (const [y, z] of [[0.42, -0.55], [0.36, -0.84], [0.24, -0.82], [0.2, -0.55]]) pts.push([0, y, z, head, 0]);
  for (const [y, z] of [[0.3, -0.8], [0, -0.8], [0, -0.9]]) pts.push([0.4, y, z, leg, 0]);
  return { pts, tris, bones: { body: { at: [0, 0.5, 0.1], parent: 'root' }, head: { at: [0, 0.35, -0.55], parent: 'body' }, legL: { at: [0.4, 0.3, -0.8], parent: 'root' } } };
}
/** model = { pts, tris, bones } as of trialShell; every `stride`-th point is followed through the moves */
export function curlChecks(check, model, def, stride = 1) {
  const cc = G.curl, g = CURL_T.sig, { size, w } = CURL_T, src = model.pts;
  const geo = {
    position: { count: src.length, getX: (i) => src[i][0], getY: (i) => src[i][1], getZ: (i) => src[i][2] },
    monInfo: { getX: (i) => src[i][3], getY: (i) => src[i][4] }, index: { count: model.tris.length, getX: (i) => model.tris[i] },
  };
  const C = compileCurl(def, cc, geo, model.bones);
  check(!!C && compileCurl(undefined, cc, geo, model.bones) === null && compileCurl({ radius: 1 }, cc, geo, model.bones) === null,
    'C156 curl: compiled; without center / radius none (the stand-in stays)');
  if (!C) return;
  const P = C.pieces, b = [0, 0], b2 = [0, 0];
  const put = (k, i, out) => curlPoint(C, k, size / w, src[i][1], src[i][2], P[i * 3], P[i * 3 + 1], P[i * 3 + 2], out);
  // the points followed: [y, z, middle y, middle z, kind, spike], the legs are inside
  const pts = [];
  for (let i = 0; i < src.length; i += stride) if (P[i * 3 + 2] !== PIECE.LEG) pts.push(i);
  let off = 0;
  for (let i = 0; i < src.length; i += stride) { put(0, i, b); off = Math.max(off, Math.hypot(b[0] - src[i][1], b[1] - src[i][2])); }
  check(off < 1e-9, `C156 curl: not bent = the rest pose (off ${off.toExponential(1)})`);
  // the plates, crystals and the head keep their size: every edge as long as at rest, in metres
  let worst = 0, edges = 0, skin = 0;
  const kinds = [0, 0, 0, 0];
  for (let i = 0; i < src.length; i++) kinds[P[i * 3 + 2]]++;
  for (const k of [0.25, 0.5, 0.75, 1]) {
    for (let t = 0; t + 2 < model.tris.length; t += 3 * stride) {
      const i = model.tris[t], j = model.tris[t + 1], kind = P[i * 3 + 2];
      if (kind === PIECE.LEG || src[i][3] !== src[j][3]) continue;
      put(k, i, b); put(k, j, b2);
      const x = (src[i][0] - src[j][0]) * w;
      const rest = Math.hypot(x, (src[i][1] - src[j][1]) * size, (src[i][2] - src[j][2]) * w);
      const now = Math.hypot(x, (b[0] - b2[0]) * size, (b[1] - b2[1]) * w);
      const d = Math.abs(now - rest) / Math.max(rest, 1e-3 * size);
      if (kind === PIECE.BENT) skin = Math.max(skin, d); else { worst = Math.max(worst, d); edges++; }
    }
  }
  check(edges > 0 && worst < CURL_T.keep, `C156 curl: plates, crystals and head keep their shape (longest change of an edge ${(100 * worst).toExponential(1)} %, ` +
    `${edges} edges; the skin under them ${(100 * skin).toFixed(0)} %), points: skin ${kinds[0]}, pieces ${kinds[1]}, head ${kinds[2]}, legs ${kinds[3]}`);

  // phases [sig, seconds] as the simulation runs them; cut = the phase stops after this many s without the opening ones
  const run = (name, phases, opts = {}) => {
    const cu = new MonsterCurl(2, cc);
    const ps = { q: 0, phi: 0, from: 0, to: 0, q0: 0, open: false };
    const r = { high: -9, low: 9, deep: 0, slide: 0, way: 0, jump: 0, top: -9, bottom: 9, most: 0 };
    let way = 0, last = null, wasLow = -1, turned = 0;
    for (const [sig, sec] of phases) {
      for (let f = 0; f < Math.round(sec / T.dt); f++) {
        const since = f * T.dt, dying = sig === 'dying';
        const moved = sig === SIG.ROLL && f > 0 ? g.speed * T.dt : 0;
        way += moved;
        stepCurl(ps, C, dying ? 0 : sig, since, g, T.dt, moved, size, w, dying);
        cu.pose(C, 1, ps.q, ps.phi, ps.open, dying ? 0 : sig, since, size, w);
        if (!(Math.abs(cu.lift) < 1e3) || !(Math.abs(cu.angle) < 1e4)) { check(false, `C156 ${name}: NaN`); return null; }
        // the points as drawn: bent, turned about the middle of the ball, lifted; [y, forward] in m
        const cy = cu.midY * size, cz = cu.midZ * w, c = Math.cos(cu.angle), s = Math.sin(cu.angle);
        const now = [];
        let low = Infinity, lowAll = Infinity, at = -1, near = Infinity;
        for (let i = 0; i < pts.length; i++) {
          const n = pts[i], spike = src[n][3] === 0 && src[n][4] !== 0;
          put(cu.k, n, b);
          const y = b[0] * size - cy, z = b[1] * w - cz;
          const Y = y * c + z * s + cy + cu.lift, Z = -y * s + z * c + cz;
          now.push(Y, way + cu.fwd - Z);
          lowAll = Math.min(lowAll, Y);
          if (!spike) low = Math.min(low, Y);
          const d = Math.hypot(Y, Z - cz);                       // the point nearest to where the ball touches the ground
          if (d < near) { near = d; at = i; }
        }
        if (cu.a >= 1 && !dying) { r.high = Math.max(r.high, low / size); r.low = Math.min(r.low, low / size); }
        r.deep = Math.max(r.deep, -lowAll / size);
        if (last) {
          let j = 0;
          for (let i = 0; i < now.length; i += 2) j = Math.max(j, Math.hypot(now[i] - last[i], now[i + 1] - last[i + 1]) / size);
          if (sig !== SIG.ROLL) r.jump = Math.max(r.jump, j);
          if (sig === SIG.ROLL && moved > 0 && wasLow >= 0) {
            // how the body moves at the level of the ground: what is dug in deeper goes backwards faster, without sliding
            const below = (now[wasLow * 2] + last[wasLow * 2]) / 2;
            r.slide += now[wasLow * 2 + 1] - last[wasLow * 2 + 1] - (cu.angle - turned) * below;
            r.way += moved;
          }
        }
        if (sig === SIG.ROLL && cu.k >= 1) { r.top = Math.max(r.top, cu.lift / size); r.bottom = Math.min(r.bottom, cu.lift / size); }
        // how far the ball carries a point of the rest pose ([C157] the weak spot goes with it: dev/weakspot-pose-test.html)
        if (sig === SIG.ROLL) {
          curlPoint(C, cu.k, size / w, 0.92, 0.121, 0, 0, PIECE.BENT, b);
          const y = b[0] * size - cy, z = b[1] * w - cz;
          r.most = Math.max(r.most, Math.hypot(y * c + z * s + cy + cu.lift - 0.92 * size, -y * s + z * c + cz - 0.121 * w));
        }
        wasLow = at; last = now; turned = cu.angle;
      }
    }
    let end = last ? 0 : 9;
    if (last) pts.forEach((n, i) => { end = Math.max(end, Math.hypot(last[i * 2] - src[n][1] * size, last[i * 2 + 1] - (way - src[n][2] * w)) / size); });
    const slide = r.way > 0 ? Math.abs(r.slide) / r.way : 0;
    check(r.high < CURL_T.ground && r.low > -CURL_T.dig && slide < CURL_T.slip && r.jump < CURL_T.jump && r.top - r.bottom < CURL_T.hop && (opts.open === false || end < 0.02),
      `C156 ${name}: lowest point of the ball ${(100 * r.low).toFixed(2)} .. ${(100 * r.high).toFixed(2)} % of the height over the ground, crystals ` +
      `${(100 * r.deep).toFixed(1)} % deep, slides ${(100 * slide).toFixed(2)} % of the way, its middle goes up and down by ${(100 * Math.max(0, r.top - r.bottom)).toFixed(1)} %, fastest point ` +
      `${r.jump.toFixed(3)}/frame, ends ${(100 * end).toFixed(2)} % from the rest pose, a crystal travels up to ${r.most.toFixed(1)} m from its rest place`);
    return r;
  };
  const cu = [SIG.ROLL_CURL, g.curlSeconds], un = [SIG.ROLL_UNCURL, g.uncurlSeconds], stand = [0, 0.5];
  for (const way of [20, 33, 47, 60, 90]) run(`roll ${way} m`, [stand, cu, [SIG.ROLL, way / g.speed], un, stand]);
  run('roll and crash', [stand, cu, [SIG.ROLL, 1.3], [SIG.ROLL_CRASH, g.crashSeconds], stand]);
  run('cut short (pinned a mech)', [stand, cu, [SIG.ROLL, 1.1], [0, 1]]);
  run('killed while rolling', [stand, cu, [SIG.ROLL, 0.9], ['dying', 1.5]]);
  run('killed while curling up', [stand, [SIG.ROLL_CURL, 0.5], ['dying', 1.5]]);
}

/** All checks; report(ok, text) per line. Returns the number of failures */
export function monsterGaitChecks(report) {
  let bad = 0;
  const check = (ok, text) => { if (!ok) bad++; report(ok, text); };
  // bones and families
  check(MONSTER_BONES.length === 56 && BI.sac === 18 && BI.legML === 19 && BI.tail3 === 36 && BI.spine === 37 && BI.toeR === 46 && BI.toeBR === 48
    && BI.chainL === 49 && BI.chainR3 === 54 && BI.hammer === 55,
    `C153, C162: 56 bones, the first 37 unchanged (sac ${BI.sac}, legML ${BI.legML}, tail3 ${BI.tail3}, spine ${BI.spine}, toeR ${BI.toeR})`);
  const defense = ['hound', 'spitter', 'colossus'];
  check(defense.every((f) => !isLimbed(MONSTER_SHAPES[f].anim.animal)), 'C153: Runner, Spitter, Colossus stay on the C119 gait');

  for (const cs of CASES) {
    const bones = cs.bones || rig(cs.hip, cs.pairs, cs.extra);
    const soles = cs.soles || solesOf(bones, cs.reach || T.claws);
    const L = compileLimbs(cs.an, bones, G, Object.assign(cs.pairs ? tipsOf(cs.hip, cs.pairs) : {}, cs.tips, soles));
    if (!L) { check(false, `${cs.name}: not compiled`); continue; }
    L.soles = soles; L.w = cs.w || T.w; L.bones = bones;
    for (const l of L.legs) l.K = bones[MONSTER_BONES[l.shin]].at;
    const step = L.stride[0] * L.strideScale * L.w;
    const say = (r) => `slip ${(100 * r.slip / step).toFixed(3)} % of a step, paw's lowest point ${(100 * r.under).toFixed(2)} .. ` +
      `${(100 * r.over).toFixed(2)} % of the height, turned <= ${r.heel.toFixed(0)} deg, lengths ${r.length.toExponential(1)}, knee side ${r.knee.toFixed(2)}, ` +
      `sag ${r.drop.toFixed(3)}, feet in the air <= ${r.airMost}, steps ${r.steps}, fastest knee ${r.jump.toFixed(3)}/frame` +
      (L.solo ? `, body inside the standing feet by ${r.hold.toFixed(3)}, moves ${r.sway.toFixed(4)}/frame` : '');
    // wave5 walking: one foot up at a time, the body always over the others
    // ([C162] two legs: one up at a time, the body cannot stay inside two feet)
    const solo = (r) => !L.solo || (r.airMost <= 1 && (!!L.biped || r.hold > T.holdMin));
    const fine = (r, knee) => r.nan === 0 && r.slip <= T.slipShare * step && r.length < T.lengthTol && r.knee > knee && r.under > -T.underTol && r.over < T.floatTol;

    // rest: nothing but the IK on the rest feet = the rest pose
    {
      const g = new MonsterGait(4, G);
      const zero = new Float32Array(MONSTER_BONES.length);
      g.beginFrame();
      g.step(L, 1, 0, 3, 4, 0.7, L.w, cs.speed, FEET.GROUND, 5, 0);
      const o = g.solve(L, 1, 3, 4, 0.7, L.w, L.w,0, 0, 0, 0, 0, zero, zero, zero, zero);
      let off = 0;
      for (const l of L.legs) {
        for (const b of l.paw ? [l.leg, l.shin, l.pawBone] : [l.leg, l.shin]) {
          const at = bones[MONSTER_BONES[b]].at, k = b * FRAME;
          for (let j = 0; j < 3; j++) off = Math.max(off, Math.abs(o[k + 9 + j] - at[j]));
          for (let j = 0; j < 9; j++) off = Math.max(off, Math.abs(o[k + j] - (j % 4 === 0 ? 1 : 0)));
        }
      }
      check(off < T.restTol, `${cs.name}: rest = the rest pose (off ${off.toExponential(1)}); ` +
        `walks ${(L.crouch / L.hipY * 100).toFixed(0)} % lower, steps x ${L.strideScale.toFixed(2)}, room ${L.room.toFixed(2)}`);
    }
    for (const share of [1, 0.5, 0.15]) {
      const v = cs.speed * share;
      const r = drive(L, cs.speed, 6, (t) => ({ x: -Math.sin(0.4) * v * t, z: -Math.cos(0.4) * v * t, yaw: 0.4 }), 1);
      check(fine(r, 0.2) && (r.airMost < L.legs.length || (share === 1 && cs.an.gaitAt)) && r.steps >= L.legs.length && solo(r), `${cs.name}, straight on at ${share * 100} %: ${say(r)}`);
    }
    for (const deg of [40, 120, 260]) {
      const r = drive(L, cs.speed, 4, (t) => ({ x: 5, z: 5, yaw: (t * deg * Math.PI) / 180 }), 2);
      check(fine(r, -0.2) && r.steps >= L.legs.length, `${cs.name}, turning on the spot ${deg} deg/s: ${say(r)}`);
    }
    {
      const R = 25, om = cs.speed / R;
      const r = drive(L, cs.speed, 6, (t) => ({ x: R * Math.cos(om * t), z: -R * Math.sin(om * t), yaw: om * t }), 0);
      check(fine(r, 0.1), `${cs.name}, circle r ${R} m at full speed: ${say(r)}`);
      const s = drive(L, cs.speed, 5, (t) => ({ x: cs.speed * 0.6 * (t - 0.3 * (1 - Math.exp(-t / 0.3))), z: 0, yaw: 0 }), 0);   // speeds up in ~0.3 s
      check(fine(s, 0), `${cs.name}, sideways at 60 %: ${say(s)}`);
    }
    {
      const v = cs.speed;
      const r = drive(L, v, 9, (t) => ({ x: 0, z: -v * Math.min(t, 3), yaw: 0, mark: t > 6.2 && t < 6.25 ? 'end' : '' }), 3);
      check(fine(r, 0.2) && r.end.err < 0.2 * L.legLen && solo(r), `${cs.name}, walk and stop: feet back at ${(r.end.err / L.legLen * 100).toFixed(0)} % of the leg from their place; ${say(r)}`);
    }
    {   // bites as MonstersView.huntPose does them: the body draws back, thrusts, comes back; after walking in / standing
      const sm = (k) => { const c = Math.max(0, Math.min(1, k)); return c * c * (3 - 2 * c); };
      const H = ARENA_DEFENSE.hunter.view, far = H.biteLungeShare * T.radius, deg = Math.PI / 180;
      const pitch = (cs.attack === undefined ? T.attackPitch : cs.attack) * deg;
      for (const walk of [0, 1.37, 1.71]) {
        const r = drive(L, cs.speed, walk + 3, (t) => {
          const u = t - walk, k1 = u / T.windup, k2 = (u - T.windup) / ARENA_DEFENSE.strikeSeconds, k3 = (u - T.windup - ARENA_DEFENSE.strikeSeconds) / T.recover;
          const q = { x: 0, z: -cs.speed * Math.min(t, walk), yaw: 0 };
          if (u < 0 || k3 >= 1) return q;
          const e = 1 - (1 - Math.min(1, k2)) * (1 - Math.min(1, k2));
          q.fwd = k1 < 1 ? -H.biteWindupBackShare * far * sm(k1) : k2 < 1 ? far * e : far * (1 - sm(k3));
          q.pitch = k1 < 1 ? 0 : k2 < 1 ? pitch * e : pitch * (1 - sm(k3));
          return q;
        }, 1);
        check(fine(r, 0) && solo(r), `${cs.name}, bite ${walk ? `after ${walk} s of walking` : 'standing'}: ${say(r)}`);
      }
    }
    {   // a leap as MonstersView.limbState does it: crouch 0.5 s, flight 0.9 s, landing
      const sm = (k) => { const c = Math.max(0, Math.min(1, k)); return c * c * (3 - 2 * c); };
      const r = drive(L, cs.speed, 3, (t) => {
        const low = Math.min(G.leapCrouch * L.hipY, L.lowMost);
        if (t < 1) return { x: 0, z: 0, yaw: 0, low: low * sm((t - 0.5) / 0.5) };
        if (t < 1.9) {
          const k = (t - 1) / 0.9, push = sm(k / G.leapPush), reach = sm((1 - k) / G.leapReach);
          return { x: 0, z: -22 * k, yaw: 0, mode: FEET.LEAP, lift: 4 * 8 * k * (1 - k), low: low * (1 - push), free: push, tuck: push * reach };
        }
        return { x: 0, z: -22, yaw: 0, mark: 'end' };
      }, 1);
      check(r.nan === 0 && r.length < T.lengthTol && r.knee > -0.2 && r.slip <= T.slipShare * step && r.jump < 0.25 && r.under > -T.underTol,
        `${cs.name}, crouch, leap, landing: body down to ${(r.bodyLow / L.body[1] * 100).toFixed(0)} %; ${say(r)}`);
      const d = drive(L, cs.speed, 2, (t) => { const e = sm(t / 1); return { x: 0, z: 0, yaw: 0, mode: FEET.DEATH, low: Math.min(G.deathKnee * L.hipY * e, L.lowMost), free: e, splay: G.deathSplay * e }; }, 1);
      check(d.nan === 0 && d.length < T.lengthTol && d.knee > 0 && d.under > -T.underTol, `${cs.name}, death: the knees give way, body down to ${(d.bodyLow / L.body[1] * 100).toFixed(0)} %; ${say(d)}`);
    }
  }
  curlChecks(check, trialShell(), CURL_T.pose);   // [C156]
  return bad;
}

const out = typeof document !== 'undefined' ? document.getElementById('out') : null;
if (out) {
  out.textContent = '';
  const line = (ok, text) => {
    const d = document.createElement('div');
    d.className = ok ? 'ok' : 'bad';
    d.textContent = `${ok ? 'ok ' : 'BAD'} ${text}`;
    out.appendChild(d);
  };
  try {
    const bad = monsterGaitChecks(line);
    line(bad === 0, bad === 0 ? 'ALL OK' : `${bad} BAD`);
  } catch (err) { line(false, `${err.message}\n${err.stack}`); }
}
