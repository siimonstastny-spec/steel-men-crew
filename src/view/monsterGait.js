// STEEL MEN: Crew - [C153] walking of the monsters with jointed legs: 4 / 6 / 8 legs with knees, stepping feet, necks and
// tail chains (docs/notes/c153-monster-gait.md). Pure numbers (no three.js, no DOM, no simulation state is changed):
// MonstersView owns one MonsterGait and uses it for the model families whose anim.animal has `gait` or `legs`; every
// other family (Defense: C119 animalPose, 'quad', 'biped') never comes here.
//
// How it works
//   step()      per frame and monster: every foot is either PLANTED at a fixed point of the world (it cannot slide, also
//               while the body turns) or SWINGING from where it left the ground to where its rest place will be in the
//               middle of its next stance. The gait clock (cycles) runs by the ground the feet have to cover: walking
//               speed + turning speed x the feet's distance; each leg swings in its own share of the cycle
//               (DEFENSE_VIEW.animalGait: offsets / gaits). Standing: feet far from their rest place step back one by one,
//               now and then one shuffles. A foot out of reach steps at once.
//   bodyPose()  bob, roll, side flex, head nod, look at the target, breathing, the tail's links one after another.
//   solve()     body frame (its pose + sag so that every standing leg reaches + weight shift to the standing legs + the
//               landing spring), then per leg a two-bone IK hip -> knee -> paw pivot (or tip) IN THE LEG'S OWN PLANE: the
//               knee stays on the side it has in the rest pose. The rest feet under a resting body give exactly the
//               rest pose. Out: per bone a rotation + position in the model's unit space.
// Units: unit space of monsterShapes.js (height 1, front -Z); the feet's points are kept in world metres.
// Copy for the review frames: blender/monsters/monster_common.py limb_* (steady walk, no springs) - change both.

// [C157] What a weak spot hangs on comes from the simulation's pose state (src/sim/monsterPose.js): the gait clock, the share of
// the body motion (go), the landing dip and the heads' look are given to follow(), bob / roll / nod are its limbBody; the
// weight shift and the sag are worked out there from the clock / standing feet, here from the real ones. The footfalls' dip
// and the breathing are only the look here (dev/weakspot-pose-test.html measures that they stay small).

import { MONSTER_BONES } from './assets/monsterShapes.js';
import { FEET, mixGait, springStep, landKick, lookStep, swayOf, limbBody, restSag } from '../sim/monsterPose.js';

export { FEET };

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const EPS = 1e-6;
const SAG_LOOSE = 0.025;   // [C157] the drawn body sags at most this share of the hip height more / less than the simulation's
const LOAD_SECONDS = 0.2;  // [C158] the legs give the footfalls back over this: one step still shows as a dip, many in a row do not add up
export const MAX_LEGS = 8;
const BONES = MONSTER_BONES.length;
/** Floats per bone of solve()'s result: rotation (3x3, rows) + position */
export const FRAME = 12;
const B = {};
for (let i = 0; i < BONES; i++) B[MONSTER_BONES[i]] = i;

/** Leg pairs from the front: key of anim.animal.legs, the bones' infix */
export const LEG_PAIRS = Object.freeze([['F', ''], ['M', 'M'], ['N', 'N'], ['B', 'B']]);
const STYLES = ['mammal', 'sprawl', 'spider'];
const DEFAULT_GAIT = { 4: 'walk4', 5: 'wave5', 6: 'tripod', 8: 'wave8' };
const BEATS = { walk4: 2, tripod: 2, wave8: 4, wave5: 5 };   // footfall beats per cycle (body bob)
const SOLO_GAIT = 'wave5';   // one foot in the air at a time, legs without a partner: the body sways by the legs (swayOf)

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (k) => k * k * (3 - 2 * k);
const mix3 = (v, g1, g2) => lerp(lerp(v[0], v[1], g1), v[2], g2);
const frac = (x) => x - Math.floor(x);
const wrap = (a) => a - TAU * Math.round(a / TAU);
const def = (v, d) => (v === undefined || v === null ? d : v);
const list3 = (v, d) => (Array.isArray(v) ? [def(v[0], d), def(v[1], def(v[0], d)), def(v[2], def(v[1], def(v[0], d)))]
  : [def(v, d), def(v, d), def(v, d)]);
/** Repeatable 0..1 number of two integers (idle steps; the look only, never the simulation) */
const hash = (a, b) => frac(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);

/** Does this anim.animal use the jointed walk of C153 (else the C119 gait)? */
export const isLimbed = (an) => !!an && (an.gait !== undefined || an.legs !== undefined);

// ---- small matrix helpers (3x3 row major in plain arrays, no allocation) ------------------------------------------------
/** out = Rx(x) Ry(y) Rz(z) (THREE.Euler 'XYZ', as MonstersView) */
function eulerTo(out, x, y, z) {
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  out[0] = cy * cz; out[1] = -cy * sz; out[2] = sy;
  out[3] = cx * sz + sx * sy * cz; out[4] = cx * cz - sx * sy * sz; out[5] = -sx * cy;
  out[6] = sx * sz - cx * sy * cz; out[7] = sx * cz + cx * sy * sz; out[8] = cx * cy;
}
const _mul = new Float64Array(9);
/** m[o..] = r * m[o..] (rotation part of a frame) */
function preRotate(r, m, o) {
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    _mul[i * 3 + j] = r[i * 3] * m[o + j] + r[i * 3 + 1] * m[o + 3 + j] + r[i * 3 + 2] * m[o + 6 + j];
  }
  for (let i = 0; i < 9; i++) m[o + i] = _mul[i];
}
/** Position of frame o turned by r about the point (x, y, z) */
function turnAbout(r, m, o, x, y, z) {
  const dx = m[o + 9] - x, dy = m[o + 10] - y, dz = m[o + 11] - z;
  m[o + 9] = x + r[0] * dx + r[1] * dy + r[2] * dz;
  m[o + 10] = y + r[3] * dx + r[4] * dy + r[5] * dz;
  m[o + 11] = z + r[6] * dx + r[7] * dy + r[8] * dz;
}
/**
 * Rotation that takes the orthonormal pair (t0, b0) to (t, b): rows into m[o..]; t / b given as numbers, rest pair as
 * arrays { t: [3], b: [3] }
 */
function pairRotation(m, o, tx, ty, tz, bx, by, bz, r0) {
  const t0 = r0.t, b0 = r0.b, c0 = r0.c;
  const cx = ty * bz - tz * by, cy = tz * bx - tx * bz, cz = tx * by - ty * bx;
  m[o] = tx * t0[0] + bx * b0[0] + cx * c0[0]; m[o + 1] = tx * t0[1] + bx * b0[1] + cx * c0[1]; m[o + 2] = tx * t0[2] + bx * b0[2] + cx * c0[2];
  m[o + 3] = ty * t0[0] + by * b0[0] + cy * c0[0]; m[o + 4] = ty * t0[1] + by * b0[1] + cy * c0[1]; m[o + 5] = ty * t0[2] + by * b0[2] + cy * c0[2];
  m[o + 6] = tz * t0[0] + bz * b0[0] + cz * c0[0]; m[o + 7] = tz * t0[1] + bz * b0[1] + cz * c0[1]; m[o + 8] = tz * t0[2] + bz * b0[2] + cz * c0[2];
}

// ---- compile -------------------------------------------------------------------------------------------------------------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a) => scale(a, 1 / Math.max(EPS, len(a)));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Side of the knee when the rest pose is a straight leg: elbow back / stifle forward, sprawl out and up, spider up */
function stylePole(style, fore, side, e1) {
  const want = style === 'mammal' ? [0, 0, fore ? 1 : -1] : style === 'sprawl' ? [side, 0.7, 0] : [side * 0.3, 1, 0];
  const p = sub(want, scale(e1, dot(want, e1)));
  return len(p) > 0.05 ? unit(p) : unit(sub([0, 0, 1], scale(e1, e1[2])));
}

/**
 * What a paw rolls over when its heel lifts: the lower front edge of its outline seen from the side, from the ground point
 * over the toes to the foremost claw. Points (t along the toes, y up, from the paw pivot); from the angle a on (rad) point i
 * is the one on the ground; g = its place on the ground ahead of the ground point (rolled off, no sliding); d = how much
 * the model's sole lies under the ground point at rest (<= 0).
 * @param {object} l      leg (ot, oy, ohx, ohz, W)
 * @param {number[][]} [pts]  points of the paw [x, y, z] (MonsterModels.js measureSole); none = it turns about the ground point
 */
function soleOf(l, pts) {
  const all = [[l.ot, l.oy]];
  for (const p of pts || []) all.push([(p[0] - l.W[0]) * l.ohx + (p[2] - l.W[2]) * l.ohz, p[1] - l.W[1]]);
  let at = all[0];
  for (const p of all) if (p[1] < at[1] || (p[1] === at[1] && p[0] > at[0])) at = p;
  const s = { t: [at[0]], y: [at[1]], a: [0], g: [at[0] - l.ot], d: at[1] - l.oy, n: 1 };
  for (;;) {
    let next = null, a = Math.PI / 2 - 1e-3;
    for (const p of all) {
      if (p[0] < at[0] + EPS) continue;
      const k = Math.atan2(p[1] - at[1], p[0] - at[0]);
      if (k < a) { a = k; next = p; }
    }
    if (!next) return s;
    s.t.push(next[0]); s.y.push(next[1]); s.a.push(a);
    s.g.push(s.g[s.n - 1] + Math.hypot(next[0] - at[0], next[1] - at[1]));
    s.n++;
    at = next;
  }
}

/**
 * anim.animal + the model's bone pivots -> the compiled legs, or null (fewer than 4 jointed legs)
 * @param {object} an      anim.animal of the family (monsterShapes.js)
 * @param {object} bones   { name: { at: [x, y, z], parent } } of the model
 * @param {object} gc      DEFENSE_VIEW.animalGait
 * @param {object} [tips]  measured on the model (MonsterModels.js): { shin bone: [x, y, z] } tips of the legs without a paw,
 *   { paw bone: [[x, y, z], ...] } the outer points of the paws' undersides (soleOf)
 */
export function compileLimbs(an, bones, gc, tips) {
  const legs = [];
  const spec = an.legs || {};
  for (const [pair, infix] of LEG_PAIRS) {
    for (const S of ['L', 'R']) {
      const nl = `leg${infix}${S}`, ns = `shin${infix}${S}`, np = `paw${infix}${S}`;
      if (!bones[nl] || !bones[ns]) continue;
      const sp = spec[pair] || {};
      const style = STYLES.indexOf(sp.style) >= 0 ? sp.style : 'mammal';
      const fore = pair === 'F';
      const P = bones[nl].at, K = bones[ns].at;
      const side = P[0] < 0 || (P[0] === 0 && S === 'L') ? -1 : 1;
      const paw = !!bones[np];
      let W;       // end of the shin: the paw pivot, or the tip itself
      let F;       // the point that stands on the ground
      if (paw) {
        W = bones[np].at;
        const toe = def(sp.toe, Array.isArray(an.toe) ? an.toe[fore ? 0 : 1] : an.toe);
        const out = Array.isArray(toe) ? def(toe[0], 0) : 0, ahead = Array.isArray(toe) ? def(toe[1], 0) : def(toe, 0);
        F = [W[0] + side * out, 0, W[2] - ahead];
      } else {
        const tip = sp.tip ? [side * Math.abs(sp.tip[0]), sp.tip[1], sp.tip[2]] : tips && tips[ns];
        W = tip || [K[0] + (K[0] - P[0]) * 0.8, 0, K[2] + (K[2] - P[2]) * 0.8];
        F = W;
      }
      const L1 = len(sub(K, P)), L2 = len(sub(W, K));
      if (L1 < 1e-4 || L2 < 1e-4) continue;
      const e1 = unit(sub(W, P));
      let n0 = sub(sub(K, P), scale(e1, dot(sub(K, P), e1)));
      // a (nearly) straight rest leg: the style picks the side; the rest pose itself stays as it is (bend ~0)
      n0 = len(n0) > gc.straightShare * (L1 + L2) ? unit(n0) : stylePole(style, fore, side, e1);
      const b0 = cross(e1, n0);
      const rest = (d) => {   // orthonormal frame of a link in the leg's plane
        const t = unit(d);
        const b = unit(sub(b0, scale(t, dot(b0, t))));
        return { t, b, c: cross(t, b) };
      };
      const o = sub(F, W);
      const oh = Math.hypot(o[0], o[2]);
      const off = offsetOf(an, gc, nl);
      legs.push({
        name: nl, pair, side, fore, style, paw, leg: B[nl], shin: B[ns], pawBone: paw ? B[np] : -1,
        P, W, F, L1, L2, reach: Math.max((L1 + L2) * gc.reach, Math.min(L1 + L2, len(sub(W, P)))),   // a rest leg may be straight
         dMin: Math.abs(L1 - L2) + 1e-4,
        e1, n0, thigh: rest(sub(K, P)), shank: rest(sub(W, K)),
        oy: o[1], ot: oh, ohx: oh > 1e-4 ? o[0] / oh : 0, ohz: oh > 1e-4 ? o[2] / oh : -1,
        fold: def(sp.fold, Array.isArray(an.fold) ? an.fold[fore ? 0 : 1] : def(an.fold, 0)) * RAD,
        lift: list3(def(sp.lift, an.lift), 0.05), off, sole: null, heel: 0,
      });
      const l = legs[legs.length - 1];
      l.sole = soleOf(l, paw && tips ? tips[np] : null);
      // the heel lifts at most until the ankle stands above the foremost claw
      if (paw) l.heel = Math.max(gc.pawRollDeg * RAD, -Math.atan2(l.sole.t[l.sole.n - 1], -l.sole.y[l.sole.n - 1]));
      l.ankle0 = ankleFrom(l, 0); l.ankle1 = paw ? ankleFrom(l, l.heel) : null;   // [C157]
    }
  }
  if (legs.length < 4) return null;
  const n = legs.length;
  const gait = gaitOf(an, n);
  const meanZ = legs.reduce((s, l) => s + l.F[2], 0) / n;
  for (const l of legs) l.aft = Math.sign(l.F[2] - meanZ);
  const solo = gait === SOLO_GAIT;
  if (solo) {
    const meanX = legs.reduce((s, l) => s + l.F[0], 0) / n;
    const wide = Math.max(EPS, ...legs.map((l) => Math.abs(l.F[0] - meanX)));
    for (const l of legs) {
      if (an.gait === undefined) l.off = list3(gc.gaits[SOLO_GAIT][l.name], 0);
      // lifted: the body moves away from its foot (unit, to the middle of the others) and leans the same way (-1 .. 1)
      l.sx = (-gc.soloShift * (l.F[0] - meanX)) / (n - 1);
      l.sz = (-gc.soloShift * (l.F[2] - meanZ)) / (n - 1);
      l.sr = (l.F[0] - meanX) / wide;
    }
  }
  const hipY = legs.reduce((s, l) => s + l.P[1], 0) / n;
  const L = {
    legs, gait, solo, hipY, beats: BEATS[gait] || 2,
    ring: legs.reduce((s, l) => s + Math.hypot(l.F[0], l.F[2]), 0) / n,          // the feet's mean distance (turning)
    legLen: legs.reduce((s, l) => s + l.L1 + l.L2, 0) / n,
    stride: list3(an.stride, 0.6), duty: list3(an.duty, n === 4 ? 0.65 : n === 6 ? 0.6 : 0.75),
    gaitAt: Array.isArray(an.gaitAt) && n === 4 ? an.gaitAt : null,
    bob: def(an.bob, 0.01), roll: def(an.roll, 0) * RAD, yaw: def(an.yaw, 0) * RAD, pitch: def(an.pitch, 0) * RAD,
    headNod: def(an.headNod, 0) * RAD, headYaw: def(an.headYaw, 0), tailYaw: def(an.tailYaw, 0) * RAD,
    tailLift: def(an.tailLift, 0) * RAD, armSwing: def(an.armSwing, 0) * RAD,
    armLift: def(an.armLift, 0) * RAD,   // [C158] long arms are carried higher while it walks (the body goes lower then)
    weight: clamp(def(an.weight, 0.4), 0, 1), shift: def(an.shift, 0.02), look: def(an.look, 1),
    breath: def(an.breath, gc.breathShare * hipY),
    sac: bones.sac && an.sac ? { bob: def(an.sac.bob, 0), roll: def(an.sac.roll, 0) * RAD, lag: def(an.sac.lag, 0) } : null,
    body: bones.body.at, has: BONES_OF(bones), crouch: 0, strideScale: 1,
    g1: 0, g2: 0,
  };
  if (solo) for (let i = 0; i < 3; i++) L.duty[i] = Math.max(L.duty[i], 1 - 1 / n);   // a shorter stance = two feet up
  fitStride(L, gc);
  // how far the body may go down (crouch before a leap, dying) until a leg with very unequal links cannot fold any more
  L.lowMost = Infinity;
  for (const l of legs) {
    const h = Math.hypot(l.W[0] - l.P[0], l.W[2] - l.P[2]);
    if (h < l.dMin) L.lowMost = Math.min(L.lowMost, Math.max(0, l.P[1] - l.W[1] - Math.sqrt(l.dMin * l.dMin - h * h)));
  }
  return L;
}
const BONES_OF = (bones) => { const h = new Uint8Array(BONES); for (const k of Object.keys(bones)) if (B[k] !== undefined) h[B[k]] = 1; return h; };
const gaitOf = (an, n) => def(an.gait, DEFAULT_GAIT[n] || 'walk4');
function offsetOf(an, gc, leg) {
  const g = an.gait;
  const t = g === undefined || g === 'walk4' ? gc.offsets : gc.gaits[g];
  return list3(t && t[leg] !== undefined ? t[leg] : gc.gaits.wave8[leg], 0);
}

/**
 * How low the body walks so that every leg reaches its whole step (crouch, unit), and - when even
 * gc.crouchMax of the hip height is not enough - how much shorter the steps have to be (strideScale)
 */
function fitStride(L, gc) {
  const most = gc.crouchMax * L.hipY;
  const m = new Float64Array(9);
  const need = (drop, k) => {
    for (let g = 0; g < 3; g++) {
      if (g > 0 && !L.gaitAt) break;
      const amp = 0.5 * L.duty[g] * L.stride[g] * k;
      for (const tilt of [-1, 1]) {   // the body rolls and flexes while it walks: the hips move with it
        eulerTo(m, 0, L.yaw * tilt, L.roll * tilt);
        for (const l of L.legs) {
          const x = l.P[0] - L.body[0], y = l.P[1] - L.body[1], z = l.P[2] - L.body[2];
          const hx = L.body[0] + m[0] * x + m[1] * y + m[2] * z, hy = L.body[1] + m[3] * x + m[4] * y + m[5] * z,
            hz = L.body[2] + m[6] * x + m[7] * y + m[8] * z;
          for (const s of [-1, 1]) {
            if (dropNeed(l, gc, hx, hy - drop, hz, l.F[0], l.F[1], l.F[2] + s * amp, 0) > 1e-5) return true;
          }
        }
      }
    }
    return false;
  };
  const sag = gc.sagShare * gc.dropMax * L.hipY;   // the sag may take this part of the deepest step
  let k = 1;
  while (k > 0.2 && need(most + sag, k)) k *= 0.95;
  let drop = 0;
  while (drop < most && need(drop, k)) drop += most / 24;
  L.crouch = Math.min(drop, most);
  L.strideScale = k;
  // per leg: how far from its rest place (any direction) it may stand, the body walking low
  L.room = Infinity;
  for (const l of L.legs) {
    l.room = 0;
    const rise = Math.abs(l.P[0]) * Math.abs(L.roll) + L.breath;   // the hip goes up this much with the roll and the breath
    for (let i = 1; i <= 40; i++) {
      const r = (i / 40) * (l.L1 + l.L2);
      let ok = true;
      for (let d = 0; d < 8 && ok; d++) {
        ok = dropNeed(l, gc, l.P[0], l.P[1] - L.crouch - sag + rise, l.P[2], l.F[0] + r * Math.cos((d * Math.PI) / 4), l.F[1],
          l.F[2] + r * Math.sin((d * Math.PI) / 4), 0) <= 1e-5;
      }
      if (!ok) break;
      l.room = r;
    }
    l.room = Math.max(gc.roomMin * (l.L1 + l.L2), l.room - L.shift);   // the weight shift moves the hip sideways
    L.room = Math.min(L.room, l.room);
  }
}

// ---- one leg --------------------------------------------------------------------------------------------------------------
const _a = new Float64Array(3);
/**
 * Paw pivot of leg l for the ground point (cx, cy, cz), the foot turned by fyaw and rolled by rho -> _a. A lifted heel
 * (rho < 0) rolls over the toes onto the claws (l.sole): the lowest point of the paw stays at the height of the sole
 */
function ankleOf(l, cx, cy, cz, fyaw, rho) {
  const c = Math.cos(rho), s = Math.sin(rho);
  let y = l.oy * c + l.ot * s, t = l.ot * c - l.oy * s;   // the paw vector (pivot -> ground point) rolled
  if (rho < 0) {
    const e = l.sole;
    let i = 0;
    while (i + 1 < e.n && e.a[i + 1] <= -rho) i++;
    y = e.y[i] * c + e.t[i] * s - e.d;
    t = e.t[i] * c - e.y[i] * s - e.g[i];
  }
  const ox = l.ohx * t, oz = l.ohz * t;
  const cy1 = Math.cos(fyaw), sy1 = Math.sin(fyaw);
  _a[0] = cx - (ox * cy1 + oz * sy1);
  _a[1] = cy - y;
  _a[2] = cz - (-ox * sy1 + oz * cy1);
}
/** [C157] The paw pivot against the ground point, the foot straight ahead and rolled by rho (restSag, monsterPoseData.js) */
function ankleFrom(l, rho) { ankleOf(l, 0, 0, 0, 0, rho); return [_a[0], _a[1], _a[2]]; }
const dist2 = (x, y, z) => (_a[0] - x) * (_a[0] - x) + (_a[1] - y) * (_a[1] - y) + (_a[2] - z) * (_a[2] - z);

/** May the heel of leg l lift to reach? Only a foot behind its hip (seen along its toes): it rolls off over them */
function heelMay(l, hx, hz, cx, cz, fyaw) {
  if (!l.paw) return false;
  const c = Math.cos(fyaw), s = Math.sin(fyaw);
  return (cx - hx) * (l.ohx * c + l.ohz * s) + (cz - hz) * (l.ohz * c - l.ohx * s) < 0;
}

/** How far the hip (hx, hy, hz) has to go down so that the leg reaches the ground point (heel lifted at most) */
function dropNeed(l, gc, hx, hy, hz, cx, cy, cz, fyaw) {
  let best = Infinity;
  const tries = heelMay(l, hx, hz, cx, cz, fyaw) ? 2 : 1;
  for (let i = 0; i < tries; i++) {
    ankleOf(l, cx, cy, cz, fyaw, i === 0 ? 0 : l.heel);
    const h2 = (_a[0] - hx) * (_a[0] - hx) + (_a[2] - hz) * (_a[2] - hz);
    const r2 = l.reach * l.reach;
    // beyond the reach even straight down: what is missing sideways counts on top (the foot has to step)
    const need = h2 < r2 ? hy - _a[1] - Math.sqrt(r2 - h2) : hy - _a[1] + Math.sqrt(h2) - l.reach;
    if (need < best) best = need;
    if (best <= 0) return 0;
  }
  return best;
}

const _rf = new Float64Array(9);
/**
 * Two-bone IK of leg l in its own plane. Hip (hx, hy, hz), ground point (cx, cy, cz), foot yaw / fold rho, br = the body's
 * rotation (3x3 rows). Writes the frames of leg, shin (and paw) into out (FRAME floats per bone index).
 */
export function solveLeg(l, gc, hx, hy, hz, cx, cy, cz, fyaw, rho, br, out) {
  ankleOf(l, cx, cy, cz, fyaw, rho);
  const max2 = l.reach * l.reach;
  if (dist2(hx, hy, hz) > max2 && heelMay(l, hx, hz, cx, cz, fyaw)) {   // out of reach: the heel lifts as far as needed
    const now = dist2(hx, hy, hz);
    const heel = Math.min(0, l.heel - rho);   // what the swing's fold leaves of it
    ankleOf(l, cx, cy, cz, fyaw, rho + heel);
    if (dist2(hx, hy, hz) < now) {
      let lo = heel, hi = 0;
      for (let it = 0; it < gc.heelSteps; it++) {
        const mid = 0.5 * (lo + hi);
        ankleOf(l, cx, cy, cz, fyaw, rho + mid);
        if (dist2(hx, hy, hz) > max2) hi = mid; else lo = mid;
      }
      rho += lo;
    }
    ankleOf(l, cx, cy, cz, fyaw, rho);
  }
  let ex = _a[0] - hx, ey = _a[1] - hy, ez = _a[2] - hz;
  let d = Math.hypot(ex, ey, ez);
  if (d < EPS) { ex = 0; ey = -1; ez = 0; d = 1; }
  ex /= d; ey /= d; ez /= d;
  d = clamp(d, l.dMin, l.reach);
  // the knee's side: the rest side carried along with the body, then with the leg's direction
  const e0 = l.e1, p0 = l.n0;
  const ax = br[0] * e0[0] + br[1] * e0[1] + br[2] * e0[2], ay = br[3] * e0[0] + br[4] * e0[1] + br[5] * e0[2],
    az = br[6] * e0[0] + br[7] * e0[1] + br[8] * e0[2];
  let nx = br[0] * p0[0] + br[1] * p0[1] + br[2] * p0[2], ny = br[3] * p0[0] + br[4] * p0[1] + br[5] * p0[2],
    nz = br[6] * p0[0] + br[7] * p0[1] + br[8] * p0[2];
  let done = false;
  if (l.style !== 'mammal') {   // sprawl / spider: the plane turns about the vertical with the foot, the knee stays up
    const h0 = Math.hypot(ax, az), h1 = Math.hypot(ex, ez);
    if (h0 > 0.05 && h1 > 0.05) {
      const c = (ax * ex + az * ez) / (h0 * h1), s = (az * ex - ax * ez) / (h0 * h1);   // Ry(angle): x' = x c + z s
      const qx = nx * c + nz * s, qz = -nx * s + nz * c;
      const k = qx * ex + ny * ey + qz * ez;
      const ox = qx - ex * k, oy = ny - ey * k, oz = qz - ez * k;
      const ol = Math.hypot(ox, oy, oz);
      if (ol > 0.15) { nx = ox / ol; ny = oy / ol; nz = oz / ol; done = true; }
    }
  }
  if (!done) {   // mammal: the shortest turn from the rest direction to the new one carries the side along
    const vx = ay * ez - az * ey, vy = az * ex - ax * ez, vz = ax * ey - ay * ex;
    const c = ax * ex + ay * ey + az * ez;
    if (c > -0.999) {
      const ux = vy * nz - vz * ny, uy = vz * nx - vx * nz, uz = vx * ny - vy * nx;
      const k = 1 / (1 + c);
      const wx = vy * uz - vz * uy, wy = vz * ux - vx * uz, wz = vx * uy - vy * ux;
      nx += ux + wx * k; ny += uy + wy * k; nz += uz + wz * k;
    }
    const k = nx * ex + ny * ey + nz * ez;   // rounding: exactly square to the leg
    nx -= ex * k; ny -= ey * k; nz -= ez * k;
    const nl = Math.max(EPS, Math.hypot(nx, ny, nz));
    nx /= nl; ny /= nl; nz /= nl;
  }
  const ca = clamp((l.L1 * l.L1 + d * d - l.L2 * l.L2) / (2 * l.L1 * d), -1, 1);
  const sa = Math.sqrt(1 - ca * ca);
  const tx = ex * ca + nx * sa, ty = ey * ca + ny * sa, tz = ez * ca + nz * sa;   // thigh direction
  const bx = ey * nz - ez * ny, by = ez * nx - ex * nz, bz = ex * ny - ey * nx;   // normal of the leg's plane
  const kx = hx + tx * l.L1, ky = hy + ty * l.L1, kz = hz + tz * l.L1;
  const wx = hx + ex * d, wy = hy + ey * d, wz = hz + ez * d;
  let o = l.leg * FRAME;
  pairRotation(out, o, tx, ty, tz, bx, by, bz, l.thigh);
  out[o + 9] = hx; out[o + 10] = hy; out[o + 11] = hz;
  o = l.shin * FRAME;
  pairRotation(out, o, (wx - kx) / l.L2, (wy - ky) / l.L2, (wz - kz) / l.L2, bx, by, bz, l.shank);
  out[o + 9] = kx; out[o + 10] = ky; out[o + 11] = kz;
  if (!l.paw) return;
  // paw: Ry(fyaw) x the roll by rho about the axis (toe direction x up)
  const c = Math.cos(rho), s = Math.sin(rho), ux = -l.ohz, uz = l.ohx, v = 1 - c;
  _rf[0] = c + ux * ux * v; _rf[1] = -uz * s; _rf[2] = ux * uz * v;
  _rf[3] = uz * s; _rf[4] = c; _rf[5] = -ux * s;
  _rf[6] = ux * uz * v; _rf[7] = ux * s; _rf[8] = c + uz * uz * v;
  const cf = Math.cos(fyaw), sf = Math.sin(fyaw);
  o = l.pawBone * FRAME;
  for (let j = 0; j < 3; j++) {
    out[o + j] = cf * _rf[j] + sf * _rf[6 + j];
    out[o + 3 + j] = _rf[3 + j];
    out[o + 6 + j] = -sf * _rf[j] + cf * _rf[6 + j];
  }
  out[o + 9] = wx; out[o + 10] = wy; out[o + 11] = wz;
}

// ---- the walking monsters --------------------------------------------------------------------------------------------------
const _br = new Float64Array(9);
const _pr = new Float64Array(9);
const _cx = new Float64Array(MAX_LEGS), _cy = new Float64Array(MAX_LEGS), _cz = new Float64Array(MAX_LEGS);
const _fy = new Float64Array(MAX_LEGS), _rho = new Float64Array(MAX_LEGS);

export class MonsterGait {
  /** @param {number} capacity pool slots; @param {object} cfg DEFENSE_VIEW.animalGait */
  constructor(capacity, cfg) {
    this.cfg = cfg;
    const n = capacity * MAX_LEGS;
    // per foot: ground point (m), yaw; where it left the ground; swing progress (< 0 = planted), height (unit); may swing
    // again in this cycle; idle offset (unit)
    this.x = new Float64Array(n); this.z = new Float64Array(n); this.a = new Float64Array(n);
    this.lx = new Float64Array(n); this.lz = new Float64Array(n); this.la = new Float64Array(n);
    this.v = new Float32Array(n); this.y = new Float32Array(n); this.armed = new Uint8Array(n);
    this.jx = new Float32Array(n); this.jz = new Float32Array(n);
    // per monster
    this.c = new Float64Array(capacity);      // gait clock (cycles)
    this.go = new Float32Array(capacity);     // 0 standing .. 1 full walk (walking or turning): share of the body motion
    this.vx = new Float64Array(capacity); this.vz = new Float64Array(capacity); this.va = new Float64Array(capacity);
    this.px = new Float64Array(capacity); this.pz = new Float64Array(capacity); this.pa = new Float64Array(capacity);
    this.seen = new Int32Array(capacity).fill(-9);
    this.frame = 0;
    this.dip = new Float32Array(capacity); this.dipV = new Float32Array(capacity);   // landing spring (unit)
    this.idle = new Int32Array(capacity).fill(-1);
    this.run = new Uint8Array(capacity);      // the gait clock ran last frame
    this.air = new Uint8Array(capacity);    // was off the ground last frame (a leap): its landing gives the big dip
    this.look = new Float32Array(capacity * 4);   // yaw / pitch of head 1 and head 2
    this.led = new Uint8Array(capacity);          // [C157] go, look and the landing dip come from follow()
    this.load = new Float32Array(capacity);       // [C158] push of the legs against the footfalls not given back yet (unit/s2)
    this.land = new Float32Array(capacity);     // [C157] ... the landing dip (unit)
    this.sp = { dip: 0, dipV: 0 };                // scratch: one spring
    this.out = new Float64Array(BONES * FRAME);   // solve()'s frames
    this.at = new Float64Array(5);                // foot()
    this.roll = new Float32Array(n);              // [C158] how far the drawn foot is rolled / folded (rad)
    this.fwd = 0;                                 // [C158] solve(): a move carries the body this far ahead of its feet (unit)
    this.thrust = 0;                             // [C157] solve() of a led one: the bite's thrust the feet did not follow (unit)
    this.drop = 0;                                // solve(): the sag of the last monster (debug)
    this.contact = new Float64Array(MAX_LEGS * 3);   // solve(): the feet's ground points in unit space (dev page)
  }

  reset() { this.seen.fill(-9); this.frame = 0; }

  /** Once per drawn frame, before the monsters */
  beginFrame() { this.frame++; }

  /**
   * [C157] The monster in `slot` is led by a pose state (before step() of every frame): c = the gait clock (cycles), go =
   * share of the body motion, dip = the landing spring (unit), look = [yaw, pitch] x 2 heads (rad). Never called (dev tests):
   * step / lookAt work them out
   */
  follow(slot, c, go, dip, look) {
    this.led[slot] = 1;
    this.c[slot] = c;
    this.go[slot] = go; this.land[slot] = dip;
    for (let i = 0; i < 4; i++) this.look[slot * 4 + i] = look[i];
  }

  /** Every foot at its rest place under the body at (x, z, yaw); w = metres per unit */
  plant(L, slot, x, z, yaw, w) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let i = 0; i < L.legs.length; i++) {
      const f = L.legs[i].F, k = slot * MAX_LEGS + i;
      this.x[k] = x + w * (f[0] * c + f[2] * s);
      this.z[k] = z + w * (-f[0] * s + f[2] * c);
      this.a[k] = yaw; this.v[k] = -1; this.y[k] = 0; this.armed[k] = 1; this.jx[k] = 0; this.jz[k] = 0;
    }
  }

  /**
   * Feet of the monster in `slot` for this frame.
   * @param {object} L      compileLimbs result
   * @param {number} dt     frame seconds (0 = nothing moves)
   * @param {number} x, z, yaw   the drawn body (m, rad); w = metres per unit (horizontal)
   * @param {number} ref    speed (m/s) of a full walk
   * @param {number} mode   FEET.*
   * @param {number} jump   a move longer than this (m) in one frame is a teleport
   */
  step(L, slot, dt, x, z, yaw, w, ref, mode, jump, time) {
    const gc = this.cfg;
    const fresh = this.seen[slot] !== this.frame - 1;
    const led = this.led[slot] === 1;   // [C157]
    this.seen[slot] = this.frame;
    if (fresh) {
      if (!led) this.c[slot] = slot * 0.618;
      this.vx[slot] = 0; this.vz[slot] = 0; this.va[slot] = 0;
      this.dip[slot] = 0; this.dipV[slot] = 0; this.load[slot] = 0; this.idle[slot] = -1; this.air[slot] = 0; this.run[slot] = 0;
      if (!led) {
        this.go[slot] = 0; this.land[slot] = 0;
        for (let i = 0; i < 4; i++) this.look[slot * 4 + i] = 0;
      }
    }
    const mx = x - this.px[slot], mz = z - this.pz[slot], ma = wrap(yaw - this.pa[slot]);
    this.px[slot] = x; this.pz[slot] = z; this.pa[slot] = yaw;
    const teleport = fresh || Math.hypot(mx, mz) > jump;
    if (teleport) this.plant(L, slot, x, z, yaw, w);
    if (!(dt > 0)) return;
    if (!teleport) {
      const k = 1 - Math.exp(-dt * gc.velocitySmooth);
      this.vx[slot] += (mx / dt - this.vx[slot]) * k;
      this.vz[slot] += (mz / dt - this.vz[slot]) * k;
      this.va[slot] += (ma / dt - this.va[slot]) * k;
    }
    this.spring(L, slot, dt);
    if (mode !== FEET.GROUND) {
      if (mode === FEET.BODY) this.plant(L, slot, x, z, yaw, w);   // else the ground points stay where they were
      if (!led) this.go[slot] *= Math.exp(-dt * gc.velocitySmooth);
      if (mode === FEET.LEAP) this.air[slot] = 1;
      return;
    }
    if (this.air[slot]) {   // landed: the knees take the fall
      this.air[slot] = 0;
      this.plant(L, slot, x, z, yaw, w);
      if (!led) this.dipV[slot] -= landKick(L.hipY);   // [C157] led: the pose state's spring has it
    }
    const speed = Math.hypot(this.vx[slot], this.vz[slot]);
    const turn = Math.abs(this.va[slot]) * L.ring * w;
    const walk = clamp(speed / Math.max(1e-3, ref), 0, 1);
    const share = clamp((speed + turn) / Math.max(1e-3, ref), 0, 1);
    mixGait(L, walk);
    const stood = this.go[slot] < gc.startStill;
    if (!led) this.go[slot] += (share - this.go[slot]) * (1 - Math.exp(-dt * gc.velocitySmooth));
    const duty = mix3(L.duty, L.g1, L.g2);
    let stride = mix3(L.stride, L.g1, L.g2) * L.strideScale * lerp(gc.strideMin, 1, share) * w;
    // sideways / turning: the steps only as long as every leg reaches in any direction
    const ahead1 = Math.abs(this.vx[slot] * Math.sin(yaw) + this.vz[slot] * Math.cos(yaw)) / Math.max(1e-3, speed + turn);
    const side = Math.max(gc.strideShort * stride, (2 * L.room * gc.roomShare * w) / duty);
    if (side < stride) stride = lerp(side, stride, ahead1 * ahead1);
    const rate = Math.min(gc.stepHzMax, (speed + turn) / Math.max(1e-3, stride));   // cycles per second
    const moving = rate > gc.stepHzMin;
    const dc = moving ? rate * dt : 0;
    // setting off: one group of legs steps at once, else the others are out of reach before it has landed (all feet up)
    if (!led && moving && stood && !this.run[slot]) this.c[slot] = Math.floor(this.c[slot]) + mix3(L.legs[slot & 1].off, L.g1, L.g2) + duty;
    this.run[slot] = moving ? 1 : 0;
    if (!led) this.c[slot] += dc;
    const clock = this.c[slot];
    const n = L.legs.length;
    const base = slot * MAX_LEGS;
    // a swing takes its share of the cycle, standing a fixed time (bigger monsters slower: gravity, sqrt of the leg length)
    const slow = Math.sqrt(Math.max(0.2, (L.legLen * w) / gc.refLegMeters));
    const dv = clamp(Math.max(moving ? dc / (1 - duty) : 0, dt / (gc.stepSeconds * slow)), 0, dt / gc.swingMinSeconds);
    const half = moving ? (0.5 * duty) / rate : 0;   // seconds from landing to the middle of the stance
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    let up = 0;   // feet in the air now
    for (let i = 0; i < n; i++) if (this.v[base + i] >= 0) up++;
    const most = L.g2 > 0 ? n : Math.ceil(n * (1 - duty) - 0.05) + (n > 6 ? 1 : 0);
    // the feet in the air land before a standing one is out of reach (setting off, a sudden turn); while fewer are up than
    // may be, that one simply steps too
    let left = Infinity;   // s until then
    if (up >= most && up < n && !teleport) {
      const ux = mx / dt, uz = mz / dt, ua = ma / dt;
      for (let i = 0; i < n; i++) {
        const l = L.legs[i], k = base + i;
        if (this.v[k] >= 0) continue;
        const ox = w * (l.F[0] * cy + l.F[2] * sy), oz = w * (-l.F[0] * sy + l.F[2] * cy);
        const ex = this.x[k] - x - ox, ez = this.z[k] - z - oz;
        const qx = -ux - oz * ua, qz = -uz + ox * ua;   // how the foot moves against its rest place
        const far = Math.max(l.room * gc.roomFar * w, 0.5 * duty * stride * gc.farShare);
        const q2 = qx * qx + qz * qz, eq = ex * qx + ez * qz, rest = far * far - ex * ex - ez * ez;
        if (q2 < EPS || rest <= 0) continue;
        left = Math.min(left, (Math.sqrt(eq * eq + q2 * rest) - eq) / q2);
      }
    }
    const hurry = dt / Math.max(left, gc.swingMinSeconds);
    let airborne = 0, worst = -1, worstErr = gc.restError * L.legLen;
    for (let i = 0; i < n; i++) {
      const l = L.legs[i], k = base + i;
      const s = frac(clock - mix3(l.off, L.g1, L.g2));
      if (s < duty) this.armed[k] = 1;
      if (moving) { this.jx[k] = 0; this.jz[k] = 0; }
      const rx = l.F[0] + this.jx[k], rz = l.F[2] + this.jz[k];
      if (this.v[k] < 0) {
        const ex = this.x[k] - (x + w * (rx * cy + rz * sy)), ez = this.z[k] - (z + w * (-rx * sy + rz * cy));
        const err = Math.hypot(ex, ez) / w;
        const due = moving && up < most && this.armed[k] === 1 && s >= duty && s < duty + gc.lateLift * (1 - duty);
        const far = Math.max(l.room * gc.roomFar, (0.5 * duty * stride) / w * gc.farShare);
        if (due || err > far) { this.lift(k); up++; }   // out of reach: steps at once, whatever the others do
        else if (!moving && err > worstErr) { worst = i; worstErr = err; }
      }
      if (this.v[k] >= 0) {
        airborne++;
        let dl = Math.max(dv, (1 - this.v[k]) * hurry);
        // one at a time: it lands on its beat even if it lifted late, else the delay grows from leg to leg
        if (L.solo && moving && s >= duty) dl = Math.max(dl, Math.min(dt / gc.swingMinSeconds, ((1 - this.v[k]) * dc) / Math.max(dc, 1 - s)));
        const v = this.v[k] + dl > 1 - 1e-3 ? 1 : this.v[k] + dl;
        this.v[k] = v;
        const ahead = Math.min(gc.aheadMax, ((1 - v) / dl) * dt + half);
        const pa = yaw + clamp(this.va[slot] * ahead, -gc.turnAhead, gc.turnAhead);
        let c = Math.cos(pa), sn = Math.sin(pa);
        let tx = x + this.vx[slot] * ahead + w * (rx * c + rz * sn);
        let tz = z + this.vz[slot] * ahead + w * (-rx * sn + rz * c);
        if (half > 0) {   // not farther from its rest place at the landing than the leg reaches
          const lead = Math.max(0, ahead - half);
          const la = yaw + clamp(this.va[slot] * lead, -gc.turnAhead, gc.turnAhead);
          c = Math.cos(la); sn = Math.sin(la);
          const ox = x + this.vx[slot] * lead + w * (rx * c + rz * sn), oz = z + this.vz[slot] * lead + w * (-rx * sn + rz * c);
          const off = Math.hypot(tx - ox, tz - oz), room = Math.max(l.room * w * gc.roomShare, ahead1 * ahead1 * 0.5 * duty * stride);
          if (off > room) { tx = ox + ((tx - ox) * room) / off; tz = oz + ((tz - oz) * room) / off; }
        }
        const e = smooth(v);
        this.x[k] = lerp(this.lx[k], tx, e);
        this.z[k] = lerp(this.lz[k], tz, e);
        this.a[k] = this.la[k] + wrap(pa - this.la[k]) * e;
        const size = clamp(Math.hypot(tx - this.lx[k], tz - this.lz[k]) / Math.max(1e-3, stride * duty), gc.liftMin, 1);
        this.y[k] = mix3(l.lift, L.g1, L.g2) * size * Math.sin(Math.PI * v);
        if (v >= 1) {
          this.v[k] = -1; this.y[k] = 0;
          const kick = L.weight * gc.stepDip * L.hipY * TAU * gc.springHz * size * (4 / n);
          this.dipV[slot] -= kick;
          this.load[slot] += kick / LOAD_SECONDS;
        }
      }
    }
    if (moving || airborne > 0) { this.idle[slot] = Math.floor(time / gc.idleStepSeconds + slot * 0.37); return; }
    // standing: the foot farthest from its place steps back; else now and then a small shuffle
    if (worst >= 0) { this.lift(base + worst); return; }
    const turnNo = Math.floor(time / gc.idleStepSeconds + slot * 0.37);
    if (this.idle[slot] >= 0 && turnNo !== this.idle[slot]) {
      const i = Math.min(n - 1, Math.floor(hash(turnNo, slot) * n));
      this.jx[base + i] = (hash(turnNo, slot + 17) - 0.5) * 2 * gc.idleStepShare * L.legLen;
      this.jz[base + i] = (hash(turnNo, slot + 31) - 0.5) * 2 * gc.idleStepShare * L.legLen;
      this.lift(base + i);
    }
    this.idle[slot] = turnNo;
  }

  lift(k) {
    this.v[k] = 0; this.armed[k] = 0;
    this.lx[k] = this.x[k]; this.lz[k] = this.z[k]; this.la[k] = this.a[k];
  }

  /**
   * [C158] Where foot i (leg l) stands against the drawn root at (x, z, yaw), w = m per unit -> scratch [x, height, z, yaw,
   * roll of the foot] (unit, rad); in the air after a leap: its rest place
   */
  foot(slot, i, l, x, z, yaw, w) {
    const f = this.at, k = slot * MAX_LEGS + i;
    f[4] = this.roll[k];
    if (this.air[slot]) { f[0] = l.F[0]; f[1] = 0; f[2] = l.F[2]; f[3] = 0; f[4] = 0; return f; }
    const c = Math.cos(yaw), s = Math.sin(yaw), dx = (this.x[k] - x) / w, dz = (this.z[k] - z) / w;
    f[0] = dx * c - dz * s; f[1] = this.y[k]; f[2] = dx * s + dz * c; f[3] = wrap(this.a[k] - yaw);
    return f;
  }

  /** The body on its legs: a damped spring kicked down by every footfall / landing */
  spring(L, slot, dt) {
    const s = this.sp;
    // [C158] the legs bear the mean of the footfalls: quick steps would add up and hold the body (and its weak spot) down
    const gone = this.load[slot] * (1 - Math.exp(-dt / LOAD_SECONDS));
    this.load[slot] -= gone;
    s.dip = this.dip[slot]; s.dipV = this.dipV[slot] + gone * LOAD_SECONDS;
    springStep(s, L.hipY, dt);
    this.dip[slot] = s.dip; this.dipV[slot] = s.dipV;
  }

  /**
   * Walk motion of the body, the necks, heads and tail: adds to the pose arrays (rad; py = unit heights), by bone index.
   * @param {number} walk  walk share; lean = the family's lean (rad)
   * @param {number} live  0..1 share of the idle life (breath, glances; 0 when frozen / dying)
   */
  bodyPose(L, slot, walk, lean, live, time, px, py, pz, pr) {
    const gc = this.cfg;
    mixGait(L, walk);
    const g2 = L.g2;
    const fade = smooth(clamp(this.go[slot] / gc.fadeWalk, 0, 1));
    walkPose(L, this.c[slot], fade, walk, lean, g2, px, py, pz, pr);
    // breathing: chest up and down, slower for the big ones; the planted feet let the knees work
    if (live > 0) {
      const br = Math.sin(time * TAU * gc.breathHz + slot * 1.7);
      py[B.body] += L.breath * br * live * (1 - 0.6 * fade);
      px[B.body] += gc.breathDeg * RAD * (L.breath / (gc.breathShare * L.hipY)) * br * live * (1 - fade);   // [C158] a family's own breath tips it less / more too
    }
    // heads: look (this.look, followed in lookAt) split over neck and head
    const l0 = slot * 4;
    for (let h = 0; h < 2; h++) {
      const head = h === 0 ? B.head : B.head2, neck = h === 0 ? B.neck : B.neck2;
      if (!L.has[head]) continue;
      const yaw = this.look[l0 + h * 2], pitch = this.look[l0 + h * 2 + 1];
      const ns = L.has[neck] ? gc.neckShare : 0;
      pr[neck] += yaw * ns; px[neck] += pitch * ns;
      pr[head] += yaw * (1 - ns); px[head] += pitch * (1 - ns);
      if (ns > 0 && live > 0) px[neck] += gc.neckIdleDeg * RAD * Math.sin(time * TAU * gc.breathHz * (0.6 + 0.13 * h) + slot + 2.1 * h) * live;
    }
    // tail: every link follows the one before later; it trails behind a turn, idles slowly
    const trail = clamp(-this.va[slot] * gc.tailTurn, -gc.tailTurnMax, gc.tailTurnMax);
    let i = 0;
    for (let b = B.tail; b >= 0; b = i === 1 ? B.tail2 : i === 2 ? B.tail3 : -1) {
      if (!L.has[b]) break;
      pr[b] += trail * (i === 0 ? 0.5 : 0.8);
      if (live > 0) {
        const t = time * TAU * gc.tailIdleHz + slot * 2.3 - i * gc.tailLag;
        pr[b] += gc.tailIdleDeg * RAD * Math.sin(t) * live;
        px[b] += 0.4 * gc.tailIdleDeg * RAD * Math.sin(t * 0.7 + 1) * live;
      }
      i++;
    }
  }

  /**
   * The heads follow the target (or glance about): smoothed yaw / pitch per head (rad, against the body).
   * @param {boolean} has  there is a target at (tx, ty, tz) m; (x, z, yaw) the body, h its height (m)
   */
  lookAt(L, slot, dt, time, has, tx, ty, tz, x, z, yaw, h) {
    lookStep(this.look, slot * 4, L.look, slot, dt, time, has, tx, ty, tz, x, z, yaw, h);   // [C157] shared formula
  }

  /**
   * Frames of the body and the leg bones into this.out (unit space).
   * @param {number} x, z, yaw  the drawn root (m, rad; with a bite's thrust), w / h = metres per unit sideways / up, lift =
   *   the root's height over the ground (m)
   * @param {number} low     how much the body is lowered (unit; crouch before a leap, knees giving way)
   * @param {number} free    0 = feet on their ground points .. 1 = feet on the free pose below
   * @param {number} tuck    free pose: 0 = rest place .. 1 = drawn up under the body (a leap, a rolling ball)
   * @param {number} splay   free pose: feet this share of the leg length outwards (death)
   */
  solve(L, slot, x, z, yaw, w, h, lift, low, free, tuck, splay, px, py, pz, pr) {
    const gc = this.cfg;
    const n = L.legs.length;
    const base = slot * MAX_LEGS;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const fade = smooth(clamp(this.go[slot] / gc.fadeWalk, 0, 1));
    let shx = 0, shz = 0;
    for (let i = 0; i < n; i++) {
      const l = L.legs[i], k = base + i;
      const dx = (this.x[k] - x) / w, dz = (this.z[k] - z) / w;
      const v = this.v[k];
      const up = v >= 0 ? Math.sin(Math.PI * v) : 0;
      shx -= l.side * up; shz -= 0.5 * l.aft * up;
      let fx = dx * c - dz * s, fz = dx * s + dz * c, fy = l.F[1] + this.y[k] - lift / h;
      let a = wrap(this.a[k] - yaw), rho = l.fold * up;
      if (free > 0) {
        const out = l.F[0] + l.side * splay * (l.L1 + l.L2);
        // drawn up: mammals fore legs forward / hind legs back, sprawlers and spiders pull the feet in under the body
        const tkx = l.style === 'mammal' ? out : lerp(out, l.P[0], gc.tuckIn);
        const tkz = l.style === 'mammal' ? l.F[2] + l.aft * gc.tuckAlong * (l.L1 + l.L2) : lerp(l.F[2], l.P[2], gc.tuckIn);
        fx = lerp(fx, lerp(out, tkx, tuck), free);
        fz = lerp(fz, lerp(l.F[2], tkz, tuck), free);
        fy = lerp(fy, l.F[1] + gc.tuckUp * l.P[1] * tuck, free);
        a *= 1 - free;
        rho = lerp(rho, l.fold * tuck, free);
      }
      _cx[i] = fx; _cy[i] = fy; _cz[i] = fz; _fy[i] = a; _rho[i] = rho; this.roll[k] = rho;
      this.contact[i * 3] = fx; this.contact[i * 3 + 1] = fy; this.contact[i * 3 + 2] = fz;
    }
    const pairs = n / 2;
    const ground = 1 - free;
    let bx = L.body[0] + (L.shift * shx * ground) / pairs;
    let bz = L.body[2] + (L.shift * shz * ground) / pairs;
    if (L.solo) {   // walking: by the clock instead of by the lifted feet
      const sw = swayOf(L, this.c[slot]);
      bx = lerp(bx, L.body[0] + sw[0] * ground, fade);
      bz = lerp(bz, L.body[2] + sw[1] * ground, fade);
    }
    bz -= this.fwd;   // [C158]
    const dip = Math.max(-gc.dipMax * L.hipY, this.dip[slot] + this.land[slot]);   // [C157] footfalls + the landing
    let by = L.body[1] + py[B.body] - low + dip * ground - L.crouch * fade * ground;
    eulerTo(_br, px[B.body], pr[B.body], pz[B.body]);
    // sag: the body goes down until every standing leg reaches its ground point (a leg just before its landing / after
    // its lift-off already counts in part: no jump)
    let drop = 0;
    if (ground > 0) {
      for (let i = 0; i < n; i++) {
        const l = L.legs[i], v = this.v[base + i];
        const g = v < 0 ? 1 : smooth(Math.abs(2 * v - 1));
        const rx = l.P[0] - L.body[0], ry = l.P[1] - L.body[1], rz = l.P[2] - L.body[2];
        const need = dropNeed(l, gc, bx + _br[0] * rx + _br[1] * ry + _br[2] * rz, by + _br[3] * rx + _br[4] * ry + _br[5] * rz,
          bz + _br[6] * rx + _br[7] * ry + _br[8] * rz, _cx[i], _cy[i], _cz[i], _fy[i]) * g * ground;
        if (need > drop) drop = need;
      }
      drop = Math.min(drop, gc.dropMax * L.hipY);
      if (this.led[slot]) {   // [C157] the body (and the weak spot on it) stays near the simulation's sag: feet at their rest places
        const still = ground * (1 - fade);
        const rest = still > 0 ? still * restSag(L, L.body, bx - L.body[0], by - L.body[1], bz - L.body[2],
          px[B.body], pr[B.body], pz[B.body], this.thrust) : 0;
        const loose = SAG_LOOSE * L.hipY;
        drop = clamp(drop, rest - loose, rest + loose);
      }
      by -= drop;
      if (this.led[slot]) this.drag(L, slot, bx, by, bz, x, z, w, c, s, ground);
    }
    this.drop = drop;
    const out = this.out;
    const bo = B.body * FRAME;
    for (let i = 0; i < 9; i++) out[bo + i] = _br[i];
    out[bo + 9] = bx; out[bo + 10] = by; out[bo + 11] = bz;
    for (let i = 0; i < n; i++) {
      const l = L.legs[i];
      const rx = l.P[0] - L.body[0], ry = l.P[1] - L.body[1], rz = l.P[2] - L.body[2];
      const hx = bx + _br[0] * rx + _br[1] * ry + _br[2] * rz, hy = by + _br[3] * rx + _br[4] * ry + _br[5] * rz,
        hz = bz + _br[6] * rx + _br[7] * ry + _br[8] * rz;
      solveLeg(l, gc, hx, hy, hz, _cx[i], _cy[i], _cz[i], _fy[i], _rho[i], _br, out);
      posePart(l.leg, l.shin, l.pawBone, px, pz, pr, out);
      posePart(l.shin, l.pawBone, -1, px, pz, pr, out);
      if (l.paw) posePart(l.pawBone, -1, -1, px, pz, pr, out);
    }
    return out;
  }

  /**
   * [C157] solve(): a standing foot the leg does not reach (the body may not sink any more) slides over the ground towards its
   * hip and stays there. Body at (bx, by, bz) unit turned by _br; root (x, z) m, c / s = cos / sin of its yaw, w = m per unit
   */
  drag(L, slot, bx, by, bz, x, z, w, c, s, ground) {
    const gc = this.cfg, base = slot * MAX_LEGS;
    for (let i = 0; i < L.legs.length; i++) {
      const l = L.legs[i], k = base + i;
      if (this.v[k] >= 0) continue;
      const rx = l.P[0] - L.body[0], ry = l.P[1] - L.body[1], rz = l.P[2] - L.body[2];
      const hx = bx + _br[0] * rx + _br[1] * ry + _br[2] * rz, hy = by + _br[3] * rx + _br[4] * ry + _br[5] * rz,
        hz = bz + _br[6] * rx + _br[7] * ry + _br[8] * rz;
      if (dropNeed(l, gc, hx, hy, hz, _cx[i], _cy[i], _cz[i], _fy[i]) < EPS) continue;
      ankleOf(l, _cx[i], _cy[i], _cz[i], _fy[i], heelMay(l, hx, hz, _cx[i], _cz[i], _fy[i]) ? l.heel : 0);
      const ax = _a[0] - hx, az = _a[2] - hz, far = Math.sqrt(ax * ax + az * az), up = hy - _a[1];
      const may = Math.sqrt(Math.max(0, l.reach * l.reach - up * up));
      if (!(far > may)) continue;
      const dx = ax * (may / far - 1), dz = az * (may / far - 1);
      _cx[i] += dx; _cz[i] += dz;
      this.contact[i * 3] = _cx[i]; this.contact[i * 3 + 2] = _cz[i];
      if (ground >= 1) { this.x[k] += w * (dx * c + dz * s); this.z[k] += w * (-dx * s + dz * c); }
    }
  }
}

/** A pose (anim.windup / attack / leap / death, twitches) of leg bone b on top of the IK: it and the links below turn */
function posePart(b, c1, c2, px, pz, pr, out) {
  if (px[b] === 0 && pz[b] === 0 && pr[b] === 0) return;
  eulerTo(_pr, px[b], pr[b], pz[b]);
  const o = b * FRAME;
  const x = out[o + 9], y = out[o + 10], z = out[o + 11];
  preRotate(_pr, out, o);
  if (c1 >= 0) { preRotate(_pr, out, c1 * FRAME); turnAbout(_pr, out, c1 * FRAME, x, y, z); }
  if (c2 >= 0) { preRotate(_pr, out, c2 * FRAME); turnAbout(_pr, out, c2 * FRAME, x, y, z); }
}

/** Body, head, tail, arms and sac by the gait clock c (cycles); the part the Blender review frames copy */
export function walkPose(L, c, fade, walk, lean, g2, px, py, pz, pr) {
  limbBody(L, c, fade, walk, lean, g2, L.has, B, px, py, pz, pr);   // [C157] all but the tail: shared with the simulation
  const w1 = TAU * c;
  let i = 0;
  for (let b = B.tail; b >= 0; b = i === 1 ? B.tail2 : i === 2 ? B.tail3 : -1) {
    if (!L.has[b]) break;
    pr[b] += L.tailYaw * fade * Math.sin(w1 - 1 - i * 0.9);
    px[b] += L.tailLift * g2 * fade;
    i++;
  }
}
