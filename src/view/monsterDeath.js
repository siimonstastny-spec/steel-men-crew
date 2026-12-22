// STEEL MEN: Crew - [C158] the dying body of a monster whose anim.death is a track of key poses (docs/notes/c158-monster-moves.md):
// it ends lying on the ground whatever the pose is, nothing stands, nothing goes under the ground, nothing is stretched.
// Pure numbers (no three.js, no DOM), the look only: a dying monster has no weak spot any more. MonstersView owns one MonsterDeath.
// A death written the old way (anim.death = one pose + deathFall: Twinmaw, Cragback) never comes here.
//
//   body     sinks by the track's `low` (1 = its lowest point lies on the ground, worked out from the model for its rotation now)
//   neck, head, tail, arms   the track's pose, then they give way by `limp`: each turns down about its root until it touches
//            the ground; whatever would go under the ground is turned up
//   legs     jointed (C153): the feet slide outwards as the hips come down, so that the knees never fold tighter than they can
//            nor stretch; a knee that would go under the ground turns up. Rigid ones spread about their hips, the foot on the ground
// Units: unit space of monsterShapes.js (height 1, front -Z), y 0 = the ground, rad.

import { MONSTER_BONES } from './assets/monsterShapes.js';
import { FRAME, solveLeg, toeFrame, ankleFrom } from './monsterGait.js';

const BONES = MONSTER_BONES.length;
const B = {};
for (let i = 0; i < BONES; i++) B[MONSTER_BONES[i]] = i;
const RAD = Math.PI / 180;
const DIRECTIONS = 160;          // outermost points of every bone in this many directions stand for its whole surface
const SAMPLES = 30000;           // about this many vertices of a model are looked through (no hitch when a big one loads)
const ROLLED = 3 * RAD;          // a foot folded by more than this still hangs in its step
const TAIL_UP = 2 * RAD;         // a tail stuck in the ground rises to this angle over the horizon at most (no arch over the back)
const SLOPE_FROM = 0.5;          // a tail cannot hang lower than the body behind its root (looked at from this share of its length)
const SPREAD_MOST = 1.35;        // anim.death spread: 1 = the usual sprawl, up to this = legs quite straight
const SIDE_KEPT = 5 * RAD;      // a knee turned up by more than this does not change sides
const TOUCH = 0.002;           // closer to the ground than this = it touches (unit)
const STEP = 8 * RAD;            // search for the touching angle: steps ...
const HALVES = 6;                // ... then this many bisections
const DROOP_MAX = 75 * RAD, RAISE_MAX = 110 * RAD, KNEE_MAX = 180 * RAD, SPREAD_MAX = 120 * RAD;
const LEVER_FROM = 0.15, LEVER_TO = 0.4;    // a part pointing straight up / down (horizontal share of its length) does not give way
const FOLD = 0.38;               // a dying leg folds to this share of its length at most ...
const REACH = [0.62, 0.9];       // ... and lies stretched to this share at spread 0 / 1
const OVER_DEG = 45;             // a final roll of the body beyond this = it lies on its side
const FORE_AFT = 0.6, FORE_AFT_FROM = 4;   // legs lie out to the side and this much to the front / back (full from 1 / 4 unit off the middle)
const SPREAD_RIGID = 25 * RAD;  // rigid legs: at least this far out at spread 1
const STIFF = new Set(['jaw', 'jaw2', 'sac']);   // never give way by themselves (the track's pose says how far a mouth opens)
const KNEES = 20;                // ... of PARTS: the first knee
const ROOT_SHARE = 0.2;         // points of a neck / tail / leg within this share of its length from its root count as the body's
const BIAS = 0.3;                // a part that stands up or hangs straight turns the way it points at rest
const FALL_RATE = 6, RISE_RATE = 10;   // rad per s: a part falls down / is pushed out of the ground at most this fast
const TAIL_FALL = 3, TAIL_RISE = 7;    // ... the same for a tail
const PARTS = 32;               // turning parts remembered per slot: chains, rigid legs, knees
const KEEP = 5;                 // numbers remembered per slot: the body's place, pitch and thrust of the last living frame

// [C162] two legs: it goes down on its knees (the feet stay where they stood, on their toes), then falls on its chest
const KNEEL_ROLL = -55 * RAD;   // the foot of a kneeling leg
const KNEEL_SIDE = 0.8;          // a foot that stood ahead of / behind the other one comes this share of the way to their middle
const KNEE_NEAR = 0.07;          // points this near the knee tell how thick it is (unit)
const KNEE_THICK = 0.035;        // ... without any
const CAPE_SLOPE = -3 * RAD;     // a cape on a lying back goes on along it, not down through it
const CAPE_RISE = 15;            // rad per s: ... and its hem is laid on the ground fast (light cloth)

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (k) => k * k * (3 - 2 * k);
const isTail = (name) => /^tail/.test(name);
const isLeg = (name) => /^(leg|shin|paw|toe)/.test(name);
/** [C162] The trunk's own surface (the arms on it give way by themselves) */
const TRUNK = { spine: ['spine', 'chest', 'clavL', 'clavR'], chest: ['chest', 'clavL', 'clavR'], clavL: ['clavL'], clavR: ['clavR'] };

/**
 * What the dying body needs to know about a model: the outermost points of every bone, the bones under each one.
 * geo = { position, monInfo } (three.js attributes of the detailed LOD); bones = { name: { at, parent } }; limbs = compileLimbs;
 * keys = anim.death (its last key tells whether the body ends on its side, and its `firm: ['head']` which parts keep their
 * pose and do not sink by `limp`: a head with eyes on stalks would sink them into its own mouth)
 */
export function compileCorpse(geo, bones, limbs, keys) {
  const firm = keys[keys.length - 1].firm || [];
  const end = keys[keys.length - 1].body, roll = Array.isArray(end) ? end[1] || 0 : 0;
  const over = Math.abs(roll) > OVER_DEG ? Math.sign(roll) : 0;   // it ends on its side: all rigid legs point that way
  const names = Object.keys(bones).filter((n) => B[n] !== undefined && !/^chain/.test(n));   // [C162] a hand does not lie on its chain (monsterChains.js)
  const dirs = new Float64Array(DIRECTIONS * 3);
  for (let i = 0; i < DIRECTIONS; i++) {   // spread evenly (golden spiral)
    const y = 1 - (2 * (i + 0.5)) / DIRECTIONS, r = Math.sqrt(1 - y * y), a = i * 2.399963;
    dirs[i * 3] = r * Math.cos(a); dirs[i * 3 + 1] = y; dirs[i * 3 + 2] = r * Math.sin(a);
  }
  const best = new Float64Array(BONES * DIRECTIONS).fill(-Infinity), who = new Int32Array(BONES * DIRECTIONS).fill(-1);
  const pos = geo.position, info = geo.monInfo;
  const stride = Math.max(1, Math.floor(pos.count / SAMPLES));   // a dense mesh: its neighbours lie closer than it matters here
  for (let v = 0; v < pos.count; v += stride) {
    const b = info.getX(v), x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
    if (info.getZ(v) > 0) continue;   // growths of the higher tiers
    for (let d = 0, o = b * DIRECTIONS; d < DIRECTIONS; d++, o++) {
      const s = x * dirs[d * 3] + y * dirs[d * 3 + 1] + z * dirs[d * 3 + 2];
      if (s > best[o]) { best[o] = s; who[o] = v; }
    }
  }
  const pts = new Array(BONES).fill(null);
  let most = 0;
  for (const n of names) {
    const b = B[n], at = bones[n].at, seen = new Set(), list = [];
    for (let d = 0; d < DIRECTIONS; d++) {
      const v = who[b * DIRECTIONS + d];
      if (v < 0 || seen.has(v)) continue;
      seen.add(v);
      list.push(pos.getX(v) - at[0], pos.getY(v) - at[1], pos.getZ(v) - at[2]);
    }
    pts[b] = Float64Array.from(list);
    most += list.length / 3;
  }
  const under = (n) => [n, ...names.filter((c) => bones[c].parent === n).reduce((l, c) => l.concat(under(c)), [])];
  const chain = [], legs = [];
  const jointed = new Set();
  if (limbs) for (const l of limbs.legs) for (const b of [l.leg, l.shin, l.pawBone, l.toe]) jointed.add(b);
  const rel = (n) => { const a = bones[n].at, p = bones[n].parent === 'root' ? [0, 0, 0] : bones[bones[n].parent].at; return [a[0] - p[0], a[1] - p[1], a[2] - p[2]]; };
  const body = bones.body.at;
  const walk = (parent) => {   // parents first
    for (const n of names) {
      if (bones[n].parent !== parent || n === 'body') continue;
      const item = { b: B[n], up: parent === 'root' ? -1 : B[parent], rel: rel(n), sub: under(n).map((c) => B[c]), stiff: STIFF.has(n) || firm.includes(n), at: bones[n].at };
      if (!isLeg(n)) chain.push(item);
      else if (!jointed.has(item.b)) {
        const x = item.at[0] - body[0], z = item.at[2] - body[2], side = over !== 0 ? over : Math.abs(x) > 1e-3 ? Math.sign(x) : /L$/.test(n) ? -1 : 1;
        const out = FORE_AFT * clamp(z * FORE_AFT_FROM, -1, 1), l = Math.hypot(1, out);
        item.root = !isLeg(parent); item.dx = side / l; item.dz = out / l;
        legs.push(item);
      }
      walk(n);
    }
  };
  walk('root'); walk('body');
  for (const c of chain) {   // the way a part points at rest
    let x = 0, z = 0;
    for (const b of c.sub) {
      const p = pts[b], at = bones[MONSTER_BONES[b]].at;
      for (let i = 0; i < p.length; i += 3) { x += p[i] + at[0] - c.at[0]; z += p[i + 2] + at[2] - c.at[2]; }
    }
    const l = Math.hypot(x, z) || 1;
    c.dx = x / l; c.dz = z / l;
    c.tail = isTail(MONSTER_BONES[c.b]);   // every segment lies by itself
    c.upTail = c.tail ? chain.findIndex((q) => q.b === c.up && q.tail) : -1;   // the part before it (the chain has parents first)
    c.own = c.tail ? [c.b] : c.sub;
    c.slope = -Math.PI / 2;
    if (limbs && (limbs.biped || limbs.quad || limbs.torso)) {   // [C162]
      const own = TRUNK[MONSTER_BONES[c.b]];
      if (own) c.own = own.filter((n) => bones[n]).map((n) => B[n]);
      if (c.b !== B.hammer) c.own = c.own.filter((b) => b !== B.hammer);   // what the hand holds does not bear the arm, it is laid down by itself
      if (c.tail && limbs.cape) { c.slope = CAPE_SLOPE; c.rise = CAPE_RISE; }
    }
    if (!c.tail || c.up !== B.body) continue;
    const p = pts[c.b], q = pts[B.body];
    let far = 0;
    for (let i = 0; i < p.length; i += 3) far = Math.max(far, p[i] * c.dx + p[i + 2] * c.dz);
    for (let i = 0; i < q.length; i += 3) {
      const px = q[i] + body[0] - c.at[0], py = q[i + 1] + body[1] - c.at[1], pz = q[i + 2] + body[2] - c.at[2];
      const along = px * c.dx + pz * c.dz, side = Math.abs(px * c.dz - pz * c.dx);
      if (along > SLOPE_FROM * far && side < along) c.slope = Math.max(c.slope, Math.atan2(py, along));
    }
  }
  // what the body lies on: itself and the roots of the parts on it (a thick neck or thigh cannot turn out of the ground there)
  const rest = [...pts[B.body]];
  for (const n of names) {
    if (n === 'body' || (bones[n].parent !== 'body' && bones[n].parent !== 'root')) continue;
    const p = pts[B[n]], at = bones[n].at;
    let far = 0;
    for (let i = 0; i < p.length; i += 3) far = Math.max(far, Math.hypot(p[i], p[i + 1], p[i + 2]));
    for (let i = 0; i < p.length; i += 3) {
      if (Math.hypot(p[i], p[i + 1], p[i + 2]) < ROOT_SHARE * far) rest.push(p[i] + at[0] - body[0], p[i + 1] + at[1] - body[1], p[i + 2] + at[2] - body[2]);
    }
  }
  return { pts, most, chain, legs, body, feet: limbs && limbs.quad && over !== 0 ? true : null, at: MONSTER_BONES.map((n) => (bones[n] ? bones[n].at : null)), over, rest: Float64Array.from(rest), knees: limbs && limbs.biped ? limbs.legs.map((l) => kneeOf(l, pts)) : null };
}

/** [C162] A kneeling leg: thick = the knee over the ground, A = the ankle against the ground point of its foot, back = how far behind the knee */
function kneeOf(l, pts) {
  const p = pts[l.shin] || [], A = ankleFrom(l, KNEEL_ROLL);
  let thick = 0;
  for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1]) < KNEE_NEAR) thick = Math.max(thick, -p[i + 2]);
  if (thick <= 0) thick = KNEE_THICK;
  const up = A[1] - thick;
  return { thick, A, back: Math.sqrt(Math.max(0, l.L2 * l.L2 - up * up)) };
}

const _r = new Float64Array(9), _m9 = new Float64Array(9), _br = new Float64Array(9), _on = new Float64Array(9);
/** out = Rx(x) Ry(y) Rz(z) (THREE.Euler 'XYZ') */
function euler(out, x, y, z) {
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  out[0] = cy * cz; out[1] = -cy * sz; out[2] = sy;
  out[3] = cx * sz + sx * sy * cz; out[4] = cx * cz - sx * sy * sz; out[5] = -sx * cy;
  out[6] = sx * sz - cx * sy * cz; out[7] = sx * cz + cx * sy * sz; out[8] = cx * cy;
}
/** _r = turn by angle a about the unit axis (x, y, z) */
function axisTurn(x, y, z, a) {
  const c = Math.cos(a), s = Math.sin(a), v = 1 - c;
  _r[0] = c + x * x * v; _r[1] = x * y * v - z * s; _r[2] = x * z * v + y * s;
  _r[3] = y * x * v + z * s; _r[4] = c + y * y * v; _r[5] = y * z * v - x * s;
  _r[6] = z * x * v - y * s; _r[7] = z * y * v + x * s; _r[8] = c + z * z * v;
}

export class MonsterDeath {
  constructor(capacity) {
    this.out = new Float64Array((BONES + 1) * FRAME);   // the frames of solve(), as MonsterGait.out; the last = the rigid legs' parent
    this.keep = new Float32Array(capacity * KEEP);
    this.id = new Float64Array(capacity);
    this.turns = new Float32Array(capacity * PARTS);   // how far every part has turned (rad)
    this.tailLimp = 0;                                 // solve(): limp of the tails (the caller sets it first: no twitches in it)
    this.t0 = 0; this.dt = 0;                        // solve(): the slot's first of them, the frame's s
    this.ys = new Float64Array(0); this.hs = new Float64Array(0);   // scratch: points about a root (height, along the lever)
    this.n = 0;
    this.kneeK = 0; this.kneeZ = 0; this.kneeLie = 0;   // [C162] kneel()
    this.sub2 = new Int8Array(2);   // scratch: thigh, shin
    this.foot2 = new Int8Array(2);  // ... paw, toes
  }

  /** The last living frame of monster `id`: where the body was drawn (unit), the root's pitch (rad) and thrust (m) */
  remember(slot, id, x, y, z, tilt, fwd) {
    const o = slot * KEEP, K = this.keep;
    this.id[slot] = id;
    K[o] = x; K[o + 1] = y; K[o + 2] = z; K[o + 3] = tilt; K[o + 4] = fwd;
    for (let i = slot * PARTS; i < (slot + 1) * PARTS; i++) this.turns[i] = 0;
  }
  /** Part `part` turns towards `want` (rad) as fast as it may; returns where it is */
  ease(part, want, fall = FALL_RATE, rise = RISE_RATE) {
    const i = this.t0 + part, d = want - this.turns[i];
    this.turns[i] += clamp(d, -fall * this.dt, rise * this.dt);
    return this.turns[i];
  }
  tiltOf(slot, id) { return this.id[slot] === id ? this.keep[slot * KEEP + 3] : 0; }
  fwdOf(slot, id) { return this.id[slot] === id ? this.keep[slot * KEEP + 4] : 0; }

  // ---- frames
  /** Frame of bone b: turned by the pose, at (x, y, z); up = the parent's rotation (row offset in out, -1 = none) */
  set(b, up, x, y, z, rx, ry, rz) {
    const F = this.out, o = b * FRAME;
    euler(_m9, rx, ry, rz);
    if (up < 0) for (let i = 0; i < 9; i++) F[o + i] = _m9[i];
    else {
      const p = up * FRAME;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        F[o + i * 3 + j] = F[p + i * 3] * _m9[j] + F[p + i * 3 + 1] * _m9[3 + j] + F[p + i * 3 + 2] * _m9[6 + j];
      }
    }
    F[o + 9] = x; F[o + 10] = y; F[o + 11] = z;
  }
  /** Turns the bones `sub` by _r about (x, y, z) */
  turn(sub, n, x, y, z) {
    const F = this.out;
    for (let k = 0; k < n; k++) {
      const o = sub[k] * FRAME;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) _m9[i * 3 + j] = _r[i * 3] * F[o + j] + _r[i * 3 + 1] * F[o + 3 + j] + _r[i * 3 + 2] * F[o + 6 + j];
      const dx = F[o + 9] - x, dy = F[o + 10] - y, dz = F[o + 11] - z;
      for (let i = 0; i < 9; i++) F[o + i] = _m9[i];
      F[o + 9] = x + _r[0] * dx + _r[1] * dy + _r[2] * dz;
      F[o + 10] = y + _r[3] * dx + _r[4] * dy + _r[5] * dz;
      F[o + 11] = z + _r[6] * dx + _r[7] * dy + _r[8] * dz;
    }
  }

  // ---- how far a part turns until it touches the ground
  /** Points of the bones `sub` about (x, y, z): heights -> ys, along the horizontal direction (dx, dz) -> hs */
  gather(C, sub, n, x, y, z, dx, dz) {
    if (this.ys.length < C.most) { this.ys = new Float64Array(C.most); this.hs = new Float64Array(C.most); }   // once per model size
    const F = this.out, ys = this.ys, hs = this.hs;
    let c = 0;
    for (let k = 0; k < n; k++) {
      const p = C.pts[sub[k]], o = sub[k] * FRAME;
      if (!p) continue;
      const ox = F[o + 9] - x, oy = F[o + 10] - y, oz = F[o + 11] - z;
      for (let i = 0; i < p.length; i += 3) {
        const a = p[i], b = p[i + 1], d = p[i + 2];
        ys[c] = F[o + 3] * a + F[o + 4] * b + F[o + 5] * d + oy;
        hs[c++] = (F[o] * a + F[o + 1] * b + F[o + 2] * d + ox) * dx + (F[o + 6] * a + F[o + 7] * b + F[o + 8] * d + oz) * dz;
      }
    }
    this.n = c;
  }
  /** Lowest point (over the root's height) when the part is turned up by a */
  lowest(a) {
    const c = Math.cos(a), s = Math.sin(a), ys = this.ys, hs = this.hs;
    let m = Infinity;
    for (let i = 0; i < this.n; i++) { const y = ys[i] * c + hs[i] * s; if (y < m) m = y; }
    return m;
  }
  /** Smallest turn (dir 1 = up: until nothing is under the ground; -1 = down: until it touches) from `from`, root at height y */
  touch(y, dir, from, most) {
    let a = from, got = this.lowest(a) + y, best = a, most1 = got;
    const done = (g) => (dir > 0 ? g >= -TOUCH : g <= TOUCH);
    if (done(got)) return a;
    while (Math.abs(a - from) < most) {
      const b = a + dir * STEP, g = this.lowest(b) + y;
      if (done(g)) {
        let lo = a, hi = b;
        for (let i = 0; i < HALVES; i++) { const m = 0.5 * (lo + hi); if (done(this.lowest(m) + y)) hi = m; else lo = m; }
        return hi;
      }
      if (dir > 0 ? g > most1 : g < most1) { most1 = g; best = b; }
      a = b; got = g;
    }
    return best;
  }

  /**
   * Frames of all bones into this.out (unit space of the root: x, z = the monster's place, y 0 = the ground).
   * @param {object} fam   family: corpse (compileCorpse), limbs (compileLimbs | null)
   * @param {number} low   0 standing .. 1 lying; limp 0..1, spread 0..SPREAD_MOST
   * @param {MonsterGait|null} gait  the feet of jointed legs: their ground points (x, z, yaw, w = the drawn root, m, rad, m per unit)
   * @param {Float32Array} px, py, pz, pr  the pose by bone (rad; py = lift, unit), twitches included
   */
  solve(fam, slot, id, dt, low, limp, spread, gait, x, z, yaw, w, px, py, pz, pr) {
    this.t0 = slot * PARTS; this.dt = dt;
    const C = fam.corpse, F = this.out, b0 = B.body, e = clamp(low, 0, 1);
    const kept = this.id[slot] === id && fam.limbs, o = slot * KEEP, K = this.keep;
    // ---- the body
    this.set(b0, -1, 0, 0, 0, px[b0], pr[b0], pz[b0]);
    const p = C.rest;
    let min = 0;
    for (let i = 0; i < p.length; i += 3) min = Math.min(min, F[b0 * FRAME + 3] * p[i] + F[b0 * FRAME + 4] * p[i + 1] + F[b0 * FRAME + 5] * p[i + 2]);
    const sx = kept ? K[o] : C.body[0], sy = kept ? K[o + 1] : C.body[1] + py[b0], sz = kept ? K[o + 2] : C.body[2];
    const by = Math.max(-min, lerp(sy, -min, low)), bx = lerp(sx, C.body[0], e);
    const two = C.knees !== null;   // [C162]
    const bz = two ? this.kneel(C, fam.limbs, gait, slot, sy, sz, by, x, z, yaw, w) : lerp(sz, C.body[2], e);
    F[b0 * FRAME + 9] = bx; F[b0 * FRAME + 10] = by; F[b0 * FRAME + 11] = bz;
    for (let i = 0; i < 9; i++) _br[i] = F[b0 * FRAME + i];
    // ---- the chains hanging on it
    for (let k = 0; k < C.chain.length; k++) {
      const c = C.chain[k], b = c.b, r = c.rel;
      if (c.up < 0) this.set(b, -1, r[0], r[1] + py[b], r[2], px[b], pr[b], pz[b]);
      else {
        const u = c.up * FRAME;
        this.set(b, c.up, F[u + 9] + F[u] * r[0] + F[u + 1] * r[1] + F[u + 2] * r[2], F[u + 10] + F[u + 3] * r[0] + F[u + 4] * r[1] + F[u + 5] * r[2] + py[b],
          F[u + 11] + F[u + 6] * r[0] + F[u + 7] * r[1] + F[u + 8] * r[2], px[b], pr[b], pz[b]);
      }
    }
    for (let k = 0; k < C.chain.length; k++) this.giveWay(C, C.chain[k], k, C.chain[k].tail ? this.tailLimp : limp, 0);
    // ---- the legs
    if (fam.limbs) for (let i = 0; i < fam.limbs.legs.length; i++) {
      if (two) this.kneeling(C, fam.limbs.legs[i], gait, slot, i, x, z, yaw, w);
      else this.jointed(C, fam.limbs.legs[i], gait, slot, i, e, spread, x, z, yaw, w);
    }
    this.set(BONES, -1, 0, 0, 0, px[b0] * e, pr[b0] * e, pz[b0] * e);   // standing they do not turn with the body, lying they do
    for (let k = 0; k < C.legs.length; k++) this.place(C.legs[k], C, px, pz, pr);   // hips, then shins, paws
    for (let k = 0; k < C.legs.length; k++) if (C.legs[k].root) this.giveWay(C, C.legs[k], C.chain.length + k, C.over !== 0 ? limp : 0, e * spread);
    return F;
  }

  /**
   * A neck / head / tail / arm (or a rigid leg of a body on its side) turns down about its root until it touches the ground
   * (limp), up when it is under it. A rigid leg under an upright body stands out by `spread` and has its foot on the ground
   */
  giveWay(C, c, part, limp, spread) {
    const F = this.out, o = c.b * FRAME, x = F[o + 9], y = F[o + 10], z = F[o + 11];
    // the lever: the mean of its points
    let mx = 0, my = 0, mz = 0, n = 0;
    const own = c.own || c.sub;
    for (let k = 0; k < own.length; k++) {
      const p = C.pts[own[k]], q = own[k] * FRAME;
      if (!p) continue;
      for (let i = 0; i < p.length; i += 3) {
        mx += F[q] * p[i] + F[q + 1] * p[i + 1] + F[q + 2] * p[i + 2] + F[q + 9] - x;
        my += F[q + 3] * p[i] + F[q + 4] * p[i + 1] + F[q + 5] * p[i + 2] + F[q + 10] - y;
        mz += F[q + 6] * p[i] + F[q + 7] * p[i + 1] + F[q + 8] * p[i + 2] + F[q + 11] - z;
        n++;
      }
    }
    const l = Math.hypot(mx, my, mz);
    if (n === 0 || l < 1e-6 * n) return;
    let dx = mx / l + BIAS * c.dx, dz = mz / l + BIAS * c.dz;
    const h = Math.hypot(dx, dz);
    if (h < 1e-6) return;
    dx /= h; dz /= h;
    this.gather(C, own, own.length, x, y, z, dx, dz);
    let a = 0;
    if (c.root && C.over === 0) {
      a = SPREAD_RIGID * spread;
      const now = this.lowest(a) + y;
      if (now < -TOUCH) a = this.touch(y, 1, a, SPREAD_MAX);
      else if (now > TOUCH && a > 0) a = this.touch(y, -1, a, a + DROOP_MAX * spread);   // on the side that rolled up: down past straight
    } else {
      const now = this.lowest(0) + y;
      const over = c.tail ? Math.asin(clamp(my / l, -1, 1)) : 0;   // over the horizon
      if (now < -TOUCH) {
        const most = c.tail ? Math.max(0, TAIL_UP - over) : RAISE_MAX;
        a = Math.min(most, this.touch(y, 1, 0, most));
      } else if (limp > 0 && !c.stiff && now > TOUCH) {
        const most = c.tail ? clamp(over - c.slope, 0, DROOP_MAX) : DROOP_MAX;
        a = Math.max(-most, this.touch(y, -1, 0, most)) * limp * smooth(clamp((Math.hypot(mx, mz) / l - LEVER_FROM) / (LEVER_TO - LEVER_FROM), 0, 1));
      }
    }
    if (c.tail) {   // its turn together with the parts before it: their speeds do not add up to a whip
      const up = c.upTail < 0 ? 0 : this.turns[this.t0 + c.upTail];
      a = this.ease(part, up + a, TAIL_FALL, c.rise || TAIL_RISE) - up;
    } else a = this.ease(part, a);
    if (a === 0) return;
    axisTurn(-dz, 0, dx, a);   // from (dx, 0, dz) towards +Y
    this.turn(c.sub, c.sub.length, x, y, z);
  }

  /** A leg without joints in its pose on the body's hip (its shin and paw on it) */
  place(c, C, px, pz, pr) {
    const F = this.out, b = c.b, b0 = B.body * FRAME;
    if (!c.root) {
      const u = c.up * FRAME, r = c.rel;
      this.set(b, c.up, F[u + 9] + F[u] * r[0] + F[u + 1] * r[1] + F[u + 2] * r[2], F[u + 10] + F[u + 3] * r[0] + F[u + 4] * r[1] + F[u + 5] * r[2],
        F[u + 11] + F[u + 6] * r[0] + F[u + 7] * r[1] + F[u + 8] * r[2], px[b], pr[b], pz[b]);
    }
    if (c.root) {
      const rx = c.at[0] - C.body[0], ry = c.at[1] - C.body[1], rz = c.at[2] - C.body[2];
      this.set(b, BONES, F[b0 + 9] + _br[0] * rx + _br[1] * ry + _br[2] * rz, F[b0 + 10] + _br[3] * rx + _br[4] * ry + _br[5] * rz,
        F[b0 + 11] + _br[6] * rx + _br[7] * ry + _br[8] * rz, px[b], pr[b], pz[b]);
    }
  }

  /**
   * [C162] Where the body of a two-legged monster is (z, unit) when its hips are at the height its track gives: its feet stay,
   * so it comes forwards over its knees, then the thighs stretch out behind it. Leaves kneeK (0 standing .. 1 on its knees) and
   * kneeZ (the middle of the ankles). Body turned by F[body] at the height by; sy, sz = where it stood
   */
  kneel(C, L, gait, slot, sy, sz, by, x, z, yaw, w) {
    const F = this.out, o = B.body * FRAME, n = L.legs.length;
    let hy = 0, hz = 0, stood = 0, stoodZ = 0, knee = 0, back = 0, L1 = 0;
    for (let i = 0; i < n; i++) {
      const l = L.legs[i], rx = l.P[0] - C.body[0], ry = l.P[1] - C.body[1], rz = l.P[2] - C.body[2];
      hy += (by + F[o + 3] * rx + F[o + 4] * ry + F[o + 5] * rz) / n; hz += (F[o + 6] * rx + F[o + 7] * ry + F[o + 8] * rz) / n;
      stood += (sy + ry) / n; stoodZ += (sz + rz) / n;
      knee += C.knees[i].thick / n; back += C.knees[i].back / n; L1 += l.L1 / n;
    }
    const down = L1 + knee, k = smooth(clamp((stood - hy) / Math.max(0.02, stood - down), 0, 1));
    let az = 0;
    for (let i = 0; i < n; i++) {
      const l = L.legs[i], f = gait.foot(slot, i, l, x, z, yaw, w);
      az += (f[2] + lerp(l.ankle0[2], C.knees[i].A[2], k)) / n;
    }
    const thigh = hy < down ? Math.sqrt(Math.max(0, L1 * L1 - (hy - knee) * (hy - knee))) : 0;
    this.kneeK = k; this.kneeZ = az; this.kneeLie = clamp(thigh / L1, 0, 1);
    return az - lerp(az - stoodZ, back + thigh, k) - hz;
  }
  /** [C162] A leg of it (kneel() before) */
  kneeling(C, l, gait, slot, i, x, z, yaw, w) {
    const F = this.out, b0 = B.body * FRAME, k = this.kneeK;
    const rx = l.P[0] - C.body[0], ry = l.P[1] - C.body[1], rz = l.P[2] - C.body[2];
    const hx = F[b0 + 9] + _br[0] * rx + _br[1] * ry + _br[2] * rz, hy = F[b0 + 10] + _br[3] * rx + _br[4] * ry + _br[5] * rz,
      hz = F[b0 + 11] + _br[6] * rx + _br[7] * ry + _br[8] * rz;
    const f = gait.foot(slot, i, l, x, z, yaw, w), at = lerp(l.ankle0[2], C.knees[i].A[2], k);
    const cz = lerp(f[2], this.kneeZ - at, k * lerp(KNEEL_SIDE, 1, this.kneeLie));   // lying down: side by side, else one knee is too low
    solveLeg(l, gait.cfg, hx, hy, hz, f[0], l.F[1] + f[1] * (1 - k), cz, f[3], lerp(f[4], KNEEL_ROLL, k), _br, F);
    toeFrame(l, 0, F);
  }

  /** A leg with joints: the foot slides outwards while the hip comes down (e 0..1), the knee stays over the ground */
  jointed(C, l, gait, slot, i, e, spread, x, z, yaw, w) {
    const F = this.out, g = gait.cfg, b0 = l.on * FRAME, at = l.on === B.body ? C.body : C.at[l.on];   // [C162] a shoulder goes with its blade
    for (let j = 0; j < 9; j++) _on[j] = F[b0 + j];
    const rx = l.P[0] - at[0], ry = l.P[1] - at[1], rz = l.P[2] - at[2];
    const hx = F[b0 + 9] + _on[0] * rx + _on[1] * ry + _on[2] * rz, hy = F[b0 + 10] + _on[3] * rx + _on[4] * ry + _on[5] * rz,
      hz = F[b0 + 11] + _on[6] * rx + _on[7] * ry + _on[8] * rz;
    // where the foot stood (killed in a leap: its rest place)
    const f = gait.foot(slot, i, l, x, z, yaw, w);
    const fyaw = f[3], ca = Math.cos(fyaw), sa = Math.sin(fyaw), A = l.ankle0;
    const ox = A[0] * ca + A[2] * sa, oz = -A[0] * sa + A[2] * ca;   // ankle against the ground point
    // [C162] a four-legged one that goes over onto its side: its feet lie down with it
    const tip = C.feet !== null ? Math.atan2(F[B.body * FRAME + 3], F[B.body * FRAME + 4]) * smooth(e) : 0;
    const flat = tip !== 0 ? lerp(l.F[1] + A[1], this.footLow(C, l, tip), smooth(clamp(Math.abs(tip) / ROLLED, 0, 1))) : l.F[1] + A[1];
    const ay = flat + f[1] * (1 - e), v = hy - ay, v2 = v * v;
    // outwards: the way the leg stands at rest
    let dx = l.W[0] - l.P[0], dz = l.W[2] - l.P[2], d = Math.hypot(dx, dz);
    if (C.over !== 0) {   // lying on its side: all of them on the side of the belly (the lower ones would lie under the body, the fore one across the jaw)
      dx = C.over; dz = FORE_AFT * clamp((l.P[2] - C.body[2]) * FORE_AFT_FROM, -1, 1); d = Math.hypot(dx, dz);
    } else if (d < 0.2 * l.reach) { dx += 0.5 * l.reach * l.side; dz += 0.2 * l.reach * l.aft; d = Math.hypot(dx, dz); }
    dx /= d; dz /= d;
    const lie = lerp(REACH[0], REACH[1], clamp(spread, 0, SPREAD_MOST)) * l.reach, out = Math.sqrt(Math.max(0, lie * lie - v2));
    const k = smooth(e);
    let qx = lerp(f[0] + ox - hx, dx * out, k), qz = lerp(f[2] + oz - hz, dz * out, k);
    const q = Math.hypot(qx, qz), fold = Math.max(l.dMin * 1.02, FOLD * l.reach);
    const want = clamp(q, Math.sqrt(Math.max(0, fold * fold - v2)), Math.sqrt(Math.max(0, l.reach * l.reach - v2)));
    if (q > 1e-4) { qx *= want / q; qz *= want / q; } else { qx = dx * want; qz = dz * want; }
    const rolled = f[4] * (1 - k);   // a foot folded in mid step straightens while the body falls
    solveLeg(l, g, hx, hy, hz, hx + qx - ox, ay - A[1], hz + qz - oz, fyaw, rolled, _on, F);
    toeFrame(l, 0, F);   // [C162]
    if (tip !== 0) {
      this.foot2[0] = l.pawBone; this.foot2[1] = l.toe;
      axisTurn(0, 0, 1, tip);
      this.turn(this.foot2, l.toe >= 0 ? 2 : 1, F[l.pawBone * FRAME + 9], F[l.pawBone * FRAME + 10], F[l.pawBone * FRAME + 11]);
    }
    if (Math.abs(rolled) > ROLLED) return;   // hardly started to fall: the ankle is not where the line below has it, the knee is high
    // the knee under the ground: the leg turns about the line hip - ankle
    const L = Math.sqrt(qx * qx + v2 + qz * qz);
    if (L < 1e-4) return;
    const ux = qx / L, uy = -v / L, uz = qz / L;
    this.sub2[0] = l.leg; this.sub2[1] = l.shin;
    const turned = this.kneeUp(C, l, ux, uy, uz, hx, hy, hz, this.turns[this.t0 + KNEES + i]), a = this.ease(KNEES + i, turned);
    if (a !== turned) { axisTurn(ux, uy, uz, a - turned); this.turn(this.sub2, 2, hx, hy, hz); }
  }
  /** [C162] How high the ankle of leg l is when its flat foot has tipped over by `tip` (rad about Z) and lies on the ground */
  footLow(C, l, tip) {
    const c = Math.cos(tip), s = Math.sin(tip);
    let m = 0;
    for (let k = 0; k < 2; k++) {
      const p = C.pts[k === 0 ? l.pawBone : l.toe], x = k === 0 || !l.T ? 0 : l.T[0], y = k === 0 || !l.T ? 0 : l.T[1];
      if (p) for (let i = 0; i < p.length; i += 3) m = Math.min(m, (p[i] + x) * s + (p[i + 1] + y) * c);
    }
    return -m;
  }
  /**
   * Turns thigh and shin about the line u through the hip until nothing of them is under the ground; returns the angle.
   * was = its turn in the last frame: a knee that went up on one side stays there (the other way round leads through the ground)
   */
  kneeUp(C, l, ux, uy, uz, hx, hy, hz, was) {
    if (this.kneeLow(C, l) >= -TOUCH) return 0;
    // the side on which the knee comes up
    const F = this.out, s = l.shin * FRAME, kx = F[s + 9] - hx, kz = F[s + 11] - hz;
    const dir = Math.abs(was) > SIDE_KEPT ? Math.sign(was) : uz * kx - ux * kz >= 0 ? 1 : -1;   // sign of d(knee height) / d(angle): (u x k).y
    let done = 0, best = this.kneeLow(C, l), at = 0;
    while (done < KNEE_MAX) {
      axisTurn(ux, uy, uz, dir * STEP); this.turn(this.sub2, 2, hx, hy, hz); done += STEP;
      const now = this.kneeLow(C, l);
      if (now > best) { best = now; at = done; }
      if (now >= -TOUCH) {
        let lo = -STEP, hi = 0, cur = 0;   // back to where it just touches
        for (let j = 0; j < HALVES; j++) {
          const m = 0.5 * (lo + hi);
          axisTurn(ux, uy, uz, dir * (m - cur)); this.turn(this.sub2, 2, hx, hy, hz); cur = m;
          if (this.kneeLow(C, l) >= -TOUCH) hi = m; else lo = m;
        }
        axisTurn(ux, uy, uz, dir * (hi - cur)); this.turn(this.sub2, 2, hx, hy, hz);
        return dir * (done + hi);
      }
    }
    axisTurn(ux, uy, uz, dir * (at - done)); this.turn(this.sub2, 2, hx, hy, hz);
    return dir * at;
  }
  /** Lowest point of thigh and shin */
  kneeLow(C, l) {
    const F = this.out;
    let m = Infinity;
    for (let k = 0; k < 2; k++) {
      const b = k === 0 ? l.leg : l.shin, p = C.pts[b], o = b * FRAME;
      if (p) for (let i = 0; i < p.length; i += 3) m = Math.min(m, F[o + 3] * p[i] + F[o + 4] * p[i + 1] + F[o + 5] * p[i + 2] + F[o + 10]);
    }
    return m;
  }
}
