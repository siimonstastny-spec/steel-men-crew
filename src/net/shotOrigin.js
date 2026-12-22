// STEEL MEN: Crew - where a network client's projectiles were fired from (block C168). A snapshot carries a projectile's
// position, velocity, kind and owner, but not its spawn point (p.sx, p.sz) nor its weapon (p.fx), which the view reads
// to draw a young shot from the barrel (EffectsView, WeaponFx). Both follow from the flight path: traced back, it passes
// the muzzle the shot left. Worked out once per shot, when the client first shows it; no bytes on the wire.
// Pure (no three.js, DOM or clock); no allocation after the constructor. Used by NetMirror.
//
//   const origins = new ShotOrigins(sim);      // the mirror's sim
//   origins.keep();                            // before the pool's records are overwritten for this frame
//   origins.apply(p, i, shooter);              // after record i got its new id / position / velocity / kind / owner

import { eyePosition, muzzlePoint } from '../sim/aim.js';
import { AUX_KIND, AUX_SLOTS, auxMuzzle, auxWeaponOf } from '../sim/auxWeapons.js';
import { PROJ_STYLE } from '../sim/events.js';

const eye = { x: 0, y: 0, z: 0 };
const muzzle = { x: 0, y: 0, z: 0 };
const near = { x: 0, z: 0, d2: 0 };

/** Point of p's path (a line through p along its velocity) nearest to (x, y, z) into `near`, with the distance squared */
function nearestOnPath(p, x, y, z) {
  const v2 = p.vx * p.vx + p.vy * p.vy + p.vz * p.vz;
  const t = v2 > 0 ? ((x - p.x) * p.vx + (y - p.y) * p.vy + (z - p.z) * p.vz) / v2 : 0;
  near.x = p.x + p.vx * t;
  near.z = p.z + p.vz * t;
  const dx = x - near.x, dy = y - (p.y + p.vy * t), dz = z - near.z;
  near.d2 = dx * dx + dy * dy + dz * dz;
}

export class ShotOrigins {
  constructor(sim) {
    this.sim = sim;
    const n = sim.projectiles.list.length;
    this.count = 0;                     // shots of the frame before: the pool's order changes as shots end
    this.id = new Int32Array(n);
    this.owner = new Int16Array(n);
    this.sx = new Float64Array(n);
    this.sz = new Float64Array(n);
    this.fx = new Array(n).fill(null);
  }

  /** Remembers the shots shown last frame (an empty pool after a round reset forgets them) */
  keep() {
    const pool = this.sim.projectiles;
    this.count = pool.count;
    for (let i = 0; i < pool.count; i++) {
      const p = pool.list[i];
      this.id[i] = p.id; this.owner[i] = p.owner;
      this.sx[i] = p.sx; this.sz[i] = p.sz;
      this.fx[i] = p.fxId === p.id ? p.fx : null;
    }
  }

  /**
   * Sets p.sx / p.sz (fired from) and p.fx / p.fxId (weapon; null = not known) of pool record i. shooter = the owner's
   * pose at the time p is shown { x, z, legYaw, twist, pitch, alt } (the interpolated one, also for the own mech: the
   * prediction is ahead of the shots), null = none (turret, monster, aircraft).
   */
  apply(p, i, shooter) {
    const k = this.#find(p.id, i);
    if (k >= 0) {
      p.fx = this.fx[k];
      // another owner = sent back by a deflector: from its middle, as abilities.js reflectProjectile
      const turned = this.owner[k] !== p.owner && shooter !== null;
      p.sx = turned ? shooter.x : this.sx[k];
      p.sz = turned ? shooter.z : this.sz[k];
    } else {
      p.sx = p.x; p.sz = p.z; p.fx = null;
      if (shooter) this.#trace(p, shooter);
    }
    p.fxId = p.fx ? p.id : 0;
  }

  /** Index of shot `id` in the frame before (usually the same or an earlier one), -1 = a new shot */
  #find(id, i) {
    const n = this.count, ids = this.id;
    if (i < n && ids[i] === id) return i;
    for (let k = 0; k < n; k++) if (ids[k] === id) return k;
    return -1;
  }

  /** New shot: the owner's muzzle with a weapon of the shot's kind that its path passes closest; none = the mech's middle */
  #trace(p, m) {
    const sim = this.sim;
    const mech = sim.mechs[p.owner];
    const torsoYaw = m.legYaw + m.twist;
    eyePosition(m.x, m.z, torsoYaw, sim.rules.mech, eye, sim.world.arena);
    eye.y += m.alt;
    let best = Infinity;
    for (let i = 0; i < mech.arms.length; i++) {
      const arm = mech.arms[i];
      if (arm.weapon?.kind !== p.kind || (arm.weapon.style ?? 0) !== (p.style ?? 0)) continue;   // [C180] + its look
      muzzlePoint(sim, m, arm, eye, muzzle);
      nearestOnPath(p, muzzle.x, muzzle.y, muzzle.z);
      if (near.d2 < best) { best = near.d2; p.sx = near.x; p.sz = near.z; p.fx = arm.weapon; }
    }
    for (let k = 0; k < AUX_SLOTS; k++) {
      const w = auxWeaponOf(mech, k);
      const drone = w !== null && w.behavior === AUX_KIND.DRONE;   // [C180] a drone (its speed is a rule, not the weapon's)
      if (!w || w.kind !== p.kind || drone !== (p.style === PROJ_STYLE.DRONE)) continue;
      if (!(w.speed > 0) && !drone) continue;   // no speed = a ray / the EMP: no projectile
      auxMuzzle(sim.world, m, k, eye, muzzle);
      nearestOnPath(p, muzzle.x, muzzle.y, muzzle.z);
      if (near.d2 < best) { best = near.d2; p.sx = near.x; p.sz = near.z; p.fx = w; }
    }
    if (best === Infinity) {
      nearestOnPath(p, m.x, p.y, m.z);
      p.sx = near.x; p.sz = near.z;
    }
  }
}
