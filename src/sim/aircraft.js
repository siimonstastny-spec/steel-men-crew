// STEEL MEN: Crew - aircraft of the RTS in campaign missions (block C97, campaign K7). An aircraft is a campaign vehicle
// with `air` (src/sim/vehicles.js: the same sim.vehicles.list, so the lock, raycast hit boxes, AI target choice, campaign
// groups / objectives, HUD brackets and radar contacts of C95 work for it unchanged); this module flies it: raids (approach
// route -> attack run on the raid zone -> egress -> next pass ... -> leave), orbits over a zone, patrols a route, guns /
// missiles fixed forward, ballistic bombs, the fall of a shot-down aircraft and its crash blast, proximity bursts of splash
// shots near an aircraft (flak). Pure simulation: deterministic (rng only through sim.spreadRoll in fixed order), no
// allocation per tick, no three.js / DOM. Imports nothing from vehicles.js (vehicles.js imports this module: no cycle;
// it hands its weapon preparer in).
//
//   aircraftRules(r)                                 balance.aircraft.rules cleaned (sim.vehicles.air)
//   prepareAircraftType(id, t, bodies, A, race, prepareWeapon)   a balance.aircraft.types entry -> def (def.air = true)
//   initAircraft(v, u, plan)                         the air fields of a new vehicle of plan unit u
//   placeAircraft(sim, v)                            on its spawn point, at cruise height, flying (vehicles.js placeVehicle)
//   stepAircraft(sim, v, dt) / stepFalling(sim, v, dt)   a living aircraft / a shot-down one falling (vehicles.js)
//   shotDown(v)                                      vehicles.js damageVehicle: it starts to fall
//   proximityBurst(sim, p, x, y, z, hit)             projectiles.js: a splash shot passing an enemy aircraft bursts
//   hashAircraft(v, add)                             the air fields in the state hash
//
// Air fields of a vehicle: air, y (flight height of the body origin, absolute), prevY, vy, pitch (-1..1 of the climb rate),
// bank (-1..1 of the turn rate, + = left), prevPitch / prevBank (view), phase (AIR_PHASE), passes / passesLeft, zone (plan
// zone index, -1), runX / runZ (this unit's raid point), cruiseAlt / attackAlt (m over the ground), floor (m: the lowest
// height that clears the obstacles on the way ahead), falling (shot down, not on the ground yet), crashTimer, left (flew
// off: offstage, not destroyed - the raid is over for it).
// [C165] roll (change of the bank per s), turn (the turn flown now, share of the turn rate), path / pathN / seg / segS /
// legBase / done (the planned path, see 'path'), planNo / lockNo (number of the leg / of the leg whose run is locked),
// aimX / aimZ (point the group's path runs over), slotX / slotZ (the unit's place in the group, a constant ground
// vector), offX / offZ (the same now: while the group forms up still on the way there), formX / formZ / formTime (from
// where and since when, formUp), aimOff (sideways move after the target), groupFirst / groupCount / sideRank /
// trailRank / midX / midZ / groupReach (its group), legX / legZ / legYaw / legCut (last corner of a route),
// sepLo / sepHi (height limits against other groups), lowTimer (orbit).

import { EV, SURFACE } from './events.js';
import { VEHICLE_LOCK } from './monsterRef.js';
import { WEAPON_KIND, TEAM } from './world.js';
import { castSegment, createHit } from './raycast.js';
import { DEG_TO_RAD, angleDiff, approach, clamp, lerp, wrapAngle, yawOf } from './math.js';
import { mayTarget } from './sides.js';
import { hiddenFrom } from './activeAbilities.js';
import { groundAt } from './barriers.js';
import { gatherStatic } from './obstacleGrid.js';   // [C138 QA] broadphase of the static obstacles

/** Behaviour of an aircraft (script group `behavior`; distinct from vehicles.js BEHAVIOR 0..3) */
export const AIR_BEHAVIOR = Object.freeze({ RAID: 10, ORBIT: 11, PATROL: 12 });
export const AIR_BEHAVIOR_IDS = Object.freeze({ raid: AIR_BEHAVIOR.RAID, orbit: AIR_BEHAVIOR.ORBIT, patrol: AIR_BEHAVIOR.PATROL });
/** Raid phase (v.phase) */
export const AIR_PHASE = Object.freeze({ APPROACH: 0, RUN: 1, EGRESS: 2, LEAVE: 3 });

const EPS = 1e-6;
const BIG = 1e9;
const PLACE_EPS = 0.01;   // m: spawn points nearer than this to one line count as level with each other
const TK_NONE = 0, TK_MECH = 1, TK_VEHICLE = 2;   // = vehicles.js TARGET_KIND (v.targetKind)
const TEAM_ENEMY = TEAM.HOSTILE;
// [C97 review 5.2, C165] the flight tuning is balance: balance.aircraft.rules._flight (aircraftRules)

// ---------------------------------------------------------------------------------------------------------------- data

/** The cleaned aircraft rules of balance.aircraft.rules (defaults when a number is missing / bad) */
export function aircraftRules(r) {
  const num = (v, d, lo = 0, hi = Infinity) => (Number.isFinite(v) && v >= lo && v <= hi ? v : d);
  return {
    armorScale: num(r?.armorScale, 100, 1),
    forwardArc: num(r?.forwardArcDeg, 40, 1, 360) * DEG_TO_RAD,
    thinkSeconds: num(r?.thinkSeconds, 0.3, 0.02, 10),
    minSpeedShare: num(r?.minSpeedShare, 0.55, 0.05, 1),
    climbRate: num(r?.climbRate, 9, 0.1),
    runSpacing: num(r?.runSpacing, 14, 0),
    raidTargetRadius: num(r?.raidTargetRadius, 70, 0),
    egressDistance: num(r?.egressDistance, 130, 1),
    edgeMargin: num(r?.edgeMargin, 70, 0),
    leaveMargin: num(r?.leaveMargin, 30, 1),
    orbitRadius: num(r?.orbitRadius, 80, 5),
    defaultPasses: Math.floor(num(r?.defaultPasses, 2, 1, 99)),
    leadShare: num(r?.leadShare, 0.6, 0, 2),
    bombGravity: num(r?.bombGravity, 20, 0.1),
    bombBurstInterval: num(r?.bombBurstInterval, 0.25, 0.01, 10),
    bombLifeMargin: num(r?.bombLifeMargin, 1.5, 0),
    crashGravity: num(r?.crashGravity, 16, 0.1),
    crashSeconds: num(r?.crashSeconds, 8, 0.1),
    crashDamage: num(r?.crashDamage, 60, 0),
    crashSplash: num(r?.crashSplash, 10, 0),
    proximityRadius: num(r?.proximityRadius, 4, 0),
    proximityBodyShare: num(r?.proximityBodyShare, 0.5, 0, 2),
    integrityFactor: num(r?.integrityFactor, 1, 0),
    aimHeightShare: num(r?.aimHeightShare, 0.5, 0, 1),
    clearance: num(r?.clearance, 8, 0),               // m over an obstacle top on the way ahead
    // [C165] smooth flight (balance.aircraft.rules._flight)
    turnShare: num(r?.turnShare, 0.65, 0.05, 1),
    maxTurnShare: num(r?.maxTurnShare, 0.9, 0.05, 1),
    rollRate: num(r?.rollRate, 1.1, 0.01),
    rollAccel: num(r?.rollAccel, 3.5, 0.01),
    rollGain: num(r?.rollGain, 3.5, 0.01),
    turnLag: num(r?.turnLag, 0.2, 0.001),
    turnPreview: num(r?.turnPreview, 0.55, 0),
    steerGain: num(r?.steerGain, 1.2, 0.01),
    joinDistance: num(r?.joinDistance, 55, 1),
    joinMax: num(r?.joinMaxDeg, 50, 1, 85) * DEG_TO_RAD,
    climbAccel: num(r?.climbAccel, 7, 0.01),
    climbGain: num(r?.climbGain, 0.9, 0.01),
    climbShare: num(r?.climbShare, 0.7, 0.05, 1),
    climbLead: num(r?.climbLead, 1, 0),
    levelDistance: num(r?.levelDistance, 60, 0),
    lookSeconds: num(r?.lookSeconds, 8, 0, 20),
    lookStep: num(r?.lookStep, 8, 1),
    minEgressDistance: num(r?.minEgressDistance, 75, 1),
    leaveEgressDistance: num(r?.leaveEgressDistance, 60, 0),
    edgeReserve: num(r?.edgeReserve, 10, 0),
    runAimRadius: num(r?.runAimRadius, 45, 0),
    runLock: num(r?.runLockDeg, 35, 0, 180) * DEG_TO_RAD,
    runTrack: num(r?.runTrack, 10, 0),
    runTrackRate: num(r?.runTrackRate, 4, 0),
    runConverge: num(r?.runConverge, 3.5, 0),
    strafeShare: num(r?.strafeShare, 0.5, 0, 1),
    runArc: num(r?.runArcDeg, 140, 1, 360) * DEG_TO_RAD,
    formationGap: num(r?.formationGap, 8, 0),
    formUpSeconds: num(r?.formUpSeconds, 4, 0.1),
    paceGain: num(r?.paceGain, 0.6, 0),
    paceAccelShare: num(r?.paceAccelShare, 0.4, 0.01, 1),
    separationSeconds: num(r?.separationSeconds, 3, 0),
    separationGap: num(r?.separationGap, 6, 0),
    separationLow: num(r?.separationLow, 0.7, 0, 1),
    orbitLowSeconds: num(r?.orbitLowSeconds, 4, 0),
  };
}

/** Body of a family for a race: bodies.<family> with races.<race>'s hull / engines over it; null = no such family */
export function aircraftBody(bodies, family, race) {
  const base = bodies?.[family];
  if (!base) return null;
  const r = typeof race === 'string' ? base.races?.[race] : null;
  if (!r) return base;
  // [C102] model / race: the GLB the view draws (the race's own when it has a body entry)
  return { model: base.model, race, hull: r.hull ?? base.hull, engines: r.engines ?? base.engines };
}

/** Radius (m) of an aircraft type t with its body of `race` (half span / half length); 0 = no known body */
export function aircraftRadius(t, bodies, race = null) {
  const h = aircraftBody(bodies, t?.body, race)?.hull;
  if (!h) return 0;
  return Math.max(h.hw, (h.z1 - h.z0) / 2) * (Number.isFinite(t.scale) && t.scale > 0 ? t.scale : 1);
}

/**
 * An aircraft type of balance.aircraft.types (+ its body of `race`) in metres, radians and a local box (x right, y up
 * around the flight height, z back); prepareWeapon = vehicles.js's (the same weapon object ArenaSim.fireProjectile reads),
 * every weapon fixed forward (A.forwardArc). Throws on a broken type.
 */
export function prepareAircraftType(id, t, bodies, A, race, prepareWeapon) {
  const body = aircraftBody(bodies, t?.body, race);
  if (!t || !body?.hull) throw new Error(`balance: aircraft "${id}" without a known body "${t?.body}"`);
  const s = Number.isFinite(t.scale) && t.scale > 0 ? t.scale : 1;
  const h = body.hull;
  const hull = [-h.hw * s, h.y0 * s, -h.z1 * s, h.hw * s, h.y1 * s, -h.z0 * s];   // model +Z = forward = local -z
  const reachH = Math.max(h.hw, Math.abs(h.z0), Math.abs(h.z1)) * s;
  const reachV = Math.max(Math.abs(h.y0), Math.abs(h.y1)) * s;
  const taken = (a) => A.armorScale / (A.armorScale + (Number.isFinite(a) && a > 0 ? a : 0));
  const armor = t.armor ?? {};
  const weapons = (Array.isArray(t.weapons) ? t.weapons : []).map((w) => {
    const p = prepareWeapon(w);
    p.bomb = w.type === 'bomb';
    p.air = w.air === true;               // may shoot at aircraft
    p.halfArc = A.forwardArc * 0.5;       // fixed forward (no turret)
    return p;
  });
  const aimY = (h.y0 + (h.y1 - h.y0) * A.aimHeightShare) * s;
  return {
    id,
    rts: t.rts ?? id,
    body: t.body,
    model: typeof body.model === 'string' ? body.model : null,   // [C102] GLB manifest id + race (view only)
    modelRace: typeof body.race === 'string' ? body.race : null,
    scale: s,
    air: true,
    hp: Number.isFinite(t.hp) && t.hp > 0 ? t.hp : 1,
    taken: [taken(armor.physical), taken(armor.energy)],
    speed: Number.isFinite(t.speed) && t.speed > 0 ? t.speed : 20,
    accel: Number.isFinite(t.accel) && t.accel > 0 ? t.accel : 10,
    turnRate: (Number.isFinite(t.turnRateDeg) && t.turnRateDeg > 0 ? t.turnRateDeg : 45) * DEG_TO_RAD,
    turretTurnRate: 0,
    sight: Number.isFinite(t.sight) && t.sight > 0 ? t.sight : 150,
    alt: Number.isFinite(t.alt) && t.alt > 0 ? t.alt : 35,
    attackAlt: Number.isFinite(t.attackAlt) && t.attackAlt > 0 ? t.attackAlt : 25,
    cloak: t.cloak === true,              // recorded only (K9)
    hover: false,
    radius: aircraftRadius(t, bodies, race),
    bound: Math.hypot(reachH, reachV),    // every hit box point lies within this of the origin (raycast)
    height: (h.y1 - h.y0) * s,
    markerSize: h.hw * 2 * s * 0.6,       // HUD bracket (ArenaView: instead of the height)
    aimY,
    hull,
    turret: null,
    muzzleY: aimY,
    muzzleFwd: h.z1 * s,                  // the nose
    bellyY: h.y0 * s,
    engines: (Array.isArray(body.engines) ? body.engines : []).map((e) => Object.freeze([e[0], e[1], e[2]])),   // model units (view)
    weapons,
    antiAir: weapons.some((w) => w.air && !w.bomb),
    guns: weapons.some((w) => !w.bomb),
  };
}

// ---------------------------------------------------------------------------------------------------------------- setup

/** The air fields of a new vehicle v of plan unit u (vehicles.js createVehicle) */
export function initAircraft(v, u, plan) {
  v.air = true;
  v.prevY = 0; v.vy = 0; v.pitch = 0; v.bank = 0;
  v.prevPitch = 0; v.prevBank = 0; v.roll = 0; v.turn = 0;   // [C165]
  v.phase = AIR_PHASE.APPROACH;
  v.passes = u.passes > 0 ? u.passes : 0;   // 0 = rules.defaultPasses (placeAircraft)
  v.passesLeft = 0;
  v.zone = Number.isInteger(u.zone) ? u.zone : -1;
  v.cruiseAlt = u.alt > 0 ? u.alt : v.def.alt;
  v.attackAlt = Math.min(v.def.attackAlt, v.cruiseAlt);
  v.floor = 0; v.sepLo = 0; v.sepHi = BIG; v.lowTimer = 0;
  v.falling = false; v.crashTimer = 0; v.left = false;
  // [C165] the planned path (planFirst / nextLeg): one leg of PATH_SEGS segments, allocated once
  v.path = new Float64Array(PATH_SEGS * SEG);
  v.pathN = 0; v.seg = 0; v.segS = 0; v.legBase = 0; v.done = 0;
  v.planNo = 0; v.lockNo = 0;
  v.legX = 0; v.legZ = 0; v.legYaw = 0; v.legCut = 0;
  v.offX = 0; v.offZ = 0; v.groupReach = 0; v.aimOff = 0;
  v.slotX = 0; v.slotZ = 0; v.formX = 0; v.formZ = 0; v.formTime = 0;
  const z = v.zone >= 0 ? plan.zones[v.zone] : null;
  v.aimX = v.runX = z ? z.x : 0;
  v.aimZ = v.runZ = z ? z.z : 0;
  // the group (plan.vehicles and sim.vehicles.list have the same order), the middle of its spawn points and the unit's
  // places in it: from left to right and from front to back as the spawn points lie, seen along the first heading
  const g = plan.groups[u.group], units = plan.vehicles;
  v.groupFirst = g.first;
  v.groupCount = g.count;
  v.midX = 0; v.midZ = 0;
  for (let i = g.first; i < g.first + g.count; i++) { v.midX += units[i].x / g.count; v.midZ += units[i].z / g.count; }
  const to = v.route && v.route.length > 0 ? v.route[0] : z;
  const yaw = to ? yawOf(to.x - v.midX, to.z - v.midZ) : u.yawDeg * DEG_TO_RAD;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  v.sideRank = 0; v.trailRank = 0;
  let before = true;   // units[i] comes before u (decides between equal places)
  for (let i = g.first; i < g.first + g.count; i++) {
    const o = units[i];
    if (o === u) { before = false; continue; }
    const side = -fz * (o.x - u.x) + fx * (o.z - u.z), ahead = fx * (o.x - u.x) + fz * (o.z - u.z);
    if (side < -PLACE_EPS || (side <= PLACE_EPS && before)) v.sideRank++;
    if (ahead > PLACE_EPS || (ahead >= -PLACE_EPS && before)) v.trailRank++;
  }
}

const _g = { x: 0, z: 0 };   // firstGoal's point

/** First goal of a fresh aircraft (route point, else its zone, else straight ahead) into _g */
function firstGoal(sim, v) {
  if (v.route && v.route.length > 0 && v.behavior !== AIR_BEHAVIOR.ORBIT) { _g.x = v.route[0].x; _g.z = v.route[0].z; return; }
  const z = v.zone >= 0 ? sim.campaign.plan.zones[v.zone] : null;
  if (z) { _g.x = z.x; _g.z = z.z; return; }
  _g.x = v.x - Math.sin(v.yaw) * 100; _g.z = v.z - Math.cos(v.yaw) * 100;
}

/** On its spawn point at cruise height, flying at its speed towards its first goal (vehicles.js placeVehicle, after it) */
export function placeAircraft(sim, v) {
  const A = sim.vehicles.air;
  v.y = v.prevY = groundAt(sim.world.arena, v.x, v.z) + v.cruiseAlt;
  v.vy = 0; v.pitch = v.prevPitch = 0; v.bank = v.prevBank = 0; v.roll = 0; v.turn = 0;
  v.speed = v.def.speed;
  v.phase = v.route && v.route.length > 0 ? AIR_PHASE.APPROACH : AIR_PHASE.RUN;
  v.passesLeft = v.passes > 0 ? v.passes : A.defaultPasses;
  v.floor = 0; v.sepLo = 0; v.sepHi = BIG; v.lowTimer = 0; v.aimOff = 0;
  v.planNo = 0; v.lockNo = 0; v.pathN = 0; v.seg = 0; v.segS = 0; v.legBase = 0; v.done = 0;   // [C165] planned on the first tick (planFirst)
  v.falling = false; v.crashTimer = 0; v.left = false;
  firstGoal(sim, v);
  v.yaw = v.prevYaw = v.turretYaw = v.prevTurretYaw = yawOf(_g.x - v.x, _g.z - v.z);
}

// ---------------------------------------------------------------------------------------------------------------- targets

/** Can aircraft v shoot at body o (a mech or a vehicle; an aircraft only with an anti-air weapon) */
function hostileFor(v, o) {
  if (!o.alive || o.offstage || o.team === v.team || !mayTarget(v, o) || hiddenFrom(o, v.team)) return false;
  return o.air === true ? v.def.antiAir : true;
}

/** Line of sight from aircraft v to (x, y, z) through the static world */
function airSees(sim, v, x, y, z) {
  return !castSegment(sim, v.x, v.y + v.def.aimY, v.z, x, y, z, TEAM.NONE, sim.scratchHit);
}

/**
 * [C165] Does a shot at the raid's ground point (_aim) land in the raid's zone: nothing in the way, or the first thing in the
 * way stands in the zone itself (the defended object on the very raid point, the mirror of W2, must not shield itself)
 */
function strafeLands(sim, v) {
  if (airSees(sim, v, _aim.x, _aim.y + 0.5, _aim.z)) return true;
  const z = sim.campaign.plan.zones[v.zone], hit = sim.scratchHit;
  const dx = hit.x - z.x, dz = hit.z - z.z;
  return z.circle ? dx * dx + dz * dz <= z.r * z.r : Math.abs(dx) <= z.hw && Math.abs(dz) <= z.hd;
}

const mechAimY = (sim, m) => m.def.aimY + groundAt(sim.world.arena, m.x, m.z) + m.alt;

/**
 * Target choice (every thinkSeconds): the nearest hostile body in sight range and line of sight - on a raid only near its
 * raid's zone (raidTargetRadius), on an orbit near the zone (1.5 x orbitRadius). A bomber (no guns) never picks one.
 * [C165] A locked run (lockAim) keeps its target as long as it is one.
 */
function chooseAirTarget(sim, v, A) {
  if (v.behavior === AIR_BEHAVIOR.RAID && v.phase === AIR_PHASE.RUN && v.lockNo === v.planNo) {
    const t = targetOf(sim, v);
    if (t !== null && hostileFor(v, t) && (t.air === true || nearZone(sim, v, A, t))) return;
  }
  v.targetKind = TK_NONE; v.target = -1;
  if (!v.def.guns) return;
  const range = v.def.sight * sim.vehicles.sightShare;
  let cx = v.x, cz = v.z, cr = BIG;   // the area the target must be in
  if (v.behavior === AIR_BEHAVIOR.RAID && v.phase !== AIR_PHASE.LEAVE && v.zone >= 0) {
    const z = sim.campaign.plan.zones[v.zone];
    cx = z.x; cz = z.z; cr = A.raidTargetRadius;
  } else if (v.behavior === AIR_BEHAVIOR.ORBIT && v.zone >= 0) {
    const z = sim.campaign.plan.zones[v.zone];
    cx = z.x; cz = z.z; cr = A.orbitRadius * 1.5;
  }
  let best = BIG;
  const mechs = sim.mechs;
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    if (!hostileFor(v, m)) continue;
    if ((m.x - cx) * (m.x - cx) + (m.z - cz) * (m.z - cz) > cr * cr) continue;
    const d = (m.x - v.x) * (m.x - v.x) + (m.z - v.z) * (m.z - v.z);
    if (d > range * range || d >= best) continue;
    if (!airSees(sim, v, m.x, mechAimY(sim, m), m.z)) continue;
    best = d; v.targetKind = TK_MECH; v.target = i;
  }
  const list = sim.vehicles.list;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o === v || !hostileFor(v, o)) continue;
    if ((o.x - cx) * (o.x - cx) + (o.z - cz) * (o.z - cz) > cr * cr && o.air !== true) continue;   // aircraft: anywhere
    const d = (o.x - v.x) * (o.x - v.x) + (o.z - v.z) * (o.z - v.z);
    if (d > range * range || d >= best) continue;
    if (!airSees(sim, v, o.x, o.y + o.def.aimY, o.z)) continue;
    best = d; v.targetKind = TK_VEHICLE; v.target = i;
  }
}

const targetOf = (sim, v) => (v.targetKind === TK_MECH ? sim.mechs[v.target] : v.targetKind === TK_VEHICLE ? sim.vehicles.list[v.target] : null);

// ---------------------------------------------------------------------------------------------------------------- path
//
// [C165] An aircraft does not steer at a point: it follows a planned path of straight lines and wide arcs. The path is the
// GROUP's (it starts at the middle of the group's spawn points and runs over the aim point of the run); every unit flies the
// same path moved by its own ground vector (offX, offZ), constant once the group has formed up (formUp, the first
// formUpSeconds). So the whole group banks and turns at once, its shape and distances never change and nobody crosses
// anybody. A path is planned leg by leg:
//   raid    first leg = spawn -> over the aim point; return leg = egress line, one arc, run-in line over the aim point again
//           (the arc ends where the nose points at it); leave leg = egress line, one arc, line out over the edge
//   patrol  (and a raid's approach route) = line to the corner's fillet, the fillet arc
//   orbit   = the tangent line to the circle, then the circle for good
// The first unit of a group that needs a new leg plans it (planNo), the others copy it, so all of them fly the same one.

const SEG = 6;                // numbers per path segment in v.path: x, z, yaw of its start, length, curvature (1/m, + = left), s0
const PATH_SEGS = 3;          // segments of one leg
const ENDLESS = 1e7;          // m: length of the orbit's arc
const EGRESS_TRIES = 3;       // egress lengths tried between egressDistance and minEgressDistance
const EGRESS_SHORT = 2;       // more, shorter ones by the same step when those all leave the map (a target right at its edge)
const ARC_SAMPLES = 12;       // points of a planned arc tested against the edge of the map
const LEAVE_STEPS = 8;        // headings tried per side for the way out (half a circle)
const PLAN_STEP = 16;         // m between the points of a candidate path tested for obstacles
// cost of a candidate path in metres of detour: per m it would fly outside the map's margin, per m it cannot climb in time
// over an obstacle, per m an obstacle forces it above its cruise height
const OUTSIDE_COST = 1000, BLOCKED_COST = 100, HIGH_COST = 6;
const MIN_ARC = 0.05;         // rad: an arc whose end moved behind the aircraft ends this far ahead
const SHARP_CORNER = 2.6;     // rad: a route corner this sharp has no fillet, it is flown as a wide loop

const _e = { x: 0, z: 0, yaw: 0 };   // a pose on the path (segAt, pathAt)
const _t = { s: 0, e: 0, yaw: 0 };   // the unit against its segment (project): progress, metres right of it, its heading

function setSeg(P, i, x, z, yaw, len, curv, s0) {
  const o = i * SEG;
  P[o] = x; P[o + 1] = z; P[o + 2] = yaw; P[o + 3] = len; P[o + 4] = curv; P[o + 5] = s0;
}

/** Pose at progress s of segment i into _e */
function segAt(P, i, s) {
  const o = i * SEG;
  const yaw = P[o + 2], k = P[o + 4];
  if (k === 0) {
    _e.x = P[o] - Math.sin(yaw) * s; _e.z = P[o + 1] - Math.cos(yaw) * s; _e.yaw = yaw;
    return;
  }
  const to = yaw + k * s;
  _e.x = P[o] + (Math.cos(to) - Math.cos(yaw)) / k;
  _e.z = P[o + 1] - (Math.sin(to) - Math.sin(yaw)) / k;
  _e.yaw = wrapAngle(to);
}

/** Pose `ahead` metres further along v's path into _e (straight on past its end); returns the curvature there */
function pathAt(v, ahead) {
  const P = v.path;
  let i = v.seg, s = v.segS + ahead;
  while (i + 1 < v.pathN && s > P[i * SEG + 3]) { s = s - P[i * SEG + 3] + P[(i + 1) * SEG + 5]; i++; }
  const len = P[i * SEG + 3];
  if (s <= len) { segAt(P, i, s); return P[i * SEG + 4]; }
  segAt(P, i, len);
  _e.x -= Math.sin(_e.yaw) * (s - len); _e.z -= Math.cos(_e.yaw) * (s - len);
  return 0;
}

/** Where v is on its current segment, into _t (v.segS = the last progress: which way round an arc) */
function project(v) {
  const P = v.path, o = v.seg * SEG;
  const px = v.x - v.offX, pz = v.z - v.offZ;
  const yaw = P[o + 2], k = P[o + 4];
  if (k === 0) {
    const dx = px - P[o], dz = pz - P[o + 1];
    _t.s = -Math.sin(yaw) * dx - Math.cos(yaw) * dz;
    _t.e = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
    _t.yaw = yaw;
    return;
  }
  const side = k > 0 ? 1 : -1;
  const rx = (px - (P[o] - Math.cos(yaw) / k)) * side, rz = (pz - (P[o + 1] + Math.sin(yaw) / k)) * side;   // to the right of the arc's heading
  const at = Math.atan2(-rz, rx);
  _t.s = v.segS + angleDiff(yaw + k * v.segS, at) / k;
  _t.e = (Math.hypot(rx, rz) - side / k) * side;
  _t.yaw = at;
}

/** Radius (m) of v's planned arcs */
const turnRadius = (v, A) => v.def.speed / (v.def.turnRate * A.turnShare);

/** Angle (rad, > 0) of the arc round (cx, cz) from heading yaw to the side (1 left, -1 right) until the nose points at (tx, tz) */
function turnBack(cx, cz, yaw, side, R, tx, tz) {
  const dx = tx - cx, dz = tz - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 <= R * R * 1.05) return Math.PI;
  const to = yawOf(dx, dz) + side * Math.atan2(R, Math.sqrt(d2 - R * R));
  const a = side * angleDiff(yaw, wrapAngle(to));
  return a > 0 ? a : a + 2 * Math.PI;
}

/** Farthest |x| / |z| of the arc from (x, z, yaw) to the side over angle a */
function arcReach(x, z, yaw, side, R, a) {
  let far = 0;
  for (let k = 0; k <= ARC_SAMPLES; k++) {
    const to = yaw + side * a * (k / ARC_SAMPLES);
    const px = x + (Math.cos(to) - Math.cos(yaw)) * R * side, pz = z - (Math.sin(to) - Math.sin(yaw)) * R * side;
    far = Math.max(far, Math.abs(px), Math.abs(pz));
  }
  return far;
}

/** Metres from (x, z) along yaw to the edge of the square of half size lim (0 = already out) */
function edgeDistance(x, z, yaw, lim) {
  const dx = -Math.sin(yaw), dz = -Math.cos(yaw);
  const tx = dx > EPS ? (lim - x) / dx : dx < -EPS ? (-lim - x) / dx : BIG;
  const tz = dz > EPS ? (lim - z) / dz : dz < -EPS ? (-lim - z) / dz : BIG;
  return Math.max(0, Math.min(tx, tz));
}

/** A unit of v's group (spawned with it) whose leg is plan n and, with locked, whose run is locked; null = none */
function mateWith(sim, v, n, locked) {
  const list = sim.vehicles.list;
  for (let i = v.groupFirst; i < v.groupFirst + v.groupCount; i++) {
    const m = list[i];
    if (m !== v && m.spawnTick === v.spawnTick && m.planNo === n && (!locked || m.lockNo === n)) return m;
  }
  return null;
}

/** Copies the leg of group mate m (its path, aim point and - when locked - target) */
function copyLeg(v, m) {
  for (let i = 0; i < m.pathN * SEG; i++) v.path[i] = m.path[i];
  v.pathN = m.pathN;
  v.aimX = m.aimX; v.aimZ = m.aimZ;
  v.lockNo = m.lockNo;
  if (v.lockNo === v.planNo) { v.targetKind = m.targetKind; v.target = m.target; }
}

/** Is body o near the raid's zone (a target of its runs) */
function nearZone(sim, v, A, o) {
  const z = sim.campaign.plan.zones[v.zone];
  return (o.x - z.x) * (o.x - z.x) + (o.z - z.z) * (o.z - z.z) <= A.raidTargetRadius * A.raidTargetRadius;
}

/**
 * Picks the aim point of the next run into v.aimX / aimZ: the raid zone's centre; a fighter's is moved towards the hostile
 * ground body nearest to it (at most runAimRadius from the centre), which becomes the target of the run. Locks the run.
 */
function lockAim(sim, v, A) {
  const z = sim.campaign.plan.zones[v.zone];
  v.aimX = z.x; v.aimZ = z.z;
  v.targetKind = TK_NONE; v.target = -1;
  v.lockNo = v.planNo;
  if (!v.def.guns || v.def.weapons[0].bomb) return;
  let best = BIG;
  const mechs = sim.mechs;
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    if (!hostileFor(v, m) || !nearZone(sim, v, A, m)) continue;
    const d = (m.x - v.x) * (m.x - v.x) + (m.z - v.z) * (m.z - v.z);
    if (d < best) { best = d; v.targetKind = TK_MECH; v.target = i; }
  }
  const list = sim.vehicles.list;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o.air === true || !hostileFor(v, o) || !nearZone(sim, v, A, o)) continue;
    const d = (o.x - v.x) * (o.x - v.x) + (o.z - v.z) * (o.z - v.z);
    if (d < best) { best = d; v.targetKind = TK_VEHICLE; v.target = i; }
  }
  const t = targetOf(sim, v);
  if (t === null) return;
  const dx = t.x - z.x, dz = t.z - z.z;
  const far = Math.hypot(dx, dz);
  const share = far > A.runAimRadius ? A.runAimRadius / far : 1;
  v.aimX = z.x + dx * share; v.aimZ = z.z + dz * share;
}

/** The unit's own raid point: the aim point moved by its place in the group */
function setRun(v) {
  v.runX = v.aimX + v.slotX; v.runZ = v.aimZ + v.slotZ;
}

/** Straight line from (x, z) over the aim point as segment i, the last one of the leg */
function lineToAim(v, i, x, z) {
  const dx = v.aimX - x, dz = v.aimZ - z;
  setSeg(v.path, i, x, z, yawOf(dx, dz), Math.hypot(dx, dz), 0, 0);
  v.pathN = i + 1;
}

/** Highest obstacle top (m) over the square of half size grow round (x, z); 0 = none */
function topNear(sim, x, z, grow) {
  const arena = sim.world.arena;
  const obs = arena.obstacles, over = arena.overheads, grid = arena.obstacleGrid;
  const minX = x - grow, maxX = x + grow, minZ = z - grow, maxZ = z + grow;
  // [C138 QA] only the static boxes at the point (grid) + the appended ones; [C165] + the overhead parts
  const n = grid ? gatherStatic(grid, minX, minZ, maxX, maxZ) : 0;
  const from = grid ? grid.staticCount : 0;
  const walk = n + obs.length - from;
  const total = walk + (over ? over.length : 0);
  let top = 0;
  for (let j = 0; j < total; j++) {
    const o = j < n ? obs[grid.found[j]] : j < walk ? obs[from + j - n] : over[j - walk];
    if (o.maxY <= top || o.maxX < minX || o.minX > maxX || o.maxZ < minZ || o.minZ > maxZ) continue;   // a box test is enough here
    top = o.maxY;
  }
  return top;
}

/** What the leg in v.path costs because of the obstacles under it (m of detour; the group's width counts) */
function obstacleCost(sim, v, A) {
  const P = v.path;
  const grow = v.def.radius + v.groupReach, rise = A.climbRate * A.climbShare / v.def.speed;
  let flown = 0, high = 0, blocked = 0;
  for (let i = 0; i < v.pathN; i++) {
    const len = P[i * SEG + 3];
    for (let s = 0; s < len; s += PLAN_STEP) {
      segAt(P, i, s);
      const top = topNear(sim, _e.x, _e.z, grow);
      if (top <= 0) continue;
      const need = top + A.clearance - v.def.bellyY;
      high = Math.max(high, need - v.cruiseAlt);
      blocked = Math.max(blocked, need - v.y - rise * (flown + s));
    }
    flown += len;
  }
  return high * HIGH_COST + blocked * BLOCKED_COST;
}

/** Writes the return leg from (ax, az): egress `far` m on heading yaw, the arc to the side until the nose points at zone z */
function setReturn(v, ax, az, yaw, far, side, R, z) {
  const P = v.path;
  const ex = ax - Math.sin(yaw) * far, ez = az - Math.cos(yaw) * far;
  const turn = turnBack(ex - Math.cos(yaw) * R * side, ez + Math.sin(yaw) * R * side, yaw, side, R, z.x, z.z);
  setSeg(P, 0, ax, az, yaw, far, 0, 0);
  setSeg(P, 1, ex, ez, yaw, turn * R, side / R, 0);
  segAt(P, 1, turn * R);
  v.aimX = z.x; v.aimZ = z.z;
  lineToAim(v, 2, _e.x, _e.z);
}

/** Return leg after a pass: of both sides and a few egress lengths the cheapest (inside the map's margin, low obstacles) */
function planReturn(sim, v, A) {
  const P = v.path;
  const yaw = P[(v.pathN - 1) * SEG + 2], R = turnRadius(v, A);
  const ax = v.aimX, az = v.aimZ;
  const z = sim.campaign.plan.zones[v.zone];
  const lim = sim.world.arena.half + A.edgeMargin - A.edgeReserve - v.groupReach;
  let best = BIG, far = A.egressDistance, side = 1;
  for (let k = 0; k <= EGRESS_TRIES || (best >= OUTSIDE_COST && k <= EGRESS_TRIES + EGRESS_SHORT); k++) {
    const d = lerp(A.egressDistance, A.minEgressDistance, k / EGRESS_TRIES);
    for (let s = -1; s <= 1; s += 2) {
      setReturn(v, ax, az, yaw, d, s, R, z);
      const reach = arcReach(P[SEG], P[SEG + 1], yaw, s, R, P[SEG + 3] / R);
      const cost = Math.max(0, reach - lim) * OUTSIDE_COST + obstacleCost(sim, v, A) + A.egressDistance - d + reach / lim;   // equal: the inner side
      if (cost < best) { best = cost; far = d; side = s; }
    }
  }
  setReturn(v, ax, az, yaw, far, side, R, z);
}

/** Near the end of the return arc: the aim point of the coming run is chosen now and the arc ends where the nose points at it */
function lockRun(sim, v, A) {
  const m = mateWith(sim, v, v.planNo, true);
  if (m !== null && m.pathN === v.pathN) { copyLeg(v, m); setRun(v); return; }
  lockAim(sim, v, A);
  const P = v.path, o = SEG;   // segment 1
  const yaw = P[o + 2], k = P[o + 4];
  const side = k > 0 ? 1 : -1, R = side / k;
  const at = wrapAngle(yaw + k * v.segS);
  let more = turnBack(P[o] - Math.cos(yaw) / k, P[o + 1] + Math.sin(yaw) / k, at, side, R, v.aimX, v.aimZ);
  if (more >= Math.PI) more = MIN_ARC;   // it would have to go round again: end the arc, the run-in line takes up the rest
  P[o + 3] = v.segS + Math.max(more, MIN_ARC) * R;
  segAt(P, 1, P[o + 3]);
  lineToAim(v, 2, _e.x, _e.z);
  setRun(v);
}

/** Writes the leave leg from (ax, az): `far` m on heading yaw, an arc of `turn` rad to the side, then straight out to the edge */
function setLeave(v, ax, az, yaw, far, turn, side, R, edge) {
  const P = v.path;
  setSeg(P, 0, ax, az, yaw, far, 0, 0);
  setSeg(P, 1, ax - Math.sin(yaw) * far, az - Math.cos(yaw) * far, yaw, turn * R, turn > 0 ? side / R : 0, 0);
  segAt(P, 1, turn * R);
  setSeg(P, 2, _e.x, _e.z, _e.yaw, edgeDistance(_e.x, _e.z, _e.yaw, edge), 0, 0);
  v.pathN = 3;
}

/** The way out after the last pass: the shortest over low obstacles of the headings one arc away */
function planLeave(sim, v, A) {
  const P = v.path;
  const yaw = P[(v.pathN - 1) * SEG + 2], R = turnRadius(v, A);
  const ax = v.aimX, az = v.aimZ;
  const edge = sim.world.arena.half + A.edgeMargin - A.leaveMargin;
  const far = Math.min(A.leaveEgressDistance, edgeDistance(ax, az, yaw, edge));
  let best = BIG, turn = 0, side = 1;
  for (let k = 0; k <= LEAVE_STEPS; k++) {
    const a = Math.PI * (k / LEAVE_STEPS);
    for (let s = -1; s <= 1; s += 2) {
      setLeave(v, ax, az, yaw, far, a, s, R, edge);
      const reach = arcReach(P[SEG], P[SEG + 1], yaw, s, R, a);
      const cost = a * R + P[2 * SEG + 3] + Math.max(0, reach - edge) * OUTSIDE_COST + obstacleCost(sim, v, A);
      if (cost < best) { best = cost; turn = a; side = s; }
    }
  }
  setLeave(v, ax, az, yaw, far, turn, side, R, edge);
}

/** Leg of a route (a raid's approach, a patrol): from corner (legX, legZ) to route point routeIndex, round it towards (nx, nz) */
function planRoute(v, A, nx, nz) {
  const p = v.route[v.routeIndex], R = turnRadius(v, A);
  const dx = p.x - v.legX, dz = p.z - v.legZ;
  const d = Math.hypot(dx, dz);
  const yaw = d > 1 ? yawOf(dx, dz) : v.legYaw;
  const a = Math.hypot(nx - p.x, nz - p.z) > 1 ? angleDiff(yaw, yawOf(nx - p.x, nz - p.z)) : 0;
  const turn = Math.abs(a);
  let cut = turn < SHARP_CORNER ? R * Math.tan(turn / 2) : R;   // the fillet starts this far before the corner
  cut = Math.min(cut, d * 0.5);
  setSeg(v.path, 0, v.legX, v.legZ, yaw, Math.max(d - cut, v.legCut), 0, v.legCut);
  v.pathN = 1;
  if (turn > MIN_ARC) {
    setSeg(v.path, 1, p.x + Math.sin(yaw) * cut, p.z + Math.cos(yaw) * cut, yaw, turn * R, a > 0 ? 1 / R : -1 / R, 0);
    v.pathN = 2;
  }
  v.legX = p.x; v.legZ = p.z; v.legCut = cut;
  v.legYaw = wrapAngle(yaw + a);
}

/** The route leg to routeIndex of a patrol (goes round) or a raid's approach (then the raid zone) */
function nextRouteLeg(sim, v, A) {
  const pts = v.route, n = pts.length;
  if (v.behavior === AIR_BEHAVIOR.RAID && v.routeIndex + 1 >= n) {
    const z = sim.campaign.plan.zones[v.zone];
    planRoute(v, A, z.x, z.z);
  } else planRoute(v, A, pts[(v.routeIndex + 1) % n].x, pts[(v.routeIndex + 1) % n].z);
}

/** Circle round (x, z) from (legX, legZ): the tangent line, then the arc for good; every unit of a group the same way round */
function planOrbit(v, A, x, z) {
  const R = Math.max(A.orbitRadius, v.def.speed / (v.def.turnRate * A.maxTurnShare));
  const side = v.groupFirst % 2 === 0 ? 1 : -1;
  const dx = x - v.legX, dz = z - v.legZ;
  const d = Math.hypot(dx, dz);
  if (d > R * 1.05) {
    const yaw = wrapAngle(yawOf(dx, dz) - side * Math.asin(R / d));
    const len = Math.sqrt(d * d - R * R);
    setSeg(v.path, 0, v.legX, v.legZ, yaw, len, 0, 0);
    segAt(v.path, 0, len);
    setSeg(v.path, 1, _e.x, _e.z, yaw, ENDLESS, side / R, 0);
    v.pathN = 2;
    return;
  }
  const ux = d > 1 ? -dx / d : 1, uz = d > 1 ? -dz / d : 0;   // inside the circle: join it straight out from the centre
  setSeg(v.path, 0, x + ux * R, z + uz * R, Math.atan2(-uz * side, ux * side), ENDLESS, side / R, 0);
  v.pathN = 1;
}

/** Distance (m) between neighbours of v's group along the first heading (runSpacing is the one across it) */
function trailStep(v, A) {
  const need = v.def.radius * 2 + A.formationGap;
  return Math.sqrt(Math.max(0, need * need - A.runSpacing * A.runSpacing));
}

/** First leg, place in the group; the aircraft then already flies on it (first tick after placeAircraft) */
function planFirst(sim, v, A) {
  const P = v.path;
  v.planNo = 1;
  v.legX = v.midX; v.legZ = v.midZ; v.legYaw = v.yaw; v.legCut = 0;
  const routed = v.route !== null && v.route.length > (v.behavior === AIR_BEHAVIOR.RAID ? 0 : 1);
  if (v.behavior === AIR_BEHAVIOR.RAID && !routed) {
    const m = mateWith(sim, v, 1, true);
    if (m !== null) copyLeg(v, m);
    else { lockAim(sim, v, A); lineToAim(v, 0, v.midX, v.midZ); }
    v.phase = AIR_PHASE.RUN;
  } else if (v.behavior !== AIR_BEHAVIOR.ORBIT && routed) nextRouteLeg(sim, v, A);
  else if (v.behavior === AIR_BEHAVIOR.PATROL && v.route !== null && v.route.length === 1) planOrbit(v, A, v.route[0].x, v.route[0].z);
  else if (v.zone >= 0) planOrbit(v, A, sim.campaign.plan.zones[v.zone].x, sim.campaign.plan.zones[v.zone].z);
  else planOrbit(v, A, v.midX, v.midZ);
  // the unit's place: across the first heading by its side rank, along it by its order there; fixed in the world
  const yaw = P[2], fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const half = (v.groupCount - 1) / 2, step = trailStep(v, A);
  const side = (v.sideRank - half) * A.runSpacing, along = (half - v.trailRank) * step;
  v.slotX = -fz * side + fx * along; v.slotZ = fx * side + fz * along;
  v.formX = v.x - v.midX - v.slotX; v.formZ = v.z - v.midZ - v.slotZ; v.formTime = 0;   // it starts where it spawned (formUp)
  v.offX = v.slotX + v.formX; v.offZ = v.slotZ + v.formZ;
  v.groupReach = half * Math.hypot(A.runSpacing, step);
  setRun(v);
  v.seg = 0; v.segS = 0; v.legBase = 0;
  project(v);
  v.segS = v.done = _t.s;
  v.yaw = v.prevYaw = v.turretYaw = v.prevTurretYaw = wrapAngle(_t.yaw + joinAngle(_t.e, A));
}

/**
 * The group changes from the layout of its spawn points to its formation: every unit's offset moves straight and eased from
 * the one to the other in the same formUpSeconds, so neighbours do not cut in front of each other on the way
 */
function formUp(v, A, dt) {
  if (v.formTime >= A.formUpSeconds) return;
  v.formTime = Math.min(A.formUpSeconds, v.formTime + dt);
  const t = v.formTime / A.formUpSeconds, left = 1 - t * t * (3 - 2 * t);
  v.offX = v.slotX + v.formX * left; v.offZ = v.slotZ + v.formZ * left;
}

/** A leaving aircraft reached its exit: out of the match (offstage, not destroyed; v.left) */
function leaveMatch(sim, v) {
  v.alive = false;
  v.offstage = true;
  v.left = true;
  v.speed = 0;
  v.vy = 0;
  v.targetKind = TK_NONE; v.target = -1;
  v.burstLeft.fill(0);
}

/** The current leg is flown to its end: the next one by the behaviour; false = it left the match */
function nextLeg(sim, v, A) {
  if (v.behavior !== AIR_BEHAVIOR.RAID) {   // patrol (an orbit's leg never ends)
    if (v.route === null || v.route.length === 0) return true;
    v.routeIndex = (v.routeIndex + 1) % v.route.length;
    nextRouteLeg(sim, v, A);
    return true;
  }
  if (v.phase === AIR_PHASE.APPROACH) {
    v.routeIndex++;
    if (v.routeIndex < v.route.length) { nextRouteLeg(sim, v, A); return true; }
    v.planNo++;
    const mate = mateWith(sim, v, v.planNo, true);
    if (mate !== null) copyLeg(v, mate);
    else { lockAim(sim, v, A); lineToAim(v, 0, v.legX, v.legZ); v.path[5] = v.legCut; }
    setRun(v);
    v.phase = AIR_PHASE.RUN;
    return true;
  }
  if (v.phase === AIR_PHASE.LEAVE) { leaveMatch(sim, v); return false; }
  v.phase = AIR_PHASE.EGRESS;   // over its raid point: fly on, then turn for the next run or out
  v.passesLeft--;
  v.planNo++;
  const m = mateWith(sim, v, v.planNo, false);
  if (m !== null) copyLeg(v, m);
  else if (v.passesLeft > 0) planReturn(sim, v, A);
  else planLeave(sim, v, A);
  if (v.lockNo === v.planNo) setRun(v);
  return true;
}

/** Progress on the path: the next segment / leg when the current one is done, phases, the lock of a run; false = it left */
function advance(sim, v, A) {
  project(v);
  v.segS = _t.s;
  for (let guard = 0; guard < PATH_SEGS + 1 && v.segS >= v.path[v.seg * SEG + 3]; guard++) {
    const o = v.seg * SEG;
    v.legBase += v.path[o + 3] - v.path[o + 5];
    if (v.seg + 1 < v.pathN) {
      v.seg++;
      if (v.behavior === AIR_BEHAVIOR.RAID && v.phase === AIR_PHASE.EGRESS) {
        if (v.passesLeft <= 0) v.phase = AIR_PHASE.LEAVE;
        else if (v.seg === 2) v.phase = AIR_PHASE.RUN;
      }
    } else {
      if (!nextLeg(sim, v, A)) return false;
      v.seg = 0;
    }
    v.segS = v.path[v.seg * SEG + 5];
    project(v);
    v.segS = _t.s;
  }
  v.done = v.legBase + v.segS - v.path[v.seg * SEG + 5];
  if (v.phase === AIR_PHASE.EGRESS && v.seg === 1 && v.passesLeft > 0 && v.lockNo !== v.planNo
    && (v.path[SEG + 3] - v.segS) * Math.abs(v.path[SEG + 4]) <= A.runLock) lockRun(sim, v, A);
  if (v.phase === AIR_PHASE.LEAVE) {   // out over the edge (a unit at the outer side of its group: before the end of the path)
    const lim = sim.world.arena.half + A.edgeMargin - A.edgeReserve;
    if (Math.abs(v.x) >= lim || Math.abs(v.z) >= lim) { leaveMatch(sim, v); return false; }
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------- flight

/** Angle (rad, + = left) towards the path of an aircraft e metres right of it */
const joinAngle = (e, A) => clamp(Math.atan(e / A.joinDistance), -A.joinMax, A.joinMax);

/**
 * Speed (m/s) that keeps v in its place: the unit of the group that has flown the least of the common path keeps its full
 * speed, one that is ahead of it slows down (v.done: metres of the path flown)
 */
function paceSpeed(sim, v, A) {
  const list = sim.vehicles.list;
  let least = v.done;
  for (let i = v.groupFirst; i < v.groupFirst + v.groupCount; i++) {
    const m = list[i];
    if (m.alive && m.planNo > 0 && m.spawnTick === v.spawnTick && m.done < least) least = m.done;
  }
  return Math.max(v.def.speed + (least - v.done) * A.paceGain, v.def.speed * A.minSpeedShare);
}

/**
 * The small sideways move of a fighter's run-in line (m, + = right), eased in and out: after its target as that moves
 * (at most runTrack) and a little towards the middle of the group (at most runConverge), so the nose bears on the target longer
 */
function trackTarget(sim, v, A, dt) {
  let want = 0;
  if (v.phase === AIR_PHASE.RUN && v.lockNo === v.planNo && v.targetKind !== TK_NONE) {
    const t = targetOf(sim, v), yaw = v.path[v.seg * SEG + 2];
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    want = clamp(rx * (t.x - v.aimX) + rz * (t.z - v.aimZ), -A.runTrack, A.runTrack)
      - clamp(rx * v.offX + rz * v.offZ, -A.runConverge, A.runConverge);
  }
  v.aimOff = approach(v.aimOff, want, A.runTrackRate * dt);
}

/** The turn (share of the turn rate, + = left) that brings v onto its path and round its arcs; looks turnPreview ahead */
function wantTurn(sim, v, A) {
  const def = v.def;
  const ahead = v.speed * A.turnPreview;
  const e = _t.e - v.aimOff - Math.sin(angleDiff(_t.yaw, v.yaw)) * ahead;   // how far off the path it will be by then
  const curv = pathAt(v, ahead);
  const yaw = v.yaw + v.bank * def.turnRate * A.turnPreview;   // where the nose will be by then
  let share = (curv * v.speed + angleDiff(yaw, wrapAngle(_e.yaw + joinAngle(e, A))) * A.steerGain) / def.turnRate;
  const lim = sim.world.arena.half + A.edgeMargin - A.edgeReserve * 0.5;   // no plan goes here: turn back to the middle
  if (v.phase !== AIR_PHASE.LEAVE && ((v.x > lim && v.yaw < 0) || (v.x < -lim && v.yaw > 0)
    || (v.z > lim && Math.cos(v.yaw) < 0) || (v.z < -lim && Math.cos(v.yaw) > 0))) {
    share = angleDiff(v.yaw, yawOf(-v.x, -v.z)) > 0 ? 1 : -1;
  }
  return clamp(share, -A.maxTurnShare, A.maxTurnShare);
}

/** Height over the ground v wants now: attack height early enough to be level over the raid point, else cruise */
function wantAlt(sim, v, A, dt) {
  if (v.cruiseAlt <= v.attackAlt) return v.cruiseAlt;
  if (v.behavior === AIR_BEHAVIOR.RAID) {
    if (v.phase === AIR_PHASE.APPROACH || v.phase === AIR_PHASE.LEAVE || v.passesLeft <= 0) return v.cruiseAlt;
    let left = v.path[v.seg * SEG + 3] - v.segS;
    for (let i = v.seg + 1; i < v.pathN; i++) left += v.path[i * SEG + 3];
    const sink = (v.cruiseAlt - v.attackAlt) * v.def.speed / (A.climbRate * A.climbShare);
    return left <= A.levelDistance + sink ? v.attackAlt : v.cruiseAlt;
  }
  if (v.behavior !== AIR_BEHAVIOR.ORBIT) return v.cruiseAlt;
  v.lowTimer = v.targetKind !== TK_NONE ? A.orbitLowSeconds : Math.max(0, v.lowTimer - dt);   // low while it has a target, and a while after
  return v.lowTimer > 0 ? v.attackAlt : v.cruiseAlt;
}

/**
 * Lowest flight height (m, absolute) v may have now so that it clears every obstacle top under its way (path lookSeconds
 * ahead, + rules.clearance) with a gentle climb: a top still far ahead asks for less. 0 = nothing on the way.
 */
function obstacleFloor(sim, v) {
  const A = sim.vehicles.air;
  const speed = v.def.speed;
  const grow = v.def.radius + A.lookStep * 0.5;
  const slope = A.climbRate * A.climbShare / speed;
  const lead = grow + speed * (A.thinkSeconds + A.climbLead);   // the climb starts this much earlier
  const look = speed * A.lookSeconds;
  project(v);
  const off = _t.e;
  let floor = 0;
  for (let d = 0; d <= look; d += A.lookStep) {
    pathAt(v, d);
    const side = off * Math.exp(-d / A.joinDistance);   // still beside the path: the way there
    const top = topNear(sim, _e.x + v.offX + Math.cos(_e.yaw) * side, _e.z + v.offZ - Math.sin(_e.yaw) * side, grow);
    if (top > 0) floor = Math.max(floor, top + A.clearance - v.def.bellyY - slope * Math.max(0, d - lead));
  }
  return floor;
}

/**
 * Height limits v.sepLo / v.sepHi against aircraft of OTHER groups whose way comes close within separationSeconds (a group
 * keeps its own distances): the fighter makes way for a bomber, else the later unit for the earlier; over it when it is
 * higher, else under it.
 */
function separate(sim, v, A) {
  v.sepLo = 0; v.sepHi = BIG;
  const list = sim.vehicles.list;
  const vx = -Math.sin(v.yaw) * v.speed, vz = -Math.cos(v.yaw) * v.speed;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o.air !== true || !o.alive || o.offstage || (i >= v.groupFirst && i < v.groupFirst + v.groupCount)) continue;
    if (o.def.guns === v.def.guns ? i > v.index : o.def.guns) continue;   // o makes way
    const rx = o.x - v.x, rz = o.z - v.z;
    const wx = -Math.sin(o.yaw) * o.speed - vx, wz = -Math.cos(o.yaw) * o.speed - vz;
    const w2 = wx * wx + wz * wz;
    const t = w2 > EPS ? clamp(-(rx * wx + rz * wz) / w2, 0, A.separationSeconds) : 0;
    if (Math.hypot(rx + wx * t, rz + wz * t) >= v.def.radius + o.def.radius + A.separationGap) continue;
    const need = (v.def.height + o.def.height) * 0.5 + A.separationGap;
    const under = o.y - need;
    if (v.y >= o.y || under < groundAt(sim.world.arena, v.x, v.z) + v.attackAlt * A.separationLow) v.sepLo = Math.max(v.sepLo, o.y + need);
    else v.sepHi = Math.min(v.sepHi, under);
  }
}

/**
 * One tick of flight along the path: the bank follows the wanted turn with its own rate and acceleration, the turn follows
 * the bank, climbing has an acceleration too - nothing jumps. v.bank / v.turn = share of the type's turn rate (+ = left).
 */
function fly(sim, v, A, dt) {
  const def = v.def;
  const want = wantTurn(sim, v, A);
  v.roll = approach(v.roll, clamp((want - v.bank) * A.rollGain, -A.rollRate, A.rollRate), A.rollAccel * dt);
  v.bank = clamp(v.bank + v.roll * dt, -1, 1);
  v.turn += (v.bank - v.turn) * Math.min(1, dt / A.turnLag);
  v.yaw = wrapAngle(v.yaw + v.turn * def.turnRate * dt);
  v.turretYaw = v.yaw;
  v.speed = approach(v.speed, paceSpeed(sim, v, A), def.accel * A.paceAccelShare * dt);
  const step = v.speed * dt;
  const lim = sim.world.arena.half + A.edgeMargin;   // a safety net only: the planned paths stay inside
  v.x = clamp(v.x - Math.sin(v.yaw) * step, -lim, lim);
  v.z = clamp(v.z - Math.cos(v.yaw) * step, -lim, lim);
  v.odometer += step;
  const gy = groundAt(sim.world.arena, v.x, v.z);
  let wantY = Math.max(gy + wantAlt(sim, v, A, dt), v.floor, v.sepLo);
  if (v.sepLo === 0 && wantY > v.sepHi) wantY = Math.max(v.sepHi, v.floor);
  const climb = clamp((wantY - v.y) * A.climbGain, -A.climbRate, A.climbRate);
  v.vy = approach(v.vy, climb, A.climbAccel * dt);
  v.y += v.vy * dt;
  v.pitch = clamp(v.vy / A.climbRate, -1, 1);
}

// ---------------------------------------------------------------------------------------------------------------- weapons

const _aim = { x: 0, y: 0, z: 0, ok: false, dist: 0, ground: false };
const _muz = { x: 0, y: 0, z: 0 };

/** Aim of this tick: the target (led), else - a fighter on its raid run - the raid point on the ground (strafing) */
function airAim(sim, v, A, dt) {
  _aim.ok = false; _aim.ground = false;
  const t = targetOf(sim, v);
  if (t && hostileFor(v, t)) {
    let x = t.x, z = t.z;
    const y = v.targetKind === TK_MECH ? mechAimY(sim, t) : t.y + t.def.aimY;
    const w = v.def.weapons[0];
    const dist = Math.hypot(x - v.x, y - v.y, z - v.z);
    if (w && A.leadShare > 0 && dt > 0 && !w.bomb) {
      const flight = dist / w.projectileSpeed;
      x += ((t.x - t.prevX) / dt) * flight * A.leadShare;
      z += ((t.z - t.prevZ) / dt) * flight * A.leadShare;
    }
    _aim.x = x; _aim.y = y; _aim.z = z; _aim.dist = dist; _aim.ok = true;
    return;
  }
  if (t) { v.targetKind = TK_NONE; v.target = -1; }
  if (v.behavior === AIR_BEHAVIOR.RAID && v.phase === AIR_PHASE.RUN && v.zone >= 0) {
    // [C165] strafing: between the aim point and the unit's own raid point (strafeShare)
    _aim.x = v.aimX + v.offX * A.strafeShare; _aim.z = v.aimZ + v.offZ * A.strafeShare;
    _aim.y = groundAt(sim.world.arena, _aim.x, _aim.z);
    _aim.dist = Math.hypot(_aim.x - v.x, _aim.y - v.y, _aim.z - v.z);
    _aim.ok = true; _aim.ground = true;
  }
}

/** Nose muzzle of aircraft v into _muz */
function noseOf(v) {
  _muz.x = v.x - Math.sin(v.yaw) * v.def.muzzleFwd;
  _muz.z = v.z - Math.cos(v.yaw) * v.def.muzzleFwd;
  _muz.y = v.y + v.def.muzzleY;
}

/** One gun / missile shot of weapon k at the aim (VEHICLE_FIRE) */
function fireGun(sim, v, k) {
  const w = v.def.weapons[k];
  noseOf(v);
  const p = sim.fireProjectile(_muz.x, _muz.y, _muz.z, _aim.x - _muz.x, _aim.y - _muz.y, _aim.z - _muz.z, w, v.team, -1);
  if (p) {
    p.splash = w.splash;
    p.air = true;   // [C97] raid objectives count what aircraft drop / fire into their zone (campaign.js raidHit)
    if (w.homing && v.targetKind !== TK_NONE) {
      p.target = v.targetKind === TK_VEHICLE ? VEHICLE_LOCK + v.target : v.target;
      p.turnRate = w.turnRate;
      p.maxSpeed = w.projectileSpeed;
    }
  }
  sim.events.push(EV.VEHICLE_FIRE, v.index, k, w.kind === WEAPON_KIND.missile ? 1 : 0, _muz.x, _muz.y, _muz.z);
}

/** Seconds a bomb released now (with the aircraft's climb / sink) falls to the ground under (x, z) */
function fallTime(sim, v, A, x, z) {
  const h = Math.max(0.5, v.y + v.def.bellyY - groundAt(sim.world.arena, x, z));
  return (v.vy + Math.sqrt(v.vy * v.vy + 2 * A.bombGravity * h)) / A.bombGravity;
}

/** One bomb of weapon k from the belly with the aircraft's velocity, ballistic (BOMB event) */
function dropBomb(sim, v, A, k) {
  const w = v.def.weapons[k];
  const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
  let vx = fx * v.speed, vz = fz * v.speed;
  if (w.spread > 0) {   // sideways scatter of the release
    const side = sim.spreadRoll() * Math.tan(w.spread) * v.speed;
    vx += -fz * side; vz += fx * side;
  }
  const x = v.x, y = v.y + v.def.bellyY, z = v.z;
  const life = fallTime(sim, v, A, x + vx, z + vz) + A.bombLifeMargin;
  const p = sim.projectiles.spawn(x, y, z, vx, v.vy, vz, life, v.team, -1, w.damage, WEAPON_KIND.projectile);
  if (p) {
    p.dmgKind = w.damageKind;
    p.splash = w.splash;
    p.gravity = A.bombGravity;
    p.air = true;
    p.fx = w; p.fxId = p.id;   // [C88] visual only
  }
  sim.events.push(EV.AIRCRAFT_BOMB, v.index, k, 0, x, y, z);
}

/** Every weapon: cooldowns, bursts / salvos, forward arc, range, line of sight; bombs on the raid run */
function airWeapons(sim, v, A, dt) {
  const ws = v.def.weapons;
  // [C165] on a raid run the arc is wider: close over the target its bearing on the map swings away fast, while the shot itself
  // goes steeply down and only a little to the side
  const arc = v.behavior === AIR_BEHAVIOR.RAID && v.phase === AIR_PHASE.RUN ? A.runArc * 0.5 : 0;
  let clear = -1;  // line of sight of this tick, -1 = not checked yet
  for (let k = 0; k < ws.length; k++) {
    const w = ws[k];
    if (v.cooldown[k] > 0) v.cooldown[k] -= dt;
    if (v.burstLeft[k] > 0) {   // a burst / a bomb salvo goes on
      v.burstTimer[k] -= dt;
      if (v.burstTimer[k] > 0) continue;
      if (w.bomb) { dropBomb(sim, v, A, k); v.burstTimer[k] = A.bombBurstInterval; }
      else if (_aim.ok) { fireGun(sim, v, k); v.burstTimer[k] = sim.vehicles.rules.burstInterval; }
      else { v.burstLeft[k] = 0; continue; }
      v.burstLeft[k]--;
      continue;
    }
    if (v.cooldown[k] > 0) continue;
    if (w.bomb) {
      // on the raid run: release so the salvo centres on the raid point
      if (v.behavior !== AIR_BEHAVIOR.RAID || v.phase !== AIR_PHASE.RUN || v.zone < 0) continue;
      const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
      const dx = v.runX - v.x, dz = v.runZ - v.z;
      const along = fx * dx + fz * dz;
      const side = Math.abs(fx * dz - fz * dx);
      const drop = v.speed * fallTime(sim, v, A, v.runX, v.runZ) + (w.burst - 1) * 0.5 * v.speed * A.bombBurstInterval;
      if (along <= 0 || along > drop || side > Math.max(w.splash, A.runSpacing)) continue;
      dropBomb(sim, v, A, k);
      v.cooldown[k] = w.interval;
      v.burstLeft[k] = w.burst - 1;
      v.burstTimer[k] = A.bombBurstInterval;
      continue;
    }
    if (!_aim.ok || _aim.dist > w.range || _aim.dist < w.minRange) continue;
    if (!_aim.ground && v.targetKind === TK_VEHICLE && sim.vehicles.list[v.target].air === true && !w.air) continue;
    noseOf(v);
    if (Math.abs(angleDiff(v.yaw, yawOf(_aim.x - _muz.x, _aim.z - _muz.z))) > Math.max(w.halfArc, arc)) continue;
    if (clear < 0) clear = (_aim.ground ? strafeLands(sim, v) : airSees(sim, v, _aim.x, _aim.y, _aim.z)) ? 1 : 0;
    if (clear === 0) continue;
    fireGun(sim, v, k);
    v.cooldown[k] = w.interval;
    v.burstLeft[k] = w.burst - 1;
    v.burstTimer[k] = sim.vehicles.rules.burstInterval;
  }
}

// ---------------------------------------------------------------------------------------------------------------- tick

/** One tick of a living aircraft (vehicles.js stepVehicles; v.prev* already saved) */
export function stepAircraft(sim, v, dt) {
  const A = sim.vehicles.air;
  v.prevBank = v.bank; v.prevPitch = v.pitch;   // [C165] the view interpolates them
  if (v.planNo === 0) planFirst(sim, v, A);
  formUp(v, A, dt);
  v.thinkTimer -= dt;
  if (v.thinkTimer <= 0) {
    v.thinkTimer += A.thinkSeconds;
    chooseAirTarget(sim, v, A);
    v.floor = obstacleFloor(sim, v);
    separate(sim, v, A);
  }
  if (!advance(sim, v, A)) return;   // left the match this tick
  trackTarget(sim, v, A, dt);
  fly(sim, v, A, dt);
  airAim(sim, v, A, dt);
  airWeapons(sim, v, A, dt);
}

/** vehicles.js damageVehicle: a destroyed aircraft starts to fall (keeps its speed, sinks with crashGravity) */
export function shotDown(v) {
  v.falling = true;
  v.crashTimer = 0;
  v.speed = Math.max(v.speed, 0);
  v.vy = Math.min(v.vy, 0);
  v.targetKind = TK_NONE; v.target = -1;
}

// the crash blast as a projectile hit (ArenaSim.onProjectileHit: MISSILE_HIT, splash on mechs / vehicles, raid zone)
const _crashShot = { x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, life: 0, team: 0, owner: -1, damage: 0,
  kind: WEAPON_KIND.missile, id: 0, sx: 0, sz: 0, target: -1, turnRate: 0, accel: 0, maxSpeed: 0, drain: 0, dmgKind: 0,
  reflected: false, splash: 0, gravity: 0, air: true, fx: null, fxId: 0 };
const _crashHit = createHit();

/** Is (x, y, z) inside an obstacle box (a roof the wreck lands on); its top into _top, else -1 */
function roofUnder(sim, x, y, z) {
  const obs = sim.world.arena.obstacles;
  // [C138 QA] only the static boxes at the point (grid, ids ascending) + the appended ones: the same first match
  const grid = sim.world.arena.obstacleGrid;
  const n = grid ? gatherStatic(grid, x, z, x, z) : 0;
  const from = grid ? grid.staticCount : 0;
  const total = n + obs.length - from;
  for (let j = 0; j < total; j++) {
    const o = obs[j < n ? grid.found[j] : from + j - n];
    if (x < o.minX || x > o.maxX || z < o.minZ || z > o.maxZ) continue;
    const top = o.maxY;
    if (y <= top) return top;
  }
  return -1;
}

/** One tick of a falling (shot-down) aircraft: on, down; on the ground / a roof / after crashSeconds = crash (CRASH) */
export function stepFalling(sim, v, dt) {
  const A = sim.vehicles.air;
  v.crashTimer += dt;
  v.prevBank = v.bank; v.prevPitch = v.pitch;
  v.vy -= A.crashGravity * dt;
  v.speed = approach(v.speed, v.def.speed * A.minSpeedShare, v.def.accel * dt);
  v.x += -Math.sin(v.yaw) * v.speed * dt;
  v.z += -Math.cos(v.yaw) * v.speed * dt;
  const lim = sim.world.arena.half + A.edgeMargin;
  v.x = clamp(v.x, -lim, lim);
  v.z = clamp(v.z, -lim, lim);
  v.y += v.vy * dt;
  v.pitch = clamp(v.vy / A.climbRate, -1, 1);
  const gy = groundAt(sim.world.arena, v.x, v.z);
  const roof = roofUnder(sim, v.x, v.y + v.def.bellyY, v.z);
  const floor = Math.max(gy, roof);
  if (v.y + v.def.bellyY > floor && v.crashTimer < A.crashSeconds) return;
  v.y = floor - v.def.bellyY;
  v.falling = false;
  v.speed = 0; v.vy = 0;
  sim.events.push(EV.AIRCRAFT_CRASH, v.index, 0, 0, v.x, floor, v.z);
  if (A.crashDamage > 0 && A.crashSplash > 0) {
    const p = _crashShot;
    p.x = p.px = p.sx = v.x; p.y = p.py = floor; p.z = p.pz = p.sz = v.z;
    p.team = v.team; p.damage = A.crashDamage; p.splash = A.crashSplash;
    const h = _crashHit;
    h.t = 0; h.surface = SURFACE.GROUND; h.index = -1; h.zone = -1; h.x = v.x; h.y = floor; h.z = v.z;
    sim.onProjectileHit(p, h);
  }
}

// ---------------------------------------------------------------------------------------------------------------- flak

/**
 * Proximity fuse (projectiles.js, a shot that hit nothing this tick): a straight shot with splash (flak, rockets; not a
 * ballistic shell) passing within proximityRadius (+ the body's radius x proximityBodyShare) of an enemy aircraft's centre
 * bursts there - hit = that aircraft (zone 0) at the closest point of the segment. True when it burst.
 */
export function proximityBurst(sim, p, x1, y1, z1, hit) {
  const V = sim.vehicles;
  if (!V || !(V.airCount > 0) || !(p.splash > 0) || p.gravity > 0 || p.team === TEAM.MONSTERS) return false;
  const A = V.air;
  const x0 = p.x, y0 = p.y, z0 = p.z;
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  const len2 = dx * dx + dy * dy + dz * dz;
  const list = V.list;
  let best = BIG, bi = -1, bt = 0;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (v.air !== true || !v.alive || v.offstage || v.team === p.team || v.invulnerable || v.neutral) continue;
    const cy = v.y + v.def.aimY;
    let t = len2 > EPS ? ((v.x - x0) * dx + (cy - y0) * dy + (v.z - z0) * dz) / len2 : 0;
    t = clamp(t, 0, 1);
    const qx = x0 + dx * t - v.x, qy = y0 + dy * t - cy, qz = z0 + dz * t - v.z;
    const d2 = qx * qx + qy * qy + qz * qz;
    const r = A.proximityRadius + v.def.radius * A.proximityBodyShare;
    if (d2 <= r * r && d2 < best) { best = d2; bi = i; bt = t; }
  }
  if (bi < 0) return false;
  hit.t = bt;
  hit.surface = SURFACE.VEHICLE;
  hit.index = bi;
  hit.zone = 0;
  hit.x = x0 + dx * bt; hit.y = y0 + dy * bt; hit.z = z0 + dz * bt;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------- queries

/** Enemy aircraft of the player in the air now (HUD raid line) */
export function raidersAlive(sim) {
  const V = sim.vehicles;
  if (!V || !(V.airCount > 0)) return 0;
  let n = 0;
  for (let i = 0; i < V.list.length; i++) {
    const v = V.list[i];
    if (v.air === true && v.alive && !v.offstage && v.team === TEAM_ENEMY) n++;
  }
  return n;
}

/** Adds an aircraft's air fields to a state hash (vehicles.js hashVehicles) */
export function hashAircraft(v, add) {
  add(v.y); add(v.vy); add(v.phase); add(v.passesLeft); add(v.floor); add(v.falling ? 1 : 0); add(v.left ? 1 : 0);
  add(v.crashTimer); add(v.runX); add(v.runZ); add(v.legX); add(v.legZ);
  // [C165] attitude, path, place in the group
  add(v.bank); add(v.roll); add(v.turn); add(v.pathN); add(v.seg); add(v.segS); add(v.legBase); add(v.done);
  add(v.planNo); add(v.lockNo); add(v.legYaw); add(v.legCut); add(v.aimX); add(v.aimZ); add(v.aimOff); add(v.offX); add(v.offZ); add(v.formTime);
  add(v.sepLo); add(v.sepHi); add(v.lowTimer);
  for (let i = 0; i < v.pathN * SEG; i++) add(v.path[i]);
}

