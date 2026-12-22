// STEEL MEN: Crew - [C169] Defense: walking monsters overtake slower ones and use the width of the way. Not a path finder:
// the way still comes from the flow fields (defenseWorld.js, mechFlow.js); this module looks ahead along
// them and bends the direction a little.
// Simulation module (deterministic, fixed step, no rng, no three.js / DOM, no allocation per tick).
//
// Only in Defense: pool.steer is null in Monster Hunter and in the Steelfront jungle (worlds without a building), so their
// monsters walk exactly as before. Off near the goal too (the ring round the building C36 / C48, the strike distance of a
// mech C31): there lanes and passing fade out and the old rules take over.
//
// Per monster slot (typed arrays, hashed by hashSteer):
//   lane   its own steady place across the way, -1 .. 1 (golden ratio of the monster id: neighbours in the queue differ)
//   gx gz  the point it heads for (has = 1): the farthest point of the field's way it sees (steer.leadSteps x leadStep m),
//          moved across the way by its lane - the field alone pulls everybody onto one line. Between walls the lanes share
//          the free width, so they draw in before a gate and spread behind it
//   want   angle off that direction chosen at its last plan to pass somebody (rad, + = right)
//   yawV   turning rate of its body (rad / s): the yaw follows the way like a damped spring, at most at the type's turn
//          rate; it walks where it faces, so there are no jerks and the legs never slide
//   side   the side it passes on (+1 right, -1 left, 0 = nobody in the way) and hold = s it must keep that side
//   pace   share of its speed (1 = full): it slows behind a slower one it cannot pass yet instead of leaning on it
//   paceTo the pace chosen at its last plan
//   ax az  where it last got on, still = s it has been within steer.stillMove of it: after steer.stillSeconds it presses on
//          straight by the old rules (the others slide it round, slideRound) for as long, then it plans again
//   due    1 = plan at its next step (set every rules.defense.thinkSeconds, staggered by slot)
//
// A plan looks steer.lookSeconds ahead: every angle of steer.anglesDeg is tried against the bodies in front (time to contact
// from both velocities) and the walls (cells of the flow field); the cheapest one wins.

import { flowDirection } from './defenseWorld.js';
import { angleDiff, approach, clamp, wrapAngle, yawOf, DEG_TO_RAD } from './math.js';

const EPS = 1e-6;
const GOLDEN = 0.6180339887498949;
const HALF_PI = Math.PI / 2;
const NO_CONTACT = Infinity;
const LANE_TRIES = 3;        // a lane point behind a corner is tried at half and a quarter of its distance from the way too

// scratch (module constants, reused)
const along = { x: 0, z: 0 };

/** Steering state of the monsters of a Defense pool (list = its slots); null for a world without a building / without the rules */
export function createSteer(world, rules, list) {
  const S = rules.defense.steer;
  const capacity = list.length;
  if (!S || !world.defense.core) return null;
  const angles = [0];   // rad: 0, then +a, -a for every angle of the config
  for (let i = 0; i < S.anglesDeg.length; i++) angles.push(S.anglesDeg[i] * DEG_TO_RAD, -S.anglesDeg[i] * DEG_TO_RAD);
  return {
    S, list,
    angles: Float64Array.from(angles),
    lane: new Float64Array(capacity),
    gx: new Float64Array(capacity), gz: new Float64Array(capacity), has: new Uint8Array(capacity),
    want: new Float64Array(capacity), yawV: new Float64Array(capacity),
    side: new Int8Array(capacity), hold: new Float64Array(capacity),
    pace: new Float64Array(capacity).fill(1), paceTo: new Float64Array(capacity).fill(1),
    ax: new Float64Array(capacity), az: new Float64Array(capacity), still: new Float64Array(capacity),
    due: new Uint8Array(capacity).fill(1),
    // scratch of one plan: the points of the way ahead; the bodies in front (relative position, velocity, distance to keep)
    wx: new Float64Array(S.leadSteps), wz: new Float64Array(S.leadSteps),
    px: new Float64Array(capacity), pz: new Float64Array(capacity),
    vx: new Float64Array(capacity), vz: new Float64Array(capacity), gap: new Float64Array(capacity),
    count: 0,
  };
}

/** A new monster in slot i (id = its monster id) at (x, z) */
export function resetSteerSlot(st, i, id, x = 0, z = 0) {
  const g = id * GOLDEN;
  st.lane[i] = 2 * (g - Math.floor(g)) - 1;
  st.side[i] = 0; st.hold[i] = 0; st.ax[i] = x; st.az[i] = z; st.gx[i] = 0; st.gz[i] = 0;
  steerRest(st, i);
}

/** Round start */
export function resetSteer(st) {
  for (let i = 0; i < st.lane.length; i++) resetSteerSlot(st, i, 0);
}

/** State hash part (the active slots) */
export function hashSteer(st, add) {
  const list = st.list;
  for (let i = 0; i < list.length; i++) {
    if (!list[i].active) continue;
    add(st.lane[i]); add(st.gx[i]); add(st.gz[i]); add(st.has[i]); add(st.want[i]); add(st.yawV[i]);
    add(st.side[i]); add(st.hold[i]); add(st.pace[i]); add(st.paceTo[i]); add(st.due[i]);
    add(st.ax[i]); add(st.az[i]); add(st.still[i]);
  }
}

/**
 * One step of monster m. dir = the direction of the old rules (unit: the field's, or straight at its mech), field = the flow
 * field it follows (defense.flow or a mech's, null = straight), blocked = the cells that count as walls on this way, room =
 * metres it still has before the old rules take over (strike distance / ring of the building): lanes and passing fade out
 * over the last steer.fade metres.
 */
export function steerStep(sim, m, t, dir, field, blocked, room, dt) {
  const st = sim.monsters.steer;
  const S = st.S;
  const i = m.slot;
  if (st.hold[i] > 0) st.hold[i] = st.hold[i] > dt ? st.hold[i] - dt : 0;
  const mx = m.x - st.ax[i], mz = m.z - st.az[i];
  if (mx * mx + mz * mz > S.stillMove * S.stillMove) { st.ax[i] = m.x; st.az[i] = m.z; st.still[i] = 0; } else st.still[i] += dt;
  if (st.still[i] >= 2 * S.stillSeconds) st.still[i] = 0;
  if (wedged(st, i)) {
    st.want[i] = 0; st.paceTo[i] = 1; st.has[i] = 0;
    if (st.hold[i] <= 0) st.side[i] = 0;
  } else if (st.due[i]) {
    st.due[i] = 0;
    const cost = sim.structures && sim.structures.active > 0 ? sim.structures.cellCost : null;
    const fade = room < S.fade ? room / S.fade : 1;
    st.has[i] = 0;
    if (field) lead(sim, st, m, field, blocked, cost, fade);
    heading(st, m, dir);
    plan(sim, st, m, dir, blocked, cost, fade);
  } else heading(st, m, dir);
  const a = st.want[i];
  const cos = Math.cos(a), sin = Math.sin(a);
  const fx = dir.x, fz = dir.z;
  dir.x = fx * cos - fz * sin;       // right of (x, z) = (-z, x)
  dir.z = fz * cos + fx * sin;
  const w = S.turnSpring;
  st.yawV[i] = clamp(st.yawV[i] + (w * w * angleDiff(m.yaw, yawOf(dir.x, dir.z)) - 2 * w * st.yawV[i]) * dt, -t.turnRate, t.turnRate);
  m.yaw = wrapAngle(m.yaw + st.yawV[i] * dt);
  st.pace[i] = approach(st.pace[i], st.paceTo[i], S.paceRate * dt);
  const hx = -Math.sin(m.yaw), hz = -Math.cos(m.yaw);
  const on = hx * dir.x + hz * dir.z;
  const step = m.speed * st.pace[i] * (on > S.turnPace ? on : S.turnPace) * dt;
  m.x += hx * step;
  m.z += hz * step;
}

/** dir = towards the point monster m heads for (unchanged without one, or once it stands on it) */
function heading(st, m, dir) {
  const i = m.slot;
  if (st.has[i] === 0) return;
  const dx = st.gx[i] - m.x, dz = st.gz[i] - m.z;
  const l = Math.sqrt(dx * dx + dz * dz);
  if (l < st.S.leadNear) return;
  dir.x = dx / l; dir.z = dz / l;
}

/** Walks or strikes by the old rules: the plan, the turn and the wedge count are dropped (the side is kept for its hold) */
export function steerRest(st, i) {
  st.has[i] = 0; st.want[i] = 0; st.yawV[i] = 0; st.pace[i] = 1; st.paceTo[i] = 1; st.due[i] = 1; st.still[i] = 0;
}

/** Wedged in a crowd: no way on for steer.stillSeconds (then it presses straight on for as long) */
export const wedged = (st, i) => st.still[i] >= st.S.stillSeconds;

/** Is (x, z) in a wall cell (static, grown by rules.defense.flowClearance) or in one a structure makes expensive? */
function wallAt(flow, blocked, cost, x, z) {
  const last = flow.cols - 1;
  const c = Math.floor((x - flow.origin) / flow.cell), r = Math.floor((z - flow.origin) / flow.cell);
  if (c < 0 || r < 0 || c > last || r > last) return true;
  const k = r * flow.cols + c;
  return blocked[k] !== 0 || (cost !== null && cost[k] > 0);
}

/** Free metres from (x, z) along (dx, dz) up to max, in steps of steer.probeStep */
function freeWay(flow, blocked, cost, x, z, dx, dz, max, step) {
  for (let d = step; d <= max; d += step) if (wallAt(flow, blocked, cost, x + dx * d, z + dz * d)) return d - step;
  return max;
}

/** No wall on the straight line from (x, z) to (tx, tz)? */
function clearLine(flow, blocked, cost, x, z, tx, tz, step) {
  const dx = tx - x, dz = tz - z;
  const n = Math.ceil(Math.sqrt(dx * dx + dz * dz) / step);
  for (let k = 1; k <= n; k++) if (wallAt(flow, blocked, cost, x + (dx * k) / n, z + (dz * k) / n)) return false;
  return true;
}

/** The point m heads for (gx, gz, has): see the header. None while it stands in a wall cell (the field leads it out) */
function lead(sim, st, m, field, blocked, cost, fade) {
  const S = st.S;
  const i = m.slot;
  const flow = sim.world.defense.flow;
  const ps = S.probeStep;
  if (wallAt(flow, blocked, cost, m.x, m.z)) return;
  let x = m.x, z = m.z, n = 0;
  for (; n < S.leadSteps; n++) {
    flowDirection(field, x, z, along);
    if (along.x * along.x + along.z * along.z < EPS) break;   // the goal cells of a mech's field
    x += along.x * S.leadStep; z += along.z * S.leadStep;
    if (wallAt(flow, blocked, cost, x, z)) break;             // a structure across the way (the field goes through it)
    st.wx[n] = x; st.wz[n] = z;
  }
  for (let k = n - 1; k >= 0; k--) {
    x = st.wx[k]; z = st.wz[k];
    if (!clearLine(flow, blocked, cost, m.x, m.z, x, z, ps)) continue;
    st.has[i] = 1; st.gx[i] = x; st.gz[i] = z;
    flowDirection(field, x, z, along);
    const rx = -along.z, rz = along.x;                        // across the way there
    const right = freeWay(flow, blocked, cost, x, z, rx, rz, S.laneMax, ps) * S.laneShare;
    const left = freeWay(flow, blocked, cost, x, z, -rx, -rz, S.laneMax, ps) * S.laneShare;
    let off = (((st.lane[i] + 1) / 2) * (right + left) - left) * fade;
    for (let q = 0; q < LANE_TRIES; q++, off /= 2) {
      if (!clearLine(flow, blocked, cost, m.x, m.z, x + rx * off, z + rz * off, ps)) continue;
      st.gx[i] = x + rx * off; st.gz[i] = z + rz * off;
      return;
    }
    return;
  }
}

/** Chooses the side, the angle and the pace of m for the next thinkSeconds (dir = where it heads without the others) */
function plan(sim, st, m, dir, blocked, cost, fade) {
  const S = st.S;
  const i = m.slot;
  const flow = sim.world.defense.flow;
  const dx = dir.x, dz = dir.z;
  const rx = -dz, rz = dx;                                   // to the right of the way
  if (fade <= 0) {
    st.want[i] = 0; st.paceTo[i] = 1;
    if (st.hold[i] <= 0) st.side[i] = 0;
    return;
  }
  const inWall = wallAt(flow, blocked, cost, m.x, m.z);      // pressed to a wall / a structure: the field leads it out
  gather(sim, st, m, dx, dz);
  const keep = st.hold[i] > 0 ? st.side[i] : 0;              // the side it has to keep
  const angles = st.angles;
  let best = Infinity, bestA = 0, bestT = NO_CONTACT, freeT = NO_CONTACT;
  for (let k = 0; k < angles.length; k++) {                  // straight on first
    const a = angles[k];
    if (a * keep < 0) continue;
    const cos = Math.cos(a), sin = Math.sin(a);
    const cx = dx * cos + rx * sin, cz = dz * cos + rz * sin;
    let c = (Math.abs(a) * S.angleCost + Math.abs(a - st.want[i]) * S.keepCost) / HALF_PI;
    if (k > 0) {
      if (inWall || wallAt(flow, blocked, cost, m.x + cx * S.wallNear, m.z + cz * S.wallNear)) c += S.wallCost;
      else if (wallAt(flow, blocked, cost, m.x + cx * S.wallFar, m.z + cz * S.wallFar)) c += S.wallFarCost;
      if (a * st.side[i] < 0) c += S.sideCost;
    }
    const time = contact(st, cx * m.speed, cz * m.speed, S.lookSeconds);
    if (k === 0) freeT = time;
    if (time < S.lookSeconds) c += S.bodyCost * (1 - time / S.lookSeconds) + S.bodyBase;
    if (c < best - EPS) { best = c; bestA = a; bestT = time; }
  }
  // a side is taken when somebody stands in its way and it goes round; it ends once the way has been free for holdSeconds
  if (freeT < S.lookSeconds && bestA !== 0) {
    const s = bestA > 0 ? 1 : -1;
    if (s === st.side[i] || keep === 0) { st.side[i] = s; st.hold[i] = S.holdSeconds; }
  } else if (st.hold[i] <= 0) st.side[i] = 0;
  st.want[i] = bestA * fade;
  st.paceTo[i] = bestT < S.followSeconds ? followPace(st, m, dx, dz, bestA) : 1;
}

/** The living monsters in front of m within steer.lookSeconds into the scratch arrays (heavy ones ignore light ones that walk;
 *  one that strikes holds its place even against them) */
function gather(sim, st, m, dx, dz) {
  const S = st.S;
  const list = sim.monsters.list;
  let n = 0;
  for (let j = 0; j < list.length; j++) {
    const o = list[j];
    if (o === m || !o.alive || (m.heavy && !o.heavy && !o.anchor)) continue;
    const px = o.x - m.x, pz = o.z - m.z;
    const gap = m.radius + o.radius + S.gap + o.radius * S.gapShare;
    const far = m.speed * S.lookSeconds + gap;
    if (px * px + pz * pz > far * far || px * dx + pz * dz <= 0) continue;   // too far / beside or behind it
    const v = o.state === 0 && !o.anchor && o.stun <= 0 ? o.speed * st.pace[o.slot] : 0;   // 0 = MONSTER_STATE.WALK
    st.px[n] = px; st.pz[n] = pz;
    st.vx[n] = -Math.sin(o.yaw) * v; st.vz[n] = -Math.cos(o.yaw) * v;
    st.gap[n] = gap;
    n++;
  }
  st.count = n;
}

/** Seconds until m walking at (vx, vz) comes within the gap of a gathered body; at least `max` = none */
function contact(st, vx, vz, max) {
  let first = NO_CONTACT;
  for (let k = 0; k < st.count; k++) {
    const px = st.px[k], pz = st.pz[k];
    const wx = vx - st.vx[k], wz = vz - st.vz[k];
    const b = px * wx + pz * wz;                             // > 0: closing in
    if (b <= EPS) continue;
    const c = px * px + pz * pz - st.gap[k] * st.gap[k];
    const a = wx * wx + wz * wz;
    if (c <= 0) {                                            // inside the gap already: worse the straighter it goes on in
      const cos = b / Math.sqrt(a * (px * px + pz * pz));
      const t = max * (1 - cos);
      if (t < first) first = t;
      continue;
    }
    const q = b * b - a * c;
    if (q <= 0) continue;
    const t = (b - Math.sqrt(q)) / a;
    if (t < first) first = t;
  }
  return first;
}

/** Pace behind the bodies m would touch at angle a: the slowest of them along its way + steer.followGain per metre of gap */
function followPace(st, m, dx, dz, a) {
  const S = st.S;
  const cos = Math.cos(a), sin = Math.sin(a);
  const cx = dx * cos - dz * sin, cz = dz * cos + dx * sin;
  let v = m.speed;
  for (let k = 0; k < st.count; k++) {
    const px = st.px[k], pz = st.pz[k];
    const ahead = px * cx + pz * cz;
    if (ahead <= 0) continue;
    const aside = Math.abs(px * cz - pz * cx);
    if (aside >= st.gap[k]) continue;
    const free = ahead - Math.sqrt(st.gap[k] * st.gap[k] - aside * aside);
    const u = st.vx[k] * cx + st.vz[k] * cz + (free > 0 ? free * S.followGain : 0);
    if (u < v) v = u;
  }
  const p = v / m.speed;
  return p < S.paceMin ? S.paceMin : p;
}
