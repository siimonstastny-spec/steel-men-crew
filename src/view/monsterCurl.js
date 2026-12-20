// STEEL MEN: Crew - [C156] a monster that curls up into a ball and rolls on its shell (Cragback; signature 'roll').
// Pure numbers (no three.js, no DOM, no simulation state is changed), docs/notes/c156-cragback-roll.md.
// MonstersView owns one MonsterCurl and uses it for the model families with anim.curl; the others keep the stand-in of C112
// (HunterSigView.pose: the model squashed).
//
// How it works
//   bend     the shell over the belly plane is close to half an ellipsoid. Seen from the side, every point of it has an
//            angle (0 = up, +-90 deg = the rims in front / behind) and a distance from the middle of the belly plane. The
//            bend spreads the angles: the front rim goes to `front` deg, the rear rim to `rear` deg, past the front one
//            and drawn in (`tuck`), like a snail shell: the tail ends under the head, which looks out of the gap.
//   pieces   the bend alone stretches what it bends. So everything that has to keep its shape is moved and turned in one
//            piece, by the bend at the piece's middle (curlPoint): every plate of the shell and every crystal (the parts of
//            the body's mesh that are not connected with each other), the head with its jaw, each leg. Only the skin under
//            the plates is bent point by point. curlPieces() finds the pieces when the model is loaded.
//            Both run in the vertex shader (MonstersView MODEL_BEGIN_NORMAL, between the bone pose and the root).
//   pose()   per frame, from the pose state of the simulation ([C157] src/sim/monsterPose.js stepCurl: how far it is curled q
//            and the rolling angle phi from the covered metres): first the legs and the head draw in = a, then the shell
//            closes = k, and how high the body has to be so that the lowest point of its outline lies on the ground. What
//            sticks out of the ball (crystals, the corners of the plates) digs into the ground instead of lifting it:
//            nothing hops.
// Units: the model's unit space (height 1, front -Z); metres = unit x size (up) / x w (sideways). The bend itself works in
// shares of the height in both directions (z / s, s = size / w): the pieces are turned without distortion.
// Angles: + = rolls forward.
// [C157] bend + curlPoint live in src/sim/monsterCurlShape.js (the simulation turns the weak spot by them). Copies: the
// shader in MonstersView.js and curl_bend / curl_points in blender/monsters/monster_common.py - change all three.
// The height over the ground is a table here (measureOutline); the simulation has a coarser copy of it in
// monsterPoseData.js (curl.table), written and checked by dev/weakspot-pose-test.html.

import { curlPoint, PIECE } from '../sim/monsterCurlShape.js';
import { curlIn, curlShut, curlRock } from '../sim/monsterPose.js';
import { MONSTER_BONES, MONSTER_ROLES } from './assets/monsterShapes.js';

export { curlPoint, PIECE };

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const BODY = MONSTER_BONES.indexOf('body');
const SKIN = MONSTER_ROLES.indexOf('skin');   // body parts of another role (crystals, growths) are spikes
const PLATE_MAX = 1;             // a part of the body longer than this (x the half length of the shell) is its skin, not a plate
const SPIKE_FOOT = 0.2;          // a spike is held by this share of its height at the bottom
const PIECE_DIRS = 4;            // the outer points of a piece are looked for in every 4th direction of the outline
const WELD = Object.freeze({ step: 2e-5, range: 1.3, cells: 131072 });   // equal places: grid (3 x 17 bits in a number)
const DIG_FROM = 0.85;           // closed less than this: not a ball yet, it lies on its lowest point, nothing digs in

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, k) => a + (b - a) * k;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const def = (v, d) => (isNum(v) ? v : d);

/**
 * anim.curl -> the compiled curl, or null (no / incomplete curl: the stand-in stays).
 * @param {object} c      { center: [y, z], radius, shell?: [half length, height], legs?, <bone>: pose,
 *                          front?, rear?, tuck?, belly?, headTurn?, headIn?, legScale?, legIn?, legSide? (else from cc) }
 * @param {object} cc     DEFENSE_VIEW.animalGait.curl
 * @param {object} geo    { position, monInfo, index } of the model's LOD0 (attributes: count, getX, getY, getZ)
 * @param {object} bones  the model's bones { name: { at: [x, y, z], parent } }
 * @returns {object}  y, z = middle of the belly plane; h, a = the shell's height over it and half length; r = the ball's
 *   radius; kind / py / pz per bone (curlPieces); pieces = the attribute of geo; s* = the points of the outline
 */
export function compileCurl(c, cc, geo, bones) {
  if (!c || !Array.isArray(c.center) || !isNum(c.center[0]) || !isNum(c.center[1]) || !(c.radius > 0)) return null;
  const num = (key) => def(c[key], cc[key]);
  const C = { y: c.center[0], z: c.center[1], h: 0, a: 0, e: 0, r: c.radius, legs: clamp(def(c.legs, 1), 0, 1),
    front: num('front') / 180, rear: num('rear') / 180, tuck: num('tuck'), belly: num('belly'),
    shadeFrom: cc.shadeFrom, shadeTo: cc.shadeTo, shade: cc.shade,   // only the shader: the stretched skin goes dark
    headTurn: num('headTurn'), headIn: num('headIn'), legScale: num('legScale'), legIn: num('legIn'), legSide: num('legSide'),
    kind: new Uint8Array(MONSTER_BONES.length), py: new Float64Array(MONSTER_BONES.length), pz: new Float64Array(MONSTER_BONES.length),
    pieces: null, n: 0, sy: null, sz: null, sk: null, sv: null, sw: null, spike: null,
    // the outline for one shape (measureOutline; s = size / w): support per step of closing x direction, without / with
    // the spikes; oy, oz = the middle of the ball against the point the bend turns about; cap = what lies deeper digs in
    s: 0, dirs: cc.outline, levels: cc.levels, hull: new Float64Array((cc.levels + 1) * cc.outline), all: new Float64Array((cc.levels + 1) * cc.outline),
    oy: 0, oz: 0, cap: 0, hopShare: cc.hopShare,
    deep: 0,         // curlHeight(): m by which the outline sticks out under the ball
    reach: null };   // [C157] the height of the middle, as stepCurl asks for it
  C.reach = (k, angle, size, w) => curlHeight(C, k, angle, size, w);
  const pos = geo.position, info = geo.monInfo;
  let h = 0, a = 0;
  for (let i = 0; i < pos.count; i++) {
    if (info.getX(i) !== BODY) continue;
    h = Math.max(h, pos.getY(i) - C.y);
    a = Math.max(a, Math.abs(pos.getZ(i) - C.z));
  }
  C.a = c.shell && c.shell[0] > 0 ? c.shell[0] : a;
  C.h = c.shell && c.shell[1] > 0 ? c.shell[1] : h;
  if (!(C.a > 0) || !(C.h > 0)) return null;
  C.e = (C.a - C.h) / (C.a + C.h);   // evens the spreading out along the shell (an ellipse is not a circle)
  // head and legs move in one piece with the bone their chain hangs on (neck / head, thigh)
  for (const name of Object.keys(bones)) {
    let top = name;
    while (bones[top].parent !== 'root' && bones[top].parent !== 'body' && bones[bones[top].parent]) top = bones[top].parent;
    const b = MONSTER_BONES.indexOf(name);
    if (b < 0 || top === 'body') continue;
    C.kind[b] = top.startsWith('leg') ? PIECE.LEG : top.startsWith('head') || top.startsWith('neck') ? PIECE.HEAD : PIECE.PLATE;
    C.py[b] = bones[top].at[1]; C.pz[b] = bones[top].at[2];
  }
  C.pieces = curlPieces(C, geo, Array.isArray(c.head) ? c.head[0] : def(c.head, 0));
  return C.n >= 3 ? C : null;
}

/** Which of `count` vertices belong together: connected by the triangles of `index`, equal places count as one vertex */
function connected(pos, info, index) {
  const of = new Int32Array(pos.count).fill(-1), up = new Int32Array(pos.count);
  const seen = new Map();
  const cell = (v) => Math.round((v + WELD.range) / WELD.step);
  for (let i = 0; i < pos.count; i++) {
    up[i] = i;
    if (info.getX(i) !== BODY) continue;
    const key = (cell(pos.getX(i)) * WELD.cells + cell(pos.getY(i))) * WELD.cells + cell(pos.getZ(i));
    const first = seen.get(key);
    if (first === undefined) { seen.set(key, i); of[i] = i; } else of[i] = first;
  }
  const root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  const n = index ? index.count : 0;
  for (let t = 0; t + 2 < n; t += 3) {
    const i = index.getX(t);
    if (of[i] < 0) continue;
    const r = root(of[i]);
    for (let j = 1; j < 3; j++) { const o = index.getX(t + j); if (of[o] >= 0) up[root(of[o])] = r; }
  }
  for (let i = 0; i < pos.count; i++) if (of[i] >= 0) of[i] = root(of[i]);
  return of;
}

/**
 * The vertex attribute monCurlC of one LOD: (y, z) = the middle of the piece the vertex belongs to, kind = PIECE.*.
 * headDeg (with LOD0 only): also collects the points of the outline into C (the head turned by its pose).
 */
export function curlPieces(C, geo, headDeg = null) {
  const pos = geo.position, info = geo.monInfo;
  const of = connected(pos, info, geo.index);
  const out = new Float32Array(pos.count * 3);
  const parts = new Map();   // piece -> its box, spike or plate
  const add = (p, y, z) => { p.y0 = Math.min(p.y0, y); p.y1 = Math.max(p.y1, y); p.z0 = Math.min(p.z0, z); p.z1 = Math.max(p.z1, z); };
  const box = () => ({ y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity });
  const dist = (i) => Math.hypot((pos.getY(i) - C.y) / C.h, (pos.getZ(i) - C.z) / C.a);
  for (let i = 0; i < pos.count; i++) {
    if (of[i] < 0) continue;
    let p = parts.get(of[i]);
    if (!p) {
      p = Object.assign(box(), { foot: box(), near: Infinity, far: 0, spike: info.getY(i) !== SKIN, kind: PIECE.PLATE });
      parts.set(of[i], p);
    }
    add(p, pos.getY(i), pos.getZ(i));
    if (p.spike) { const d = dist(i); p.near = Math.min(p.near, d); p.far = Math.max(p.far, d); }
  }
  for (const p of parts.values()) if (!(p.z1 - p.z0 < C.a * PLATE_MAX)) p.kind = PIECE.BENT;   // the body's skin
  for (let i = 0; i < pos.count; i++) {   // a spike is held at its foot
    const p = of[i] >= 0 ? parts.get(of[i]) : null;
    if (p && p.spike && dist(i) <= p.near + (p.far - p.near) * SPIKE_FOOT) add(p.foot, pos.getY(i), pos.getZ(i));
  }
  for (let i = 0; i < pos.count; i++) {
    const b = info.getX(i), p = of[i] >= 0 ? parts.get(of[i]) : null;
    const q = p && (p.spike ? p.foot : p);
    out[i * 3] = p ? (q.y0 + q.y1) / 2 : C.py[b];
    out[i * 3 + 1] = p ? (q.z0 + q.z1) / 2 : C.pz[b];
    out[i * 3 + 2] = p ? p.kind : C.kind[b];
  }
  if (headDeg === null) return out;
  // the outline: the outer points of every piece (they stay the outer ones however it is turned), of the skin the farthest
  // one in each direction
  const ext = new Map();
  const reach = (key, d, v, i) => {
    let e = ext.get(key);
    if (!e) { e = { v: new Float64Array(C.dirs).fill(-Infinity), at: new Int32Array(C.dirs).fill(-1) }; ext.set(key, e); }
    if (v > e.v[d]) { e.v[d] = v; e.at[d] = i; }
  };
  const step = TAU / C.dirs;
  for (let i = 0; i < pos.count; i++) {
    const kind = out[i * 3 + 2];
    if (kind === PIECE.LEG) continue;   // inside
    const y = pos.getY(i), z = pos.getZ(i);
    if (kind === PIECE.BENT) {
      const psi = Math.atan2((z - C.z) / C.a, (y - C.y) / C.h);
      reach(-1, Math.min(C.dirs - 1, Math.floor((psi + Math.PI) / step)), dist(i), i);
    } else {
      const key = of[i] >= 0 ? of[i] : pos.count + kind;
      for (let d = 0; d < C.dirs; d += PIECE_DIRS) reach(key, d, y * Math.cos(d * step) + z * Math.sin(d * step), i);
    }
  }
  const used = new Set();
  for (const e of ext.values()) for (const i of e.at) if (i >= 0) used.add(i);
  const list = [...used];
  C.n = list.length;
  const c = Math.cos(headDeg * RAD), s = Math.sin(headDeg * RAD);
  const turned = (i, yz) => {
    const y = pos.getY(i), z = pos.getZ(i);
    if (out[i * 3 + 2] !== PIECE.HEAD) return yz ? z : y;
    const dy = y - out[i * 3], dz = z - out[i * 3 + 1];
    return yz ? out[i * 3 + 1] + dy * s + dz * c : out[i * 3] + dy * c - dz * s;
  };
  C.sy = Float64Array.from(list, (i) => turned(i, false));
  C.sz = Float64Array.from(list, (i) => turned(i, true));
  C.sv = Float64Array.from(list, (i) => out[i * 3]);
  C.sw = Float64Array.from(list, (i) => out[i * 3 + 1]);
  C.sk = Uint8Array.from(list, (i) => out[i * 3 + 2]);
  C.spike = Uint8Array.from(list, (i) => (of[i] >= 0 && parts.get(of[i]).spike ? 1 : 0));
  return out;
}

const _p = [0, 0];

/** Outline tables of C for a shape s = size / w: how far the curled body reaches in every direction */
function measureOutline(C, s) {
  C.s = s;
  C.oy = 0; C.oz = 0;
  const D = C.dirs, K = C.levels, step = TAU / D;
  const fill = (l) => {
    const k = l / K, oy = C.y + C.oy * k, oz = (C.z / s) * (1 - k) + C.oz * k;
    for (let d = 0; d < D; d++) { C.hull[l * D + d] = -Infinity; C.all[l * D + d] = -Infinity; }
    for (let i = 0; i < C.n; i++) {
      curlPoint(C, k, s, C.sy[i], C.sz[i], C.sv[i], C.sw[i], C.sk[i], _p);
      const y = _p[0] - oy, z = _p[1] / s - oz;
      for (let d = 0; d < D; d++) {
        const v = y * Math.cos(d * step) + z * Math.sin(d * step), o = l * D + d;
        if (v > C.all[o]) C.all[o] = v;
        if (!C.spike[i] && v > C.hull[o]) C.hull[o] = v;
      }
    }
  };
  fill(K);
  // the middle of the closed ball: where its outline is the roundest (least squares: the first harmonic of the reach)
  let sy = 0, sz = 0;
  for (let d = 0; d < D; d++) { sy += C.hull[K * D + d] * Math.cos(d * step); sz += C.hull[K * D + d] * Math.sin(d * step); }
  C.oy = (2 * sy) / D; C.oz = (2 * sz) / D;
  for (let l = 0; l <= K; l++) fill(l);
  let least = Infinity;
  for (let d = 0; d < D; d++) least = Math.min(least, C.hull[K * D + d]);
  C.cap = least + C.hopShare;
}

/**
 * Height (m) of the middle of the ball over the lowest point of its outline, curled by k and turned by angle (rad);
 * C.deep = m by which the outline sticks out under the ball
 */
export function curlHeight(C, k, angle, size, w) {
  if (Math.abs(C.s - size / w) > 1e-6) measureOutline(C, size / w);   // once per shape
  const D = C.dirs;
  const d = (((angle + Math.PI) / TAU) % 1 + 1) % 1 * D;   // the direction that points down now
  const d0 = Math.floor(d) % D, d1 = (d0 + 1) % D, f = d - Math.floor(d);
  const l = Math.min(C.levels - 1, Math.floor(k * C.levels)), g = k * C.levels - l;
  const p0 = l * D + d0, p1 = l * D + d1, H = C.hull, A = C.all;
  const hull = lerp(lerp(H[p0], H[p1], f), lerp(H[p0 + D], H[p1 + D], f), g);
  const all = lerp(lerp(A[p0], A[p1], f), lerp(A[p0 + D], A[p1 + D], f), g);
  const cut = lerp(hull, Math.min(hull, C.cap), clamp((k - DIG_FROM) / (1 - DIG_FROM), 0, 1));   // the ball's bumps dig in
  C.deep = (all - cut) * size;
  return cut * size;
}

export class MonsterCurl {
  /** @param {number} capacity pool slots; @param {object} cfg DEFENSE_VIEW.animalGait.curl */
  constructor(capacity, cfg) {
    this.cfg = cfg;
    // of the last frame, for the puffs of dust at a change
    this.was = new Float64Array(capacity);    // how far curled (0 = on its legs .. 1 = a ball)
    this.open = new Uint8Array(capacity);     // it was opening
    this.digs = new Uint8Array(capacity);     // something stuck into the ground
    // result of the last pose()
    this.a = 0;       // legs and head drawn in 0..1
    this.k = 0;       // the shell closed 0..1
    this.angle = 0;   // rad, rolling + rocking
    this.lift = 0;    // m: the body's height against its standing place
    this.fwd = 0;     // m forward (rocking after a crash)
    this.midY = 0;    // unit space: the middle of the ball, the point it turns about
    this.midZ = 0;
    this.dug = false; // a crystal just went into the ground
    this.landed = false;   // it just became a ball
    this.opened = false;   // it just began to open
  }

  reset() { this.was.fill(0); this.open.fill(0); this.digs.fill(0); }

  clear(slot) { this.was[slot] = 0; this.open[slot] = 0; this.digs[slot] = 0; }

  /**
   * One frame of the monster in `slot`; result in this.a / k / angle / lift / fwd. Returns false when it just stands there.
   * @param {object} C       compileCurl result
   * @param {number} q, phi  how far it is curled 0..1, its rolling angle (rad); open = it opens ([C157] the pose state:
   *                         src/sim/monsterPose.js stepCurl)
   * @param {number} sig     signature phase (SIG.*; 0 for a dying one), since = s since the phase began
   * @param {number} size    metres per unit up, w = sideways
   */
  pose(C, slot, q, phi, open, sig, since, size, w) {
    const cc = this.cfg;
    this.a = 0; this.k = 0; this.angle = 0; this.lift = 0; this.fwd = 0;
    this.dug = false; this.landed = false; this.opened = false;
    const was = this.was[slot];
    this.was[slot] = q;
    if (!(q > 0)) { this.open[slot] = 0; this.digs[slot] = 0; return false; }
    this.a = curlIn(q);
    const k = this.k = curlShut(q);
    this.landed = was < 1 && q >= 1;
    this.opened = open && this.open[slot] === 0;
    this.open[slot] = open ? 1 : 0;
    const rock = curlRock(sig, since, k);
    this.angle = phi + rock;
    const high = curlHeight(C, k, this.angle, size, w);
    const dig = k >= 1 && C.deep > cc.digShare * size;
    this.dug = dig && !this.digs[slot];
    this.digs[slot] = dig ? 1 : 0;
    this.fwd = rock * high;
    this.midY = C.y + C.oy * k;
    this.midZ = C.z * (1 - k) + C.oz * C.s * k;
    const need = high - this.midY * size;
    this.lift = need > 0 ? need : need * this.a;   // down only as fast as the legs let go, up at once (never under the ground)
    return true;
  }
}
