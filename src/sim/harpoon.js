// STEEL MEN: Crew - [C180] harpoon of the Harpoon torso (slot Q, ability kind ACT_KIND.HARPOON of activeAbilities.js).
// mech.harpoon = { phase: HARPOON_PHASE, targetKind: HARPOON_TARGET, targetId, x, y, z = the tip, t = s in the phase }.
//   FLIGHT  to the enemy under the crosshair (tolerance harpoon.aimConeDeg, in sight), else straight ahead up to the range:
//           the first enemy it touches is caught, a wall / nobody = it returns. A mech may evade it.
//   HOLD    damage per second in pulses, the target's legs x slowFactor, pulled to the bearer at pullSpeed x min(1, pullRefMass /
//           mass) up to `gap` m between the bodies, never through a wall. Ends: duration, farther than breakRange, the
//           target dead / torn loose (a blink), the bearer dead or stunned.
//   RETURN  back to the torso; the cooldown runs from its start (a miss: x missCooldownShare)
// Never on buildings and aircraft, nor on a target an ally's harpoon holds. The host runs it (a press only sets
// harpoon.want); a client gets the state in the snapshot and its prediction repeats slow + pull of the own mech
// (harpoonTug). Events EV.HARPOON at every phase change. Deterministic, no allocation.

import { EV, HARPOON_PHASE as PH, HARPOON_TARGET as TK, HARPOON_END as END } from './events.js';
import { castSegment } from './raycast.js';
import { eyePosition, aimDirection } from './aim.js';
import { AVOID, AVOID_SRC, avoidHit } from './abilities.js';
import { ACT_KIND, ACT_MOVE, activeOf, feetOf, moveBody } from './activeAbilities.js';
import { slotCooldownFactor } from './partMechanics.js';
import { bodyOf, hurtBody, mayHit, sweepBody } from './bodies.js';
import { aimedBody } from './drones.js';
import { pushOutOfObstacles } from './obstacleGrid.js';
import { clampToIsland, collideBarriers } from './barriers.js';

const TORSO = 0;        // = AUX_SLOT.TORSO
const NO_TEAM = -1;     // = TEAM.NONE
const past = new Float64Array(8);   // refs the blind tip flew past this tick
const EPS = 1e-6;

const body = { kind: 0, slot: -1, id: -1, ref: -1, x: 0, y: 0, z: 0, feet: 0, r: 0, h: 0, air: false };   // = bodies.js createBody (no call while the module loads: import cycles)
const eye = { x: 0, y: 0, z: 0 };
const dir = { x: 0, y: 0, z: 0 };
const wall = { t: 1, surface: 0, index: -1, zone: -1, x: 0, y: 0, z: 0 };   // = raycast.js createHit
const held = new Float64Array(16);   // refs allies' harpoons hold / fly to

const harpoonOf = (sim, m) => {
  const a = activeOf(sim.world.act, m, TORSO);
  return a && a.kind === ACT_KIND.HARPOON ? a : null;
};

function send(sim, m, reason = 0) {
  const h = m.harpoon;
  const e = sim.events.push(EV.HARPOON, m.index, h.phase, h.targetKind, h.x, h.y, h.z);
  if (!e) return;
  e.d = h.targetKind === TK.MECH ? h.targetId : -1;
  e.u = h.targetId >= 0 ? h.targetId : 0;
  e.v = reason;
}

function toPhase(sim, m, phase, reason = 0) {
  const h = m.harpoon;
  h.phase = phase; h.t = 0; h.pulse = 0;
  send(sim, m, reason);
  if (phase === PH.RETURN || phase === PH.IDLE) { h.targetKind = TK.NONE; h.targetId = -1; }
}

/** Lets go: the chain returns, the cooldown starts */
function release(sim, m, a, R, reason) {
  m.aux[TORSO].cooldown = a.cooldown * (reason === END.MISS ? R.missCooldownShare : 1) * slotCooldownFactor(m);
  toPhase(sim, m, PH.RETURN, reason);
}

/** Where the harpoon sits on its bearer (middle of the torso) */
const homeY = (sim, m) => feetOf(sim.world.arena, m) + m.def.aimY;

function launch(sim, m, a, R) {
  const h = m.harpoon;
  const yaw = m.legYaw + m.twist;
  eyePosition(m.x, m.z, yaw, sim.rules.mech, eye, sim.world.arena);
  eye.y += m.alt;
  aimDirection(yaw, m.pitch, dir);
  let n = 0;
  for (let i = 0; i < sim.mechs.length && n < held.length; i++) {
    const o = sim.mechs[i];
    const g = o.harpoon;
    if (o === m || o.team !== m.team || g.targetKind === TK.NONE) continue;
    if (bodyOf(sim, g.targetKind, g.targetId, body)) held[n++] = body.ref;
  }
  h.x = m.x; h.y = homeY(sim, m); h.z = m.z;
  h.way = 0;
  h.dx = dir.x; h.dy = dir.y; h.dz = dir.z;
  h.targetKind = TK.NONE; h.targetId = -1;
  if (aimedBody(sim, m, eye, dir, a.range, R.aimCone, false, held, n, body)) { h.targetKind = body.kind; h.targetId = body.id; }
  toPhase(sim, m, PH.FLIGHT);
}

/**
 * [round 2] The first body on the tip's way to (nx, ny, nz) it may catch, into `body`; it flies past aircraft and the campaign's
 * protected / neutral units
 */
function catchInWay(sim, m, nx, ny, nz, radius) {
  const h = m.harpoon;
  for (let n = 0; n < past.length; past[n++] = body.ref) {
    if (sweepBody(sim, m.team, h.x, h.y, h.z, nx, ny, nz, radius, past, n, body) < 0) return false;
    if (!body.air && mayHit(sim, m, body)) return true;
  }
  return false;
}

/** The tip flies one tick; at a body: caught (or evaded) */
function fly(sim, m, a, R, dt) {
  const h = m.harpoon;
  const step = R.flightSpeed * dt;
  let caught = false;
  let nx, ny, nz;
  if (h.targetKind !== TK.NONE && bodyOf(sim, h.targetKind, h.targetId, body)) {
    const dx = body.x - h.x, dy = body.y - h.y, dz = body.z - h.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    caught = d <= step + body.r;
    const k = caught || d < EPS ? 1 : step / d;
    nx = h.x + dx * k; ny = h.y + dy * k; nz = h.z + dz * k;
  } else {
    h.targetKind = TK.NONE; h.targetId = -1;
    nx = h.x + h.dx * step; ny = h.y + h.dy * step; nz = h.z + h.dz * step;
  }
  const blocked = castSegment(sim, h.x, h.y, h.z, nx, ny, nz, NO_TEAM, wall);
  if (blocked) { nx = wall.x; ny = wall.y; nz = wall.z; caught = false; }
  if (!caught && h.targetKind === TK.NONE) caught = catchInWay(sim, m, nx, ny, nz, R.radius);
  h.way += step;
  if (caught) {
    h.targetKind = body.kind; h.targetId = body.id;
    h.x = body.x; h.y = body.y; h.z = body.z;
    if (body.kind === TK.MECH) {
      const o = sim.mechs[body.slot];
      if (o.protect > 0 || o.invulnerable
        || avoidHit(sim, o, m.index, AVOID_SRC.STRIKE, null, h.x, h.y, h.z, m.x, m.z) !== AVOID.HIT) { release(sim, m, a, R, END.MISS); return; }
    }
    toPhase(sim, m, PH.HOLD);
    return;
  }
  h.x = nx; h.y = ny; h.z = nz;
  if (blocked || h.way >= a.range + sim.rules.mech.radius) release(sim, m, a, R, END.MISS);
}

/** x pull speed by the target's mass (RTS mass: a mech's parts; other bodies by their volume) */
export function pullFactor(mass, a) { return mass > a.pullRefMass ? a.pullRefMass / mass : 1; }

/** Way towards (x, z) this tick: at most `step`, not closer than `gap` between the centres */
const tugStep = (d, gap, step) => Math.max(0, Math.min(step, d - gap));

/**
 * Pulls mech o towards the bearer at (bx, bz) for one tick: out of walls, barriers and on the island like any thrown mech. Not
 * while its own jump / charge moves it. Host (stepHarpoons) and the client's prediction of its own mech.
 */
export function harpoonTug(sim, o, bx, bz, a, dt) {
  const R = sim.world.parts.harpoon;
  if (o.actMove !== ACT_MOVE.NONE || o.pulledBy >= 0 || o.downed > 0) return;
  const dx = bx - o.x, dz = bz - o.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  const step = tugStep(d, 2 * sim.rules.mech.radius + R.gap, a.pullSpeed * pullFactor(o.def.mass ?? R.mechMass, a) * dt);
  if (step > 0) moveBody(sim, o, dx / d, dz / d, step, sim.world.act.stepHeight, true);
}

/** Pull and slow of a monster / vehicle: its own step of this tick x slowFactor, then the pull; walls win */
function tugOther(sim, m, o, a, R, dt) {
  const arena = sim.world.arena;
  const vehicle = body.kind === TK.VEHICLE;
  if (!vehicle && (o.y ?? 0) !== 0) return;   // a leaping / rising monster: only held
  o.x = o.prevX + (o.x - o.prevX) * a.slowFactor;
  o.z = o.prevZ + (o.z - o.prevZ) * a.slowFactor;
  const dx = m.x - o.x, dz = m.z - o.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  const mass = Math.PI * body.r * body.r * body.h * R.massPerM3;
  const step = tugStep(d, sim.rules.mech.radius + body.r + R.gap, a.pullSpeed * pullFactor(mass, a) * dt);
  if (step > 0) { o.x += (dx / d) * step; o.z += (dz / d) * step; }
  pushOutOfObstacles(arena, o, body.r, sim.rules.sim.gridCollideMargin);
  if (arena.barriers) collideBarriers(arena, o, vehicle ? o.team : sim.monsters.team, body.r);
  if (arena.water) clampToIsland(arena, o, body.r);
}

function hold(sim, m, a, R, dt) {
  const h = m.harpoon;
  if (!bodyOf(sim, h.targetKind, h.targetId, body)) { release(sim, m, a, R, END.TARGET_LOST); return; }
  const jx = body.x - h.x, jz = body.z - h.z;
  const dx = body.x - m.x, dz = body.z - m.z;
  h.x = body.x; h.y = body.y; h.z = body.z;
  if (jx * jx + jz * jz > R.tearDistance * R.tearDistance || dx * dx + dz * dz > a.breakRange * a.breakRange) {
    release(sim, m, a, R, END.DISTANCE);
    return;
  }
  if (h.t >= a.duration - EPS) { release(sim, m, a, R, END.TIME); return; }
  h.t += dt;
  h.pulse += dt;
  if (h.pulse >= R.pulseSeconds - EPS) {
    h.pulse -= R.pulseSeconds;
    hurtBody(sim, body, a.dps * R.pulseSeconds, m.index, m.x, m.z, a.damageKind, AVOID_SRC.STRIKE);
    if (!bodyOf(sim, h.targetKind, h.targetId, body)) { release(sim, m, a, R, END.TARGET_LOST); return; }
  }
  if (body.kind === TK.MECH) {
    const o = sim.mechs[body.slot];
    o.harpoonSlow = Math.min(o.harpoonSlow, a.slowFactor);
    harpoonTug(sim, o, m.x, m.z, a, dt);
    h.x = o.x; h.z = o.z;
  } else {
    const o = body.kind === TK.MONSTER ? sim.monsters.list[body.slot] : sim.vehicles.list[body.slot];
    tugOther(sim, m, o, a, R, dt);
    h.x = o.x; h.z = o.z;
  }
}

/** The empty harpoon flies home */
function comeBack(sim, m, R, dt) {
  const h = m.harpoon;
  const dx = m.x - h.x, dy = homeY(sim, m) - h.y, dz = m.z - h.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const step = R.returnSpeed * dt;
  if (d <= step + sim.rules.mech.radius || !m.alive) { h.x = m.x; h.y += dy; h.z = m.z; toPhase(sim, m, PH.IDLE); return; }
  h.x += (dx / d) * step; h.y += (dy / d) * step; h.z += (dz / d) * step;
}

/** Every harpoon for one tick (ArenaSim.step after the mechs' weapons and slots) */
export function stepHarpoons(sim, dt) {
  const rules = sim.world.parts;
  if (!rules || !sim.world.act) return;
  const R = rules.harpoon;
  const mechs = sim.mechs;
  for (let i = 0; i < mechs.length; i++) mechs[i].harpoonSlow = 1;
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    const h = m.harpoon;
    if (h.phase === PH.IDLE && !h.want) continue;
    const a = harpoonOf(sim, m);
    if (!a) { h.want = false; if (h.phase !== PH.IDLE) toPhase(sim, m, PH.IDLE); continue; }
    if (h.want) {
      h.want = false;
      if (h.phase === PH.IDLE && m.alive && sim.winnerTeam < 0) launch(sim, m, a, R);
    }
    if (h.phase === PH.IDLE) continue;
    if (h.phase === PH.RETURN) { comeBack(sim, m, R, dt); continue; }
    if (!m.alive || m.stun > 0 || sim.winnerTeam >= 0) { release(sim, m, a, R, END.BEARER); continue; }
    if (h.phase === PH.FLIGHT) fly(sim, m, a, R, dt); else hold(sim, m, a, R, dt);
  }
}
