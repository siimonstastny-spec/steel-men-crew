// STEEL MEN: Crew - [C180] targets of the drone swarm (torso slot weapon with AUX_KIND.DRONE, auxWeapons.js). A salvo = `burst`
// drones, one projectile each (PROJ_STYLE.DRONE) that homes on its own target: the enemy under the crosshair (else the
// nearest) first, then the nearest others in range, in the torso's field of view (partMechanics.drones.coneDeg) and in
// sight. Drones without an own target follow the first one with x leftoverFactor; nobody in sight = straight ahead.
// The targets are chosen once, when the salvo starts. Deterministic, no allocation.

import { bodyAt, bodySlots, clearWay, mayAim } from './bodies.js';
import { eyePosition, aimDirection } from './aim.js';

/** Drones of a salvo that can have their own target */
export const DRONE_TARGETS_MAX = 8;

const body = { kind: 0, slot: -1, id: -1, ref: -1, x: 0, y: 0, z: 0, feet: 0, r: 0, h: 0, air: false };   // = bodies.js createBody (no call while the module loads: import cycles)
const eye = { x: 0, y: 0, z: 0 };
const dir = { x: 0, y: 0, z: 0 };

/**
 * The enemy of mech m nearest to the direction `d` seen from `from` (angle to its edge at most `cone` rad), at most `range` m
 * from the mech, in sight -> out; false = none. air = false: no aircraft. skip(ref) refs are left out (skipN of them).
 * Shared with the harpoon.
 */
export function aimedBody(sim, m, from, d, range, cone, air, skip, skipN, out) {
  const n = bodySlots(sim);
  let best = -1, bestA = Infinity;
  for (let k = 0; k < n; k++) {
    if (!bodyAt(sim, k, m.team, out) || (out.air && !air) || !mayAim(sim, m, out)) continue;
    const gx = out.x - m.x, gz = out.z - m.z;
    const reach = range + out.r;
    if (gx * gx + gz * gz > reach * reach) continue;
    let known = false;
    for (let i = 0; i < skipN && !known; i++) known = skip[i] === out.ref;
    if (known) continue;
    const dx = out.x - from.x, dy = out.y - from.y, dz = out.z - from.z;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (l < 1e-6) continue;
    const c = (dx * d.x + dy * d.y + dz * d.z) / l;
    const a = Math.acos(c > 1 ? 1 : c < -1 ? -1 : c) - Math.atan2(out.r, l);   // to the body's edge
    if (a > cone || a >= bestA) continue;
    if (!clearWay(sim, from.x, from.y, from.z, out.x, out.y, out.z)) continue;
    best = k; bestA = a;
  }
  return best >= 0 && bodyAt(sim, best, m.team, out);
}

/** Chooses the targets of a salvo of `count` drones into slot state s (s.targets refs, s.targetCount) */
export function pickDroneTargets(sim, m, w, s) {
  const R = sim.world.parts;
  s.targetCount = 0;
  if (!R) return;
  const yaw = m.legYaw + m.twist;
  eyePosition(m.x, m.z, yaw, sim.rules.mech, eye, sim.world.arena);
  eye.y += m.alt;
  aimDirection(yaw, m.pitch, dir);
  const want = Math.min(w.burst, DRONE_TARGETS_MAX);
  if (aimedBody(sim, m, eye, dir, w.range, R.drones.aimCone, true, s.targets, 0, body)) s.targets[s.targetCount++] = body.ref;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const n = bodySlots(sim);
  // the nearest next one; what the walls hide is tried once per salvo (kept behind the chosen ones)
  let hidden = 0;
  while (s.targetCount < want && s.targetCount + hidden < s.targets.length) {
    let best = -1, bestD = Infinity;
    for (let k = 0; k < n; k++) {
      if (!bodyAt(sim, k, m.team, body) || !mayAim(sim, m, body)) continue;
      const dx = body.x - m.x, dz = body.z - m.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d - body.r > w.range || d >= bestD) continue;
      if (d > 1e-6 && (dx * fx + dz * fz) / d < R.drones.coneCos) continue;
      let known = false;
      for (let i = 0; i < s.targetCount && !known; i++) known = s.targets[i] === body.ref;
      for (let i = 0; i < hidden && !known; i++) known = s.targets[s.targets.length - 1 - i] === body.ref;
      if (!known) { best = k; bestD = d; }
    }
    if (best < 0) return;
    bodyAt(sim, best, m.team, body);
    if (clearWay(sim, eye.x, eye.y, eye.z, body.x, body.y, body.z)) s.targets[s.targetCount++] = body.ref;
    else s.targets[s.targets.length - 1 - hidden++] = body.ref;
  }
}
