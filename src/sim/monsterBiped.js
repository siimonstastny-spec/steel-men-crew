// STEEL MEN: Crew - [C162] how the trunk, the head and the arms of a two-legged monster move while it stands, walks and runs
// (docs/notes/c162-rig.md = the rig, c162-gait.md = the motion). Pure numbers like monsterPose.js, which calls bipedBody for the
// weak spots; src/view/monsterGait.js calls the same for the drawn body. No allocation after compileBiped.
//
// Clock c (cycles, of the jointed legs): the left foot lands at c = 0, the right one at 0.5.
//   pelvis  goes with the leg that swings ahead, drops on the side of the lifted foot, shifts over the standing one
//   chest   turns and leans the other way (spine and chest take half of it each), nods when the weight comes down
//   neck, head   take the turns back: the head holds its course
//   arms    swing against the legs, elbow and wrist follow later
// Constant postures on top: `stand` always, `walk` and `run` with the gait. Angles as everywhere: X + = front up, limbs forwards.

import { clamp, lerp } from './math.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const LOWEST_AFTER = 0.06;     // walking: the body is lowest this long after a foot landed (cycles), highest over the standing leg
const NOD_AFTER = 0.05;        // the chest comes down this much later than the pelvis
const TURN_SHARE = 0.45;       // turning on the spot: this share of the walk's motion
const ELBOW_AFTER = 0.07, WRIST_AFTER = 0.13;   // behind the upper arm (cycles)
const WRIST_SHARE = 0.35;      // the wrist gives way by this share of the elbow's swing
/** A two-legged monster may run faster than its full walk: walk share at most this (others: 1) */
export const BIPED_WALK_MOST = 2;

const num = (v, d) => (Number.isFinite(v) ? v : d);
const pair = (v, d) => (Array.isArray(v) ? [num(v[0], d), num(v[1], d)] : [num(v, d), num(v, d)]);

/** { bone: deg | [x, z] | [x, z, y] } -> flat list of [bone index, x, z, y] (rad) of the bones there are */
export function posture(p, ix) {
  const out = [];
  for (const name of Object.keys(p || {})) {
    const b = ix(name), v = p[name];
    if (b < 0) continue;
    out.push(b, num(Array.isArray(v) ? v[0] : v, 0) * DEG, num(Array.isArray(v) ? v[1] : 0, 0) * DEG, num(Array.isArray(v) ? v[2] : 0, 0) * DEG);
  }
  return Float64Array.from(out);
}

/** The keys of anim.animal (and of a record in monsterPoseData.js) that belong here */
export const BIPED_KEYS = Object.freeze(['stand', 'walk', 'run', 'low', 'bob', 'pelvis', 'chest', 'headHold', 'arms', 'gears', 'turnStep']);

/**
 * @param {object} an  stand / walk / run = postures (deg); low = [standing, walking, running] the knees bent by this share of the
 *   hip height; bob = [walk, run] (unit); pelvis { yaw, roll }, chest { yaw, roll, nod } (deg); headHold 0..1; arms { swing: [L, R],
 *   elbow, clav (deg), lag (cycles) }; turnStep = deg the body turns in one step cycle at most (turnRate below)
 * @param {(name: string) => number} ix  bone index or -1
 */
export function compileBiped(an, ix) {
  const p = an.pelvis || {}, c = an.chest || {}, a = an.arms || {}, low = Array.isArray(an.low) ? an.low : [0, 0, 0];
  return {
    stand: posture(an.stand, ix), walk: posture(an.walk, ix), run: posture(an.run, ix),
    low: [num(low[0], 0), num(low[1], 0), num(low[2], num(low[1], 0))], bob: pair(an.bob, 0.01),
    pelvisYaw: num(p.yaw, 0) * DEG, pelvisRoll: num(p.roll, 0) * DEG,
    chestYaw: num(c.yaw, 0) * DEG, chestRoll: num(c.roll, 0) * DEG, nod: num(c.nod, 0) * DEG, headHold: num(an.headHold, 1),
    swing: pair(a.swing, 0).map((v) => v * DEG), elbow: num(a.elbow, 0) * DEG, clav: num(a.clav, 0) * DEG, lag: num(a.lag, 0),
    spine: ix('spine') >= 0,
    gears: an.gears === true,   // walk / run by stepPace of monsterPose.js (it runs in the game), else blended by the walk share
    turnStep: num(an.turnStep, 0) * DEG,
  };
}

/**
 * The fewest step cycles per second of a body turning by `turn` (rad/s): at most `turnStep` (deg in the data) in one cycle, else
 * narrow feet, which hardly travel, stay planted while the shins twist off them. 0 = no such limit (no key)
 */
export const turnRate = (bp, turn) => (bp && bp.turnStep > 0 ? turn / bp.turnStep : 0);

/** Adds a posture() times w to the pose arrays */
export function addPosture(list, w, px, pz, pr) {
  if (w === 0) return;
  for (let i = 0; i < list.length; i += 4) { const b = list[i]; px[b] += list[i + 1] * w; pz[b] += list[i + 2] * w; pr[b] += list[i + 3] * w; }
}
const add = addPosture;

/**
 * Adds the trunk, head and arms at the clock c to px / py / pz / pr (as limbBody). L = the compiled legs (L.biped, hipY, duty),
 * fade = share of the body motion, walk = walk share, g1 = running share, has = which bones there are, ix = bone index by name
 */
export function bipedBody(L, c, fade, walk, g1, has, ix, px, py, pz, pr) {
  const P = L.biped, w = fade * clamp(walk, 0, 1), k = fade * lerp(TURN_SHARE, 1, clamp(walk, 0, 1));
  add(P.stand, 1, px, pz, pr);
  add(P.walk, w * (1 - g1), px, pz, pr);
  add(P.run, w * g1, px, pz, pr);
  const mid = 0.5 * lerp(L.duty[0], L.duty[1], g1);          // the middle of the left stance
  const lowest = lerp(LOWEST_AFTER, mid, g1);
  const body = ix.body, neck = ix.neck, head = ix.head;
  py[body] -= L.hipY * lerp(P.low[0], lerp(P.low[1], P.low[2], g1), w)
    + lerp(P.bob[0], P.bob[1], g1) * k * (0.5 + 0.5 * Math.cos(2 * TAU * (c - lowest)));
  if (!(k > 0)) return;
  const ahead = Math.cos(TAU * c) * k;                       // 1 = the left foot ahead
  const side = Math.cos(TAU * (c - mid)) * k;                // 1 = on the left foot
  const nod = P.nod * k * Math.cos(2 * TAU * (c - lowest - NOD_AFTER));
  pr[body] -= P.pelvisYaw * ahead;
  pz[body] -= P.pelvisRoll * side;
  const yaw = (P.pelvisYaw + P.chestYaw) * ahead, roll = (P.pelvisRoll + P.chestRoll) * side;   // against the pelvis
  if (P.spine) {
    pr[ix.spine] += 0.5 * yaw; pr[ix.chest] += 0.5 * yaw;
    pz[ix.spine] += 0.5 * roll; pz[ix.chest] += 0.5 * roll;
    px[ix.chest] -= nod;
  }
  const hold = P.headHold * 0.5;
  for (let i = 0; i < 2; i++) {
    const b = i === 0 ? neck : head;
    pr[b] -= P.chestYaw * ahead * hold; pz[b] -= P.chestRoll * side * hold; px[b] += nod * hold;
  }
  if (!has[ix.armL]) return;   // the simulation knows only the bones under a weak spot
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1, arm = i === 0 ? ix.armL : ix.armR, fore = i === 0 ? ix.foreL : ix.foreR;
    const hand = i === 0 ? ix.handL : ix.handR, clav = i === 0 ? ix.clavL : ix.clavR;
    const t = c - P.lag, f = s * Math.cos(TAU * t) * k;      // 1 = this arm ahead (with the other leg)
    px[arm] += P.swing[i] * f;
    if (has[clav]) pr[clav] += s * P.clav * f;
    if (!has[fore]) continue;
    const e = P.elbow * k * (0.5 + 0.5 * s * Math.cos(TAU * (t - ELBOW_AFTER)));
    px[fore] += e;
    if (has[hand]) px[hand] -= WRIST_SHARE * P.elbow * k * (0.5 + 0.5 * s * Math.cos(TAU * (t - WRIST_AFTER)));
  }
}
