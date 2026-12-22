// STEEL MEN: Crew - block C86: active abilities of the torso / legs parts (RTS AB1) on the slots of block C85: the same
// commands `ability1` (Q, torso) / `ability2` (E, legs), the same slot states (mech.aux[k].cooldown) and HUD rows. A part
// has a weapon (auxWeapons.js) OR an ability in its slot; should a part ever carry both, the weapon wins (a warning when
// the definition is prepared, never in the tick).
//
// Abilities (part.abilities of the workshop catalog, Crew units by data/loadout.json abilities.active; the simulation
// gets them through def.abilities.other of block C83 - balance.mechs.<id>.abilities.list):
//   flight  (Jetpack torso, Q)  ballistic jump towards the crosshair (torso yaw): horizontal distance = the aim point's,
//           clamped to [flight.minRange, range]; cruise height = `height` over the takeoff (never climbed faster than
//           flight.maxClimbSpeed), whatever the landing: from there it flies only level or down. [C170]
//           Curve in seconds (section "flight curve"): climb flight.climbSeconds whatever the distance, at least
//           holdSeconds at the cruise height, then a fall (gravity, at most flight.maxFallSpeed) that takes as long as the
//           drop needs; the way speeds up during the climb, brakes over the last brakeSeconds, at most `speed`. An obstacle
//           near the start / the landing delays the way (mech.actGo) / brings the mech over the landing sooner
//           (mech.actTail), so the feet are above its top before the body is over it. Lands on the ground or on a roof (an
//           obstacle top under the landing point that the cruise height clears); a landing point inside an obstacle that is
//           too tall -> the nearest free spot back along the path. The arms still fire, no steering, no sprint.
//           Cooldown at takeoff (RTS).
//   hopRun  (Speed / Sprint legs, E)  short hop forward along the legs (range, height); no RTS cooldown ->
//           hop.cooldown, + hop.heat heat (cannot be spammed). Lands on low obstacles; a wall ends it (the mech falls).
//   charge  (Charge, E)  dash forward along the legs at walkSpeed x speedFactor (x the legs / move energy share) for
//           at most maxDuration s / range m; the first enemy mech or monster in the way takes hitDamage (through the C83
//           evasion and shields; mechs are knocked back charge.knockback m) and the dash ends; a wall ends it without
//           damage. Cooldown at the start (RTS: at the first step).
//   cloak   (Camo torso Q, Stealth legs E)  `duration` s nearly invisible for the enemies: no HUD marker, no lock, bots
//           ignore it beyond bots.seeDistance; allies see it half transparent. A shot / blow of the own mech ends it
//           (breaksOnAttack). Without `whileMoving` (Camo, as RTS Stealth.js: moving drops the cloak) it hides only while
//           the mech stands (leg / side speed <= cloak.standSpeed); the time runs on meanwhile. Cooldown when it ends.
//   detection (Recon torso, passive)  enemies within `radius` are revealed (a cloak there does not hide them); the view
//           shows their markers through walls (ArenaView).
//   harpoon (Harpoon torso, Q)  [C180] hooks the enemy under the crosshair, hurts, slows and pulls it: src/sim/harpoon.js (host only)
//   blink   (Phase legs, E)     [C180] at once up to `range` m the way the mech moves, walls do not matter (function blink)
// Height: mech.alt = feet over the ground (barriers.js groundAt) - 0 for every mech that never jumps (all hit tests, the
// eye, the view add it). A mech on a roof stands at alt > 0, walks on it and falls (gravity) once it leaves the edge;
// obstacles lower than its feet + stepHeight do not block it.
// Deterministic: no rng (the charge hit rolls evasion with sim.rng through abilities.js avoidHit, host only), no
// allocation per tick. The body part (activeCommand, stepActiveMove, stepVertical) runs in mech.js stepMechBody - also in
// the client's prediction (ClientPredictor); the host part (stepActive: charge hits, cloak broken by an attack,
// detection) only in ArenaSim. State hash: hashActive (only mechs with abilities / off the ground - other matches hash as
// before C86).

import { EV, SURFACE, HARPOON_PHASE } from './events.js';
import { eyePosition, aimDirection } from './aim.js';
import { castSegment, createHit } from './raycast.js';
import { groundAt, clampToIsland } from './barriers.js';   // [C107] clampToIsland: knockMech (island)
import { pushCircleOutOfRect, pushCircleOutOfCircle } from './collision.js';
import { gatherStatic } from './obstacleGrid.js';   // [C138 QA] broadphase of the static obstacles
import { addHeat } from './heat.js';
import { avoidHit, damageKindOf, AVOID, AVOID_SRC } from './abilities.js';
import { damageMechSplit } from './damage.js';
import { damageMonster } from './monsters.js';
import { monsterAimY } from './monsterRef.js';
import { TEAM } from './world.js';
import { AUX_SLOT, AUX_SLOTS, ABILITY_FLAGS } from './auxWeapons.js';
import { slotCooldownFactor, knockShare } from './partMechanics.js';   // [C180] cooling / damper legs
import { reachable } from './reach.js';                               // [C180] blink: no closed pocket of the map
import { DEG_TO_RAD, clamp, lerp } from './math.js';
import { Rng, seedFrom } from './Rng.js';   // bot ability sets (prepareActiveWorld only, never per tick)

/** Ability of a slot (ACTIVE_START ev.c; prepared ability .kind) */
export const ACT_KIND = Object.freeze({ NONE: 0, FLIGHT: 1, HOP: 2, CHARGE: 3, CLOAK: 4,
  HARPOON: 5, BLINK: 6 });   // [C180] no ACTIVE_START: they send EV.HARPOON / EV.BLINK
/** Running move of a mech (mech.actMove; ACTIVE_END ev.b; FALL only in ACTIVE_END: a fall is no move) */
export const ACT_MOVE = Object.freeze({ NONE: 0, FLIGHT: 1, HOP: 2, CHARGE: 3, FALL: 4 });
/** Why a move ended (ACTIVE_END ev.d) */
export const ACT_END = Object.freeze({ LANDED: 0, BLOCKED: 1, HIT: 2 });
/** Why a cloak ended (CLOAK ev.c) */
export const CLOAK_END = Object.freeze({ TIME: 0, ATTACK: 1, DESTROYED: 2, RESET: 3 });
/**
 * What an ability slot can do now (activeStatus; HUD on host and client): NONE = no ability, READY, ACTIVE = its move /
 * cloak runs, COOLDOWN, BUSY = wreck, stunned, service, building, another move / a fall, BROKEN = legs gone (legs
 * slot), HEAT = overheated (hop)
 */
export const ACT_STATUS = Object.freeze({ NONE: 0, READY: 1, ACTIVE: 2, COOLDOWN: 3, BUSY: 4, BROKEN: 5, HEAT: 6 });
/** Phase of a flight (view: the jetpack clips takeOff / fly / land of the data) */
export const FLIGHT_PHASE = Object.freeze({ NONE: 0, TAKE_OFF: 1, FLY: 2, LAND: 3 });

const KIND_OF_TYPE = Object.freeze({ flight: ACT_KIND.FLIGHT, hopRun: ACT_KIND.HOP, charge: ACT_KIND.CHARGE,
  cloak: ACT_KIND.CLOAK, harpoon: ACT_KIND.HARPOON, blink: ACT_KIND.BLINK });
const DETECTION_TYPE = 'detection';
// = AUX_SLOT.TORSO / LEGS (auxWeapons.js); literals: no imported binding is read while the module loads (import cycles)
const SLOT_OF_NAME = Object.freeze({ torso: 0, legs: 1 });
/** mech.actHit of a monster: this + pool slot (a mech: its index, none: -1) */
const MONSTER_HIT_BASE = 1 << 20;

const EPS = 1e-6;
const TIMER_SNAP = 1e-6;   // cooldown / cloak / move time within this of its end counts as over (float sums of dt)
const ALT_SNAP = 1e-4;     // m: a height this close to the support counts as standing on it
const PATH_SKIN = 0.01;    // [C170] m: a flight's body is this much slimmer over tops (sliding along a wall is no overlap)
const SOLVE_STEPS = 30;    // [C170] bisection steps of solveShare (start of a flight only)

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const pos = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);

// ---------------------------------------------------------------------------------------------------------------- setup

/** The rules of balance.activeAbilities (null = no section: no active abilities in this world) */
function prepareRules(A) {
  if (!A || typeof A !== 'object') return null;
  const F = A.flight ?? {}, H = A.hop ?? {}, C = A.charge ?? {}, K = A.cloak ?? {}, B = A.bots ?? {};
  return {
    stepHeight: Math.max(0, num(A.stepHeight, 0)),
    gravity: pos(A.gravity, 1),
    landEventSpeed: Math.max(0, num(A.landEventSpeed, 0)),
    flightMinRange: Math.max(0, num(F.minRange, 0)),
    // [C170] flight curve: s of the climb, shortest s at the cruise height, fastest fall, s the way brakes at its end
    flightClimb: pos(F.climbSeconds, 1),
    flightClimbSpeed: pos(F.maxClimbSpeed, Infinity),   // m/s at the fastest point of the climb: caps the height
    flightHold: Math.max(0, num(F.holdSeconds, 0)),
    flightFallSpeed: pos(F.maxFallSpeed, Infinity),
    flightBrake: pos(F.brakeSeconds, 1),
    aimReach: pos(F.aimReach, 1),   // x range: how far the crosshair cast looks for the landing distance
    roofInset: Math.max(0, num(F.roofInset, 0)),
    searchStep: pos(F.searchStep, 1),
    ceilingMargin: Math.max(0, num(F.ceilingMargin, 0)),
    hopCooldown: Math.max(0, num(H.cooldown, 0)),
    hopHeat: Math.max(0, num(H.heat, 0)),
    hopSpeedFactor: pos(H.speedFactor, 1),
    hopMinDuration: pos(H.minDuration, EPS),
    chargeContact: Math.max(0, num(C.contact, 0)),
    knockback: Math.max(0, num(C.knockback, 0)),
    cloakStandSpeed: Math.max(0, num(K.standSpeed, 0)),
    cloakDuration: pos(K.defaultDuration, 1),
    // bots (activeBotCommand): a cloaked enemy closer than seeDistance is seen; charge / hop / flight distances, cones
    botSeeDistance: Math.max(0, num(B.seeDistance, 0)),
    botChargeMin: Math.max(0, num(B.chargeMinDistance, 0)),
    botChargeCos: Math.cos(num(B.chargeConeDeg, 0) * DEG_TO_RAD),
    botHopMin: Math.max(0, num(B.hopMinDistance, 0)),
    botFlightMin: Math.max(0, num(B.flightMinDistance, 0)),
    botFlightCos: Math.cos(num(B.flightConeDeg, 0) * DEG_TO_RAD),
    botFleeTwist: num(B.fleeTwistDeg, 0) * DEG_TO_RAD,
  };
}

/** One RTS ability record (Crew units) of slot k as the simulation runs it; null = not an active ability */
function prepareAbility(a, k, R) {
  const kind = KIND_OF_TYPE[a?.type];
  if (!kind) return null;
  const hit = a.hitDamage && typeof a.hitDamage === 'object' ? a.hitDamage : null;
  const phys = num(hit?.physical, 0), energy = num(hit?.energy, 0);
  return {
    kind,
    type: a.type,
    slot: k,
    range: Math.max(0, num(a.range, 0)),
    height: Math.max(0, num(a.height, 0)),
    speed: pos(a.speed, 1),
    // hopRun has no cooldown in the RTS (it hops over rifts on the run): the Crew rule hop.cooldown unless the data has one
    cooldown: Math.max(0, num(a.cooldown, kind === ACT_KIND.HOP ? R.hopCooldown : 0)),
    heat: kind === ACT_KIND.HOP ? R.hopHeat : 0,
    speedFactor: pos(a.speedFactor, 1),
    maxDuration: pos(a.maxDuration, 1),
    damage: Math.max(0, phys + energy),
    damageKind: damageKindOf(energy > phys ? 'energy' : 'physical'),
    duration: pos(a.duration, R.cloakDuration),
    whileMoving: a.whileMoving === true,
    breaksOnAttack: a.breaksOnAttack === true,
    clips: a.clips && typeof a.clips === 'object' ? a.clips : null,   // flight: { takeOff, fly, land } skeleton clip names
    ...(kind === ACT_KIND.HARPOON ? prepareHarpoon(a) : null),        // [C180]
  };
}

/** [C180] Fields of the harpoon (harpoon.js) besides range, duration and cooldown */
function prepareHarpoon(a) {
  const d = a.damagePerSecond && typeof a.damagePerSecond === 'object' ? a.damagePerSecond : null;
  const phys = num(d?.physical, 0), energy = num(d?.energy, 0);
  return {
    breakRange: Math.max(num(a.breakRange, 0), num(a.range, 0)),
    dps: Math.max(0, phys + energy),
    damageKind: damageKindOf(energy > phys ? 'energy' : 'physical'),
    slowFactor: clamp(num(a.slowFactor, 1), 0, 1),
    pullSpeed: Math.max(0, num(a.pullSpeed, 0)),
    pullRefMass: pos(a.pullRefMass, Infinity),
  };
}

/** def.act of a definition without active abilities (shared, frozen) */
export const NO_ACT = Object.freeze({ any: false, slots: Object.freeze([null, null]), detect: 0 });

function buildAct(list, def, R) {
  const slots = [null, null];
  let detect = 0;
  for (const a of list) {
    if (!a || typeof a !== 'object') continue;
    if (a.type === DETECTION_TYPE) { detect = Math.max(detect, Math.max(0, num(a.radius, 0))); continue; }
    const k = SLOT_OF_NAME[a.slot];
    if (k === undefined || slots[k]) continue;   // arms' abilities / a second one of the slot: not run
    const p = prepareAbility(a, k, R);
    if (!p) continue;
    if (def.aux && def.aux[k]) {   // a weapon in the same slot wins (no such part exists - warned, not in the tick)
      console.warn(`[C86] ${def.id}: slot ${k} has a weapon and the ability "${a.type}" - the weapon wins`);
      continue;
    }
    slots[k] = p;
  }
  if (!slots[0] && !slots[1] && !(detect > 0)) return NO_ACT;
  return { any: !!(slots[0] || slots[1]), slots, detect };
}

/**
 * def.act of a definition (prepared on the first call, then cached on the definition: every definition of the world,
 * the client's prediction and the team deathmatch choices alike): { any = an active slot, slots: [torso | null, legs |
 * null], detect = detection radius m (0 none) }. R = sim.world.act (null = NO_ACT). Allocates only the first time.
 */
export function actDefOf(def, R) {
  if (def.act !== undefined) return def.act;
  def.act = R ? buildAct(def.abilities?.other ?? [], def, R) : NO_ACT;
  return def.act;
}

/** Ability of slot k of mech m (null = none / a weapon there) */
export const activeOf = (R, m, k) => (R ? actDefOf(m.def, R).slots[k] : null);

/** The definition has an active slot or detection (snapshot: the slot section travels) */
export const hasActive = (R, def) => !!R && actDefOf(def, R) !== NO_ACT;

/**
 * Once per ArenaSim after prepareAuxWorld: world.act = the rules (balance.activeAbilities). Bots of the stock mechs
 * (bots.mechs; never mech 0, never a workshop-built crew_enemy_* loadout) get one of bots.sets ([torso ability | null, legs ability |
 * null], RTS records in Crew units) with the chance bots.share - a copy of the spawn's definition with def.act. Own
 * generator (seed ^ bots.salt), never sim.rng (host, clients and replays build the same mechs). bots = false: none.
 */
export function prepareActiveWorld(world, balance, seed = 0, bots = true) {
  const R = prepareRules(balance.activeAbilities);
  world.act = R;
  if (!R) return;
  for (const def of Object.values(world.mechs)) actDefOf(def, R);
  const spawns = world.arena.mechSpawns;
  for (const s of spawns) actDefOf(s.def, R);
  const B = bots ? balance.activeAbilities?.bots : null;
  const share = num(B?.share, 0);
  if (!(share > 0) || !Array.isArray(B.sets) || B.sets.length === 0 || !Array.isArray(B.mechs)) return;
  const rng = new Rng((seedFrom(seed) ^ (num(B.salt, 0) >>> 0)) >>> 0);
  const variants = new Map();   // def -> [variant per set]
  for (let i = 1; i < spawns.length; i++) {
    const s = spawns[i];
    if (!s.ai || !B.mechs.includes(s.def.id) || actDefOf(s.def, R) !== NO_ACT) continue;
    if (s.def.aux && (s.def.aux[0] || s.def.aux[1])) continue;   // a C85 bot set: slot weapons, no abilities on top
    if (!rng.chance(share)) continue;
    const k = rng.int(B.sets.length);
    const set = B.sets[k];
    if (!Array.isArray(set)) continue;
    const list = [];
    if (set[AUX_SLOT.TORSO]) list.push({ ...set[AUX_SLOT.TORSO], slot: 'torso' });
    if (set[AUX_SLOT.LEGS]) list.push({ ...set[AUX_SLOT.LEGS], slot: 'legs' });
    const act = buildAct(list, s.def, R);
    if (act === NO_ACT) continue;   // only weapons there / unknown types: the bot stays as it is
    if (!variants.has(s.def)) variants.set(s.def, []);
    const vs = variants.get(s.def);
    if (!vs[k]) vs[k] = { ...s.def, act, actBotList: list };   // [C86 review] the set's list: TDM choices (below)
    s.def = vs[k];
  }
}

/**
 * [C86 review] Team deathmatch (reinforce.js createReinforce, once per match): a bot whose spawn definition `from` got an
 * ability set (prepareActiveWorld) keeps it on its other loadout choices - `def` becomes a copy with the same set built
 * for it (like a variant above). A choice with its own abilities or a slot weapon (C85: no abilities on top), a bot
 * without a set (actBotList absent: no activeBots, older replays) or rules off = `def` unchanged. Allocates (construction).
 */
export function botActiveChoice(R, from, def) {
  const list = from?.actBotList;
  if (!R || !list || !def || def === from) return def;
  if (actDefOf(def, R) !== NO_ACT || (def.aux && (def.aux[0] || def.aux[1]))) return def;
  const act = buildAct(list, def, R);
  return act === NO_ACT ? def : { ...def, act, actBotList: list };
}

/** Mech fields of this module (createMech / resetMech / a respawn): on the ground, nothing running */
export function resetActive(m) {
  m.alt = 0; m.prevAlt = 0; m.vy = 0;   // feet over the ground (m), vertical speed of a fall (m/s)
  m.actMove = ACT_MOVE.NONE; m.actSlot = -1; m.actT = 0; m.actDur = 0;
  m.actFromX = 0; m.actFromZ = 0; m.actFromY = 0; m.actToX = 0; m.actToZ = 0; m.actToY = 0; m.actApex = 0;
  m.actGo = 0; m.actTail = 0;   // [C170] flight: s the way waits at the start / has arrived before the landing
  m.actHeld = 0;    // bit k = the command held slot k last tick (a press = an edge)
  m.actHit = -1;    // charge contact this tick (mech index / MONSTER_HIT_BASE + slot), consumed by stepActive
  m.cloak = 0; m.cloakSlot = -1; m.cloaked = false; m.revealed = false; m.cloakShots = 0;
}

// ---------------------------------------------------------------------------------------------------------------- queries

function legsPresent(m) {
  const legs = m.def.legParts;
  if (!legs || legs.length === 0) return true;
  for (let i = 0; i < legs.length; i++) if (m.partHp[legs[i]] > 0) return true;
  return false;
}

/** World y of the mech's feet */
export const feetOf = (arena, m) => groundAt(arena, m.x, m.z) + m.alt;

/**
 * ACT_STATUS of slot k (pure; host and client - the mirror carries cooldown / cloak / move from the snapshot).
 * R = sim.world.act.
 */
export function activeStatus(R, m, k) {
  const a = activeOf(R, m, k);
  if (!a) return ACT_STATUS.NONE;
  if (!m.alive) return ACT_STATUS.BUSY;
  if (a.kind === ACT_KIND.HARPOON && (m.harpoon.phase === HARPOON_PHASE.FLIGHT || m.harpoon.phase === HARPOON_PHASE.HOLD)) {
    return ACT_STATUS.ACTIVE;   // [C180]
  }
  if (a.kind === ACT_KIND.CLOAK ? m.cloak > 0 && m.cloakSlot === k : m.actMove !== ACT_MOVE.NONE && m.actSlot === k) {
    return ACT_STATUS.ACTIVE;
  }
  const s = m.aux ? m.aux[k] : null;
  if (s && s.cooldown > 0) return ACT_STATUS.COOLDOWN;
  if (m.stun > 0 || m.servicing || m.work > 0 || m.arriving > 0 || m.holdFire === true) return ACT_STATUS.BUSY;   // [C98 parley] holdFire
  if (a.kind === ACT_KIND.CLOAK ? m.cloak > 0 : m.actMove !== ACT_MOVE.NONE || m.vy !== 0) return ACT_STATUS.BUSY;
  if (k === AUX_SLOT.LEGS && !legsPresent(m)) return ACT_STATUS.BROKEN;
  if (a.kind === ACT_KIND.HOP && m.overheated) return ACT_STATUS.HEAT;
  return ACT_STATUS.READY;
}

/** Is mech o hidden from `team` now (cloaked, not revealed by a detector of its enemies, another team)? */
export const hiddenFrom = (o, team) => o.cloaked === true && o.revealed !== true && o.team !== team;

/** Detection radius of mech m now (0 = none; the definition's Recon torso, while alive) */
export function detectRadius(R, m) {
  return R && m.alive ? actDefOf(m.def, R).detect : 0;
}

// ---------------------------------------------------------------------------------------------------------- flight curve
// [C170] The only place that knows the shape of a flight (simulation, client prediction, jetpack clips of MechsView).
// Height: from actFromY to the cruise height in flightClimb s (smoothstep), level, then a fall from rest (gravity, at most
// flightFallSpeed) that reaches actToY at the end of the flight: its length follows from the drop (fallTime).
// Way: waits actGo s, speeds up for flightClimb s, steady, brakes for flightBrake s, done actTail s before the landing.

/** Phase of a running flight (FLIGHT_PHASE; view: jetpack clips) */
export function flightPhase(R, m) {
  if (!R || m.actMove !== ACT_MOVE.FLIGHT || !(m.actDur > 0)) return FLIGHT_PHASE.NONE;
  return m.actT < R.flightClimb ? FLIGHT_PHASE.TAKE_OFF
    : m.actDur - m.actT < flightFall(R, m) ? FLIGHT_PHASE.LAND : FLIGHT_PHASE.FLY;
}

/** Time of a running flight's phase: the share 0..1 of the climb / fall, the seconds flown level in FLY */
export function flightPhaseTime(R, m, phase) {
  if (phase === FLIGHT_PHASE.TAKE_OFF) return clamp(m.actT / R.flightClimb, 0, 1);
  if (phase === FLIGHT_PHASE.LAND) return clamp(1 - (m.actDur - m.actT) / Math.max(EPS, flightFall(R, m)), 0, 1);
  return Math.max(0, m.actT - R.flightClimb);
}

/** Share of the climb's height at share p of its time; its highest speed = CLIMB_PEAK x the mean */
const climbEase = (p) => p * p * (3 - 2 * p);
const CLIMB_PEAK = 1.5;
/** Way of a speed-up (smoothstep of the speed) at share p of its time, in full speed x its time (0 .. 0.5) */
const rampWay = (p) => p * p * p * (1 - p / 2);

/** The share p (0..1) at which the growing curve fn(p) reaches v (bisection; only at the start of a flight) */
function solveShare(fn, v) {
  if (v <= 0) return 0;
  if (v >= fn(1)) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < SOLVE_STEPS; i++) {
    const p = (lo + hi) / 2;
    if (fn(p) < v) lo = p; else hi = p;
  }
  return hi;
}

/** s the way needs from rest for its first `d` m: speeding up to v m/s over T s, then steady (braking: read backwards) */
function rampTime(d, v, T) {
  const ramp = v * T / 2;   // m of the speed-up
  return d < ramp ? T * solveShare(rampWay, d / (v * T)) : T + (d - ramp) / v;
}

/** s a fall from rest takes for `drop` m: gravity up to flightFallSpeed, then steady */
function fallTime(R, drop) {
  const t = R.flightFallSpeed / R.gravity;         // s to the highest speed
  const free = R.flightFallSpeed * t / 2;          // m fallen by then
  return drop <= free ? Math.sqrt(2 * Math.max(0, drop) / R.gravity) : t + (drop - free) / R.flightFallSpeed;
}

/** m fallen from rest after t s */
function fallen(R, t) {
  const t1 = Math.min(t, R.flightFallSpeed / R.gravity);
  return R.gravity * t1 * t1 / 2 + (t > t1 ? R.flightFallSpeed * (t - t1) : 0);
}

/** Highest feet of a flight (world y) */
const flightCruise = (m) => Math.max(m.actFromY, m.actToY) + m.actApex;
/** s of a flight's fall (the last part of its time) */
const flightFall = (R, m) => fallTime(R, flightCruise(m) - m.actToY);

/** Feet (world y) of a running flight now */
function flightFeet(R, m) {
  const cruise = flightCruise(m);
  const t = flightFall(R, m) - (m.actDur - m.actT);   // s since the fall began
  if (t > 0) return Math.max(m.actToY, cruise - fallen(R, t));
  return m.actFromY + (cruise - m.actFromY) * climbEase(clamp(m.actT / R.flightClimb, 0, 1));
}

/** Share 0..1 of a running flight's way now */
function flightWay(R, m) {
  const A = R.flightClimb, B = R.flightBrake;
  const T = m.actDur - m.actGo - m.actTail;   // s the way takes
  const full = T - (A + B) / 2;               // s it would take at its steady speed
  if (!(full > EPS)) return 1;
  const t = clamp(m.actT - m.actGo, 0, T);
  const gone = t < A ? A * rampWay(t / A) : T - t < B ? full - B * rampWay((T - t) / B) : t - A / 2;
  return clamp(gone / full, 0, 1);
}

const span = { from: 0, to: 0 };   // crossing(): m along the way where the body is over the obstacle

const widen = (a, b) => { if (b > a) { if (a < span.from) span.from = a; if (b > span.to) span.to = b; } };

/** crossing(): the part of the way (from (fx, fz) along the unit (ux, uz)) inside a rect */
function crossRect(fx, fz, ux, uz, x0, z0, x1, z1) {
  let a = -Infinity, b = Infinity;
  if (Math.abs(ux) < EPS) { if (fx <= x0 || fx >= x1) return; }
  else { const p = (x0 - fx) / ux, q = (x1 - fx) / ux; a = Math.max(a, Math.min(p, q)); b = Math.min(b, Math.max(p, q)); }
  if (Math.abs(uz) < EPS) { if (fz <= z0 || fz >= z1) return; }
  else { const p = (z0 - fz) / uz, q = (z1 - fz) / uz; a = Math.max(a, Math.min(p, q)); b = Math.min(b, Math.max(p, q)); }
  widen(a, b);
}

/** crossing(): the part of the way inside a circle */
function crossCircle(fx, fz, ux, uz, cx, cz, r) {
  const dx = cx - fx, dz = cz - fz;
  const mid = dx * ux + dz * uz;
  const h2 = r * r - (dx * dx + dz * dz - mid * mid);
  if (h2 <= 0) return;
  const h = Math.sqrt(h2);
  widen(mid - h, mid + h);
}

/** Part of a way of `dist` m on which a circle r overlaps obstacle o's rect (as overlapsRect) -> span; false = never */
function crossing(fx, fz, ux, uz, dist, r, o) {
  span.from = Infinity; span.to = -Infinity;
  crossRect(fx, fz, ux, uz, o.minX - r, o.minZ, o.maxX + r, o.maxZ);
  crossRect(fx, fz, ux, uz, o.minX, o.minZ - r, o.maxX, o.maxZ + r);
  crossCircle(fx, fz, ux, uz, o.minX, o.minZ, r);
  crossCircle(fx, fz, ux, uz, o.maxX, o.minZ, r);
  crossCircle(fx, fz, ux, uz, o.minX, o.maxZ, r);
  crossCircle(fx, fz, ux, uz, o.maxX, o.maxZ, r);
  span.from = Math.max(0, span.from); span.to = Math.min(dist, span.to);
  return span.to > span.from + EPS;
}

const plan = { dur: 0, go: 0, tail: 0 };

/**
 * Times of a flight from (fx, fz) at feet fromY to (tx, tz) at toY, highest feet `cruise`, at most `speed` m/s -> plan
 * { dur, go, tail }. Every obstacle the flight clears is looked up once here: `go` = how long the way waits so the climb
 * is above its top when the body gets over it, `tail` = how long before the landing the way must be done so the fall
 * passes its top only once the body is clear of it. Both make the flight longer, never the climb faster.
 */
function planFlight(arena, radius, fx, fz, fromY, tx, tz, toY, cruise, speed, R) {
  const A = R.flightClimb, B = R.flightBrake;
  const fall = fallTime(R, cruise - toY);
  const least = Math.max(A + R.flightHold + fall, A + B);   // s of a flight without waits (the speed-up and the brake fit in)
  const dx = tx - fx, dz = tz - fz;
  const dist = Math.sqrt(dx * dx + dz * dz);
  plan.go = 0; plan.tail = 0;
  plan.dur = least;
  if (!(dist > EPS)) return;
  const v = Math.min(speed, dist / (least - (A + B) / 2));   // steady speed of the way
  const ux = dx / dist, uz = dz / dist;
  const r = radius - PATH_SKIN;
  const obs = arena.obstacles;
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i];
    if (o.maxY > cruise || (o.maxY <= fromY && o.maxY <= toY)) continue;   // a wall ends the flight / under the whole curve
    if (!crossing(fx, fz, ux, uz, dist, r, o)) continue;
    if (o.maxY > fromY) {
      const above = A * solveShare(climbEase, (o.maxY - fromY) / (cruise - fromY));   // s until the climb is over its top
      plan.go = Math.max(plan.go, above - rampTime(span.from, v, A));
    }
    if (o.maxY > toY) {
      const under = fall - fallTime(R, cruise - o.maxY);   // s before the landing at which the fall passes its top
      plan.tail = Math.max(plan.tail, under - rampTime(dist - span.to, v, B));
    }
  }
  plan.dur = plan.go + dist / v + (A + B) / 2 + plan.tail;
}

// ---------------------------------------------------------------------------------------------------------------- terrain

/** Lowest ceiling over (x, z): the arena ceiling (C53) and the hangar roofs (C68) the point lies under; Infinity = none */
function ceilingAt(arena, x, z, feet) {
  let c = arena.ceiling != null ? arena.ceiling : Infinity;
  const rs = arena.roofs;
  if (rs) {
    for (let i = 0; i < rs.length; i++) {
      const b = rs[i];
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && b.minY >= feet && b.minY < c) c = b.minY;
    }
  }
  return c;
}

/**
 * Support height under (x, z) for feet at `feet`: the ground, or the highest obstacle top under the point that lies no
 * higher than feet + stepHeight (a mech stands on a roof while its centre is over it). No allocation.
 */
export function supportAt(arena, x, z, feet, step) {
  let s = groundAt(arena, x, z);
  const obs = arena.obstacles;
  const top = feet + step;
  // [C138 QA] only the static boxes at the point (grid) + the appended ones; the highest top = the full loop's
  const g = arena.obstacleGrid;
  const n = g ? gatherStatic(g, x, z, x, z) : 0;
  const from = g ? g.staticCount : 0;
  const total = n + obs.length - from;
  for (let j = 0; j < total; j++) {
    const o = obs[j < n ? g.found[j] : from + j - n];
    if (o.maxY <= s || o.maxY > top) continue;
    if (x >= o.minX && x <= o.maxX && z >= o.minZ && z <= o.maxZ) s = o.maxY;
  }
  return s;
}

/** Circle (x, z, r) overlaps the rect */
function overlapsRect(x, z, r, o) {
  const cx = x < o.minX ? o.minX : x > o.maxX ? o.maxX : x;
  const cz = z < o.minZ ? o.minZ : z > o.maxZ ? o.maxZ : z;
  const dx = x - cx, dz = z - cz;
  return dx * dx + dz * dz < r * r;
}

/**
 * Can a mech of `team` stand at (x, z) with its feet at y: inside the arena, no obstacle taller than y + step overlaps
 * its circle, its body (height h) fits under a hangar roof over the point, not in another team's light barrier
 */
function freeAt(arena, team, x, z, y, r, step, h) {
  const lim = arena.half - r;
  if (x < -lim || x > lim || z < -lim || z > lim) return false;
  const obs = arena.obstacles;
  // [C138 QA] only the static boxes near the circle (grid) + the appended ones; any overlap = the full loop's answer
  const g = arena.obstacleGrid;
  const n = g ? gatherStatic(g, x - r, z - r, x + r, z + r) : 0;
  const from = g ? g.staticCount : 0;
  const total = n + obs.length - from;
  for (let j = 0; j < total; j++) {
    const o = obs[j < n ? g.found[j] : from + j - n];
    if (o.maxY > y + step && overlapsRect(x, z, r, o)) return false;
  }
  if (ceilingAt(arena, x, z, y) < y + h) return false;
  const bs = arena.barriers;
  if (bs) for (let i = 0; i < bs.length; i++) if (bs[i].team !== team && overlapsRect(x, z, r, bs[i])) return false;
  return true;
}

const landing = { x: 0, z: 0, y: 0 };

/**
 * Landing spot of a jump from (fx, fz) towards (tx, tz) whose path reaches the world height topMax: (1) a roof just past
 * the target (flight.roofInset further, so a jump aimed at a wall face lands on the building) whose top the jump clears;
 * (2) the target on the ground / a low top; (3) the nearest free spot back along the path (searchStep); (4) the start.
 * Into `landing`. No allocation.
 */
function resolveLanding(sim, m, fx, fz, tx, tz, topMax, R) {
  const arena = sim.world.arena;
  const r = sim.rules.mech.radius;
  const h = sim.rules.mech.height;
  const step = R.stepHeight;
  const dx = tx - fx, dz = tz - fz;
  const len = Math.sqrt(dx * dx + dz * dz);
  const ux = len > EPS ? dx / len : 0, uz = len > EPS ? dz / len : 0;
  // (1) roof past the aim point
  if (R.roofInset > 0) {
    const px = tx + ux * R.roofInset, pz = tz + uz * R.roofInset;
    const y = supportAt(arena, px, pz, topMax - step, step);
    if (y > groundAt(arena, px, pz) + step && freeAt(arena, m.team, px, pz, y, r, step, h)) {
      landing.x = px; landing.z = pz; landing.y = y;
      return landing;
    }
  }
  // (2) / (3) the target, then back along the path
  const n = Math.ceil(len / R.searchStep);
  for (let i = 0; i <= n; i++) {
    const d = Math.max(0, len - i * R.searchStep);
    const x = fx + ux * d, z = fz + uz * d;
    const y = supportAt(arena, x, z, topMax - step, step);
    if (freeAt(arena, m.team, x, z, y, r, step, h)) { landing.x = x; landing.z = z; landing.y = y; return landing; }
  }
  landing.x = fx; landing.z = fz; landing.y = feetOf(arena, m);
  return landing;
}

// ---------------------------------------------------------------------------------------------------------------- body step

const eye = { x: 0, y: 0, z: 0 };
const dir = { x: 0, y: 0, z: 0 };
const hitScratch = createHit();

const spot = { x: 0, z: 0 };   // blink: scratch of the island's edge

/** [C180] May mech m land from a blink at (x, z), feet at y: free ground (freeAt), dry, under no other team's hangar roof */
function blinkFree(sim, m, x, z, y, R) {
  const arena = sim.world.arena;
  const r = sim.rules.mech.radius;
  if (!freeAt(arena, m.team, x, z, y, r, R.stepHeight, sim.rules.mech.height)) return false;
  // [C180 round 2] no closed pocket of the map (on a top it can walk off: no question of the ground around)
  if (y <= groundAt(arena, x, z) + ALT_SNAP && !reachable(arena.reach, x, z)) return false;
  const roofs = arena.roofs;
  if (roofs) for (let i = 0; i < roofs.length; i++) if (roofs[i].team !== m.team && overlapsRect(x, z, r, roofs[i])) return false;
  if (!arena.water) return true;
  spot.x = x; spot.z = z;
  return !clampToIsland(arena, spot, r);
}

/**
 * [C180] Blink of the phase legs: at once up to a.range m the way the mech moves (command throttle / side step against the legs;
 * standing: where the torso looks), walls do not matter. The place must be free ground of the map (blinkFree), else the next
 * nearer one (partMechanics.blinkStep); none farther than blinkMin = nothing happens, no cooldown. Only the static world is
 * asked, so the client's prediction finds the same place; a body standing there pushes the mech aside in the next tick
 * (collideBody). Returns true when it moved. No allocation.
 */
function blink(sim, m, a, cmd, R) {
  const P = sim.world.parts;
  if (!P) return false;
  const arena = sim.world.arena;
  const t = clamp(num(cmd.throttle, 0), -1, 1), s = clamp(num(cmd.strafe, 0), -1, 1);
  const yaw = m.legYaw + (t === 0 && s === 0 ? m.twist : 0);
  const sn = Math.sin(yaw), cs = Math.cos(yaw);
  let ux = -sn, uz = -cs;
  if (t !== 0 || s !== 0) {
    ux = -sn * t + cs * s; uz = -cs * t - sn * s;   // forward = (-sin, -cos), right = (cos, -sin)
    const l = Math.sqrt(ux * ux + uz * uz);
    ux /= l; uz /= l;
  }
  const feet = feetOf(arena, m);
  for (let d = a.range; d >= P.blinkMin && d > 0; d -= P.blinkStep) {
    const x = m.x + ux * d, z = m.z + uz * d;
    const y = supportAt(arena, x, z, feet, R.stepHeight);
    if (!blinkFree(sim, m, x, z, y, R)) continue;
    const e = sim.events.push(EV.BLINK, m.index, 0, y, m.x, feet, m.z);
    if (e) { e.u = x; e.v = z; }
    m.x = m.prevX = x; m.z = m.prevZ = z;   // no way in between for the view either
    m.alt = m.prevAlt = Math.max(0, y - groundAt(arena, x, z));
    if (m.alt < ALT_SNAP) m.alt = m.prevAlt = 0;
    return true;
  }
  return false;
}

/** Starts slot k's ability a (activeCommand: READY + a press) */
function start(sim, m, k, a, R, cmd) {
  const arena = sim.world.arena;
  const s = m.aux[k];
  if (a.kind === ACT_KIND.HARPOON) { m.harpoon.want = true; return; }   // [C180] the host shoots it (harpoon.js stepHarpoons)
  if (a.kind === ACT_KIND.BLINK) {   // [C180]
    if (blink(sim, m, a, cmd, R)) s.cooldown = a.cooldown * slotCooldownFactor(m);
    return;
  }
  const fromY = feetOf(arena, m);
  if (a.kind === ACT_KIND.CLOAK) {
    m.cloak = a.duration; m.cloakSlot = k; m.cloakShots = m.stats.shots;
    const e = sim.events.push(EV.ACTIVE_START, m.index, k, a.kind, m.x, fromY, m.z);
    if (e) { e.u = m.x; e.v = m.z; }
    sim.events.push(EV.CLOAK, m.index, 1, 0, m.x, fromY, m.z);
    return;
  }
  let tx, tz, toY, dur, apex = 0, go = 0, tail = 0;
  if (a.kind === ACT_KIND.FLIGHT) {
    // along the torso to the crosshair point's horizontal distance - static world only (walls, obstacles, ground), so
    // the client's prediction (no monsters, other mechs late) picks the same landing as the host
    const yaw = m.legYaw + m.twist;
    eyePosition(m.x, m.z, yaw, sim.rules.mech, eye, arena);
    eye.y += m.alt;
    aimDirection(yaw, m.pitch, dir);
    const reach = a.range * R.aimReach;
    castSegment(sim, eye.x, eye.y, eye.z, eye.x + dir.x * reach, eye.y + dir.y * reach, eye.z + dir.z * reach, TEAM.NONE,
      hitScratch);
    const hx = hitScratch.x - m.x, hz = hitScratch.z - m.z;
    const d = clamp(Math.sqrt(hx * hx + hz * hz), Math.min(R.flightMinRange, a.range), a.range);
    const ceil = ceilingAt(arena, m.x, m.z, fromY) - sim.rules.mech.height - R.ceilingMargin;
    // [C170] user 2026-12-20: at most maxClimbSpeed at the fastest point, where that takes it is the top (a roof too)
    const top = Math.min(fromY + Math.min(a.height, R.flightClimbSpeed * R.flightClimb / CLIMB_PEAK), ceil);
    const L = resolveLanding(sim, m, m.x, m.z, m.x - Math.sin(yaw) * d, m.z - Math.cos(yaw) * d, top, R);
    tx = L.x; tz = L.z; toY = L.y;
    apex = Math.max(0, top - Math.max(fromY, toY));
    planFlight(arena, sim.rules.mech.radius, m.x, m.z, fromY, tx, tz, toY, Math.max(fromY, toY) + apex, a.speed, R);   // [C170]
    dur = plan.dur; go = plan.go; tail = plan.tail;
    m.speed = 0; m.strafeSpeed = 0;
  } else if (a.kind === ACT_KIND.HOP) {
    const L = resolveLanding(sim, m, m.x, m.z, m.x - Math.sin(m.legYaw) * a.range, m.z - Math.cos(m.legYaw) * a.range,
      fromY + a.height, R);
    tx = L.x; tz = L.z; toY = L.y;
    apex = a.height;
    const dist = Math.sqrt((tx - m.x) * (tx - m.x) + (tz - m.z) * (tz - m.z));
    dur = Math.max(R.hopMinDuration, dist / (m.def.sprintSpeed * R.hopSpeedFactor));
    if (a.heat > 0) addHeat(sim, m, a.heat);
  } else {   // CHARGE: straight along the legs, ends at a wall / body (stepActiveMove)
    const speed = m.def.walkSpeed * a.speedFactor * m.mobility * m.moveSpeedFactor;
    if (!(speed > EPS)) return;
    const dist = Math.min(a.range, speed * a.maxDuration);
    tx = m.x - Math.sin(m.legYaw) * dist; tz = m.z - Math.cos(m.legYaw) * dist; toY = fromY;
    dur = dist / speed;
    m.speed = speed; m.strafeSpeed = 0;
  }
  m.actMove = a.kind;   // FLIGHT / HOP / CHARGE share their numbers with ACT_MOVE
  m.actSlot = k; m.actT = 0; m.actDur = dur;
  m.actFromX = m.x; m.actFromZ = m.z; m.actFromY = fromY;
  m.actToX = tx; m.actToZ = tz; m.actToY = toY; m.actApex = apex;
  m.actGo = go; m.actTail = tail;
  m.vy = 0; m.sprinting = false;
  s.cooldown = a.cooldown * slotCooldownFactor(m);   // [C180] x cooling legs (1 = none)
  const e = sim.events.push(EV.ACTIVE_START, m.index, k, a.kind, m.x, fromY, m.z);
  if (e) { e.u = tx; e.v = tz; }
}

/**
 * Body step, before the legs move (mech.js stepMechBody, alive mechs; host and client prediction): the ability slots'
 * cooldowns, a press (rising edge of ability1 / ability2) on a READY slot starts its ability, the cloak time runs out.
 */
export function activeCommand(sim, m, cmd, dt) {
  const R = sim.world.act;
  if (!R) return;
  const A = actDefOf(m.def, R);
  if (!A.any) return;
  let held = 0;
  for (let k = 0; k < AUX_SLOTS; k++) {
    const a = A.slots[k];
    if (!a) continue;
    const s = m.aux[k];
    if (s.cooldown > 0) { s.cooldown -= dt; if (s.cooldown <= TIMER_SNAP) s.cooldown = 0; }
    if (cmd[ABILITY_FLAGS[k]] !== true) continue;
    held |= 1 << k;
    if (!(m.actHeld & (1 << k)) && activeStatus(R, m, k) === ACT_STATUS.READY) start(sim, m, k, a, R, cmd);
  }
  m.actHeld = held;
  if (m.cloak > 0) {
    m.cloak -= dt;
    if (m.cloak <= TIMER_SNAP) endCloak(sim, m, CLOAK_END.TIME);
  }
}

/** Ends the cloak (its slot's cooldown starts; CLOAK off) */
function endCloak(sim, m, reason) {
  const R = sim.world.act;
  const a = activeOf(R, m, m.cloakSlot);
  if (a && m.aux) m.aux[m.cloakSlot].cooldown = a.cooldown * slotCooldownFactor(m);   // [C180] x cooling legs (1 = none)
  m.cloak = 0; m.cloaked = false; m.revealed = false;
  sim.events.push(EV.CLOAK, m.index, 0, reason, m.x, feetOf(sim.world.arena, m), m.z);
}

/** Ends the running move (the mech stands / falls from where it is) */
function endMove(sim, m, reason, vy) {
  const kind = m.actMove;
  m.actMove = ACT_MOVE.NONE;
  m.vy = 0;
  if (kind === ACT_MOVE.FLIGHT) m.speed = 0;
  else if (kind === ACT_MOVE.CHARGE) m.speed = Math.min(m.speed, m.def.walkSpeed);
  const e = sim.events.push(EV.ACTIVE_END, m.index, kind, vy, m.x, feetOf(sim.world.arena, m), m.z);
  if (e) e.d = reason;
}

let lift = 0;   // collideMove: feet height a flight is lifted to over the tops it passes (no allocation)

/**
 * Pushes the mech (feet at y) out of every obstacle taller than y + stepHeight and another team's barriers; true when
 * pushed (a wall stopped the move). FLIGHT (top = the flight's highest feet): an obstacle not taller than the top lifts
 * the mech over it (`lift`) instead - the jet clears what its arc clears. [C170] planFlight keeps the curve above every
 * obstacle of the start; the lift is left for what came later (a structure built under the flight, a mech pushed aside)
 * and stepActiveMove limits its speed.
 */
function collideMove(sim, m, y, top, R) {
  const arena = sim.world.arena;
  const r = sim.rules.mech.radius;
  const obs = arena.obstacles;
  let hit = false;
  lift = y;
  const lim = y + R.stepHeight;
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i];
    if (o.maxY <= lim) continue;
    if (o.maxY <= top) { if (o.maxY > lift && overlapsRect(m.x, m.z, r - PATH_SKIN, o)) lift = o.maxY; continue; }
    if (pushCircleOutOfRect(m, r, o.minX, o.minZ, o.maxX, o.maxZ)) hit = true;
  }
  const bs = arena.barriers;
  if (bs) for (let i = 0; i < bs.length; i++) {
    const b = bs[i];
    if (b.team !== m.team && pushCircleOutOfRect(m, r, b.minX, b.minZ, b.maxX, b.maxZ)) hit = true;
  }
  const edge = arena.half - r;
  if (m.x < -edge || m.x > edge || m.z < -edge || m.z > edge) { m.x = clamp(m.x, -edge, edge); m.z = clamp(m.z, -edge, edge); hit = true; }
  return hit;
}

/** Other mechs near the feet height (body height apart) push the moving mech; a charge finds its first enemy first */
function collideBodies(sim, m, y, charge, R) {
  const arena = sim.world.arena;
  const r = sim.rules.mech.radius;
  const h = sim.rules.mech.height;
  const mechs = sim.mechs;
  if (charge) {
    const reach = 2 * r + R.chargeContact;
    let best = -1, bestD = reach * reach;
    for (let i = 0; i < mechs.length; i++) {
      const o = mechs[i];
      if (o === m || !o.alive || o.team === m.team || o.arriving > 0) continue;
      if (Math.abs(feetOf(arena, o) - y) > h) continue;
      const dx = o.x - m.x, dz = o.z - m.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    const pool = sim.monsters;
    if (best < 0 && pool && pool.team !== m.team) {
      let bm = -1, bmD = Infinity;
      for (let i = 0; i < pool.list.length; i++) {
        const o = pool.list[i];
        if (!o.alive) continue;
        const rr = r + o.radius + R.chargeContact;
        const dx = o.x - m.x, dz = o.z - m.z;
        const d = dx * dx + dz * dz;
        if (d < rr * rr && d < bmD) { bmD = d; bm = i; }
      }
      if (bm >= 0) best = MONSTER_HIT_BASE + bm;
    }
    if (best >= 0) { m.actHit = best; return true; }
  }
  for (let i = 0; i < mechs.length; i++) {
    const o = mechs[i];
    if (o === m || o.arriving > 0) continue;
    if (Math.abs(feetOf(arena, o) - y) > h) continue;
    pushCircleOutOfCircle(m, r, o.x, o.z, r);
  }
  return false;
}

/**
 * Body step of a mech with a running move (instead of the legs; mech.js stepMechBody): position on the path at the move's
 * time, height (flight: the curve above; hop: parabola; charge: level), walls end it (the mech falls from
 * there), a charge stops at its first enemy (mech.actHit, the host's stepActive deals the hit). Host and prediction.
 */
export function stepActiveMove(sim, m, dt) {
  const R = sim.world.act;
  const arena = sim.world.arena;
  m.actHit = -1;
  m.actT += dt;
  let t = m.actDur > 0 ? m.actT / m.actDur : 1;
  if (t >= 1 - TIMER_SNAP) t = 1;
  const kind = m.actMove;
  const flight = kind === ACT_MOVE.FLIGHT;
  const prevFeet = feetOf(arena, m);
  const way = flight && t < 1 ? flightWay(R, m) : t;
  m.x = lerp(m.actFromX, m.actToX, way);
  m.z = lerp(m.actFromZ, m.actToZ, way);
  let y = lerp(m.actFromY, m.actToY, t);
  let top = -Infinity;
  if (kind === ACT_MOVE.CHARGE) {
    y = supportAt(arena, m.x, m.z, prevFeet, R.stepHeight);   // the dash follows the ground (ramps, low tops)
    if (y < prevFeet - R.stepHeight) y = prevFeet;            // ... an edge: it runs on level and falls after the dash
  } else if (flight) {
    if (t < 1) y = flightFeet(R, m);
    top = flightCruise(m);
  } else if (kind === ACT_MOVE.HOP) {
    y += 4 * m.actApex * t * (1 - t);
  }
  const blocked = collideMove(sim, m, y, top, R);
  if (lift > y) y = lift;
  const hit = collideBodies(sim, m, y, kind === ACT_MOVE.CHARGE, R);
  const gy = groundAt(arena, m.x, m.z);
  if (y < gy) y = gy;
  const sup = supportAt(arena, m.x, m.z, y, R.stepHeight);
  if (y < sup) y = sup;   // never sinks into a top it passes over
  if (flight) {           // [C170] whatever lifts it or ends under it: the height never jumps
    y = Math.max(gy, clamp(y, prevFeet - R.flightFallSpeed * dt, prevFeet + R.flightClimbSpeed * dt));
  }
  m.alt = y - gy;
  if (m.alt < ALT_SNAP) m.alt = 0;
  if (hit) { endMove(sim, m, ACT_END.HIT, 0); return; }
  if (blocked) { endMove(sim, m, ACT_END.BLOCKED, 0); return; }
  if (t >= 1) {
    // a flight lands with the speed its fall really ends with (view: the landing shake, sound)
    endMove(sim, m, ACT_END.LANDED, flight ? Math.min(R.flightFallSpeed, R.gravity * flightFall(R, m)) : 0);
  }
}

/**
 * Body step after the legs moved (mech.js; only mechs off the ground or falling - mech.alt > 0 / vy != 0): stands on
 * the support under it or falls to it (gravity); a hard touchdown sends ACTIVE_END (FALL). Host, prediction, wrecks.
 */
export function stepVertical(sim, m, dt) {
  const R = sim.world.act;
  const arena = sim.world.arena;
  const gy = groundAt(arena, m.x, m.z);
  let feet = gy + m.alt;
  const step = R ? R.stepHeight : 0;
  const sup = supportAt(arena, m.x, m.z, feet, step);
  if (feet > sup + ALT_SNAP) {
    m.vy -= (R ? R.gravity : 0) * dt;
    feet += m.vy * dt;
    if (feet <= sup) {
      const v = -m.vy;
      feet = sup; m.vy = 0;
      if (R && v > R.landEventSpeed) {
        const e = sim.events.push(EV.ACTIVE_END, m.index, ACT_MOVE.FALL, v, m.x, feet, m.z);
        if (e) e.d = ACT_END.LANDED;
      }
    }
  } else {
    feet = sup; m.vy = 0;
  }
  m.alt = feet - gy;
  if (m.alt < ALT_SNAP) m.alt = 0;
}

/** Obstacles a mech at feet height y skips in its ground collision (it stands above them) - mech.js collideBody */
export const aboveObstacle = (o, y, step) => o.maxY <= y + step;

/** Wreck / round reset: a running move stops (the wreck falls), no cloak (body step: silently; stepActive sends CLOAK) */
export function stopActive(m) {
  m.actMove = ACT_MOVE.NONE; m.actHit = -1; m.actHeld = 0;
}

// ---------------------------------------------------------------------------------------------------------------- host step

const standing = (m, R) => m.actMove === ACT_MOVE.NONE && Math.abs(m.speed) <= R.cloakStandSpeed
  && Math.abs(m.strafeSpeed) <= R.cloakStandSpeed;

/** The charge of mech m reached a body (m.actHit): the hit through evasion / shields, a mech is knocked back */
function chargeHit(sim, m, R) {
  const a = activeOf(R, m, m.actSlot);
  const code = m.actHit;
  m.actHit = -1;
  if (!a || !(a.damage > 0) || sim.winnerTeam >= 0) return;
  const dx = m.actToX - m.actFromX, dz = m.actToZ - m.actFromZ;
  const len = Math.sqrt(dx * dx + dz * dz);
  const ux = len > EPS ? dx / len : 0, uz = len > EPS ? dz / len : 0;
  const arena = sim.world.arena;
  if (code >= MONSTER_HIT_BASE) {
    const slot = code - MONSTER_HIT_BASE;
    const o = sim.monsters?.list[slot];
    if (!o || !o.alive) return;
    const hy = monsterAimY(sim, o);
    const e = sim.events.push(EV.CHARGE_HIT, m.index, SURFACE.MONSTER, a.damage, o.x, hy, o.z);
    if (e) e.u = o.id;   // d stays -1 (an i8 on the wire: a pool slot may not fit)
    damageMonster(sim, slot, a.damage, m.index, o.x, hy, o.z);
    return;
  }
  const o = sim.mechs[code];
  if (!o || !o.alive || o.team === m.team) return;
  const hx = (m.x + o.x) / 2, hz = (m.z + o.z) / 2, hy = feetOf(arena, o) + o.def.aimY;
  const av = avoidHit(sim, o, m.index, AVOID_SRC.STRIKE, null, hx, hy, hz, m.x, m.z);
  const e = sim.events.push(EV.CHARGE_HIT, m.index, SURFACE.MECH, av === AVOID.HIT ? a.damage : 0, hx, hy, hz);
  if (e) e.d = code;
  if (av !== AVOID.HIT) return;
  damageMechSplit(sim, o, a.damage, m.index, m.x, m.z, a.damageKind);
  if (!(R.knockback > 0) || !o.alive || o.protect > 0) return;
  // knock-back along the charge, out of the obstacles taller than its feet and inside the arena
  knockMech(sim, o, ux, uz, R.knockback, R.stepHeight);
}

/**
 * Throws mech o `dist` metres along the unit direction (ux, uz) in one move: out of the obstacles taller than its feet
 * + step, out of another team's light barriers ([C86 review] C68: the knocked mech could not walk out of one), inside the
 * arena square. island = [C107] also inside the round island's deep water edge (barriers.js clampToIsland; no-op on a
 * map without water). Shared by the C86 charge (island false: its behaviour unchanged) and the Monster Hunter leap
 * landing (monsters.js, island true, in steps of ARENA_DEFENSE.hunter.attacks.knockStep). [C180] Damper legs take the
 * throw away (knockShare; 1 = none) - not a monster's tentacles, which drag with the same function (o.pulledBy).
 */
export function knockMech(sim, o, ux, uz, dist, step, island = false) {
  const share = o.pulledBy >= 0 ? 1 : knockShare(o);
  if (share > 0) moveBody(sim, o, ux, uz, dist * share, step, island);
}

/** [C180] The move of knockMech without any resistance (also the harpoon's pull, harpoon.js) */
export function moveBody(sim, o, ux, uz, dist, step, island = false) {
  const arena = sim.world.arena;
  o.x += ux * dist; o.z += uz * dist;
  const r = sim.rules.mech.radius;
  pushOutOfSolids(arena, o, r, step);
  if (island && arena.water) {   // [C107 review] the island edge may pull it back into an obstacle: push out once more
    clampToIsland(arena, o, r);
    pushOutOfSolids(arena, o, r, step);
    return;
  }
  const edge = arena.half - r;
  o.x = clamp(o.x, -edge, edge); o.z = clamp(o.z, -edge, edge);
}

/**
 * [C166] Does mech o land softly after something threw it into the air (the Burrower's burst, monsters.js flingMech)?
 * soft = prepared signature.softLanding { hoverLegs, abilities: [type] }: hover legs (def.hover once the mech entry carries
 * it; until then def.pivotTurnFactor > 1, which only hover legs set - loadout convert.js, RTS JetPhoton mobility.strafe) or
 * any part ability of a listed type (def.abilities.other: 'flight' = the jetpack torso; it need not be charged). Host only.
 */
export function landsSoftly(o, soft) {
  const def = o.def;
  if (!soft || !def) return false;
  if (soft.hoverLegs && (def.hover === true || (def.hover === undefined && def.pivotTurnFactor > 1))) return true;
  const list = def.abilities ? def.abilities.other : null;
  const types = soft.abilities;
  if (!list || types.length === 0) return false;
  for (let i = 0; i < list.length; i++) if (types.includes(list[i].type)) return true;
  return false;
}

/** knockMech: mech o (radius r) out of the obstacles taller than its feet + step and out of other teams' light barriers */
function pushOutOfSolids(arena, o, r, step) {
  const y = feetOf(arena, o);
  const obs = arena.obstacles;
  for (let i = 0; i < obs.length; i++) {
    const b = obs[i];
    if (!aboveObstacle(b, y, step)) pushCircleOutOfRect(o, r, b.minX, b.minZ, b.maxX, b.maxZ);
  }
  const bs = arena.barriers;
  if (bs) for (let i = 0; i < bs.length; i++) {
    const b = bs[i];
    if (b.team !== o.team) pushCircleOutOfRect(o, r, b.minX, b.minZ, b.maxX, b.maxZ);
  }
}

/**
 * Host part of one tick (ArenaSim.step after the weapons and slots): charge hits of this tick, a cloak broken by an own
 * shot / blow (stats.shots grew; breaksOnAttack) or by the mech's death, who is cloaked now (Camo: only standing) and
 * who is revealed by an enemy detector (Recon torso within its radius + the body radius).
 */
export function stepActive(sim, dt) {
  const R = sim.world.act;
  if (!R) return;
  const mechs = sim.mechs;
  const r = sim.rules.mech.radius;
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    if (m.actHit >= 0) chargeHit(sim, m, R);
    if (m.cloak > 0) {
      const a = activeOf(R, m, m.cloakSlot);
      if (!m.alive) endCloak(sim, m, CLOAK_END.DESTROYED);
      else if (a && a.breaksOnAttack && m.stats.shots !== m.cloakShots) endCloak(sim, m, CLOAK_END.ATTACK);
      else m.cloakShots = m.stats.shots;
    }
    const a = m.cloak > 0 ? activeOf(R, m, m.cloakSlot) : null;
    m.cloaked = !!a && m.alive && (a.whileMoving || standing(m, R));
    m.revealed = false;
  }
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    if (!m.cloaked) continue;
    for (let j = 0; j < mechs.length; j++) {
      const d = mechs[j];
      if (d === m || d.team === m.team) continue;
      const rad = detectRadius(R, d);
      if (!(rad > 0)) continue;
      const reach = rad + r;
      const dx = m.x - d.x, dz = m.z - d.z;
      if (dx * dx + dz * dz <= reach * reach) { m.revealed = true; break; }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------- bots

/**
 * Bots (MechBrain / DefenseBrain, after auxBotCommand): the ability flags of this tick. t = the target in sight (mech /
 * monster: x, z) or null, fleeing = the brain retreats. Charge: a target ahead of the legs (bots.chargeConeDeg) between
 * bots.chargeMinDistance and the range; hop: running at a target ahead farther than bots.hopMinDistance; flight: a
 * target ahead of the torso (bots.flightConeDeg) farther than bots.flightMinDistance (leap in), or fleeing - the torso
 * turns to the legs (away) and the jump goes once it is within bots.fleeTwistDeg; cloak: fleeing. A slot is pressed only
 * after a tick released (the press is an edge). Pure reads + the command; deterministic, no allocation.
 */
export function activeBotCommand(sim, m, cmd, t, fleeing) {
  const R = sim.world.act;
  if (!R || !m.alive) return;
  const A = actDefOf(m.def, R);
  if (!A.any) return;
  const dx = t ? t.x - m.x : 0, dz = t ? t.z - m.z : 0;
  const d = Math.sqrt(dx * dx + dz * dz);
  for (let k = 0; k < AUX_SLOTS; k++) {
    const a = A.slots[k];
    if (!a || cmd[ABILITY_FLAGS[k]] === true) continue;   // a slot weapon already pressed this slot
    if (m.actHeld & (1 << k)) continue;                    // release first: the next tick may press
    if (activeStatus(R, m, k) !== ACT_STATUS.READY) continue;
    let press = false;
    if (a.kind === ACT_KIND.CLOAK) {
      press = fleeing;
    } else if (a.kind === ACT_KIND.FLIGHT) {
      if (fleeing) {
        cmd.aimYaw = m.legYaw; cmd.aimPitch = 0;   // the torso turns away with the legs, then the jump
        press = Math.abs(m.twist) <= R.botFleeTwist;
      } else if (t && d > R.botFlightMin && d > EPS) {
        const yaw = m.legYaw + m.twist;
        press = (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / d >= R.botFlightCos;
      }
    } else if (a.kind === ACT_KIND.HARPOON) {   // [C180] a target ahead of the torso within the range, not at arm's length
      const B = sim.world.parts?.bots;
      const yaw = m.legYaw + m.twist;
      press = !!B && !fleeing && !!t && d > B.harpoonMin && d <= a.range
        && (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / d >= B.harpoonCos;
    } else if (a.kind === ACT_KIND.BLINK) {     // [C180] away on the run, or closer to a far target it walks to
      const B = sim.world.parts?.bots;
      const front = d > EPS ? (-Math.sin(m.legYaw) * dx - Math.cos(m.legYaw) * dz) / d : 0;
      press = !!B && cmd.throttle > 0 && (fleeing || (!!t && d > a.range + B.blinkMin && front >= B.blinkCos));
    } else if (t && d > EPS) {
      const front = (-Math.sin(m.legYaw) * dx - Math.cos(m.legYaw) * dz) / d;
      if (a.kind === ACT_KIND.CHARGE) press = !fleeing && d >= R.botChargeMin && d <= a.range && front >= R.botChargeCos;
      else press = !fleeing && d > R.botHopMin && cmd.throttle > 0 && front >= R.botChargeCos;
    }
    if (press) cmd[ABILITY_FLAGS[k]] = true;
  }
}

/** Bots: may mech m see enemy o at squared distance d2 (a hidden one only within bots.seeDistance)? */
export function botSees(R, o, team, d2) {
  if (!R || !hiddenFrom(o, team)) return true;
  return d2 <= R.botSeeDistance * R.botSeeDistance;
}

// ---------------------------------------------------------------------------------------------------------------- hash

/** State hash part (ArenaSim.stateHash): mechs with abilities or off the ground only - other matches hash as before */
export function hashActive(sim, add) {
  const R = sim.world.act;
  const mechs = sim.mechs;
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    const A = R ? actDefOf(m.def, R) : NO_ACT;
    if (A === NO_ACT && m.alt === 0 && m.vy === 0 && m.actMove === ACT_MOVE.NONE) continue;
    add(i); add(m.alt); add(m.vy); add(m.actMove); add(m.actT); add(m.actHeld);
    if (m.actMove === ACT_MOVE.FLIGHT) { add(m.actDur); add(m.actGo); add(m.actTail); }   // [C170] only in a flight
    add(m.cloak); add(m.cloaked ? 1 : 0); add(m.revealed ? 1 : 0);
    for (let k = 0; k < AUX_SLOTS; k++) if (A.slots[k] && m.aux) add(m.aux[k].cooldown);
  }
}
