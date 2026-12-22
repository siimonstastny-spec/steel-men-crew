// STEEL MEN: Crew - [C180] passive abilities of the new parts (RTS block NM2) and the numbers all their mechanics share:
//   commandAura (Command torso)  allied mechs / vehicles within radius: faster fire (cadence, beam damage) and less spread; the
//                                strongest one counts, they never add up; the bearer has it too
//   stability   (Damper legs)    nothing knocks the mech back (knockMech), less spread of its own
//   reactor     (Reactor torso)  own shots heat it (mech.reactorHeat 0..1 = the share of `max`), the heat speeds up the fire; it
//                                keeps for coolDelay s after the last shot, then cools down
//   cooling     (Cooling legs)   shorter cooldowns of the Q / E slots, faster recharge of the mech's shields; weapon heat unchanged
// The catalog's records (Crew units) come through def.abilities.other (abilities.js); traitsOf(def) prepares them once per
// definition. A lost part takes its ability with it. RTS accuracy +a = spread x (1 - a x spreadPerAccuracy).
// Other mechanics: pierce / shredding of armour (armorMods.js), plasma ball and spear thrust (pierce.js), stomp and drones
// (auxWeapons.js, drones.js), harpoon (harpoon.js), blink (activeAbilities.js).
// mech.rateBonus (x fireRateFactor, energy.js) is the only part the client's prediction needs: the aura of the snapshot and
// the reactor's heat stepped with the host's function (stepReactor). Without these parts every factor is exactly 1 and the
// state hash is the old one (hashParts). Deterministic, no allocation per tick.

import { DEG_TO_RAD, clamp } from './math.js';

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const pos = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);
const share = (v, d) => clamp(num(v, d), 0, 1);

/** Rules of balance.partMechanics (world.parts; null = no section: the new mechanics are off) */
export function preparePartRules(P) {
  if (!P || typeof P !== 'object') return null;
  const A = P.armor ?? {}, K = P.knockback ?? {}, H = P.harpoon ?? {}, D = P.drones ?? {}, B = P.bots ?? {}, L = P.blink ?? {};
  return {
    spreadPerAccuracy: Math.max(0, num(P.spreadPerAccuracy, 0)),
    spreadMin: share(P.spreadMin, 0),
    auraVehicleSeconds: pos(P.auraVehicleSeconds, 1),
    reactorFiringSeconds: Math.max(0, num(P.reactorFiringSeconds, 0)),
    armorMech: Math.max(0, num(A.mech, 0)),            // armour term t of a body without its own (HP already hold x (1 + t))
    armorMonster: Math.max(0, num(A.monster, 0)),
    armorStructure: Math.max(0, num(A.structure, 0)),
    knockStep: pos(K.step, 1),                         // m per step of a throw (no thin wall is skipped)
    knockMonster: share(K.monsterShare, 1),
    knockVehicle: share(K.vehicleShare, 1),
    harpoon: {
      flightSpeed: pos(H.flightSpeed, 1), returnSpeed: pos(H.returnSpeed, 1),
      aimCone: num(H.aimConeDeg, 0) * DEG_TO_RAD,      // tolerance around the crosshair
      radius: Math.max(0, num(H.radius, 0)),           // m of the tip when it flies without a target
      pulseSeconds: pos(H.pulseSeconds, 1), missCooldownShare: share(H.missCooldownShare, 1),
      gap: Math.max(0, num(H.gap, 0)),                 // m between the two bodies where the pull stops
      tearDistance: pos(H.tearDistance, Infinity),     // a target that jumps farther in one tick (blink) tears loose
      mechMass: pos(H.mechMass, 1), massPerM3: pos(H.massPerM3, 1),   // RTS mass of a mech without one / of a body's volume
    },
    drones: { speed: pos(D.speed, 1), turnRate: num(D.turnRateDeg, 0) * DEG_TO_RAD, coneCos: Math.cos(num(D.coneDeg, 0) * DEG_TO_RAD),
      aimCone: num(D.aimConeDeg, 0) * DEG_TO_RAD, lifeShare: pos(D.lifeShare, 1) },
    blinkStep: pos(L.searchStep, 1),
    blinkMin: Math.max(0, num(L.minDistance, 0)),      // shorter than this = no free place: nothing happens
    bots: { harpoonMin: Math.max(0, num(B.harpoonMinDistance, 0)), harpoonCos: Math.cos(num(B.harpoonConeDeg, 0) * DEG_TO_RAD),
      blinkMin: Math.max(0, num(B.blinkMinDistance, 0)), blinkCos: Math.cos(num(B.blinkConeDeg, 0) * DEG_TO_RAD) },
  };
}

/** traitsOf of a definition without a passive ability of this module */
export const NO_TRAITS = Object.freeze({ any: false, aura: null, stability: null, reactor: null, cooling: null });

function build(def) {
  const out = { any: false, aura: null, stability: null, reactor: null, cooling: null };
  for (const a of def.abilities?.other ?? []) {
    const parts = a.parts;
    if (!parts) continue;
    if (a.type === 'commandAura' && a.radius > 0) {
      out.aura = { parts, radius: a.radius, accuracy: share(a.accuracy, 0), rate: Math.max(0, num(a.attackSpeed, 0)) };
    } else if (a.type === 'stability') {
      out.stability = { parts, resist: share(a.knockbackResist, 0), accuracy: share(a.accuracy, 0) };
    } else if (a.type === 'reactor' && a.max > 0) {
      out.reactor = { parts, max: a.max, heatUp: Math.max(0, num(a.attackSpeedPerSecond, 0)) / a.max,
        coolDown: Math.max(0, num(a.coolPerSecond, 0)) / a.max, coolDelay: Math.max(0, num(a.coolDelay, 0)) };
    } else if (a.type === 'cooling') {
      out.cooling = { parts, cooldown: pos(a.cooldownFactor, 1), shield: pos(a.shieldRegenFactor, 1) };
    } else continue;
    out.any = true;
  }
  return out.any ? out : NO_TRAITS;
}

/** Passive abilities of a definition (prepared on the first call, kept on the definition) */
export const traitsOf = (def) => def.traits ?? (def.traits = build(def));

/** The part that carries ability `s` works (legs: one leg is enough) */
function works(m, s) {
  const parts = s.parts;
  for (let i = 0; i < parts.length; i++) if (m.partHp[parts[i]] > 0) return true;
  return false;
}

/** x cooldown of the Q / E slots (cooling legs; 1 = none) */
export function slotCooldownFactor(m) {
  const c = traitsOf(m.def).cooling;
  return c && works(m, c) ? c.cooldown : 1;
}

/** x recharge of the mech's shields (cooling legs; 1 = none) */
export function shieldRechargeFactor(m) {
  const c = traitsOf(m.def).cooling;
  return c && works(m, c) ? c.shield : 1;
}

/** Share of a throw that moves the mech (stability legs; 1 = all of it) */
export function knockShare(m) {
  const s = traitsOf(m.def).stability;
  return s && works(m, s) ? 1 - s.resist : 1;
}

const LONG_IDLE = 60;   // s: the reactor's idle clock stops here (it only has to pass coolDelay)

/** State of a mech as after a respawn / with a new definition (abilities.js resetAbilities) */
export function resetParts(m) {
  m.rateBonus = 1;          // x fire rate of the aura and the reactor (energy.js)
  m.spreadFactor = 1;       // x spread of its weapons
  m.auraRate = 0;           // + fire rate of the strongest aura over it
  m.reactorHeat = 0; m.reactorIdle = LONG_IDLE;
  const n = m.def.mounts.length;
  if (!m.beamRamp || m.beamRamp.length !== n) m.beamRamp = new Float64Array(n);   // 0..1 per mount (melter beam, view)
  else m.beamRamp.fill(0);
  if (!m.harpoon) {
    m.harpoon = { phase: 0, targetKind: 0, targetId: -1, x: 0, y: 0, z: 0, t: 0, pulse: 0, want: false, way: 0, dx: 0, dy: 0, dz: 0 };
  }
  const h = m.harpoon;
  h.phase = 0; h.targetKind = 0; h.targetId = -1; h.t = 0; h.pulse = 0; h.want = false; h.way = 0;
  m.harpoonSlow = 1;        // x leg speed while a harpoon holds it (mech.js legSpeedShare)
}

/**
 * The clock of a ramping beam (weapon.ramp, weapons.js rampFactor), before this tick's hit: too long off its target = back to 1
 * (also a lost arm; dt = Infinity: at once)
 */
export function coolRamp(mech, arm, dt) {
  if (arm.rampKey === -1) return;
  arm.rampIdle += dt;
  if (arm.alive && arm.rampIdle <= arm.weapon.ramp.resetAfter) return;
  arm.rampKey = -1; arm.rampMul = 1; arm.rampIdle = 0;
  mech.beamRamp[arm.mount.index] = 0;
}

/** Heat of the reactor torso for one tick; fired = the mech shot this tick. Host and client prediction */
export function stepReactor(R, m, fired, dt) {
  const a = traitsOf(m.def).reactor;
  if (!a || !R) return;
  if (!m.alive || !works(m, a)) { m.reactorHeat = 0; m.reactorIdle = LONG_IDLE; return; }
  m.reactorIdle = fired ? 0 : Math.min(LONG_IDLE, m.reactorIdle + dt);
  if (m.reactorIdle <= R.reactorFiringSeconds) m.reactorHeat = Math.min(1, m.reactorHeat + a.heatUp * dt);
  else if (m.reactorIdle > a.coolDelay) m.reactorHeat = Math.max(0, m.reactorHeat - a.coolDown * dt);
}

/** mech.rateBonus from the aura over it and its reactor. Host and client prediction */
export function applyRate(m) {
  const a = traitsOf(m.def).reactor;
  m.rateBonus = (1 + m.auraRate) * (1 + (a ? a.max * m.reactorHeat : 0));
}

function firedNow(sim, m) {
  for (let i = 0; i < m.arms.length; i++) if (m.arms[i].firedTick === sim.tick) return true;
  if (m.aux) for (let k = 0; k < m.aux.length; k++) if (m.aux[k].firedTick === sim.tick) return true;
  return false;
}

/** The strongest rate / accuracy of the auras of `team` over (x, z) into auraNow */
const auraNow = { rate: 0, accuracy: 0 };
function auraAt(sim, team, x, z) {
  auraNow.rate = 0; auraNow.accuracy = 0;
  const mechs = sim.mechs;
  for (let i = 0; i < mechs.length; i++) {
    const b = mechs[i];
    if (!b.alive || b.team !== team || b.arriving > 0 || b.offstage) continue;
    const a = traitsOf(b.def).aura;
    if (!a || !works(b, a)) continue;
    const dx = b.x - x, dz = b.z - z;
    if (dx * dx + dz * dz > a.radius * a.radius) continue;
    if (a.rate > auraNow.rate) auraNow.rate = a.rate;
    if (a.accuracy > auraNow.accuracy) auraNow.accuracy = a.accuracy;
  }
}

/** One tick of the passive abilities of every mech (ArenaSim.step, after this tick's shots) */
export function stepParts(sim, dt) {
  const R = sim.world.parts;
  if (!R) return;
  const mechs = sim.mechs;
  let bearers = false;
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    if (traitsOf(m.def).aura) bearers = true;
    if (!m.alive) for (let k = 0; k < m.arms.length; k++) if (m.arms[k].rampKey !== -1) coolRamp(m, m.arms[k], Infinity);   // a wreck
  }
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    const T = traitsOf(m.def);
    if (!bearers && !T.any) {   // the usual mech: every factor stays exactly 1
      m.auraRate = 0; m.rateBonus = 1; m.spreadFactor = 1;
      continue;
    }
    if (bearers && m.alive) auraAt(sim, m.team, m.x, m.z); else { auraNow.rate = 0; auraNow.accuracy = 0; }
    m.auraRate = auraNow.rate;
    if (T.reactor) stepReactor(R, m, firedNow(sim, m), dt);
    applyRate(m);
    const accuracy = auraNow.accuracy + (T.stability && works(m, T.stability) ? T.stability.accuracy : 0);
    m.spreadFactor = accuracy > 0 ? Math.max(R.spreadMin, 1 - accuracy * R.spreadPerAccuracy) : 1;
  }
  const V = sim.vehicles;   // the vehicles' share of an aura: looked up twice a second or so (they are many)
  if (V && (bearers || V.auraOn) && sim.tick % Math.max(1, Math.round(R.auraVehicleSeconds * sim.hz)) === 0) {
    V.auraOn = bearers;
    const list = V.list;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!bearers || !v.alive || v.offstage) { v.auraRate = 0; continue; }
      auraAt(sim, v.team, v.x, v.z);
      v.auraRate = auraNow.rate;
    }
  }
}

/** State hash: mechs under an aura, with a passive ability of this module, a running harpoon or held by one - nobody else */
export function hashParts(sim, add) {
  const mechs = sim.mechs;
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    const h = m.harpoon;
    if (m.auraRate > 0 || traitsOf(m.def).any) { add(i); add(m.rateBonus); add(m.spreadFactor); add(m.reactorHeat); add(m.reactorIdle); }
    if (h.phase !== 0) { add(h.phase); add(h.targetKind); add(h.targetId); add(h.x); add(h.y); add(h.z); add(h.t); }
    if (m.harpoonSlow !== 1) add(m.harpoonSlow);
    for (let k = 0; k < m.arms.length; k++) {
      const a = m.arms[k];
      if (a.barrel !== 0) add(a.barrel);
      if (a.rampKey !== -1) { add(a.rampKey); add(a.rampMul); add(a.rampIdle); }
    }
  }
}
