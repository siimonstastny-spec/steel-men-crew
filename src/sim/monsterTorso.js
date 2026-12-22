// STEEL MEN: Crew - [C162] an upright torso with arms on four legs (a centaur: the Colossus): how it rides on its walking body
// (docs/notes/c162-colossus-gait.md). Pure numbers like monsterBiped.js: limbBody of monsterPose.js adds it to the body's own motion
// for the weak spots and for the drawn monster. No allocation after compileTorso.
//
// The rig: all four legs hang on `body`; spine, chest, neck, head, clav*, arm*, fore*, hand* stand on it; hammer (parent handR) is held.
// Clock c (cycles, of the jointed legs): the left hind foot lands at c = 0, the left fore foot at 0.25, the right ones half a cycle later.
//   spine, chest   take a share of the body's roll back a little late, turn with the arms, nod when the weight comes down
//   neck, head     take the turn and the nod back: the head holds its course
//   arms           swing against the fore leg of their side; elbow, wrist and what the hand holds follow one after another
// Angles as everywhere: X + = front up, limbs forwards; Y + = to the left; Z + = leans left.

import { posture, addPosture } from './monsterBiped.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const NOD_AFTER = 0.06;        // the chest comes down this much later than the feet land (cycles)
const ELBOW_AFTER = 0.07, WRIST_AFTER = 0.13;   // behind the upper arm (cycles)
const WRIST_SHARE = 0.35;      // the wrist gives way by this share of the elbow's swing

const num = (v, d) => (Number.isFinite(v) ? v : d);

/** The keys of anim.animal (and of a record in monsterPoseData.js) that belong here */
export const TORSO_KEYS = Object.freeze(['stand', 'walk', 'torso']);

/**
 * @param {object} an  stand / walk = postures (deg, `walk` on top while it walks); torso { hold (share of the body's roll taken back),
 *   lag (cycles behind the body), yaw, nod (deg), headHold 0..1, arms { swing: [L, R], elbow, clav (deg), lag (cycles) },
 *   held { swing (deg), lag (cycles behind the arm) } = the hammer }
 * @param {(name: string) => number} ix  bone index or -1
 */
export function compileTorso(an, ix) {
  const t = an.torso || {}, a = t.arms || {}, h = t.held || {}, s = Array.isArray(a.swing) ? a.swing : [a.swing, a.swing];
  return {
    stand: posture(an.stand, ix), walk: posture(an.walk, ix),
    hold: num(t.hold, 0.5), lag: num(t.lag, 0), yaw: num(t.yaw, 0) * DEG, nod: num(t.nod, 0) * DEG, headHold: num(t.headHold, 1),
    swing: [num(s[0], 0) * DEG, num(s[1], 0) * DEG], elbow: num(a.elbow, 0) * DEG, clav: num(a.clav, 0) * DEG, armLag: num(a.lag, 0),
    heldSwing: num(h.swing, 0) * DEG, heldLag: num(h.lag, 0),
  };
}

/** Adds the torso at the clock c to px / pz / pr (as limbBody, after it). L = the compiled legs (L.torso, roll, beats), fade = share of
 *  the body motion, has = which bones there are, ix = bone index by name */
export function torsoBody(L, c, fade, has, ix, px, pz, pr) {
  const P = L.torso;
  addPosture(P.stand, 1, px, pz, pr);
  addPosture(P.walk, fade, px, pz, pr);
  if (!(fade > 0)) return;
  const t = c - P.lag;
  const roll = P.hold * L.roll * fade * Math.sin(TAU * t);
  const yaw = P.yaw * fade * Math.sin(TAU * t);                // the right shoulder ahead with the left fore leg
  const nod = P.nod * fade * Math.cos(L.beats * TAU * (c - NOD_AFTER));
  pz[ix.spine] -= 0.5 * roll; pz[ix.chest] -= 0.5 * roll;
  pr[ix.spine] += 0.5 * yaw; pr[ix.chest] += 0.5 * yaw;
  px[ix.chest] -= nod;
  const k = 0.5 * P.headHold;
  pr[ix.neck] -= k * yaw; pr[ix.head] -= k * yaw;
  px[ix.neck] += k * nod; px[ix.head] += k * nod;
  if (!has[ix.armL]) return;   // the simulation knows only the bones under a weak spot
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1, arm = i === 0 ? ix.armL : ix.armR, fore = i === 0 ? ix.foreL : ix.foreR;
    const hand = i === 0 ? ix.handL : ix.handR, clav = i === 0 ? ix.clavL : ix.clavR;
    const u = c - P.armLag, f = s * Math.sin(TAU * u) * fade;   // 1 = this arm ahead
    px[arm] += P.swing[i] * f;
    if (has[clav]) pr[clav] += s * P.clav * f;
    if (has[fore]) px[fore] += P.elbow * fade * (0.5 + 0.5 * s * Math.sin(TAU * (u - ELBOW_AFTER)));
    if (has[hand]) px[hand] -= WRIST_SHARE * P.elbow * fade * (0.5 + 0.5 * s * Math.sin(TAU * (u - WRIST_AFTER)));
  }
  if (has[ix.hammer]) px[ix.hammer] += P.heldSwing * fade * Math.sin(TAU * (c - P.armLag - P.heldLag));
}
