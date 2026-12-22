// STEEL MEN: Crew - [C180] weapons that reach more than one body in a line:
//   plasma ball (weapon.pass, arm OrbPlasma)  a slow projectile flying straight through enemies: each one is hit once, the
//       first with the full damage, the others x pass.factor; the static world (walls, structures, barriers) stops it
//   spear thrust (weapon.thrust, arm SpearPhoton)  a melee blow that also hits up to `count` enemies behind the struck one, within
//       `length` m along the strike, x thrust.factor; a wall ends the thrust
// Deterministic, no allocation per tick.

import { SURFACE } from './events.js';
import { castSegment, castSkip } from './raycast.js';
import { avoidHit, reflectProjectile, AVOID, AVOID_SRC } from './abilities.js';
import { MONSTER_LOCK, VEHICLE_LOCK } from './monsterRef.js';
import { hurtBody, sweepBody } from './bodies.js';

const NO_TEAM = -1;             // = TEAM.NONE (world.js)
/** Bodies one ball can hit; after the last one it is spent */
export const PASS_HITS_MAX = 16;
const TARGET_REF = -2;          // practice targets: this - index (never a homing reference)
const EPS = 1e-6;

const body = { kind: 0, slot: -1, id: -1, ref: -1, x: 0, y: 0, z: 0, feet: 0, r: 0, h: 0, air: false };   // = bodies.js createBody (no call while the module loads: import cycles)
const wall = { t: 1, surface: 0, index: -1, zone: -1, x: 0, y: 0, z: 0 };   // = raycast.js createHit

/** Reference of the body a raycast hit struck (as bodies.js ref), -1 = the static world */
export function hitRef(sim, hit) {
  switch (hit.surface) {
    case SURFACE.MECH: return hit.index;
    case SURFACE.MONSTER: return MONSTER_LOCK + sim.monsters.list[hit.index].id;
    case SURFACE.VEHICLE: return VEHICLE_LOCK + hit.index;
    case SURFACE.TARGET: return TARGET_REF - hit.index;
    default: return -1;
  }
}

const passDamage = (p) => (p.passHits > 0 ? p.damage * p.pass.factor : p.damage);

/**
 * One tick of a ball from (p.x, p.y, p.z) to (nx, ny, nz) (projectiles.js step). Returns PASS.FLY (it goes on: the pool moves it),
 * PASS.TURNED (a deflector sent it back from where it is now) or PASS.GONE (a wall / the last hit: the pool removes it).
 */
export const PASS = Object.freeze({ FLY: 0, TURNED: 1, GONE: 2 });
export function stepPass(sim, p, nx, ny, nz, hit) {
  let ex = nx, ey = ny, ez = nz, stopped = false;
  // 1. bodies its centre runs into (hit zone, weak spot as any shot), the nearest first
  castSkip.keys = p.hitRefs;
  for (;;) {
    castSkip.n = p.hitCount;
    const struck = castSegment(sim, p.x, p.y, p.z, ex, ey, ez, p.team, hit, true);
    castSkip.n = 0;
    if (!struck) break;
    const ref = hitRef(sim, hit);
    if (ref === -1) { stopped = true; ex = hit.x; ey = hit.y; ez = hit.z; break; }
    p.hitRefs[p.hitCount++] = ref;
    if (hit.surface === SURFACE.MECH) {
      const o = sim.mechs[hit.index];
      const av = avoidHit(sim, o, p.owner, AVOID_SRC.PROJECTILE, p, hit.x, hit.y, hit.z, p.sx, p.sz);
      if (av === AVOID.DEFLECTED) return turnBack(sim, o, p, hit.x, hit.y, hit.z);
      if (av === AVOID.EVADED) { if (p.hitCount >= PASS_HITS_MAX) return PASS.GONE; continue; }
    }
    const damage = passDamage(p);
    sim.applyHit(p.owner, damage, p.sx, p.sz, hit, !p.reflected && p.passHits === 0, true, false, p.dmgKind, true);
    p.passHits++;
    if (p.hitCount >= PASS_HITS_MAX) return PASS.GONE;
  }
  // 2. bodies the ball only brushes: its radius around the same way
  for (;;) {
    if (sweepBody(sim, p.team, p.x, p.y, p.z, ex, ey, ez, p.pass.radius, p.hitRefs, p.hitCount, body) < 0) break;
    p.hitRefs[p.hitCount++] = body.ref;
    const av = hurtBody(sim, body, passDamage(p), p.owner, p.sx, p.sz, p.dmgKind, AVOID_SRC.PROJECTILE, p);
    if (av === AVOID.DEFLECTED) return turnBack(sim, sim.mechs[body.slot], p, p.x, p.y, p.z);
    if (av === AVOID.HIT) p.passHits++;
    if (p.hitCount >= PASS_HITS_MAX) return PASS.GONE;
  }
  if (!stopped) return PASS.FLY;
  p.damage = passDamage(p);   // a structure behind the enemies takes the later hit's share
  p.x = ex; p.y = ey; p.z = ez;
  hit.x = ex; hit.y = ey; hit.z = ez;
  sim.onProjectileHit(p, hit);
  return PASS.GONE;
}

/** Deflected: the whole ball flies back as the deflector's shot and may hit everybody of the other side again */
function turnBack(sim, o, p, x, y, z) {
  p.x = x; p.y = y; p.z = z;
  p.hitCount = 0; p.passHits = 0;
  reflectProjectile(sim, o, p, x, y, z);
  return PASS.TURNED;
}

const thrustRefs = new Float64Array(PASS_HITS_MAX);

/**
 * The spear's thrust behind the body it struck (raycast hit `hit`, read before the blow was applied: firstRef, point x, y, z)
 * along the unit direction (dx, dz), level with the hit point.
 */
export function thrustThrough(sim, mech, w, damage, firstRef, x, y, z, dx, dz) {
  const T = w.thrust;
  let ex = x + dx * T.length, ez = z + dz * T.length;
  if (castSegment(sim, x, y, z, ex, y, ez, NO_TEAM, wall)) { ex = wall.x; ez = wall.z; }
  if ((ex - x) * (ex - x) + (ez - z) * (ez - z) < EPS) return;
  let n = 0;
  thrustRefs[n++] = firstRef;
  for (let k = 0; k < T.count && n < PASS_HITS_MAX; k++) {
    if (sweepBody(sim, mech.team, x, y, z, ex, y, ez, T.radius, thrustRefs, n, body) < 0) return;
    thrustRefs[n++] = body.ref;
    hurtBody(sim, body, damage * T.factor, mech.index, mech.x, mech.z, w.damageKind);
  }
}
