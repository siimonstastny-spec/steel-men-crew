// STEEL MEN: Crew - [C180] mechs, monsters and vehicles of the other teams under one roof, for the mechanics of the new
// parts that reach several bodies at once or keep one of them (plasma ball, spear thrust, stomp, drones, harpoon). A body is
// a plain record filled in place (createBody once per user); its `kind` = HARPOON_TARGET, `id` = mech index / monster id /
// vehicle index (stable while it lives), `ref` = the homing / lock value of monsterRef.js. Deterministic: fixed order mechs,
// monsters, vehicles. No allocation.

import { HARPOON_TARGET } from './events.js';
import { groundAt } from './barriers.js';
import { castSegment } from './raycast.js';
import { hiddenFrom } from './activeAbilities.js';
import { mayTarget } from './sides.js';
import { sigHidden } from './monsterSig.js';
import { MONSTER_LOCK, VEHICLE_LOCK, monsterAimY, monsterSlot } from './monsterRef.js';
import { avoidHit, AVOID, AVOID_SRC } from './abilities.js';
import { damageMechSplit } from './damage.js';
import { damageMonster } from './monsters.js';
import { damageVehicle } from './vehicles.js';

const MECH = HARPOON_TARGET.MECH, MONSTER = HARPOON_TARGET.MONSTER, VEHICLE = HARPOON_TARGET.VEHICLE;
const NO_TEAM = -1;   // = TEAM.NONE (world.js): casts against the static world only
const HULL = 0;       // vehicle hit zone

/** kind, slot (index into its list), id, ref; centre (x, y, z), feet height, radius, height (m) */
export const createBody = () => ({ kind: 0, slot: -1, id: -1, ref: -1, x: 0, y: 0, z: 0, feet: 0, r: 0, h: 0, air: false });

/** How many slots bodyAt walks through */
export const bodySlots = (sim) => sim.mechs.length + (sim.monsters ? sim.monsters.list.length : 0)
  + (sim.vehicles ? sim.vehicles.list.length : 0);

function fillMech(sim, o, i, out) {
  const feet = groundAt(sim.world.arena, o.x, o.z) + o.alt;
  out.kind = MECH; out.slot = i; out.id = i; out.ref = i;
  out.x = o.x; out.z = o.z; out.feet = feet; out.y = feet + o.def.aimY;
  out.r = sim.rules.mech.radius; out.h = sim.rules.mech.height; out.air = false;
}

function fillMonster(sim, o, i, out) {
  out.kind = MONSTER; out.slot = i; out.id = o.id; out.ref = MONSTER_LOCK + o.id;
  out.x = o.x; out.z = o.z; out.feet = o.y ?? 0; out.y = monsterAimY(sim, o);
  out.r = o.radius; out.h = o.height; out.air = false;
}

function fillVehicle(o, i, out) {
  out.kind = VEHICLE; out.slot = i; out.id = i; out.ref = VEHICLE_LOCK + i;
  out.x = o.x; out.z = o.z; out.feet = o.y; out.y = o.y + o.def.aimY;
  out.r = o.def.radius; out.h = o.def.height ?? 2 * o.def.aimY; out.air = o.air === true;
}

/** The living body of another team than `team` in slot k (0 .. bodySlots - 1) into `out`; false = none there */
export function bodyAt(sim, k, team, out) {
  const nm = sim.mechs.length;
  if (k < nm) {
    const o = sim.mechs[k];
    if (!o.alive || o.team === team || o.arriving > 0 || o.offstage) return false;
    fillMech(sim, o, k, out);
    return true;
  }
  let i = k - nm;
  const pool = sim.monsters;
  if (pool) {
    if (i < pool.list.length) {
      const o = pool.list[i];
      if (!o.alive || pool.team === team || sigHidden(o)) return false;
      fillMonster(sim, o, i, out);
      return true;
    }
    i -= pool.list.length;
  }
  const o = sim.vehicles.list[i];
  if (!o.alive || o.team === team || o.offstage) return false;
  fillVehicle(o, i, out);
  return true;
}

/** The living body (kind, id) into `out`, whatever its team; false = gone */
export function bodyOf(sim, kind, id, out) {
  if (kind === MECH) {
    const o = sim.mechs[id];
    if (!o || !o.alive || o.offstage) return false;
    fillMech(sim, o, id, out);
    return true;
  }
  if (kind === MONSTER) {
    const s = monsterSlot(sim, id);
    if (s < 0 || sigHidden(sim.monsters.list[s])) return false;
    fillMonster(sim, sim.monsters.list[s], s, out);
    return true;
  }
  const o = kind === VEHICLE && sim.vehicles ? sim.vehicles.list[id] : null;
  if (!o || !o.alive || o.offstage) return false;
  fillVehicle(o, id, out);
  return true;
}

/** May mech m aim at body b (sees it: not cloaked, not a protected / neutral unit of the campaign)? */
export function mayAim(sim, m, b) {
  if (b.kind === MONSTER) return true;
  const o = b.kind === MECH ? sim.mechs[b.slot] : sim.vehicles.list[b.slot];
  return mayTarget(m, o) && !hiddenFrom(o, m.team);
}

/** [round 2] May mech m do anything to body b without aiming (stomp, blind harpoon)? No protected / neutral unit; cloaked ones yes */
export const mayHit = (sim, m, b) => b.kind === MONSTER
  || mayTarget(m, b.kind === MECH ? sim.mechs[b.slot] : sim.vehicles.list[b.slot]);

const wallHit = { t: 1, surface: 0, index: -1, zone: -1, x: 0, y: 0, z: 0 };   // = raycast.js createHit (no call while the module loads: import cycles)

/** Is the way between two points free of the static world (walls, obstacles, structures, barriers)? */
export const clearWay = (sim, x0, y0, z0, x1, y1, z1) => !castSegment(sim, x0, y0, z0, x1, y1, z1, NO_TEAM, wallHit);

/**
 * Damage to a body without a known hit point: a mech rolls its evasion / deflection (src = AVOID_SRC), then the damage is
 * split over its parts; monsters and vehicles take it at their centre. (sx, sz) = where it came from. Returns AVOID.*.
 */
export function hurtBody(sim, b, damage, owner, sx, sz, kind, src = AVOID_SRC.STRIKE, proj = null) {
  if (b.kind === MECH) {
    const o = sim.mechs[b.slot];
    const av = avoidHit(sim, o, owner, src, proj, b.x, b.y, b.z, sx, sz);
    if (av === AVOID.HIT) damageMechSplit(sim, o, damage, owner, sx, sz, kind);
    return av;
  }
  if (b.kind === MONSTER) damageMonster(sim, b.slot, damage, owner, b.x, b.y, b.z);
  else damageVehicle(sim, sim.vehicles.list[b.slot], HULL, damage, owner, kind, b.x, b.y, b.z);
  return AVOID.HIT;
}

/**
 * The first body (smallest share of the way) that the ball / thrust of `radius` flying from 0 to 1 touches, except the
 * refs in skip[0 .. skipN - 1], into `out`; returns its share 0..1 of the way or -1. The body = an upright cylinder.
 */
export function sweepBody(sim, team, x0, y0, z0, x1, y1, z1, radius, skip, skipN, out) {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  const len2 = dx * dx + dz * dz;
  const n = bodySlots(sim);
  let best = -1, bestK = -1;
  for (let k = 0; k < n; k++) {
    if (!bodyAt(sim, k, team, out)) continue;
    let known = false;
    for (let i = 0; i < skipN && !known; i++) known = skip[i] === out.ref;
    if (known) continue;
    let t = len2 > 0 ? ((out.x - x0) * dx + (out.z - z0) * dz) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x0 + dx * t - out.x, ez = z0 + dz * t - out.z;
    const reach = out.r + radius;
    if (ex * ex + ez * ez > reach * reach) continue;
    const y = y0 + dy * t;
    if (y + radius < out.feet || y - radius > out.feet + out.h) continue;
    if (best < 0 || t < best) { best = t; bestK = k; }
  }
  if (bestK >= 0) bodyAt(sim, bestK, team, out);
  return best;
}
