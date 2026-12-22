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
import { FEET, mixGait, stepPace, springStep, landKick, lookStep, swayOf, limbBody, restSag, fadeOf } from '../sim/monsterPose.js';
import { compileBiped, turnRate, BIPED_WALK_MOST } from '../sim/monsterBiped.js';   // [C162]
import { compileQuad, quadBody, carryHips } from '../sim/monsterQuad.js';   // [C162] four legs, a bending back
import { compileTorso } from '../sim/monsterTorso.js';   // [C162] an upright torso on four legs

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
// ---- [C162] two legs (docs/notes/c162-gait.md): the left foot lands at 0, the right one at half of the cycle
const BIPED_GAIT = 'walk2';
const BIPED_OFFSETS = { legL: 0, legR: 0.5 };
/** The foot over one cycle (deg; anim.animal.foot may give its own): the heel comes off the ground from this share of the
 *  stance on, up to `off` when it lifts; folds by `fold` in the first part of the swing; lands on the heel, the toes `up` */
const FOOT = { from: 0.55, off: 32, fold: 48, up: 14 };
const FOLD_AT = 0.22, LEVEL_AT = 0.7;   // shares of the swing: most folded, level again
const ROLL_DOWN = 0.09;      // after landing on the heel the sole is flat after this share of the cycle (at least ROLL_SECONDS)
const ROLL_SECONDS = 0.12;
const TOE_BEND = 55 * Math.PI / 180;   // a lifted heel bends the toes up to this, then the whole foot goes over them
const TOE_DROOP = 0.45;      // in the air they follow the foot's fold by this share less
// the cape (a tail under the chest): hangs down whatever the chest does, blown back by walking, kept behind the legs
const CAPE = { hz: 0.45, damp: 0.55, back: 4, wind: 9, flow: 5, flowHz: 0.4, flowLag: 0.8, clear: 0.02, hem: 0.08, over: 0.02, turn: 0.25, turnMax: 0.35,
  push: 8,        // rad per s: pushed out of the legs / the ground at most this fast
  onBack: 5 * Math.PI / 180,   // its first link at most this much nearer to the back than at rest (the model's shoulder blades)
  calf: 0.23, kneel: [0.12, 0.45],  // height of a kneeling one's calves and heels; dying: (low) from standing to kneeling
  lie: 0.67 };    // dying: from here on (low) it comes down along the back
const CAPE_LINKS = 3;
/** [C162] four legs with toes: as FOOT per pair (anim.animal.legs.F / B .foot may give its own); they land on the ball */
const QUAD_FOOT = { F: { from: 0.6, off: 24, fold: 62, up: 0 }, B: { from: 0.45, off: 30, fold: 34, up: 0 } };
const FIT_STANCE = 8;        // steps from landing to lift when the strides are fitted to a bending back ...
const FIT_ROOM = 0.015;      // ... with this share of the hip height to spare (breath, weight shift, the springs)
const TAIL_LINK_LATER = 0.14;   // cycles: every link of its tail follows the one before this much later
const CATCH_UP = 0.25;      // the feet's clock runs at most this share faster / slower until it is the simulation's again
const STAND_SHIFT = 0.45;    // standing on one foot for a moment: this share of the walk's weight shift (the weak spot does not know of it)
const SHOULDER_BREATH = 1.2 * Math.PI / 180;
const HEEL_BAND = 0.012;    // points of a foot this near its sole can be the heel (unit)

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (k) => k * k * (3 - 2 * k);
const mix3 = (v, g1, g2) => lerp(lerp(v[0], v[1], g1), v[2], g2);
const frac = (x) => x - Math.floor(x);
const wrap = (a) => a - TAU * Math.round(a / TAU);
const halfTurn = (c) => c - Math.round(c);   // cycles -> -0.5 .. 0.5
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
  const s = { t: [at[0]], y: [at[1]], a: [0], g: [at[0] - l.ot], d: at[1] - l.oy, n: 1, ht: at[0], hy: at[1] };
  for (const p of all) if (p[1] < at[1] + HEEL_BAND && p[0] < s.ht) { s.ht = p[0]; s.hy = p[1]; }   // [C162] the heel: the rear end of the sole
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
  const two = an.gait === BIPED_GAIT;   // [C162]
  for (const [pair, infix] of two ? LEG_PAIRS.slice(0, 1) : LEG_PAIRS) {
    for (const S of ['L', 'R']) {
      const nl = `leg${infix}${S}`, ns = `shin${infix}${S}`, np = `paw${infix}${S}`;
      if (!bones[nl] || !bones[ns]) continue;
      const sp = spec[pair] || {};
      const style = STYLES.indexOf(sp.style) >= 0 ? sp.style : 'mammal';
      const fore = pair === 'F' && !two;   // two legs are hind legs: the knee bends to the front
      const P = bones[nl].at, K = bones[ns].at;
      const side = P[0] < 0 || (P[0] === 0 && S === 'L') ? -1 : 1;
      const paw = !!bones[np];
      let W;       // end of the shin: the paw pivot, or the tip itself
      let F;       // the point that stands on the ground
      if (paw) {
        W = bones[np].at;
        // [C162] toes with a joint of their own: the foot stands on the ball under it
        const joint = bones[`toe${infix}${S}`], ball = joint ? [side * (joint.at[0] - W[0]), W[2] - joint.at[2]] : undefined;
        const toe = def(sp.toe, Array.isArray(an.toe) ? an.toe[fore ? 0 : 1] : def(an.toe, ball));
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
        P, W, F, L1, L2, reach: Math.max((L1 + L2) * def(sp.reach, gc.reach),Math.min(L1 + L2, len(sub(W, P)))),   // a rest leg may be straight
         dMin: Math.abs(L1 - L2) + 1e-4,
        e1, n0, thigh: rest(sub(K, P)), shank: rest(sub(W, K)),
        oy: o[1], ot: oh, ohx: oh > 1e-4 ? o[0] / oh : 0, ohz: oh > 1e-4 ? o[2] / oh : -1,
        fold: def(sp.fold, Array.isArray(an.fold) ? an.fold[fore ? 0 : 1] : def(an.fold, 0)) * RAD,
        lift: list3(def(sp.lift, an.lift), 0.05), off, sole: null, heel: 0, two, toe: -1, T: null, tt: 0, tipLen: 0, rho: 0,
      });
      const l = legs[legs.length - 1];
      l.sole = soleOf(l, paw && tips ? tips[np] : null);
      // the heel lifts at most until the ankle stands above the foremost claw
      if (paw) l.heel = Math.max(gc.pawRollDeg * RAD, -Math.atan2(l.sole.t[l.sole.n - 1], -l.sole.y[l.sole.n - 1]));
      l.ankle0 = ankleFrom(l, 0); l.ankle1 = paw ? ankleFrom(l, l.heel) : null;   // [C157]
      const nt = `toe${infix}${S}`;   // [C162]
      l.toe = paw && bones[nt] && bones[nt].parent === np ? B[nt] : -1;
      if (l.toe >= 0) {
        l.T = sub(bones[nt].at, W); l.tt = l.T[0] * l.ohx + l.T[2] * l.ohz;   // the joint against the paw pivot, along the foot
        l.tipLen = Math.max(EPS, ...((tips && tips[nt]) || []).map((p) => (p[0] - W[0]) * l.ohx + (p[2] - W[2]) * l.ohz - l.tt));
        l.heel = Math.max(l.heel, -TOE_BEND);
        l.ankle1 = ankleFrom(l, l.heel);
      }
      if (two) l.off = list3(BIPED_OFFSETS[nl], 0);
    }
  }
  if (legs.length < (two ? 2 : 4)) return null;
  const n = legs.length;
  const gait = gaitOf(an, n);
  const meanZ = legs.reduce((s, l) => s + l.F[2], 0) / n;
  for (const l of legs) l.aft = Math.sign(l.F[2] - meanZ);
  const solo = gait === SOLO_GAIT || two;
  if (two) {   // [C162] the weight goes over the standing foot: away from the lifted one
    for (const l of legs) { l.sx = -l.side * def(an.shift, 0.02); l.sz = 0; l.sr = l.side; }
  } else if (solo) {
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
    gaitAt: Array.isArray(an.gaitAt) && (n === 4 || two) ? an.gaitAt : null,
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
  L.biped = null;
  if (two) {   // [C162]
    L.biped = compileBiped(an, (name) => (bones[name] && B[name] !== undefined ? B[name] : -1));
    L.yaw = L.biped.pelvisYaw; L.roll = L.biped.pelvisRoll;   // how the hips move, for fitStride
    L.foot = Object.assign({}, FOOT, an.foot);
    L.cape = capeOf(bones);
  } else if (solo) for (let i = 0; i < 3; i++) L.duty[i] = Math.max(L.duty[i], 1 - 1 / n);   // a shorter stance = two feet up
  L.torso = !two && an.torso && bones.spine && bones.chest   // [C162] a centaur: all legs hang on the body, the torso stands on it
    ? compileTorso(an, (name) => (bones[name] && B[name] !== undefined ? B[name] : -1)) : null;
  L.quad = null;
  if (!two && n === 4 && bones.spine && bones.chest && !L.torso) {   // [C162] a back that bends: the fore legs hang on the chest
    L.quad = compileQuad(an, (name) => (bones[name] && B[name] !== undefined ? B[name] : -1), bones);
    L.yaw = L.quad.pelvisYaw; L.roll = L.quad.pelvisRoll;
    L.tailWave = def(an.tailWave, 0) * RAD;
    for (const l of legs) l.foot = Object.assign({}, QUAD_FOOT[l.pair], (spec[l.pair] || {}).foot);
  }
  // where the hip is as if the body had not turned: carryHips puts the shoulders there; every other rig: where it is at rest.
  // on = the bone that carries it (MonsterDeath)
  for (const l of legs) {
    l.H = L.quad ? new Float64Array(l.P) : l.P;
    l.on = L.quad && l.fore ? B[l.side < 0 ? 'clavL' : 'clavR'] : B.body;
    if (L.quad && l.fore && !L.has[l.on]) l.on = B.chest;
  }
  fitStride(L, gc);
  // how far the body may go down (crouch before a leap, dying) until a leg with very unequal links cannot fold any more
  L.lowMost = Infinity;
  for (const l of legs) {
    const h = Math.hypot(l.W[0] - l.P[0], l.W[2] - l.P[2]);
    if (h < l.dMin) L.lowMost = Math.min(L.lowMost, Math.max(0, l.P[1] - l.W[1] - Math.sqrt(l.dMin * l.dMin - h * h)));
  }
  return L;
}
/** [C162] A cape = tail, tail2, tail3 under the chest: per link [down, back, length, rest angle behind the plumb line], or null */
function capeOf(bones) {
  if (!bones.tail || bones.tail.parent !== 'chest' || !bones.tail2 || !bones.tail3 || !bones.spine) return null;
  const at = [bones.tail.at, bones.tail2.at, bones.tail3.at];
  const links = [];
  for (let i = 0; i < CAPE_LINKS; i++) {
    let dy, dz;
    if (i < CAPE_LINKS - 1) { dy = at[i][1] - at[i + 1][1]; dz = at[i + 1][2] - at[i][2]; }
    else { dy = Math.max(0.05, at[i][1] - CAPE.hem); dz = (links[i - 1].dz / links[i - 1].dy) * dy; }   // goes on straight to the hem
    links.push({ dy, dz, len: Math.hypot(dy, dz), rest: Math.atan2(dz, dy) });
  }
  return { links, at: at.map((p) => [p[1], p[2]]), spine: [bones.spine.at[1], bones.spine.at[2]], chest: [bones.chest.at[1], bones.chest.at[2]],
    body: [bones.body.at[1], bones.body.at[2]] };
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
  const fits = L.quad ? (drop, k) => needQuad(L, gc, drop, k) : need;
  const sag = (L.quad ? SAG_LOOSE : gc.sagShare * gc.dropMax) * L.hipY;   // the sag may take this part of the deepest step ([C162] quad: as much as solve() leaves it)
  let k = 1;
  while (k > 0.2 && fits(most + sag, k)) k *= 0.95;
  let drop = 0;
  while (drop < most && fits(drop, k)) drop += most / 24;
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

/**
 * [C162] fitStride of a bending back: is a leg too short somewhere in its stance, the body `drop` lower and the steps k x as long?
 * The hips and shoulders are where the gait has them at that moment (a gallop's steps fit the legs only because the back bends)
 */
function needQuad(L, gc, drop, k) {
  const px = new Float64Array(BONES), py = new Float64Array(BONES), pz = new Float64Array(BONES), pr = new Float64Array(BONES);
  const m = new Float64Array(9);
  for (let g = 0; g < (L.gaitAt ? 3 : 1); g++) {
    const g1 = g > 0 ? 1 : 0, g2 = g > 1 ? 1 : 0, duty = L.duty[g];
    for (const l of L.legs) for (let i = 0; i <= FIT_STANCE; i++) {   // from its landing to its lift
      const s = (duty * i) / FIT_STANCE, c = l.off[g] + s;
      px.fill(0); py.fill(0); pz.fill(0); pr.fill(0);
      quadBody(L, c, 1, 1, g1, g2, L.has, B, px, py, pz, pr);
      carryHips(L, L.has, B, px, py, pz, pr);
      eulerTo(m, px[B.body], pr[B.body], pz[B.body]);
      const x = l.H[0] - L.body[0], y = l.H[1] - L.body[1], z = l.H[2] - L.body[2];
      if (dropNeed(l, gc, L.body[0] + m[0] * x + m[1] * y + m[2] * z, L.body[1] + py[B.body] + m[3] * x + m[4] * y + m[5] * z - drop + FIT_ROOM * L.hipY,
        L.body[2] + m[6] * x + m[7] * y + m[8] * z, l.F[0], l.F[1], l.F[2] + (s - 0.5 * duty) * L.stride[g] * k, 0) > 1e-5) return true;
    }
  }
  return false;
}

// ---- one leg --------------------------------------------------------------------------------------------------------------
const _pace = { gear: 0, pace: 0 };   // [C162] stepPace
const _a = new Float64Array(3);
/**
 * Paw pivot of leg l for the ground point (cx, cy, cz), the foot turned by fyaw and rolled by rho -> _a. A lifted heel
 * (rho < 0) rolls over the toes onto the claws (l.sole): the lowest point of the paw stays at the height of the sole
 */
function ankleOf(l, cx, cy, cz, fyaw, rho) {
  const c = Math.cos(rho), s = Math.sin(rho);
  let y = l.oy * c + l.ot * s, t = l.ot * c - l.oy * s;   // the paw vector (pivot -> ground point) rolled
  if (rho < 0 && l.toe >= 0) {   // [C162] the heel rises about the joint of the toes, which stay where they are
    y = l.T[1] * c + l.tt * s - (l.T[1] - l.oy);
    t = l.tt * c - l.T[1] * s - (l.tt - l.ot);
  } else if (rho < 0) {
    const e = l.sole;
    let i = 0;
    while (i + 1 < e.n && e.a[i + 1] <= -rho) i++;
    y = e.y[i] * c + e.t[i] * s - e.d;
    t = e.t[i] * c - e.y[i] * s - e.g[i];
  } else if (rho > 0 && l.two) {   // [C162] the toes up: it stands on its heel
    const e = l.sole;
    y = e.hy * c + e.ht * s - (e.hy - l.oy);
    t = e.ht * c - e.hy * s - (e.ht - l.ot);
  }
  const ox = l.ohx * t, oz = l.ohz * t;
  const cy1 = Math.cos(fyaw), sy1 = Math.sin(fyaw);
  _a[0] = cx - (ox * cy1 + oz * sy1);
  _a[1] = cy - y;
  _a[2] = cz - (-ox * sy1 + oz * cy1);
}
/** [C157] The paw pivot against the ground point, the foot straight ahead and rolled by rho (restSag, monsterPoseData.js) */
export function ankleFrom(l, rho) { ankleOf(l, 0, 0, 0, 0, rho); return [_a[0], _a[1], _a[2]]; }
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
  l.rho = rho;   // [C162] how far the foot is rolled in the end (toeFrame)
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
      l.rho = rho;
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

/**
 * [C162] The toes of leg l on its solved paw frame (l.rho = its roll): on the ground they stay flat while the heel rises, up to
 * TOE_BEND; air = 0 .. 1: in the air they follow the foot
 */
export function toeFrame(l, air, out) {
  if (l.toe < 0) return;
  const rho = l.rho, flat = rho >= 0 ? rho : Math.min(0, rho + TOE_BEND);
  // in the air not under the ground with their tips (at this height of the joint over where it stands)
  const high = out[l.pawBone * FRAME + 10] + out[l.pawBone * FRAME + 3] * l.T[0] + out[l.pawBone * FRAME + 4] * l.T[1] + out[l.pawBone * FRAME + 5] * l.T[2] - (l.T[1] - l.oy);
  const droop = rho >= 0 ? rho : Math.max(rho * (1 - TOE_DROOP), -Math.asin(clamp(high / l.tipLen, 0, 1)));
  const turn = lerp(flat, droop, air) - rho;
  const c = Math.cos(turn), s = Math.sin(turn), ux = -l.ohz, uz = l.ohx, v = 1 - c;
  _rf[0] = c + ux * ux * v; _rf[1] = -uz * s; _rf[2] = ux * uz * v;
  _rf[3] = uz * s; _rf[4] = c; _rf[5] = -ux * s;
  _rf[6] = ux * uz * v; _rf[7] = ux * s; _rf[8] = c + uz * uz * v;
  const p = l.pawBone * FRAME, o = l.toe * FRAME, T = l.T;
  for (let i = 0; i < 3; i++) {
    const a = out[p + i * 3], b = out[p + i * 3 + 1], d = out[p + i * 3 + 2];
    for (let j = 0; j < 3; j++) out[o + i * 3 + j] = a * _rf[j] + b * _rf[3 + j] + d * _rf[6 + j];
    out[o + 9 + i] = out[p + 9 + i] + a * T[0] + b * T[1] + d * T[2];
  }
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
    this.gear = new Uint8Array(capacity);     // [C162] stepPace: the gait a quad goes for, where it is between them
    this.pace = new Float32Array(capacity);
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
    this.rho = new Float32Array(n); this.rho0 = new Float32Array(n);   // [C162] two legs: roll of the foot over its cycle, at its lift
    this.capeA = new Float32Array(capacity * CAPE_LINKS); this.capeV = new Float32Array(capacity * CAPE_LINKS);   // [C162] its links (rad, against the plumb line)
    this.late = new Float32Array(capacity);        // [C162] two legs: the feet's clock - c (cycles, -0.5 .. 0.5)
    this.bodyAt = new Float32Array(capacity * 2);  // [C162] y, z of the last drawn body (unit)
    this.fwd = 0;                                 // [C158] solve(): a move carries the body this far ahead of its feet (unit)
    this.thrust = 0;                             // [C157] solve() of a led one: the bite's thrust the feet did not follow (unit)
    this.ahead = 0;                               // [C162] step(): a hop carries root and feet this far ahead of the monster's place (m)
    this.flew = new Uint8Array(capacity);         // [C162] ... its feet have let go of the ground (hopMode)
    this.drop = 0;                                // solve(): the sag of the last monster (debug)
    this.contact = new Float64Array(MAX_LEGS * 3);   // solve(): the feet's ground points in unit space (dev page)
  }

  reset() { this.seen.fill(-9); this.frame = 0; }

  /** Once per drawn frame, before the monsters */
  beginFrame() { this.frame++; }

  /**
   * [C157] The monster in `slot` is led by a pose state (before step() of every frame): c = the gait clock (cycles), go =
   * share of the body motion, dip = the landing spring (unit), look = [yaw, pitch] x 2 heads (rad), pace = the gait of a quad
   * (stepPace). Never called (dev tests): step / lookAt work them out
   */
  follow(slot, c, go, dip, look, pace = 0) {
    this.led[slot] = 1;
    this.pace[slot] = pace;
    this.c[slot] = c;
    this.go[slot] = go; this.land[slot] = dip;
    for (let i = 0; i < 4; i++) this.look[slot * 4 + i] = look[i];
  }

  /**
   * [C162] FEET mode of a monster in a hop (monsterMoves.js), free = hopFree of its height: first the feet hold on to where they
   * stood, once they have let go their ground points travel along under the body until it is down again
   */
  hopMode(slot, free) {
    if (!(free > 0)) { this.flew[slot] = 0; return FEET.GROUND; }
    if (free >= 1) this.flew[slot] = 1;
    return this.flew[slot] ? FEET.BODY : FEET.LEAP;
  }

  /** Every foot at its rest place under the body at (x, z, yaw); w = metres per unit */
  plant(L, slot, x, z, yaw, w) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let i = 0; i < L.legs.length; i++) {
      const f = L.legs[i].F, k = slot * MAX_LEGS + i;
      this.x[k] = x + w * (f[0] * c + f[2] * s);
      this.z[k] = z + w * (-f[0] * s + f[2] * c);
      this.a[k] = yaw; this.v[k] = -1; this.y[k] = 0; this.armed[k] = 1; this.jx[k] = 0; this.jz[k] = 0;
      this.rho[k] = 0; this.rho0[k] = 0;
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
      this.dip[slot] = 0; this.dipV[slot] = 0; this.load[slot] = 0; this.idle[slot] = -1; this.air[slot] = 0; this.run[slot] = 0; this.late[slot] = 0;
      this.bodyAt[slot * 2] = L.body[1]; this.bodyAt[slot * 2 + 1] = L.body[2];   // [C162]
      for (let i = slot * CAPE_LINKS; i < (slot + 1) * CAPE_LINKS; i++) { this.capeA[i] = 0; this.capeV[i] = 0; }
      if (!led) {
        this.go[slot] = 0; this.land[slot] = 0; this.gear[slot] = 0; this.pace[slot] = 0;
        for (let i = 0; i < 4; i++) this.look[slot * 4 + i] = 0;
      }
    }
    const mx = x - this.px[slot], mz = z - this.pz[slot], ma = wrap(yaw - this.pa[slot]);
    this.px[slot] = x; this.pz[slot] = z; this.pa[slot] = yaw;
    if (this.ahead !== 0) { x -= Math.sin(yaw) * this.ahead; z -= Math.cos(yaw) * this.ahead; }   // [C162]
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
    const walk = clamp(speed / Math.max(1e-3, ref), 0, L.biped ? BIPED_WALK_MOST : 1);
    const share = clamp((speed + turn) / Math.max(1e-3, ref), 0, 1);
    if (!led && (L.quad || (L.biped && L.biped.gears))) {   // [C162]
      _pace.gear = this.gear[slot]; _pace.pace = this.pace[slot];
      stepPace(_pace, L, walk, dt);
      this.gear[slot] = _pace.gear; this.pace[slot] = _pace.pace;
    }
    mixGait(L, walk, this.pace[slot]);
    const stood = this.go[slot] < gc.startStill;
    if (!led) this.go[slot] += (share - this.go[slot]) * (1 - Math.exp(-dt * gc.velocitySmooth));
    const duty = mix3(L.duty, L.g1, L.g2);
    let stride = mix3(L.stride, L.g1, L.g2) * L.strideScale * lerp(gc.strideMin, 1, share) * w;
    // sideways / turning: the steps only as long as every leg reaches in any direction
    const ahead1 = Math.abs(this.vx[slot] * Math.sin(yaw) + this.vz[slot] * Math.cos(yaw)) / Math.max(1e-3, speed + turn);
    const side = Math.max(gc.strideShort * stride, (2 * L.room * gc.roomShare * w) / duty);
    if (side < stride) stride = lerp(side, stride, ahead1 * ahead1);
    const rate = Math.min(gc.stepHzMax, Math.max((speed + turn) / Math.max(1e-3, stride), turnRate(L.biped, Math.abs(this.va[slot]))));   // cycles per second
    const moving = rate > gc.stepHzMin;
    const dc = moving ? rate * dt : 0;
    // setting off: one group of legs steps at once, else the others are out of reach before it has landed (all feet up)
    if (!led && moving && stood && !this.run[slot]) this.c[slot] = Math.floor(this.c[slot]) + mix3(L.legs[slot & 1].off, L.g1, L.g2) + duty;
    if (L.biped && moving) {   // [C162] the simulation's clock knows nothing of where the feet stand
      if (!this.run[slot]) {   // setting off: the foot whose time is nearer steps now
        const a = halfTurn(mix3(L.legs[0].off, L.g1, L.g2) + duty - this.c[slot]), b = halfTurn(mix3(L.legs[1].off, L.g1, L.g2) + duty - this.c[slot]);
        this.late[slot] = Math.abs(a) < Math.abs(b) ? a : b;
      } else this.late[slot] -= clamp(this.late[slot], -CATCH_UP * dc, CATCH_UP * dc);
    }
    this.run[slot] = moving ? 1 : 0;
    if (!led) this.c[slot] += dc;
    let clock = this.c[slot] + (L.biped ? this.late[slot] : 0);
    const n = L.legs.length;
    const base = slot * MAX_LEGS;
    // a swing takes its share of the cycle, standing a fixed time (bigger monsters slower: gravity, sqrt of the leg length)
    const slow = Math.sqrt(Math.max(0.2, (L.legLen * w) / gc.refLegMeters));
    // ([C162] two legs: the fixed time gives way to the cycle with the walk - a giant's leg swings slowly, its feet keep the beat)
    // (a gallop's long swing would end early, the foot step twice in a cycle)
    const own = (dt / (gc.stepSeconds * slow)) * (moving && L.biped ? 1 - share : moving && L.quad ? 1 - this.go[slot] : 1);
    const dv = clamp(Math.max(moving ? dc / (1 - duty) : 0, own), 0, dt / gc.swingMinSeconds);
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
      let s = frac(clock - mix3(l.off, L.g1, L.g2));
      if (s < duty) this.armed[k] = 1;
      if (moving) { this.jx[k] = 0; this.jz[k] = 0; }
      const rx = l.F[0] + this.jx[k], rz = l.F[2] + this.jz[k];
      if (this.v[k] < 0) {
        const ex = this.x[k] - (x + w * (rx * cy + rz * sy)), ez = this.z[k] - (z + w * (-rx * sy + rz * cy));
        const err = Math.hypot(ex, ez) / w;
        const due = moving && up < most && this.armed[k] === 1 && s >= duty && s < duty + gc.lateLift * (1 - duty);
        const far = Math.max(l.room * gc.roomFar, (0.5 * duty * stride) / w * gc.farShare);
        if (due || err > far) {   // out of reach: steps at once, whatever the others do
          this.lift(k); up++;
          if (L.biped && !due && moving) {   // [C162] ... and the other foot half a cycle after it, not the same one again
            this.late[slot] = halfTurn(this.late[slot] + duty - s);
            clock = this.c[slot] + this.late[slot];
            s = duty;
          }
        }
        else if (!moving && err > worstErr) { worst = i; worstErr = err; }
      }
      if (this.v[k] >= 0) {
        airborne++;
        let dl = Math.max(dv, (1 - this.v[k]) * hurry);
        // one at a time: it lands on its beat even if it lifted late, else the delay grows from leg to leg
        // ([C162] quad: nor earlier, else it would be behind its leg's reach before the stance is over and step twice)
        if (L.quad && moving && s > 0.5 * duty) dl = lerp(dl, Math.min(dt / gc.swingMinSeconds, ((1 - this.v[k]) * dc) / (1 - s + dc)), this.go[slot]);
        else if (L.solo && moving && s >= duty) dl = Math.max(dl, Math.min(dt / gc.swingMinSeconds, ((1 - this.v[k]) * dc) / Math.max(dc, 1 - s)));
        const v = this.v[k] + dl > 1 - 1e-3 ? 1 : this.v[k] + dl;
        this.v[k] = v;
        let ahead = Math.min(gc.aheadMax, ((1 - v) / dl) * dt + half);
        if (L.quad && half > 0 && v >= 1 && s < 0.5 * duty) ahead -= s / rate;   // [C162] its beat was between two frames: no jerk at the landing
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
      if (L.quad) this.footRoll(l, k, s, duty, moving ? rate : 0, share, dt);   // [C162]
      if (L.biped) this.footRoll(L, k, s, duty, moving ? rate : 0, share, dt);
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

  /**
   * [C162] Roll of a two-legged monster's foot k over its cycle: lands on the heel, rolls down, the heel rises in the last part
   * of the stance, the foot folds back and comes forwards level, the toes up. s = its place in the cycle, rate = cycles per s;
   * of = whose .foot: the compiled legs, or one leg of a four-legged one
   */
  footRoll(of, k, s, duty, rate, share, dt) {
    const f = of.foot, v = this.v[k], size = lerp(0.4, 1, share), up = f.up * RAD * size;
    if (v >= 0) {
      const fold = -f.fold * RAD * size;
      this.rho[k] = v < FOLD_AT ? lerp(this.rho0[k], fold, smooth(v / FOLD_AT))
        : v < LEVEL_AT ? lerp(fold, 0, smooth((v - FOLD_AT) / (LEVEL_AT - FOLD_AT))) : up * smooth((v - LEVEL_AT) / (1 - LEVEL_AT));
      return;
    }
    const stands = rate > 0 && this.armed[k] === 1 ? clamp((s / duty - f.from) / (1 - f.from), 0, 1) : 0;
    const want = -f.off * RAD * size * smooth(stands);
    const down = Math.max(ROLL_SECONDS, rate > 0 ? ROLL_DOWN / rate : 0);   // s from heel to sole, and back when it stops
    const most = (dt * Math.max(this.rho[k] > 0 ? f.up * RAD : f.off * RAD, 0.1)) / down * (stands > 0 ? 4 : 1);
    this.rho[k] += clamp(want - this.rho[k], -most, most);
  }

  lift(k) {
    this.v[k] = 0; this.armed[k] = 0;
    this.rho0[k] = this.rho[k];   // [C162]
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
    mixGait(L, walk, this.pace[slot]);
    const g2 = L.g2;
    const fade = fadeOf(L, this.go[slot]);
    walkPose(L, this.c[slot], fade, walk, lean, g2, px, py, pz, pr);
    // breathing: chest up and down, slower for the big ones; the planted feet let the knees work
    if (live > 0) {
      const br = Math.sin(time * TAU * gc.breathHz + slot * 1.7);
      py[B.body] += L.breath * br * live * (1 - 0.6 * fade);
      if (L.biped || L.torso) {   // [C162] the ribs open, the shoulders rise
        px[B.chest] += gc.breathDeg * RAD * br * live; px[B.neck] -= gc.breathDeg * RAD * br * live;
        pz[B.clavL] -= SHOULDER_BREATH * br * live; pz[B.clavR] += SHOULDER_BREATH * br * live;
      } else px[B.body] += gc.breathDeg * RAD * (L.breath / (gc.breathShare * L.hipY)) * br * live * (1 - fade);   // [C158] a family's own breath tips it less / more too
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
    if (L.cape) return;   // [C162] hang()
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
   * [C162] The cape of a two-legged monster (L.cape; after the whole pose, before solve): every link is a damped pendulum against
   * the plumb line, whatever the trunk does; walking blows it back, it stays behind the back and the legs and off the ground.
   * (x, z, yaw) = the drawn root, w = m per unit, walk = walk share, low = how far a dying one is down (it ends along the back)
   */
  hang(L, slot, dt, time, x, z, yaw, w, walk, low, px, pz, pr) {
    const C = L.cape, A = this.capeA, V = this.capeV, o0 = slot * CAPE_LINKS;
    const s = Math.sin(yaw), c = Math.cos(yaw), by = this.bodyAt[slot * 2], bz = this.bodyAt[slot * 2 + 1];
    // where it hangs: the spine's chain seen from the side
    let y = by, zz = bz, a = px[B.body], p = C.body;
    for (let i = 0; i < CAPE_LINKS; i++) {
      const q = i === 0 ? C.spine : i === 1 ? C.chest : C.at[0], dy = q[0] - p[0], dz = q[1] - p[1];
      const ca = Math.cos(a), sa = Math.sin(a);
      y += dy * ca - dz * sa; zz += dy * sa + dz * ca;
      p = q;
      if (i === 0) a += px[B.spine]; else if (i === 1) a += px[B.chest];
    }
    let rear = -Infinity;   // the rear end of the rearmost foot
    for (let i = 0; i < L.legs.length; i++) {
      const l = L.legs[i], k = slot * MAX_LEGS + i;
      rear = Math.max(rear, ((this.x[k] - x) * s + (this.z[k] - z) * c) / w + l.ot - l.sole.ht);
    }
    const om = TAU * CAPE.hz;
    const shelf = CAPE.calf * smooth(clamp((low - CAPE.kneel[0]) / (CAPE.kneel[1] - CAPE.kneel[0]), 0, 1));   // kneeling: it lies on the calves
    for (let i = 0; i < CAPE_LINKS; i++) {
      const q = C.links[i], k = o0 + i;
      const flow = CAPE.flow * Math.sin(time * TAU * CAPE.flowHz - i * CAPE.flowLag + slot * 2.1) * (0.4 + 0.6 * Math.min(1, walk));
      const want = -(CAPE.back + CAPE.wind * walk * (i + 1) / CAPE_LINKS + flow) * RAD;
      let left = Math.min(dt, 0.25);
      while (left > 1e-6) {
        const h = Math.min(left, 1 / 60);
        V[k] += (-om * om * (A[k] - want) - 2 * CAPE.damp * om * V[k]) * h; A[k] += V[k] * h;
        left -= h;
      }
      // behind the pelvis, half way to the rear foot, behind that foot
      const keep = i < CAPE_LINKS - 1 ? bz + C.at[i + 1][1] - C.body[1] : -Infinity;
      const lim = i === 0 ? keep : i === 1 ? Math.max(keep, 0.5 * (bz + rear) + CAPE.clear) : rear + CAPE.clear;
      let back = Math.asin(clamp((lim - zz) / q.len, -1, 1));
      if (i < CAPE_LINKS - 1 && y > by) back = Math.min(back, Math.max(0, Math.atan2(lim - zz, y - by)));   // bent over: straight to the pelvis, no farther
      let most = q.rest - back;
      if (i === 0) most = Math.min(most, a + CAPE.onBack);
      else if (shelf > 0 && zz < rear) most = Math.min(most, q.rest - Math.acos(clamp((y - shelf) / q.len, 0, 1)));
      if (i === CAPE_LINKS - 1) most = Math.min(most, q.rest - Math.acos(clamp((y - CAPE.over) / q.len, -1, 1)));
      if (A[k] > most) { A[k] = Math.max(most, A[k] - CAPE.push * dt); if (V[k] > 0) V[k] = 0; }
      const ca = Math.cos(A[k]), sa = Math.sin(A[k]);
      y += -q.dy * ca - q.dz * sa; zz += -q.dy * sa + q.dz * ca;
    }
    const h = 1 - smooth(clamp((low - CAPE.lie) / (1 - CAPE.lie), 0, 1));
    px[B.tail] += h * (A[o0] - a); px[B.tail2] += h * (A[o0 + 1] - A[o0]); px[B.tail3] += h * (A[o0 + 2] - A[o0 + 1]);
    pz[B.tail] -= h * (pz[B.body] + pz[B.spine] + pz[B.chest]);
    const trail = clamp(-this.va[slot] * CAPE.turn, -CAPE.turnMax, CAPE.turnMax);
    pr[B.tail] += h * 0.5 * (trail - pr[B.spine] - pr[B.chest]); pr[B.tail2] += h * 0.5 * trail; pr[B.tail3] += h * 0.5 * trail;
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
    const fade = fadeOf(L, this.go[slot]);
    if (L.quad) carryHips(L, L.has, B, px, py, pz, pr);   // [C162]
    let shx = 0, shz = 0;
    for (let i = 0; i < n; i++) {
      const l = L.legs[i], k = base + i;
      const dx = (this.x[k] - x) / w, dz = (this.z[k] - z) / w;
      const v = this.v[k];
      const up = v >= 0 ? Math.sin(Math.PI * v) : 0;
      shx -= l.side * up; shz -= 0.5 * l.aft * up;
      let fx = dx * c - dz * s, fz = dx * s + dz * c, fy = l.F[1] + this.y[k] - lift / h;
      let a = wrap(this.a[k] - yaw), rho = L.biped || L.quad ? this.rho[k] : l.fold * up;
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
    if (L.biped) shx *= STAND_SHIFT;   // [C162]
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
        const rx = l.H[0] - L.body[0], ry = l.H[1] - L.body[1], rz = l.H[2] - L.body[2];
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
    this.bodyAt[slot * 2] = by; this.bodyAt[slot * 2 + 1] = bz;   // [C162]
    for (let i = 0; i < n; i++) {
      const l = L.legs[i];
      const rx = l.H[0] - L.body[0], ry = l.H[1] - L.body[1], rz = l.H[2] - L.body[2];
      const hx = bx + _br[0] * rx + _br[1] * ry + _br[2] * rz, hy = by + _br[3] * rx + _br[4] * ry + _br[5] * rz,
        hz = bz + _br[6] * rx + _br[7] * ry + _br[8] * rz;
      solveLeg(l, gc, hx, hy, hz, _cx[i], _cy[i], _cz[i], _fy[i], _rho[i], _br, out);
      posePart(l.leg, l.shin, l.pawBone, px, pz, pr, out);
      posePart(l.shin, l.pawBone, -1, px, pz, pr, out);
      if (l.paw) posePart(l.pawBone, -1, -1, px, pz, pr, out);
      if (l.toe >= 0) {   // [C162]
        const v = this.v[base + i];
        toeFrame(l, Math.max(free, v < 0 ? 0 : smooth(clamp(v / FOLD_AT, 0, 1))), out);
        posePart(l.toe, -1, -1, px, pz, pr, out);
      }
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
      const rx = l.H[0] - L.body[0], ry = l.H[1] - L.body[1], rz = l.H[2] - L.body[2];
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
      if (L.quad && this.run[slot] && ground >= 1) { this.lift(k); continue; }   // [C162] changing from trot to gallop: it steps, no sliding along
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
    if (L.quad) px[b] -= L.tailWave * g2 * fade * Math.cos(TAU * (c - (i + 1) * TAIL_LINK_LATER));   // [C162] the rump's beat runs down it
    i++;
  }
}
