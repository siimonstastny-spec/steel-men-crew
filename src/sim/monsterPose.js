// STEEL MEN: Crew - [C157] where a monster's weak spot is RIGHT NOW: the pose of the drawn body, computed by the simulation
// (docs/notes/c157-weak-spots-pose.md, docs/monsters/GUIDE.md ch. 5). Pure numbers: no three.js, no DOM, no randomness, no
// real time, no allocation after prepare. Imports only constants, so raycast.js (the root of the import chain) may use it.
//
// Three parts
//   stepPose()   once per tick and monster (monsters.js at the end of stepMonsters; NetMirror per applied frame): what
//                depends on the past - walk share, gait phase, the heads' look, the landing dip, how far it is curled up and
//                the rolling angle - in the pose state m.ps. The view draws from the SAME state (between the last two ticks)
//   formulas     bodyMove, attackWeights, leapWeight, limbCarry, gaitBody, limbBody, stepClock, stepCurl, ...: called by the simulation AND by
//                MonstersView / MonsterGait / MonsterCurl. Change them here and both move
//   spotAt()     the chain of bones from the body to the weak spot's bone -> the spot in the monster's own frame; only for a
//                shot that passes near the monster (raycast.js weakSpotCenter)
// What a family looks like (pivots, poses, gait numbers) comes from monsterPoseData.js, generated from the models and
// monsterShapes.js (dev/weakspot-pose-test.html writes and checks it). A family without a record: the rest pose.
// The jointed legs (C153) are the view's; the simulation knows only where they put the body: the gait clock (bob, roll, weight
// shift) and how far the body sags so that feet standing at their rest places reach (restSag).
// NOT here (the look only, measured by dev/weakspot-pose-test.html to stay inside the tolerance): breathing, standing sway,
// trembling, the jerk after a hit, the dip of the footfalls, the sag of a walking body.
// Units: unit space of monsterShapes.js (height 1, front -Z), rad; + about X = nose up.

import { clamp, lerp, wrapAngle } from './math.js';
import { SIG, huntAtk } from './monsterSig.js';
import { DEFENSE_VIEW, ARENA_DEFENSE } from '../config/arena.js';   // plain constants (no three.js): one source for the pose and its drawing
import { MONSTER_POSES } from './monsterPoseData.js';
import { curlPoint, PIECE } from './monsterCurlShape.js';
import { bipedBody, compileBiped, turnRate, BIPED_WALK_MOST } from './monsterBiped.js';   // [C162] two legs
import { quadBody, compileQuad, carryHips, hopFree, hopTuck } from './monsterQuad.js';   // [C162] four legs, a bending back
import { torsoBody, compileTorso } from './monsterTorso.js';   // [C162] an upright torso on four legs
import { MOVE, MOVE_EXTRA, EX, playing, moveState, resetMove, compileMoves, moveOf, stepMove, addMoves } from './monsterMoves.js';   // [C158]

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const G = DEFENSE_VIEW.animalGait;
const SPEED_SMOOTH_PER_SEC = 8;    // the walk share follows the measured speed this fast
const SLOT_PHASE = 0.618;          // the gait phases of the pool slots are spread (golden ratio)

/** MONSTER_STATE of monsters.js (which imports this module: no cycle); checked by dev/weakspot-pose-test.js */
export const POSE_STATE = Object.freeze({ WALK: 0, WINDUP: 1, ATTACK: 2, RECOVER: 3, DYING: 4, LEAP: 5, EMERGE: 6, BITE_HOLD: 7 });
const S = POSE_STATE;
/** HUNT_ATTACK of defenseWorld.js (the same reason, the same check) */
export const POSE_HUNT = Object.freeze({ BITE: 1, LEAP: 2 });

/** What the feet do: walk on the ground / follow the body (rising, growing, rolling, sinking) / stay where they pushed off
 *  (a leap; its end = a landing) / stay where they stood (dying) */
export const FEET = Object.freeze({ GROUND: 0, BODY: 1, LEAP: 2, DEATH: 3 });

/** Bones a weak spot can hang on, and the ones between it and the body */
export const POSE_BONES = Object.freeze(['body', 'neck', 'head', 'jaw', 'neck2', 'head2', 'jaw2', 'armL', 'armR', 'tail', 'sac',
  'spine', 'chest']);   // [C162]
const NB = POSE_BONES.length;
const B = {};
for (let i = 0; i < NB; i++) B[POSE_BONES[i]] = i;

export const smooth = (k) => k * k * (3 - 2 * k);
export const easeOut = (k) => 1 - (1 - k) * (1 - k);
/** value of a [walk, trot, gallop] triple at trot share g1 and gallop share g2 */
export const mix3 = (v, g1, g2) => lerp(lerp(v[0], v[1], g1), v[2], g2);

// ------------------------------------------------------------------------------------------------ pose state (m.ps)

const BEND_SECONDS = 0.2;     // [C158] bending down over a mech it holds, rising again
const LONG_AGO = 1e6;
const HIDE_MARGIN = ARENA_DEFENSE.hunter.signatures.hideMargin;   // [C166] = monsters.js hiddenY: the burrow's full depth

export function createPoseState() {
  return Object.assign(moveState(), { id: 0, tick: -1, exact: false, t: 0, x: 0, z: 0, yaw: 0, speed: 0, turn: 0, vx: 0, vz: 0, run: false, dipV: 0, air: false,
    sig: 0, since: -1, calm: false, from: 0, to: 0, q0: 0, open: false, holdT: -1, freeT: LONG_AGO, holdPitch: 0,
    // the values the view interpolates (p... = one tick ago)
    walk: 0, pWalk: 0, gear: 0, pace: 0, pPace: 0, go: 0, phase: 0, pPhase: 0, c: 0, pC: 0, dip: 0, pDip: 0, grow: 1, pGrow: 1, q: 0, pQ: 0, phi: 0, pPhi: 0, y: 0, pY: 0,
    look: new Float64Array(4), pLook: new Float64Array(4) });   // yaw / pitch of head 1 and head 2
}

/** The state of a monster that just appeared */
export function resetPose(ps, id, slot, x, z, yaw, y) {
  ps.id = id; ps.tick = -1; ps.exact = false; ps.t = 0; ps.x = x; ps.z = z; ps.yaw = yaw;
  ps.speed = 0; ps.turn = 0; ps.vx = 0; ps.vz = 0; ps.run = false; ps.dipV = 0; ps.air = false;
  ps.sig = 0; ps.since = -1; ps.calm = false; ps.from = 0; ps.to = 0; ps.q0 = 0; ps.open = false; ps.holdT = -1; ps.freeT = LONG_AGO; ps.holdPitch = 0;
  ps.walk = 0; ps.gear = 0; ps.pace = 0; ps.go = 0; ps.phase = slot * SLOT_PHASE * TAU; ps.c = slot * SLOT_PHASE; ps.dip = 0; ps.grow = 1; ps.q = 0; ps.phi = 0; ps.y = y;
  ps.look.fill(0);
  resetMove(ps);
  settlePose(ps);
}

/** The last tick's values = the current ones: nothing to interpolate (a network client steps the pose with its frames) */
export function settlePose(ps) {
  ps.pWalk = ps.walk; ps.pPace = ps.pace; ps.pPhase = ps.phase; ps.pC = ps.c; ps.pDip = ps.dip; ps.pGrow = ps.grow; ps.pQ = ps.q; ps.pPhi = ps.phi; ps.pY = ps.y;
  for (let i = 0; i < 4; i++) ps.pLook[i] = ps.look[i];
}

// ------------------------------------------------------------------------------------------------ formulas shared with the view

const GEAR_UP = 0.04, GEAR_DOWN = 0.14;   // [C162] a quad (a biped with anim.animal.gears) goes over to the faster gait at gaitAt + UP, back only at gaitAt - DOWN (walk share)
const GEAR_SECONDS = 0.6;                 // ... and takes this long from one gait to the next (shorter: the legs jerk, their beats shift too fast)
/**
 * [C162] The gait a four-legged one with a bending back is in: o.gear = the one it goes for (0 walk, 1 trot, 2 gallop), o.pace = where
 * it is between them (0..2). The two thresholds lie apart: a speed that wavers (a queue, a shove) does not make it change to and fro,
 * and it never stays in a mixture of two gaits. Simulation and view (a monster without a pose state)
 */
export function stepPace(o, L, walk, dt) {
  if (!(L.quad || (L.biped && L.biped.gears)) || !L.gaitAt) return;
  for (let g = 0; g < 2; g++) {
    if (o.gear === g && walk > L.gaitAt[g] + GEAR_UP) o.gear = g + 1;
  }
  for (let g = 1; g >= 0; g--) {
    if (o.gear === g + 1 && walk < L.gaitAt[g] - GEAR_DOWN) o.gear = g;
  }
  const most = dt / GEAR_SECONDS;
  o.pace += clamp(o.gear - o.pace, -most, most);
}

/** Trot / gallop share (0..1 each) at walk share `walk` -> L.g1 / L.g2 (L.gaitAt null = always walk); returns L. [C162] quad: by pace */
export function mixGait(L, walk, pace = 0) {
  if (!L.gaitAt) { L.g1 = 0; L.g2 = 0; return L; }
  if (L.quad || (L.biped && L.biped.gears)) { L.g1 = smooth(clamp(pace, 0, 1)); L.g2 = smooth(clamp(pace - 1, 0, 1)); return L; }
  const b = Math.max(1e-3, G.gaitBlend);
  L.g1 = smooth(clamp((walk - L.gaitAt[0] + b) / (2 * b), 0, 1));
  L.g2 = smooth(clamp((walk - L.gaitAt[1] + b) / (2 * b), 0, 1));
  return L;
}

/**
 * Where in its step cycle a monster is (0 .. 1; F = type.pose.family): the only part of the pose that travels on the network
 * (protocol v43). Both sides measure the way on their own, and the small differences would add up to another step.
 */
export function cycleOf(ps, F) {
  const c = F.limbs ? ps.c : ps.phase / TAU;
  return c - Math.floor(c);
}

/** A network client's pose state takes the host's step cycle (the nearest one: the count of steps stays its own) */
export function followCycle(ps, F, cycle) {
  const own = F.limbs ? ps.c : ps.phase / TAU;
  const d = cycle - own, c = own + d - Math.round(d);
  if (F.limbs) { ps.c = c; ps.pC = c; } else { ps.phase = c * TAU; ps.pPhase = ps.phase; }
}

/** Rad of the gait phase per metre walked (gaits without jointed legs); zs = metres per unit along the body */
export function phasePerMeter(F, walk, zs, height) {
  if (F.animal) {   // [C119] one cycle (2 pi) = the stride of the gait: the paws keep their ground point
    const an = mixGait(F.animal, walk);
    return TAU / Math.max(1e-3, mix3(an.stride, an.g1, an.g2) * lerp(G.strideMin, 1, walk) * zs);
  }
  if (F.human && F.human.matchStride && F.human.hipY > 0) {
    // [C119] half a cycle (pi) = one step = the ground the swinging leg covers: 2 hipY sin(swing)
    const sw = F.legSwing * Math.max(walk, DEFENSE_VIEW.humanStepMin);
    return Math.PI / Math.max(1e-3, 2 * F.human.hipY * Math.sin(sw) * zs);
  }
  return Math.PI / Math.max(1e-3, F.anim.stepShare * height);
}

/** Share of the full size of a monster `age` s after it came out of the portal */
export function growthOf(age) {
  const n = DEFENSE_VIEW.spawnSeconds;
  return age < n ? lerp(DEFENSE_VIEW.spawnScaleFrom, 1, smooth(clamp(age / n, 0, 1))) : 1;
}

/**
 * [C119] Walking body of the gait 'animal' (C119 leg chains): bob, spine roll / side flex, gallop rock, head nod against
 * the bob and turned back against the spine, tail, arms, sac - added to the pose arrays. ix = bone index by name.
 */
function animalBody(an, lean, phase, walk, ix, px, py, pz, pr) {
  mixGait(an, walk);
  const g1 = an.g1, g2 = an.g2;
  const fade = smooth(clamp(walk / G.fadeWalk, 0, 1));
  const w1 = phase, w2 = 2 * phase;
  // twice per cycle (walk / trot: every footfall pair), gallop: once
  const beat = (1 - g2) * Math.cos(w2) + g2 * Math.cos(w1);
  py[ix.body] += -an.bob * fade * (1 + 2 * g2) * (0.5 + 0.5 * beat);
  pz[ix.body] += an.roll * fade * Math.sin(w1) * (1 - g2);
  const yaw = an.yaw * fade * Math.sin(w1) * (1 - g2);
  pr[ix.body] += yaw;
  px[ix.body] += -lean * walk + an.pitch * g2 * fade * Math.sin(w1);
  px[ix.head] += an.headNod * fade * beat;   // + = head up while the body dips: the head stays steady
  pr[ix.head] += -yaw * an.headYaw;
  pr[ix.tail] += an.tailYaw * fade * Math.sin(w1 - 1);
  px[ix.tail] += an.tailLift * g2 * fade;
  if (an.armSwing) {   // an upright torso on four legs (Colossus): the arms swing once per cycle, opposite each other
    const arm = an.armSwing * fade * Math.sin(w1);
    px[ix.armL] += -arm; px[ix.armR] += arm;
  }
  if (an.sac) {
    py[ix.sac] += an.sac.bob * fade * Math.cos(w2 - an.sac.lag);
    pz[ix.sac] += an.sac.roll * fade * Math.sin(w1 - an.sac.lag);
  }
}

/**
 * Body, head, arms, tail of a walking monster without jointed legs (MonstersView.pose adds the legs): adds to px / py / pz /
 * pr (rotation about X, lift in heights, about Z, about Y) at the index ix[bone name].
 * @param {object} F  a family (MonstersView.compileFamily) or its record here (compileRecord): the same fields
 */
export function gaitBody(F, phase, walk, ix, px, py, pz, pr) {
  if (!(walk > 0)) return;
  if (F.animal) { animalBody(F.animal, F.lean, phase, walk, ix, px, py, pz, pr); return; }
  const sw = Math.sin(phase);
  const arm = sw * F.armSwing * walk;
  px[ix.armL] += -arm; px[ix.armR] += arm;
  py[ix.body] += Math.abs(Math.cos(phase)) * F.anim.bob * walk;
  pz[ix.body] += sw * F.sway * walk;
  px[ix.body] += -F.lean * walk;
  px[ix.head] += Math.sin(phase * 2) * F.lean * 0.3 * walk;
  pz[ix.tail] += sw * F.tailSway * walk;
  if (F.human) {   // [C119] the torso turns with the arm swing (right arm forward = right shoulder forward), the head
    const tw = sw * F.human.twist * walk;   // holds the course; the legs hang from the root, so the hips stay square
    pr[ix.body] += tw;
    pr[ix.head] += -tw * F.human.headYaw;
  }
}

const BIPED_FADE = 0.7;       // [C162] setting off restarts the clock: large motions may come in only after that
/** [C162] Share of the walk's body motion at the smoothed walk share go (ps.go): simulation and view */
export const fadeOf = (L, go) => smooth(clamp(go / (L.biped || L.quad || L.torso ? BIPED_FADE : G.fadeWalk), 0, 1));

const _sway = new Float64Array(3);
/**
 * [C153] wave5 (one leg at a time): where the body is at the clock c -> x, z (unit), lean (-1 .. 1). It starts to move away
 * from a foot before that one lifts (the shares of two neighbouring steps always add up to 1): the weight stays between the others.
 */
export function swayOf(L, c) {
  const n = L.legs.length;
  _sway[0] = 0; _sway[1] = 0; _sway[2] = 0;
  for (let i = 0; i < n; i++) {
    const l = L.legs[i];
    const t = c - l.off[0] + 0.5 * (1 - L.duty[0]);   // cycles from the middle of its swing
    const d = Math.abs(t - Math.round(t)) * n;
    if (d >= 1) continue;
    const g = 0.5 + 0.5 * Math.cos(Math.PI * d);
    _sway[0] += g * l.sx; _sway[1] += g * l.sz; _sway[2] += g * l.sr;
  }
  return _sway;
}

/**
 * [C153] Body, necks, heads, arms and sac of a monster on jointed legs by its gait clock c (cycles): as gaitBody. L = the
 * compiled legs (compileLimbs, or the record here), g2 = gallop share, has = which bones there are (index as ix)
 */
export function limbBody(L, c, fade, walk, lean, g2, has, ix, px, py, pz, pr) {
  if (L.biped) { bipedBody(L, c, fade, walk, L.g1, has, ix, px, py, pz, pr); return; }   // [C162] (L.g1: mixGait before)
  if (L.quad) { quadBody(L, c, fade, walk, L.g1, g2, has, ix, px, py, pz, pr); return; }
  const w1 = TAU * c;
  const beat = (1 - g2) * Math.cos(L.beats * w1) + g2 * Math.cos(w1);
  py[ix.body] += -L.bob * fade * (1 + 2 * g2) * (0.5 + 0.5 * beat);
  const sway = L.solo ? swayOf(L, c)[2] : Math.sin(w1);   // solo: leans over the standing feet, the lifted one's side goes ahead
  pz[ix.body] += L.roll * fade * sway * (1 - g2);
  const yaw = L.yaw * fade * sway * (1 - g2);
  pr[ix.body] += yaw;
  px[ix.body] += -lean * walk + L.pitch * g2 * fade * Math.sin(w1);
  for (let h = 0; h < 2; h++) {
    const head = h === 0 ? ix.head : ix.head2, neck = h === 0 ? ix.neck : ix.neck2;
    if (!has[head]) continue;
    px[head] += L.headNod * fade * beat;
    pr[head] += -yaw * L.headYaw;
    if (!has[neck]) continue;
    const w = TAU * (c - 0.12 - 0.2 * h);   // the neck swings behind the steps, the second one later than the first
    pr[neck] += 0.5 * L.yaw * fade * Math.sin(w);
    px[neck] += 0.5 * L.headNod * fade * Math.cos(L.beats * w);
  }
  if (L.armSwing) {
    const arm = L.armSwing * fade * Math.sin(w1);
    px[ix.armL] -= arm; px[ix.armR] += arm;
  }
  if (L.armLift) { px[ix.armL] += L.armLift * fade; px[ix.armR] += L.armLift * fade; }
  if (L.sac) {
    py[ix.sac] += L.sac.bob * fade * Math.cos(2 * w1 - L.sac.lag);
    pz[ix.sac] += L.sac.roll * fade * Math.sin(w1 - L.sac.lag);
  }
  if (L.torso) torsoBody(L, c, fade, has, ix, px, pz, pr);   // [C162]
}

/**
 * [C153] One step of the gait clock ps.c (cycles) of jointed legs L (the numbers of MonsterGait.step: change both). ps.vx / vz /
 * turn = smoothed speed, share = ps.go's goal, w = metres per unit. Setting off, one group of legs steps at once.
 */
function stepClock(ps, L, yaw, w, walk, share, slot, dt) {
  stepPace(ps, L, walk, dt);
  mixGait(L, walk, ps.pace);
  const speed = Math.sqrt(ps.vx * ps.vx + ps.vz * ps.vz), all = speed + ps.turn * L.ring * w;
  const duty = mix3(L.duty, L.g1, L.g2);
  let stride = mix3(L.stride, L.g1, L.g2) * L.strideScale * lerp(G.strideMin, 1, share) * w;
  const ahead = Math.abs(ps.vx * Math.sin(yaw) + ps.vz * Math.cos(yaw)) / Math.max(1e-3, all);
  const side = Math.max(G.strideShort * stride, (2 * L.room * G.roomShare * w) / duty);
  if (side < stride) stride = lerp(side, stride, ahead * ahead);
  const rate = Math.min(G.stepHzMax, Math.max(all / Math.max(1e-3, stride), turnRate(L.biped, ps.turn)));   // as MonsterFeet
  const moving = rate > G.stepHzMin;
  if (moving && ps.go < G.startStill && !ps.run) {
    ps.c = Math.floor(ps.c) + mix3(L.legs[slot & 1].off, L.g1, L.g2) + duty;
    ps.pC = ps.c;   // the clock starts anew: nothing to interpolate
  }
  ps.run = moving;
  if (moving) ps.c += rate * dt;
}

/** Progress 0..1 of the timed state st: left = s of m.timer, at = the attack running (its windup / recover / flight) */
export function stateShare(st, left, at, attack, strikeSeconds, emergeSeconds, dyingSeconds) {
  let total = 0;
  if (st === S.WINDUP) total = at ? at.windup : attack.windup;
  else if (st === S.ATTACK) total = strikeSeconds;
  else if (st === S.RECOVER) total = at ? at.recover : attack.recover;
  else if (st === S.DYING) total = dyingSeconds;
  else if (st === S.LEAP && at) total = at.flight;
  else if (st === S.EMERGE) total = emergeSeconds;
  else return 0;
  return clamp(1 - Math.max(0, left) / Math.max(1e-3, total), 0, 1);
}

/** The attack of the state (its own times; a ranged signature in use has others), null = the type's one Defense attack */
export function attackOf(m, type, def) {
  if (!type.hunt || m.atk < 0) return null;
  return def ? huntAtk(def, type.attacks[m.atk]) : type.attacks[m.atk];
}

/**
 * [C107] Monster Hunter: how the whole body moves in a state: out.lift (m; a leap's arc, the crouch before it - the height m.y
 * of the other states is added by the caller), out.tilt (rad, pitch), out.fwd (m, thrust). hv = rules.defense.hunter.view.
 * [C158] holdT = s it has held a mech (< 0 = not known: all the way down), freeT = s since it let go: it bends down / rises.
 */
export function bodyMove(m, type, st, k, hv, out, holdT = -1, freeT = LONG_AGO) {
  out.lift = 0; out.tilt = 0; out.fwd = 0;
  if (!hv || !type.hunt) return out;
  const at = m.atk >= 0 ? type.attacks[m.atk] : null;
  const scale = m.scale ?? 1;
  if (st === S.LEAP && at) {
    out.lift = 4 * at.arcHeight * scale * k * (1 - k);   // [C115] x its size by the wave (as stepLeap)
    out.tilt = (at.arcHeight > 0 ? (1 - 2 * k) * hv.leapTiltDeg : -hv.lungeTiltDeg) * DEG;
  } else if (st === S.BITE_HOLD) {   // [C109] bent over the knocked-down mech, jaws on its cockpit
    const e = holdT < 0 ? 1 : smooth(clamp(holdT / BEND_SECONDS, 0, 1));   // [C158] out of the bite's lunge, not at once
    out.fwd = lerp(hv.biteLungeShare, hv.pin ? hv.pin.holdThrustShare : 0, e) * m.radius;
    out.tilt = -(hv.pin ? hv.pin.holdTiltDeg : 0) * DEG * e;
  } else if (at && at.hunt === POSE_HUNT.LEAP && st === S.WINDUP) {
    out.lift = -hv.crouchShare * m.height * smooth(k);   // crouches for the leap
  } else if (at && at.hunt === POSE_HUNT.BITE) {   // the whole body thrusts (models with a jaw: C110)
    const reach = hv.biteLungeShare * m.radius;
    if (st === S.WINDUP) out.fwd = -hv.biteWindupBackShare * reach * smooth(k);
    else if (st === S.ATTACK) out.fwd = lerp(-hv.biteWindupBackShare * reach, reach, easeOut(k));   // [C158] from where it drew back to: no jump
    else if (st === S.RECOVER) out.fwd = reach * (1 - smooth(k));
  }
  if (freeT < BEND_SECONDS && st !== S.BITE_HOLD && hv.pin) {   // [C158] let go: it rises
    const e = 1 - smooth(clamp(freeT / BEND_SECONDS, 0, 1));
    out.fwd = lerp(out.fwd, hv.pin.holdThrustShare * m.radius, e);
    out.tilt -= hv.pin.holdTiltDeg * DEG * e;
  }
  // [C112] nose down while it sinks into the sea
  if (m.y < 0 && m.sig === SIG.DIVE_SINK) out.tilt -= (hv.sig ? hv.sig.sinkTiltDeg : 0) * DEG;
  // [C166] the burrow: head first in, mouth first out (burrowTilt)
  else if (m.y < 0 && (m.sig === SIG.BURROW_DIG || m.sig === SIG.BURROW_SURFACE) && hv.sig) out.tilt += burrowTilt(m, hv.sig);
  return out;
}

/**
 * [C166] Pitch (rad, + = nose up) of a burrowing body by its depth share d = -m.y / (its height + hideMargin; the depth the
 * simulation hides it at, monsters.js hiddenY): digging in it tips nose down by d = digTiltIn and levels out again from
 * digTiltLevel (its back end follows it into the hole); coming up it tips nose up over riseTiltIn from the bottom and
 * levels out above riseTiltLevel.
 * The body turns about its front feet (the model's origin), so the head goes first and the hind legs last both ways.
 */
function burrowTilt(m, c) {
  const deep = m.height + HIDE_MARGIN;
  const d = deep > 0 ? clamp(-m.y / deep, 0, 1) : 0;
  if (m.sig === SIG.BURROW_DIG) {
    const inn = smooth(clamp(d / Math.max(1e-3, c.digTiltIn), 0, 1));
    const out = smooth(clamp((d - c.digTiltLevel) / Math.max(1e-3, 1 - c.digTiltLevel), 0, 1));
    return -c.digTiltDeg * DEG * inn * (1 - out);
  }
  // [C166 QA] from the bottom (the dig's end: level) the nose comes up over riseTiltIn: no snap at its first tick
  const up = smooth(clamp((1 - d) / Math.max(1e-3, c.riseTiltIn), 0, 1));
  return c.riseTiltDeg * DEG * up * smooth(clamp(d / Math.max(1e-3, c.riseTiltLevel), 0, 1));
}

/** [C109] How far the attack pose of a holding monster is in (chewing), t = s since it took hold; t < 0 = the middle of it */
export function chewShare(pv, slot, t) {
  if (!pv) return 1;
  return pv.chewMin + (1 - pv.chewMin) * (0.5 + (t < 0 ? 0 : 0.5 * Math.sin(t * TAU * pv.chewHz + slot)));
}

/** Weights of the wind-up and the attack pose -> out.w, out.a. leaps = jointed legs in a leap attack (C153) */
export function attackWeights(st, k, leaps, out) {
  out.w = 0; out.a = 0;
  if (st === S.WINDUP) out.w = smooth(k);
  else if (st === S.ATTACK) { const e = easeOut(k); out.w = 1 - e; out.a = e; }
  else if (st === S.RECOVER) out.a = 1 - smooth(k);
  if (leaps) {   // [C153] the wind-up pose eases out in the push-off, the attack pose in after the landing (no snap)
    if (st === S.LEAP) out.w = 1 - smooth(clamp(k / G.leapPush, 0, 1));
    else if (st === S.RECOVER) out.a *= smooth(clamp(k / G.landPose, 0, 1));
  }
  return out;
}

/** [C111] Weight of the leap pose: k = share of the flight; eases in over leapInShare, out over the last leapOutShare */
export function leapWeight(k) {
  return smooth(clamp(k / DEFENSE_VIEW.leapInShare, 0, 1)) * smooth(clamp((1 - k) / DEFENSE_VIEW.leapOutShare, 0, 1));
}

/**
 * [C153] How the jointed legs carry a living body: hp (bodyMove) is changed (on the ground the crouch becomes bent knees, the
 * lean a pitch of the body), out.mode = FEET.*, low = the body lowered (unit), free = the feet off their ground points,
 * tuck = drawn up, tilt = pitch of the body (rad).
 * @param {boolean} rises  it grows / rises / sinks: the legs go with the body
 * @param {number} a       curled up 0..1 (stepCurl), legs = anim.curl.legs; ball = -1, or the tuck of the stand-in ball (C112)
 */
export function limbCarry(L, st, k, rises, curling, a, legs, ball, hp, out) {
  let mode = FEET.GROUND, low = 0, free = 0, tuck = 0;
  if (a > 0) {                                         // [C156] the feet stay while it draws them in
    mode = curling && a < 1 ? FEET.DEATH : FEET.BODY;
  } else if (st === S.LEAP) {
    mode = FEET.LEAP;
    const push = smooth(clamp(k / G.leapPush, 0, 1));
    const reach = smooth(clamp((1 - k) / G.leapReach, 0, 1));
    free = push;                                       // first the legs straighten on their ground points, then let go
    tuck = push * reach;
    low = G.leapCrouch * L.hipY * (1 - push);
    hp.tilt *= push * reach;                           // no snap into / out of the leap's pitch
  } else if (ball >= 0) {
    mode = FEET.BODY; free = 1; tuck = ball;
  } else if (rises) {
    mode = FEET.BODY; free = 1;
  } else if (hp.lift < 0) {                            // the leap's wind-up: the knees bend, the feet stay
    low = G.leapCrouch * L.hipY * smooth(k);
    hp.lift = 0;
  }
  low = Math.min(low, L.lowMost);                      // as far as its legs fold
  if (a > 0) { low *= 1 - a; free = Math.max(free, a); tuck = lerp(tuck, legs, a); }
  out.tilt = mode === FEET.GROUND ? hp.tilt : 0;       // on the ground the body leans, not the ground under it
  if (mode === FEET.GROUND) hp.tilt = 0;
  out.mode = mode; out.low = low; out.free = free; out.tuck = tuck;
  return out;
}

/** [C158] A move lowers the body on its standing feet (ca = limbCarry's out; ex = addMoves' extras; ex.fwd: 0 off the ground) */
export function moveBody(L, ex, ca) {
  const hop = ex[EX.HOP];
  if (ca.mode !== FEET.GROUND && !(hop > 0)) { ex[EX.FWD] = 0; return; }
  ca.low = Math.min(ca.low + Math.max(0, ex[EX.LOW]) * L.hipY, L.lowMost);
  if (hop > 0) { ca.free = Math.max(ca.free, hopFree(hop)); ca.tuck = Math.max(ca.tuck, hopTuck(hop)); }   // [C162]
}

/** [C153] Body on its legs: a damped spring (sp.dip unit, sp.dipV) kicked down by footfalls / landings, one step of dt */
export function springStep(sp, hipY, dt) {
  const om = TAU * G.springHz;
  let left = Math.min(dt, 0.25);
  while (left > 1e-6) {
    const h = Math.min(left, 1 / 60);
    sp.dipV += (-om * om * sp.dip - 2 * G.springDamp * om * sp.dipV) * h;
    sp.dip += sp.dipV * h;
    left -= h;
  }
  const most = G.dipMax * hipY;
  if (sp.dip < -most) { sp.dip = -most; if (sp.dipV < 0) sp.dipV = 0; }
}
/** The landing of a leap kicks the spring by this (unit/s) */
export const landKick = (hipY) => G.landDip * hipY * TAU * G.springHz * 2;

const lookPitch = (ty, dist, h) => clamp(Math.atan2(ty - G.lookHeadShare * h, Math.max(1, dist)), -G.lookPitchDeg * DEG, G.lookPitchDeg * DEG);
/**
 * [C153] The heads follow the target (or glance about): smoothed yaw / pitch per head (rad, against the body) in
 * look[o .. o + 3]. has = there is a target at (tx, ty, tz) m; (x, z, yaw) = the body, h its height (m)
 */
export function lookStep(look, o, gain, slot, dt, time, has, tx, ty, tz, x, z, yaw, h) {
  if (!(dt > 0) || gain <= 0) return;
  let wy = 0, wp = 0, see = false;
  if (has) {
    const dx = tx - x, dz = tz - z;
    const a = wrapAngle(Math.atan2(-dx, -dz) - yaw);
    if (Math.abs(a) < G.lookBehindDeg * DEG) {
      see = true;
      wy = clamp(a, -G.lookYawDeg * DEG, G.lookYawDeg * DEG);
      wp = lookPitch(ty, Math.sqrt(dx * dx + dz * dz), h);
    }
  }
  for (let i = 0; i < 2; i++) {
    const p = time * TAU * G.glanceHz * (i === 0 ? 1 : 1.31) + slot * 3.1 + i * 2.4;
    const g = (see ? 0.25 : 1) * G.glanceDeg * DEG;
    const ay = wy + g * (Math.sin(p) + 0.5 * Math.sin(p * 2.3 + 1));
    const ap = wp + 0.4 * g * Math.sin(p * 1.7 + 2);
    const k = 1 - Math.exp(-dt * G.lookPerSec * (i === 0 ? 1 : 0.7));
    const j = o + i * 2;
    look[j] += (ay * gain - look[j]) * k;
    look[j + 1] += (ap * gain - look[j + 1]) * k;
  }
}

// ---- [C156] curling up

export const isRoll = (sig) => sig >= SIG.ROLL_CURL && sig <= SIG.ROLL_UNCURL;
/** Legs and head drawn in 0..1 / the shell closed 0..1 of a monster curled by q */
export const curlIn = (q) => smooth(clamp(q / G.curl.tuckUntil, 0, 1));
export const curlShut = (q) => smooth(clamp((q - G.curl.bendFrom) / (1 - G.curl.bendFrom), 0, 1));
/** After a crash it rocks: thrown back first, dying away (rad; it rolls the few metres there and back) */
export const curlRock = (sig, since, k) => (sig === SIG.ROLL_CRASH && since > 0
  ? -G.curl.rockDeg * DEG * Math.exp(-G.curl.rockFade * since) * Math.sin(TAU * G.curl.rockHz * since) * k : 0);

/** Where a phase of the roll wants q: 1 = a ball, 0 = open. since = s since the phase began (< 0 = unknown: its end) */
function curlWanted(sig, since, g) {
  const un = Math.max(1e-3, (g && g.uncurlSeconds) || 0);
  switch (sig) {
    case SIG.ROLL_CURL: return since < 0 || !g || !(g.curlSeconds > 0) ? 1 : clamp(since / g.curlSeconds, 0, 1);
    case SIG.ROLL: return 1;
    case SIG.ROLL_CRASH: return since < 0 ? 1 : clamp(1 - (since - Math.max(0, ((g && g.crashSeconds) || 0) - un)) / un, 0, 1);
    case SIG.ROLL_UNCURL: return since < 0 ? 1 : clamp(1 - since / un, 0, 1);
    default: return 0;
  }
}

/**
 * One step of the curl c { q, phi, from, to, q0, open } (the pose state): how far it is curled, the rolling angle from the
 * covered metres (no slip: d angle = d metres / height of the middle), opening turns it onto its feet. Returns false when it
 * just stands there. C.reach(k, angle, size, w) = m from the middle of the ball down to the ground; moved = m since the last step.
 */
export function stepCurl(c, C, sig, since, g, dt, moved, size, w, dying) {
  const cc = G.curl;
  const on = !dying && isRoll(sig);
  const was = c.q;
  if (!on && was <= 0) return false;
  // never faster than this, whatever cut the phase short (killed, pinned a mech)
  const most = dt / (dying ? cc.dyingSeconds : cc.releaseSeconds);
  const want = on ? curlWanted(sig, since, g) : 0;
  const q = was + clamp(want - was, -most, most);
  if (q <= 0) { c.q = 0; c.phi = 0; c.open = false; return false; }
  c.q = q;
  if (on && moved > 0 && (sig !== SIG.ROLL_CURL || q >= 1)) {
    const k = curlShut(q);
    const half = c.phi + (0.5 * moved) / Math.max(1e-3, C.reach(k, c.phi, size, w));
    const d = moved / Math.max(1e-3, C.reach(k, half, size, w));
    c.phi += d; c.from += d;
  }
  // opening: it turns onto its feet, mostly forwards, done before the legs come out
  if (q < was || (want < q && q < 1)) {
    if (!c.open) { c.open = true; c.from = c.phi; c.q0 = was; c.to = Math.ceil(c.phi / TAU - (1 - cc.forwardShare)) * TAU; }
    const u = (c.q0 - q) / Math.max(1e-6, c.q0 - cc.bendFrom);
    c.phi = c.q0 > cc.bendFrom ? lerp(c.from, c.to, smooth(clamp(u, 0, 1))) : c.to;
  } else c.open = false;
  return true;
}

// ---- [C158] its own moves (monsterMoves.js)

/** Bites per s of a monster holding a mech (hv = rules.defense.hunter.view) */
export const chewOf = (hv) => (hv && hv.pin ? hv.pin.chewHz : 0);

let forcedSig = -1;   // poseBound: the time in the signature's track, whatever the state says
/** What monster m plays in state st at its share k -> monsterMoves.js `playing`; calm, holdT, since = its pose state's */
export function playMove(F, m, type, at, st, k, calm, holdT, chewHz, since, strikeSeconds) {
  // [C162] a Defense type has one attack: from near = its `bite` track (kind of HUNT_ATTACK: 1), else `ranged` (3)
  const kind = at ? at.hunt : type.hunt ? 0 : type.attack.kind === 'melee' ? 1 : 3;
  moveOf(F, st === S.WINDUP ? 0 : st === S.ATTACK ? 1 : st === S.RECOVER ? 2 : -1, k, kind, calm, st === S.BITE_HOLD, holdT,
    chewHz, m.slot, m.sig | 0, since, type.sig, strikeSeconds);
  if (forcedSig >= 0) { playing.mv = MOVE.SIG; playing.u = forcedSig; playing.own = true; }
  return playing;
}

// ------------------------------------------------------------------------------------------------ one tick of the state

/**
 * One step of dt s of the pose state ps of monster m standing at (x, z, yaw); F = its family (compileRecord, or the view's),
 * size = its tier's size. sim: tick, dt, mechs (what it looks at).
 */
export function stepPose(ps, F, sim, m, type, size, x, z, yaw, dt) {
  if (ps.id !== m.id) resetPose(ps, m.id, m.slot, x, z, yaw, m.y ?? 0);
  else settlePose(ps);
  const first = ps.tick < 0;
  ps.tick = sim.tick;
  ps.t += dt;
  ps.y = m.y ?? 0;
  const mx = x - ps.x, mz = z - ps.z;
  const turned = wrapAngle(yaw - ps.yaw);
  ps.x = x; ps.z = z; ps.yaw = yaw;
  const dist = Math.sqrt(mx * mx + mz * mz);
  const jump = dist > DEFENSE_VIEW.jumpMeters;
  const moved = jump ? 0 : dist;
  const st = m.state;
  const dying = st === S.DYING;
  const rate = 1 - Math.exp(-dt * SPEED_SMOOTH_PER_SEC);
  if (dt > 0 && !jump && st !== S.LEAP) ps.speed += (moved / dt - ps.speed) * rate;
  const ref = Math.max(1e-3, (m.speed || type.speed) * DEFENSE_VIEW.speedRefShare);
  ps.walk = clamp(ps.speed / ref, 0, F.limbs && F.limbs.biped ? BIPED_WALK_MOST : 1);
  ps.grow = m.spawnTick >= 0 ? growthOf((sim.tick - m.spawnTick) * sim.dt) : 1;
  const H = m.height * size * ps.grow;
  const sig = m.sig | 0;
  if (sig !== ps.sig) { ps.sig = sig; ps.since = 0; } else if (ps.since >= 0) ps.since += dt;
  ps.freeT = st === S.BITE_HOLD ? 0 : ps.freeT + dt;
  ps.holdT = st === S.BITE_HOLD ? Math.max(0, ps.holdT) + dt : -1;
  if (st !== S.BITE_HOLD) ps.holdPitch = 0;
  const L = F.limbs;
  if (L) {
    if (dt > 0 && !jump) {
      ps.turn += (Math.abs(turned) / dt - ps.turn) * rate;
      ps.vx += (mx / dt - ps.vx) * rate; ps.vz += (mz / dt - ps.vz) * rate;
    }
    const walks = st !== S.LEAP && st !== S.EMERGE && !dying && !(ps.y < 0) && !(ps.q > 0) && !(ps.grow < 1);
    // [C158] holding a mech it only jerks its head (the yaw twitch): no steps on the spot, the body stays down on its feet
    const turn = st === S.BITE_HOLD ? 0 : ps.turn;
    const share = walks ? clamp((ps.speed + turn * L.ring * H * F.width) / ref, 0, 1) : 0;
    if (walks) stepClock(ps, L, yaw, H * F.width, ps.walk, share, m.slot, dt);
    ps.go += (share - ps.go) * rate;
    springStep(ps, L.hipY, dt);
    if (st === S.LEAP) ps.air = true;
    else if (ps.air) { ps.air = false; if (!dying) ps.dipV -= landKick(L.hipY); }   // landed: the knees take the fall
    const ti = dying ? -1 : st === S.WALK ? m.target : m.strikeTarget;
    const o = ti >= 0 ? sim.mechs[ti] : null;
    lookStep(ps.look, 0, L.look, m.slot, dt, ps.t, !!o, o ? o.x : 0, o && o.def ? o.def.aimY ?? 0 : 0, o ? o.z : 0, x, z, yaw, H);
  } else {
    // steps of the GROWN body, also while it rises: the phase then depends on the way only, so a network client that saw it
    // appear a moment later walks in step with the host (a tiny body would take dozens of steps in that moment). In a leap
    // the legs keep the speed of the take-off
    ps.phase += (st === S.LEAP ? ps.speed * dt : moved) * phasePerMeter(F, ps.walk, m.height * size * F.width, m.height);
  }
  if (F.curl) {
    stepCurl(ps, F.curl, sig, ps.since, type.sig, dt, moved, H, H * F.width, dying);
    // the roll and the rest after it are ATTACK / RECOVER without an attack: no bite pose for them (until it walks / bites)
    if (isRoll(sig)) ps.calm = true;
    else if (!(m.atk < 0 && (st === S.ATTACK || st === S.RECOVER))) ps.calm = false;
  }
  if (F.moves) {   // [C158]
    const strike = sim.rules.defense.strikeSeconds;
    const at = attackOf(m, type, sim.world.defense);
    playMove(F, m, type, at, st, stateShare(st, m.timer, at, type.attack, strike, 1, 1), ps.calm, ps.holdT,
      chewOf(sim.rules.defense.hunter && sim.rules.defense.hunter.view), ps.since, strike);
    stepMove(ps, F, sig, ps.since, type.sig, strike, dt);
  }
  if (first) settlePose(ps);   // just appeared: nothing to come from
}

/** stepPose of a monster of the simulation (monsters.js, NetMirror); exact = its values need no interpolation (a client) */
export function stepMonsterPose(sim, m, dt, exact = false) {
  const def = sim.world.defense;
  const type = def.types[m.type];
  if (!type || !type.pose || !m.ps) return;
  const tier = def.tiers[m.tier];
  stepPose(m.ps, type.pose.family, sim, m, type, tier ? tier.size : 1, m.x, m.z, m.yaw, dt);
  if (exact) { settlePose(m.ps); m.ps.exact = true; }
}

// ------------------------------------------------------------------------------------------------ prepare

const POSES = ['windup', 'attack', 'leap', 'curl'];

/** A record of monsterPoseData.js -> the fields of a family stepPose / gaitBody / spotAt read. width = sideways stretch */
export function compileRecord(rec, width = 1) {
  const at = new Float64Array(NB * 3), up = new Int8Array(NB).fill(-1), has = new Uint8Array(NB);
  const poses = {};
  for (const name of POSES) poses[name] = { x: new Float64Array(NB), z: new Float64Array(NB) };
  for (const name of Object.keys(rec.bones)) {
    const i = B[name], b = rec.bones[name];
    if (i === undefined) throw new Error(`monster pose: unknown bone "${name}"`);
    has[i] = 1;
    at[i * 3] = b.at[0]; at[i * 3 + 1] = b.at[1]; at[i * 3 + 2] = b.at[2];
    up[i] = b.parent === 'root' ? -1 : B[b.parent];
    for (const p of POSES) if (b[p]) { poses[p].x[i] = b[p][0] * DEG; poses[p].z[i] = b[p][1] * DEG; }
  }
  const L = rec.limbs ? Object.assign({ gaitAt: null, g1: 0, g2: 0, armSwing: 0, armLift: 0, sac: null }, rec.limbs) : null;
  if (L) L.biped = L.biped ? compileBiped(L.biped, (name) => (has[B[name]] ? B[name] : -1)) : null;   // [C162]
  if (L && L.torso) L.torso = compileTorso(L.torso, (name) => (has[B[name]] ? B[name] : -1));   // [C162]
  if (L && L.quad) {
    L.quad = compileQuad(L.quad, (name) => (has[B[name]] ? B[name] : -1), rec.bones);
    L.legs = L.legs.map((l) => Object.assign({}, l, { H: new Float64Array(3) }));
  }
  const an = rec.animal ? Object.assign({ g1: 0, g2: 0 }, rec.animal) : null;
  let C = null;
  if (rec.curl) {
    C = Object.assign({}, rec.curl);
    const T = C.table, dirs = C.dirs, levels = T.length / dirs - 1;
    C.reach = (k, angle, size) => {   // the height table: rows = steps of closing, columns = rolling angle from 0
      const d = ((((angle / TAU) % 1) + 1) % 1) * dirs;
      const d0 = Math.floor(d) % dirs, d1 = (d0 + 1) % dirs, f = d - Math.floor(d);
      const l = Math.min(levels - 1, Math.floor(k * levels)), g = k * levels - l;
      const o = l * dirs;
      return lerp(lerp(T[o + d0], T[o + d1], f), lerp(T[o + dirs + d0], T[o + dirs + d1], f), g) * size;
    };
  }
  return { width, at, up, has, poses, lean: rec.lean, sway: rec.sway, legSwing: rec.legSwing, armSwing: rec.armSwing, tailSway: 0,
    anim: { bob: rec.bob, stepShare: rec.stepShare }, human: rec.human ?? null, animal: an, limbs: L, curl: C,
    moves: rec.moves ? compileMoves(rec.moves, (name) => (has[B[name]] ? B[name] : -1)) : null };   // [C158]
}

/**
 * The pose of a monster type (defenseWorld.js prepareMonster): the family's record + its weak spots as points on bones.
 * R = sim.rules.defense. null = no record / no weak spot: the spots stay in the rest pose (raycast.js).
 * [C162] rec = another record than the generated one (dev pages: a model that is not in the game yet)
 */
export function prepareTypePose(type, familyId, R, rec = MONSTER_POSES[familyId]) {
  if (!rec || type.weakSpots.length === 0) return null;
  const ratio = type.radius / type.height;
  const width = clamp(ratio / rec.footprint, DEFENSE_VIEW.widthMin, DEFENSE_VIEW.widthMax);
  const family = compileRecord(rec, width);
  const spots = type.weakSpots.map((s, k) => {
    const bone = B[s.bone ?? 'body'];
    if (bone === undefined || !family.has[bone]) {
      throw new Error(`defense: monsters.${type.id}.weakSpots[${k}].bone "${s.bone}" is not a bone of "${familyId}" in monsterPoseData.js`);
    }
    return { bone, x: (s.x * ratio) / width, y: s.y, z: (s.z * ratio) / width, r: s.r };   // the data's radius shares -> unit space
  });
  return { family, spots, strikeSeconds: R.strikeSeconds, hv: (R.hunter && R.hunter.view) || null, def: null };
}

// ------------------------------------------------------------------------------------------------ the weak spot now

const _sh = [0, 0];
/** [C153] How far the weight shift / the sway of wave5 moves the body at the clock c -> _sh x, z (unit) */
function walkShift(L, c, fade) {
  _sh[0] = 0; _sh[1] = 0;
  if (!(fade > 0)) return;
  if (L.solo) { const s = swayOf(L, c); _sh[0] = s[0] * fade; _sh[1] = s[1] * fade; return; }
  const n = L.legs.length, duty = mix3(L.duty, L.g1, L.g2);
  for (let i = 0; i < n; i++) {
    const l = L.legs[i], t = c - mix3(l.off, L.g1, L.g2), s = t - Math.floor(t);
    if (s < duty) continue;
    const up = Math.sin((Math.PI * (s - duty)) / (1 - duty)) * fade * (2 / n) * L.shift;   // towards the standing side
    _sh[0] -= l.side * up; _sh[1] -= 0.5 * l.aft * up;
  }
}

/**
 * [C153] How far the body (moved by bx, by, bz, pitch rx, yaw ry, roll rz) sinks until every foot at its rest place is in reach
 * (unit; MonsterGait.solve with the feet standing still). back = the feet stay this far behind a body that thrusts ahead
 */
export function restSag(L, body, bx, by, bz, rx, ry, rz, back) {
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
  let drop = 0;
  for (let i = 0; i < L.legs.length; i++) {
    const l = L.legs[i], P = l.H || l.P;   // [C162] H = the shoulder on a bent trunk (carryHips)
    let x = P[0] - body[0], y = P[1] - body[1], z = P[2] - body[2], t = x * cz - y * sz;
    y = x * sz + y * cz; x = t;
    t = x * cy + z * sy; z = z * cy - x * sy; x = t;
    t = y * cx - z * sx; z = y * sx + z * cx;
    const hx = body[0] + bx + x, hy = body[1] + by + t, hz = body[2] + bz + z;
    const fx = l.F[0], fy = l.F[1], fz = l.F[2] + back, r2 = l.reach * l.reach;
    let best = Infinity;
    for (let h = 0; h < 2; h++) {   // the foot flat; one behind its hip may lift the heel
      const a = h === 0 ? l.ankle0 : l.ankle1;
      if (!a || (h === 1 && !((fx - hx) * l.ohx + (fz - hz) * l.ohz < 0))) break;
      const ax = fx + a[0] - hx, az = fz + a[2] - hz, up = hy - fy - a[1], h2 = ax * ax + az * az;
      best = Math.min(best, h2 < r2 ? up - Math.sqrt(r2 - h2) : up + Math.sqrt(h2) - l.reach);
    }
    if (best > drop) drop = best;
  }
  return Math.min(drop, G.dropMax * L.hipY);
}

const _hp = { lift: 0, tilt: 0, fwd: 0 };
const _ca = { mode: 0, low: 0, free: 0, tuck: 0, tilt: 0 };
const _wt = { w: 0, a: 0 };
const _px = new Float64Array(NB), _py = new Float64Array(NB), _pz = new Float64Array(NB), _pr = new Float64Array(NB);
const _ex = new Float64Array(MOVE_EXTRA.length);   // [C158]
const _cp = [0, 0], _bp = [0, 0, 0];
/** spotAt: the ball of a curled up monster (m, in its own frame): height and place of the middle, radius; on = it is one;
 *  under = the spot lies under it */
export const ball = { on: false, y: 0, z: 0, r: 0, under: false };
const BALL_FROM = 0.75;       // shut this far it hides what is behind it
const UNDER_SHARE = 0.2;      // a spot whose centre is lower than this share of its radius over the ground lies under the ball

/**
 * Weak spot k of monster m in its own frame: out.x (right), y (over the ground), z (- = ahead) and radius r in m, at the tick
 * that just ended. `ahead` s later = where it will be if the state goes on (bots: the flight time of the shot; the rolling
 * ball turns on with m.sigV). ball.* is set too.
 */
export function spotAt(m, type, size, k, ahead, out) {
  const P = type.pose, F = P.family, ps = m.ps, spot = P.spots[k];
  const H = m.height * size * ps.grow, W = H * F.width;
  const at = attackOf(m, type, P.def);
  const real = m.state;
  const share = real === S.BITE_HOLD ? 0 : stateShare(real, m.timer - ahead, at, type.attack, P.strikeSeconds, 1, 1);
  const hp = bodyMove(m, type, real, share, P.hv, _hp, ps.holdT < 0 ? -1 : ps.holdT + ahead, ps.freeT + ahead);
  if (real !== S.LEAP) hp.lift += m.y ?? 0;
  else if (!(ahead > 0) && !ps.exact) hp.lift = m.y;   // the same arc; a client has the snapshot's y, the view draws the arc
  const L = F.limbs, C = F.curl, q = ps.q;
  let phi = ps.phi;
  if (C && ahead > 0 && m.sig === SIG.ROLL) {
    phi += (Math.sqrt(m.sigVX * m.sigVX + m.sigVZ * m.sigVZ) * ahead) / Math.max(1e-3, C.reach(1, phi, H, W));
  }
  const a = C && q > 0 ? curlIn(q) : 0, shut = C && q > 0 ? curlShut(q) : 0;

  // ---- rotations of the bones
  _px.fill(0); _py.fill(0); _pz.fill(0); _pr.fill(0);
  const walk = real === S.LEAP || real === S.BITE_HOLD ? 0 : ps.walk;
  let st = real, ks = share;
  if (ps.calm) { st = S.WALK; ks = 0; }
  if (real === S.BITE_HOLD) { st = S.ATTACK; ks = chewShare(P.hv ? P.hv.pin : null, m.slot, ps.holdT); _px[B.head] += ps.holdPitch; }
  let bodyX = 0, bodyY = 0, bodyZ = 0, stands = 0;
  let own = false;
  _ex.fill(0);
  if (F.moves) {   // [C158]
    const since = ps.since < 0 ? -1 : ps.since + ahead;
    own = playMove(F, m, type, at, real, share, ps.calm, ps.holdT, chewOf(P.hv), since, P.strikeSeconds).own;
    addMoves(F, ps, m.sig | 0, since, type.sig, P.strikeSeconds, ahead, _px, _pz, _pr, _ex);
  }
  if (L) {
    const fade = fadeOf(L, ps.go);
    const ca = limbCarry(L, real, share, ps.grow < 1 || real === S.EMERGE || m.y < 0, m.sig === SIG.ROLL_CURL, a, C ? C.legs : 0, -1, hp, _ca);
    if (F.moves) moveBody(L, _ex, ca);
    if (_ex[EX.HOP] !== 0 || _ex[EX.AHEAD] !== 0) { hp.lift += Math.max(0, _ex[EX.HOP]) * H; hp.fwd += _ex[EX.AHEAD] * W; }   // [C162]
    mixGait(L, walk, ps.pace);
    limbBody(L, ps.c, fade, walk, F.lean, L.g2, F.has, B, _px, _py, _pz, _pr);
    _px[B.body] += ca.tilt;
    stands = 1 - ca.free;
    walkShift(L, ps.c, fade * stands);
    bodyX = _sh[0]; bodyZ = _sh[1] - _ex[EX.FWD];
    bodyY = -ca.low + (Math.max(-G.dipMax * L.hipY, ps.dip) - L.crouch * fade) * stands;
    stands *= 1 - fade;   // walking: the feet are somewhere else
    for (let h = 0; h < 2; h++) {
      const head = h === 0 ? B.head : B.head2, neck = h === 0 ? B.neck : B.neck2;
      if (!F.has[head]) continue;
      const ns = F.has[neck] ? G.neckShare : 0;
      _pr[neck] += ps.look[h * 2] * ns; _px[neck] += ps.look[h * 2 + 1] * ns;
      _pr[head] += ps.look[h * 2] * (1 - ns); _px[head] += ps.look[h * 2 + 1] * (1 - ns);
    }
  } else gaitBody(F, ps.phase, walk, B, _px, _py, _pz, _pr);
  if (st === S.LEAP) {
    const w = leapWeight(ks), p = F.poses.leap;
    for (let i = 0; i < NB; i++) { _px[i] += p.x[i] * w; _pz[i] += p.z[i] * w; }
  }
  const wt = attackWeights(st, ks, !!L && !!at && at.hunt === POSE_HUNT.LEAP, _wt);
  if (!own && (wt.w !== 0 || wt.a !== 0)) {
    const p = F.poses.windup, t = F.poses.attack;
    for (let i = 0; i < NB; i++) { _px[i] += p.x[i] * wt.w + t.x[i] * wt.a; _pz[i] += p.z[i] * wt.w + t.z[i] * wt.a; }
  }
  if (a > 0) {   // [C156] whatever it did before fades into the curled pose
    const p = F.poses.curl, b = 1 - a;
    for (let i = 0; i < NB; i++) { _px[i] = _px[i] * b + p.x[i] * a; _pz[i] = _pz[i] * b + p.z[i] * a; _py[i] *= b; _pr[i] *= b; }
  }

  if (stands > 0) {   // [C153] a body leaning on standing feet sags
    const b = B.body * 3;
    if (L.quad) carryHips(L, F.has, B, _px, _py, _pz, _pr);   // [C162]
    _bp[0] = F.at[b]; _bp[1] = F.at[b + 1]; _bp[2] = F.at[b + 2];
    const back = real === S.BITE_HOLD ? 0 : hp.fwd / W - _ex[EX.AHEAD];   // holding a mech / after a hop the feet have followed
    bodyY -= stands * restSag(L, _bp, bodyX, bodyY + _py[B.body], bodyZ, _px[B.body], _pr[B.body], _pz[B.body], back);
  }

  // ---- the point up the chain: p' = pivot + R (p - pivot), R = Rx Ry Rz (THREE.Euler 'XYZ', as the view)
  let x = spot.x, y = spot.y, z = spot.z;
  const A = F.at;
  for (let i = spot.bone; i >= 0; i = F.up[i]) {
    const ax = A[i * 3], ay = A[i * 3 + 1], az = A[i * 3 + 2];
    let dx = x - ax, dy = y - ay, dz = z - az;
    if (_pz[i] !== 0) { const c = Math.cos(_pz[i]), s = Math.sin(_pz[i]), t = dx * c - dy * s; dy = dx * s + dy * c; dx = t; }
    if (_pr[i] !== 0) { const c = Math.cos(_pr[i]), s = Math.sin(_pr[i]), t = dx * c + dz * s; dz = dz * c - dx * s; dx = t; }
    if (_px[i] !== 0) { const c = Math.cos(_px[i]), s = Math.sin(_px[i]), t = dy * c - dz * s; dz = dy * s + dz * c; dy = t; }
    x = ax + dx; y = ay + dy + _py[i]; z = az + dz;
  }
  x += bodyX; y += bodyY; z += bodyZ;

  // ---- [C156] the bend of the shell, the ball on the ground, its angle
  ball.on = false;
  if (a > 0) {
    if (shut > 0) {
      curlPoint(C, shut, H / W, y, z, C.pin[0], C.pin[1], PIECE.PLATE, _cp);
      y = _cp[0]; z = _cp[1];
    }
    const rock = curlRock(m.sig, ps.since + ahead, shut);
    const angle = phi + rock;
    const high = C.reach(shut, angle, H, W);
    const midY = C.y + C.oy * shut, midZ = C.z * (1 - shut) + (C.oz * shut * H) / W;
    const need = high - midY * H;
    hp.fwd = hp.fwd * (1 - a) + rock * high;
    hp.lift += need > 0 ? need : need * a;
    const dy = (y - midY) * H, dz = (z - midZ) * W;
    const c = Math.cos(angle), s = Math.sin(angle);   // turned by -angle about X
    x *= W; y = midY * H + dy * c + dz * s; z = midZ * W - dy * s + dz * c;
    if (shut >= BALL_FROM) {
      ball.on = true; ball.y = midY * H + hp.lift; ball.z = midZ * W - hp.fwd; ball.r = C.r * H;
    }
  } else { x *= W; y *= H; z *= W; }

  // ---- the whole body: pitch about its place on the ground, height, thrust
  if (hp.tilt !== 0) { const c = Math.cos(hp.tilt), s = Math.sin(hp.tilt), t = y * c - z * s; z = y * s + z * c; y = t; }
  out.x = x; out.y = y + hp.lift; out.z = z - hp.fwd;
  out.r = spot.r * H;
  ball.under = ball.on && out.y < UNDER_SHARE * out.r;
  return out;
}

// ------------------------------------------------------------------------------------------------ how far a spot can get

const _fake = { id: -1, slot: 0, state: 0, timer: 0, atk: -1, sig: 0, sigVX: 0, sigVZ: 0, y: 0, height: 0, radius: 0, scale: 1, ps: createPoseState() };
const _sp = { x: 0, y: 0, z: 0, r: 0 };
const BOUND_STEPS = 6;        // samples of a state's progress
const BOUND_PHASES = 12;      // ... of the gait phase / the rolling angle
const BOUND_ROOM = 1.05;      // what lies between the samples

/**
 * Horizontal reach (m, tier size 1, scale 1) of a type's weak spots from its centre over every pose, r included: the raycast's
 * early rejection circle (defenseWorld.js weakBound). Sampled once when the type is prepared; the test checks it.
 */
export function poseBound(type) {
  const P = type.pose, F = P.family, m = _fake, ps = m.ps;
  m.height = type.height; m.radius = type.radius; m.scale = 1; m.y = 0;
  const look = F.limbs ? F.limbs.look * (G.lookYawDeg + 1.5 * G.glanceDeg) * DEG : 0;
  const nod = F.limbs ? F.limbs.look * (G.lookPitchDeg + G.glanceDeg) * DEG : 0;
  let b = 0;
  const probe = () => {
    for (let k = 0; k < P.spots.length; k++) {
      spotAt(m, type, 1, k, 0, _sp);
      b = Math.max(b, Math.sqrt(_sp.x * _sp.x + _sp.z * _sp.z) + _sp.r);
    }
  };
  const total = (st, at) => (st === S.WINDUP ? at.windup : st === S.ATTACK ? P.strikeSeconds : st === S.RECOVER ? at.recover : at.flight);
  const list = type.hunt ? type.attacks : [type.attack];
  for (let i = 0; i < (F.limbs ? 9 : 1); i++) {   // where the heads look (9 directions)
    resetPose(ps, -1, 0, 0, 0, 0, 0);
    ps.look[0] = ps.look[2] = ((i % 3) - 1) * look; ps.look[1] = ps.look[3] = (Math.floor(i / 3) - 1) * nod;
    for (const walk of [0, 1]) {
      ps.walk = walk; ps.go = walk; ps.pace = 2 * walk;
      for (let p = 0; p < ((F.limbs && !F.limbs.biped && !F.limbs.quad && !F.limbs.torso) || walk === 0 ? 1 : BOUND_PHASES); p++) {
        ps.phase = (p / BOUND_PHASES) * TAU;
        if (F.limbs && (F.limbs.biped || F.limbs.quad || F.limbs.torso)) ps.c = p / BOUND_PHASES;   // [C162] its head is far from the hips
        m.sig = 0; m.atk = -1; m.state = S.WALK; m.timer = 0;
        probe();
        for (let j = 0; j < list.length; j++) {
          m.atk = type.hunt ? j : -1;
          for (const st of [S.WINDUP, S.ATTACK, S.RECOVER, S.LEAP]) {
            if (st === S.LEAP && !(list[j].flight > 0)) continue;
            m.state = st;
            for (let n = 0; n <= BOUND_STEPS; n++) { m.timer = (total(st, list[j]) * n) / BOUND_STEPS; probe(); }
          }
        }
        if (type.hunt) {   // holding a mech; a signature's ATTACK without an attack (its pose stays in)
          m.atk = -1; m.state = S.BITE_HOLD;
          const hz = chewOf(P.hv) || 2;
          for (let n = 0; n <= BOUND_STEPS; n++) { ps.holdT = n / (BOUND_STEPS * hz); probe(); }
          ps.holdT = -1; m.state = S.ATTACK; m.timer = 0; probe();
          if (F.moves && F.moves[MOVE.SIG]) {   // [C158]
            const T = F.moves[MOVE.SIG], len = T.at[T.n - 1], steps = Math.ceil(len) * BOUND_STEPS;
            for (let n = 0; n <= steps; n++) { forcedSig = (len * n) / steps; probe(); }
            forcedSig = -1;
          }
        }
      }
    }
  }
  if (F.curl) {
    resetPose(ps, -1, 0, 0, 0, 0, 0);
    m.state = S.ATTACK; m.atk = -1; m.timer = 0; m.sig = SIG.ROLL; ps.calm = true;
    for (let n = 1; n <= BOUND_STEPS; n++) {
      ps.q = n / BOUND_STEPS;
      for (let p = 0; p < BOUND_PHASES; p++) { ps.phi = (p / BOUND_PHASES) * TAU; probe(); }
    }
    m.sig = 0;
  }
  return b * BOUND_ROOM;
}

/**
 * [C109] Weak spot k of a type of this size while it holds a mech (the middle of its chewing, looking at the mech), into out as
 * spotAt: the pose the knock-down's distance and tilt are made for (monsters.js holdPose). eye, dist = what it looks at (m)
 */
export function holdSpot(type, size, scale, k, eye, dist, out) {
  const m = _fake, ps = m.ps;
  resetPose(ps, -1, 0, 0, 0, 0, 0);
  m.height = type.height * scale; m.radius = type.radius * scale; m.scale = scale; m.y = 0;
  m.state = S.BITE_HOLD; m.timer = 0; m.atk = -1; m.sig = 0;
  const L = type.pose.family.limbs;
  if (L) ps.look[1] = ps.look[3] = L.look * lookPitch(eye - CORE_UNDER_EYE, dist, m.height * size);   // as lookStep: at the core
  const hz = chewOf(type.pose.hv);
  if (!(hz > 0) || !type.pose.family.moves || !type.pose.family.moves[MOVE.HOLD]) return spotAt(m, type, size, k, 0, out);
  let x = 0, y = 0, z = 0;   // [C158] its own track swings the head about: the mean of one chew, long after it bent down
  for (let n = 0; n < HOLD_SAMPLES; n++) {
    ps.holdT = (HOLD_SETTLED + n / HOLD_SAMPLES) / hz;
    spotAt(m, type, size, k, 0, out);
    x += out.x; y += out.y; z += out.z;
  }
  out.x = x / HOLD_SAMPLES; out.y = y / HOLD_SAMPLES; out.z = z / HOLD_SAMPLES;
  return out;
}
const CORE_UNDER_EYE = 1;   // m: a mech's core (def.aimY, 7 for every type) under its eye (MECH eyeHeight 8)
const HOLD_SAMPLES = 8, HOLD_SETTLED = 4;   // samples of one chew; chews after which nothing of the bite is left in the pose
