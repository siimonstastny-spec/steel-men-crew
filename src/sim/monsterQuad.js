// STEEL MEN: Crew - [C162] how the trunk, the shoulder blades and the head of a four-legged monster with a bending back move while
// it stands, walks, trots and gallops (docs/notes/c162-rig-quad.md = the rig, c162-runner-gait.md = the motion). Pure numbers like
// monsterBiped.js: monsterPose.js calls quadBody for the weak spots, src/view/monsterGait.js for the drawn body. No allocation
// after compileQuad.
//
// The rig: body = the PELVIS (between the hips), spine = loin, chest = the ribs, clavL / clavR = shoulder blades on the chest.
// The hind legs hang on the pelvis, the fore legs on the blade of their side (carryHips).
// Clock c (cycles, of the jointed legs): the left hind foot lands at c = 0.
//   walk, trot   the pelvis goes with the hind legs, the chest with the fore legs: the back bends sideways in an S
//   gallop       the back arches while the hind legs reach ahead under the belly (c about 0) and stretches when they have pushed
//                off (c about 0.5); the whole body rocks, front up over the hind legs
//   blades       go with their leg, rise over the standing one
//   neck, head   take the chest's motion back a little later: the head floats
// Angles as everywhere: X + = front up, limbs forwards; Y + = to the left; Z + = leans left.

import { clamp, lerp } from './math.js';
import { posture, addPosture } from './monsterBiped.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const HIND_PAIR = 0.05;        // gallop: the second hind foot lands this much later (DEFENSE_VIEW.animalGait.offsets): middle of the pair
const NECK_AFTER = 0.05, HEAD_AFTER = 0.1;   // behind the chest (cycles)
const NECK_PART = 0.6;         // of what neck and head take back
const STRETCH = 0.85;          // the back stretches by this share of how far it arches

const num = (v, d) => (Number.isFinite(v) ? v : d);
const three = (v, d) => (Array.isArray(v) ? [num(v[0], d), num(v[1], num(v[0], d)), num(v[2], num(v[1], num(v[0], d)))] : [num(v, d), num(v, d), num(v, d)]);
const mix3 = (v, g1, g2) => lerp(lerp(v[0], v[1], g1), v[2], g2);

/** The keys of anim.animal (and of a record in monsterPoseData.js) that belong here */
export const QUAD_KEYS = Object.freeze(['stand', 'walk', 'run', 'low', 'bob', 'pelvis', 'chest', 'flex', 'rock', 'headHold', 'nod', 'blades']);

/**
 * @param {object} an  stand / walk / run = postures (deg, walk = also the trot); low = [standing, walking, trotting, galloping] the body
 *   lowered by this share of the hip height; bob = [walk, trot, gallop] (unit); pelvis, chest { yaw, roll } (deg); flex { body, spine,
 *   chest, trot } = the arch of the back in the gallop (deg; trot = share of it there); rock (deg, gallop); headHold 0..1; nod (deg);
 *   blades { swing: [walk, trot, gallop] (deg), rise (unit) }
 * @param {(name: string) => number} ix  bone index or -1
 * @param {object} bones  { name: { at } } of the model / the record
 */
export function compileQuad(an, ix, bones) {
  const p = an.pelvis || {}, c = an.chest || {}, f = an.flex || {}, b = an.blades || {}, low = Array.isArray(an.low) ? an.low : [0, 0, 0, 0];
  const at = (name) => (bones[name] ? Float64Array.from(bones[name].at) : null);
  return {
    stand: posture(an.stand, ix), walk: posture(an.walk, ix), run: posture(an.run, ix),
    low: [0, 1, 2, 3].map((i) => num(low[i], num(low[low.length - 1], 0))), bob: three(an.bob, 0.01),
    pelvisYaw: num(p.yaw, 0) * DEG, pelvisRoll: num(p.roll, 0) * DEG, chestYaw: num(c.yaw, 0) * DEG, chestRoll: num(c.roll, 0) * DEG,
    flexBody: num(f.body, 0) * DEG, flexSpine: num(f.spine, 0) * DEG, flexChest: num(f.chest, 0) * DEG, flexTrot: num(f.trot, 0),
    rock: num(an.rock, 0) * DEG, headHold: num(an.headHold, 1), nod: num(an.nod, 0) * DEG,
    blades: three(b.swing, 0).map((v) => v * DEG), rise: num(b.rise, 0),
    at: { spine: at('spine'), chest: at('chest'), clavL: at('clavL'), clavR: at('clavR') },
    // scratch of quadBody: what the chest does at a clock (pitch, yaw, roll against the ground)
    net: new Float64Array(3),
  };
}

/** 1 = the back arched .. -STRETCH = stretched, at the clock c */
function archOf(c) { const a = Math.cos(TAU * c); return a < 0 ? a * STRETCH : a; }

/** Pitch, yaw and roll of the chest over the ground at the clock c -> P.net; flex, side = shares of the gallop's arch / the S-bend */
function chestNet(P, c, offL, mid, flex, g2, side) {
  P.net[0] = archOf(c) * flex * (P.flexBody - P.flexSpine - P.flexChest) + P.rock * g2 * Math.sin(TAU * c);
  P.net[1] = -P.chestYaw * side * Math.cos(TAU * (c - offL));
  P.net[2] = -P.chestRoll * side * Math.cos(TAU * (c - offL - mid));
}

/**
 * Adds the trunk, neck, head and shoulder blades at the clock c to px / py / pz / pr (as limbBody). L = the compiled legs (L.quad,
 * hipY, duty, legs' offsets), fade = share of the body motion, has = which bones there are, ix = bone index by name
 */
export function quadBody(L, c, fade, walk, g1, g2, has, ix, px, py, pz, pr) {
  const P = L.quad;
  addPosture(P.stand, 1, px, pz, pr);
  addPosture(P.walk, fade * (1 - g2), px, pz, pr);
  addPosture(P.run, fade * g2, px, pz, pr);
  const duty = mix3(L.duty, g1, g2), mid = 0.5 * duty, lowest = mid + HIND_PAIR * g2;
  py[ix.body] -= L.hipY * lerp(P.low[0], lerp(lerp(P.low[1], P.low[2], g1), P.low[3], g2), fade)
    + mix3(P.bob, g1, g2) * fade * (0.5 + 0.5 * Math.cos(2 * TAU * (c - lowest)));
  if (!(fade > 0)) return;
  const side = fade * (1 - g2), flex = fade * lerp(P.flexTrot * g1, 1, g2);
  let offL = 0.5;
  for (let i = 0; i < L.legs.length; i++) if (L.legs[i].aft < 0 && L.legs[i].side < 0) offL = mix3(L.legs[i].off, g1, g2);
  const arch = archOf(c) * flex;
  px[ix.body] += arch * P.flexBody + P.rock * g2 * fade * Math.sin(TAU * c);
  px[ix.spine] -= arch * P.flexSpine; px[ix.chest] -= arch * P.flexChest;
  const yaw = -P.pelvisYaw * side * Math.cos(TAU * c), roll = -P.pelvisRoll * side * Math.cos(TAU * (c - mid));
  chestNet(P, c, offL, mid, flex, g2 * fade, side);
  pr[ix.body] += yaw; pz[ix.body] += roll;
  pr[ix.spine] += 0.5 * (P.net[1] - yaw); pr[ix.chest] += 0.5 * (P.net[1] - yaw);
  pz[ix.spine] += 0.5 * (P.net[2] - roll); pz[ix.chest] += 0.5 * (P.net[2] - roll);
  for (let i = 0; i < 2; i++) {
    const b = i === 0 ? ix.neck : ix.head, after = i === 0 ? NECK_AFTER : HEAD_AFTER, k = P.headHold * (i === 0 ? NECK_PART : 1 - NECK_PART);
    chestNet(P, c - after, offL, mid, flex, g2 * fade, side);
    px[b] -= k * P.net[0]; pr[b] -= k * P.net[1]; pz[b] -= k * P.net[2];
    px[b] += (i === 0 ? 1 : -0.5) * P.nod * side * Math.cos(2 * TAU * (c - lowest - after));
  }
  if (!has[ix.clavL]) return;   // the simulation knows only the bones under a weak spot
  const swing = mix3(P.blades, g1, g2) * fade;
  for (let i = 0; i < L.legs.length; i++) {
    const l = L.legs[i];
    if (l.aft > 0) continue;
    const b = l.side < 0 ? ix.clavL : ix.clavR, t = c - mix3(l.off, g1, g2), s = t - Math.floor(t);
    // its leg is foremost when it lands, rearmost when it lifts
    const turn = s < duty ? 0.5 * (s / duty) : 0.5 + 0.5 * ((s - duty) / (1 - duty));
    px[b] += swing * Math.cos(TAU * turn);
    py[b] += P.rise * fade * Math.sin(TAU * turn);
  }
}

// ---- what carries the fore legs
const _v = new Float64Array(3);
/** _v turned by Rx(x) Ry(y) Rz(z) (THREE.Euler 'XYZ') */
function rotate(x, y, z) {
  let a = _v[0], b = _v[1], d = _v[2], t;
  if (z !== 0) { const c = Math.cos(z), s = Math.sin(z); t = a * c - b * s; b = a * s + b * c; a = t; }
  if (y !== 0) { const c = Math.cos(y), s = Math.sin(y); t = a * c + d * s; d = d * c - a * s; a = t; }
  if (x !== 0) { const c = Math.cos(x), s = Math.sin(x); t = b * c - d * s; d = b * s + d * c; b = t; }
  _v[0] = a; _v[1] = b; _v[2] = d;
}
/**
 * Where the hips and shoulders are on the bent trunk, as if the pelvis had not turned -> l.H of every leg (rest: l.P). The
 * pose arrays by ix; a blade that is not there (the simulation) counts as resting
 */
export function carryHips(L, has, ix, px, py, pz, pr) {
  const A = L.quad.at, S = A.spine, C = A.chest, s = ix.spine, c = ix.chest;
  for (let i = 0; i < L.legs.length; i++) {
    const l = L.legs[i], P = l.P, H = l.H;
    if (l.aft > 0) { H[0] = P[0]; H[1] = P[1]; H[2] = P[2]; continue; }
    const b = l.side < 0 ? ix.clavL : ix.clavR, K = l.side < 0 ? A.clavL : A.clavR;
    _v[0] = P[0]; _v[1] = P[1]; _v[2] = P[2];
    if (K && has[b]) {
      _v[0] -= K[0]; _v[1] -= K[1]; _v[2] -= K[2];
      rotate(px[b], pr[b], pz[b]);
      _v[0] += K[0]; _v[1] += K[1] + py[b]; _v[2] += K[2];
    }
    _v[0] -= C[0]; _v[1] -= C[1]; _v[2] -= C[2];
    rotate(px[c], pr[c], pz[c]);
    _v[0] += C[0] - S[0]; _v[1] += C[1] - S[1] + py[c]; _v[2] += C[2] - S[2];
    rotate(px[s], pr[s], pz[s]);
    H[0] = _v[0] + S[0]; H[1] = _v[1] + S[1] + py[s]; H[2] = _v[2] + S[2];
  }
}

// ---- a hop (monsterMoves.js: hop, ahead): off the ground with all four feet and down again somewhere else
const HOP_LETS_GO = 0.09;     // unit: this high its feet have left the ground
const HOP_TUCK = 0.6;          // the legs are drawn up by this share of a leap's
/** Share of the feet's way off the ground at the height `hop` (unit) */
export function hopFree(hop) { const k = clamp(hop / HOP_LETS_GO, 0, 1); return k * k * (3 - 2 * k); }
/** ... and how far the legs are drawn up */
export const hopTuck = (hop) => HOP_TUCK * hopFree(0.5 * hop);
