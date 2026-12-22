// STEEL MEN: Crew - [C169] Defense: monsters overtake and use the width of the way (src/sim/monsterSteer.js). Own module,
// page dev/defense-path-test.html. Pure simulation (no three.js / DOM).
//   defensePathChecks({ check, log, balance, rules, arenas })
//     balance = data/balance.json + defense (data/defense.json); arenas = { defense, forefield } (data/arenas/<id>.json)
// What it checks (docs/blocks/C169.md, "Testy"): a runner behind a thrall / brute / each boss on open ground overtakes and
// loses at most PASS_LOSS against a free way; a mixed wave of 40 on every Defense map: median real speed of the runners
// outside narrow places, nobody in a wall, nobody standing long, the passing side kept, two runs = the same hashes; a body
// faces the way it walks.
// The numbers "before" (BEFORE) were measured by the same functions on the simulation before C169 (docs/notes/c169-defense-path.md).

import { ArenaSim } from '../src/sim/ArenaSim.js';
import { resolveMatch } from '../src/sim/match.js';
import { createBrain } from '../src/ai/MechBrain.js';
import { spawnMonster, MONSTER_STATE } from '../src/sim/monsters.js';
import { startWave } from '../src/sim/defense.js';
import { distToBox, flowDirection } from '../src/sim/defenseWorld.js';

const HUGE_HP = 1e9;
const NEVER = 1e6;
export const PASS_LOSS = 0.15;         // a runner behind a slower one: at most this much longer than alone
export const SPEED_SHARE = 0.85;       // median real speed of the runners in a wave / their own speed
export const SIDE_SECONDS = 1;         // the passing side of a monster changes at most once in this time
const PASS_LEADERS = Object.freeze(['thrall', 'brute', 'tyrant_warden', 'tyrant_overseer', 'tyrant_colossus']);
const PASS_FROM_Z = -200;              // the slower one starts here, the runner PASS_BEHIND m behind its edge
const PASS_BEHIND = 18;
const PASS_END = 45;                   // ... and the time counts until this far from the building (before its ring)
const PASS_MAX_S = 120;
const WAVE_COUNT = 40;                 // monsters of the mixed wave
const WAVE_NO = 9;                     // every common type, no boss
const WAVE_SEEDS = Object.freeze(['c169-a', 'c169-b', 'c169-c']);
const WAVE_SECONDS = Object.freeze({ defense: 60, forefield: 170 });
const WINDOW_S = 1;                    // real speed = net way in this time
const NARROW_WIDTH = 34;               // a place is narrow when the way between its walls is under this (m) ...
const NARROW_NEAR = 16;                // ... or such a place is this near
const NARROW_LOOK = 24;                // walls are searched this far to each side
const CORE_NEAR = 45;                  // nearer to the building the ring (C36) rules
const START_NEAR = 12;                 // nearer to its portal it is just coming out
const WALL_EPS = 0.05;                 // m of a body allowed inside a box (float / corner of two boxes)
const STAND_MOVE = 2;                  // standing = stays within this of a point while walking, outside the building's ring
const WAVE_HASH_EVERY = 30;
const FACE_OFF_DEG = 30;               // walking more than this off the way it faces = sliding
/** Measured before C169 (same seeds and functions): median runner speed share, longest stand s, share of sliding steps */
export const BEFORE = Object.freeze({
  defense: Object.freeze({ runner: 0.50, stand: 37.7, slide: 0.304 }),
  forefield: Object.freeze({ runner: 0.57, stand: 26.3, slide: 0.149 }),
});

const copy = (o) => JSON.parse(JSON.stringify(o));

/** Balance for the checks: the building cannot fall, no wave starts by itself (patch = more changes of the defense data) */
function isolated(balance, patch = null) {
  const d = copy(balance.defense);
  d.core.hp = HUGE_HP;
  d.waves.firstBreak = NEVER;
  if (patch) patch(d);
  return Object.assign({}, balance, { defense: d });
}

/** A Defense simulation with 4 mechs that stand still in corner (cx, cz) */
function idleSim(env, arena, seed, cx, cz, patch = null) {
  const b = isolated(env.balance, patch);
  const s = new ArenaSim({ balance: b, arena, match: resolveMatch(b, 'defense', { allies: 3 }), rules: env.rules, seed });
  s.mechs.forEach((m, i) => {
    m.x = m.prevX = cx + (i % 2) * 8; m.z = m.prevZ = cz + (i >> 1) * 8;
  });
  return s;
}

/** An empty field: the building in the south, one way of 480 m to it, the mechs far away in the north-east corner */
const flatArena = () => ({
  id: 'c169-flat', size: 600, wallHeight: 9, playerStart: { x: 280, z: -280, yawDeg: 0 }, core: { x: 0, z: 250 },
  coopSpawns: [{ x: 280, z: -280, yawDeg: 0 }, { x: 270, z: -280, yawDeg: 0 }, { x: 280, z: -270, yawDeg: 0 }, { x: 270, z: -270, yawDeg: 0 }],
  portals: [{ x: 0, z: -280, radius: 6, yawDeg: 180 }], obstacles: [],
});

/** Seconds a runner needs to PASS_END from the building, starting behind a monster of type leader (null = alone) */
export function passRun(env, leader) {
  const s = idleSim(env, flatArena(), 'c169-pass', 270, -290);
  const def = s.world.defense;
  const tr = def.types[def.typeIndex.runner];
  const size = leader ? def.types[def.typeIndex[leader]].radius : 0;
  const lead = leader ? s.monsters.list[spawnMonster(s, def.typeIndex[leader], 0, 0, PASS_FROM_Z, Math.PI, 0)] : null;
  const from = PASS_FROM_Z - size - tr.radius - PASS_BEHIND;
  const m = s.monsters.list[spawnMonster(s, def.typeIndex.runner, 0, 0, from, Math.PI, 0)];
  let touch = 0, passedAt = -1, side = 0, sideTick = -1, quickest = Infinity;
  while (s.tick < PASS_MAX_S * s.hz && distToBox(m.x, m.z, s.core) > PASS_END) {
    s.step(null);
    if (lead) {
      const d = Math.sqrt((m.x - lead.x) * (m.x - lead.x) + (m.z - lead.z) * (m.z - lead.z));
      if (d < m.radius + lead.radius) touch++;
      if (passedAt < 0 && m.z > lead.z) passedAt = s.tick;
    }
    const now = sideOf(s, m.slot);
    if (now !== 0 && now !== side) {
      if (side !== 0) quickest = Math.min(quickest, (s.tick - sideTick) / s.hz);
      side = now; sideTick = s.tick;
    }
  }
  return { seconds: s.tick / s.hz, way: (s.tick / s.hz) * m.speed, touch: touch / s.hz, passedAt: passedAt / s.hz, quickest };
}

/** The side a monster passes on now (1 right, -1 left, 0 none); before C169 there is none */
function sideOf(s, slot) {
  const st = s.monsters.steer;
  return st ? st.side[slot] : 0;
}

/** Width of the way at (x, z) across direction (dx, dz): free metres to both sides through the static boxes */
function widthAt(s, x, z, dx, dz) {
  const obs = s.world.arena.obstacles;
  let w = 0;
  for (let sd = -1; sd <= 1; sd += 2) {
    let free = 0;
    for (; free < NARROW_LOOK; free += 1) {
      const px = x - dz * sd * free, pz = z + dx * sd * free;
      let hit = false;
      for (let k = 0; k < obs.length && !hit; k++) {
        const o = obs[k];
        hit = !o.core && px > o.minX && px < o.maxX && pz > o.minZ && pz < o.maxZ;
      }
      if (hit) break;
    }
    w += free;
  }
  return w;
}

/** Per flow cell: 1 = a narrow place or near one */
function narrowMap(s) {
  const f = s.world.defense.flow;
  const n = f.cols, near = Math.ceil(NARROW_NEAR / f.cell);
  const raw = new Uint8Array(n * n), out = new Uint8Array(n * n);
  const d = { x: 0, z: 0 };
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (f.blocked[r * n + c]) continue;
      const x = f.origin + (c + 0.5) * f.cell, z = f.origin + (r + 0.5) * f.cell;
      flowDirection(f, x, z, d);
      if (widthAt(s, x, z, d.x, d.z) < NARROW_WIDTH) raw[r * n + c] = 1;
    }
  }
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      for (let a = Math.max(0, r - near); a <= Math.min(n - 1, r + near) && !out[r * n + c]; a++) {
        for (let b = Math.max(0, c - near); b <= Math.min(n - 1, c + near); b++) {
          if (raw[a * n + b] && (a - r) * (a - r) + (b - c) * (b - c) <= near * near) { out[r * n + c] = 1; break; }
        }
      }
    }
  }
  return out;
}

const median = (a) => (a.length ? [].concat(a).sort((x, y) => x - y)[a.length >> 1] : 0);

/**
 * A mixed wave of WAVE_COUNT monsters on an arena, mechs out of the way, for WAVE_SECONDS: real speeds, arrivals at the
 * building (first strike at it), standing, bodies in walls, sliding, side changes, hashes
 */
export function waveRun(env, arenaId, seed) {
  const arena = env.arenas[arenaId];
  const cornerOf = { defense: [112, 112], forefield: [187, 187] };
  const s = idleSim(env, arena, seed, cornerOf[arenaId][0], cornerOf[arenaId][1], (d) => {
    d.waves.first = WAVE_COUNT / 4; d.waves.perWave = 0; d.waves.perExtraMech = 1;
  });
  // the arena's own wave keys win over the data: the count is set directly
  startWave(s, WAVE_NO);
  s.defense.toSpawn = WAVE_COUNT; s.defense.waveTotal = WAVE_COUNT;
  const def = s.world.defense, f = def.flow, list = s.monsters.list, obs = s.world.arena.obstacles;
  const narrow = narrowMap(s);
  const n = list.length, win = Math.round(WINDOW_S * s.hz);
  const hx = new Float64Array(n * win), hz = new Float64Array(n * win), good = new Int32Array(n);
  const sx = new Float64Array(n), sz = new Float64Array(n), since = new Int32Array(n).fill(-1);
  const side = new Int8Array(n), sideTick = new Int32Array(n), arrived = new Int32Array(n).fill(-1), born = new Int32Array(n).fill(-1);
  const lastYaw = new Float64Array(n);
  const speeds = {}, hashes = [];
  let stand = 0, deepest = 0, slide = 0, steps = 0, quickest = Infinity, jerk = 0, turned = 0;
  const end = WAVE_SECONDS[arenaId] * s.hz;
  while (s.tick < end) {
    s.step(null);
    for (let i = 0; i < n; i++) {
      const m = list[i];
      if (!m.alive) continue;
      if (born[i] < 0) born[i] = s.tick;
      const db = distToBox(m.x, m.z, s.core);
      if (arrived[i] < 0 && m.state === MONSTER_STATE.WINDUP) arrived[i] = s.tick;
      for (let k = 0; k < obs.length; k++) {
        const o = obs[k];
        const px = Math.max(o.minX, Math.min(m.x, o.maxX)), pz = Math.max(o.minZ, Math.min(m.z, o.maxZ));
        const d = Math.sqrt((m.x - px) * (m.x - px) + (m.z - pz) * (m.z - pz));
        if (m.radius - d > deepest) deepest = m.radius - d;
      }
      const walking = m.state === MONSTER_STATE.WALK && db > CORE_NEAR;
      const p = def.portals[m.portal];
      const c = Math.floor((m.x - f.origin) / f.cell), r = Math.floor((m.z - f.origin) / f.cell);
      const open = walking && !narrow[r * f.cols + c] && Math.abs(m.x - p.x) + Math.abs(m.z - p.z) > START_NEAR;
      const at = i * win + (s.tick % win);
      if (open && good[i] >= win) {
        const t = def.types[m.type].id;
        const dx = m.x - hx[at], dz = m.z - hz[at];
        (speeds[t] = speeds[t] || []).push(Math.sqrt(dx * dx + dz * dz) / (WINDOW_S * m.speed));
      }
      hx[at] = m.x; hz[at] = m.z;
      good[i] = open ? good[i] + 1 : 0;
      if (walking) {
        const dx = m.x - m.prevX, dz = m.z - m.prevZ, l = Math.sqrt(dx * dx + dz * dz);
        if (l > 0.2 * m.speed * s.dt) {
          steps++;
          const cos = (dx * -Math.sin(m.yaw) + dz * -Math.cos(m.yaw)) / l;
          if (cos < Math.cos((FACE_OFF_DEG * Math.PI) / 180)) slide++;
        }
        let dy = m.yaw - m.prevYaw;
        dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI;
        if (dy * lastYaw[i] < 0 && Math.abs(dy - lastYaw[i]) > 0.03) jerk++;   // the body swings back within one tick
        lastYaw[i] = dy;
        turned += Math.abs(dy);
        if (since[i] < 0 || (m.x - sx[i]) * (m.x - sx[i]) + (m.z - sz[i]) * (m.z - sz[i]) > STAND_MOVE * STAND_MOVE) {
          since[i] = s.tick; sx[i] = m.x; sz[i] = m.z;
        } else stand = Math.max(stand, (s.tick - since[i]) / s.hz);
      } else { since[i] = -1; lastYaw[i] = 0; }
      const now = sideOf(s, i);
      if (now !== 0 && now !== side[i]) {
        if (side[i] !== 0) quickest = Math.min(quickest, (s.tick - sideTick[i]) / s.hz);
        side[i] = now; sideTick[i] = s.tick;
      }
    }
    if (s.tick % WAVE_HASH_EVERY === 0) hashes.push(s.stateHash());
  }
  const times = Array.from(arrived).filter((t) => t >= 0).sort((a, b) => a - b).map((t) => t / s.hz);
  const share = {};
  for (const id of Object.keys(speeds)) share[id] = { median: median(speeds[id]), n: speeds[id].length };
  return { share, arrived: times.length, first: times[0] || 0, half: times[times.length >> 1] || 0, last: times[times.length - 1] || 0,
    stand, deepest, slide: slide / Math.max(1, steps), jerk: jerk / Math.max(1, steps) * s.hz, turned: turned / Math.max(1, steps) * s.hz,
    quickest, hashes };
}

/** A real round with `bots` bots until the building falls: wave, seconds (for the note; minutes of computing) */
export function roundRun(env, bots, seed, maxSeconds = 3600) {
  const s = new ArenaSim({ balance: env.balance, arena: env.arenas.forefield, rules: env.rules, seed, createBrain, autoPlayer: true,
    match: resolveMatch(env.balance, 'defense', { allies: bots - 1 }) });
  while (s.tick < maxSeconds * s.hz && s.core.alive) s.step(null);
  return { wave: s.defense.wave, seconds: s.tick / s.hz, fell: !s.core.alive, kills: s.defense.killedTotal,
    deaths: s.mechs.map((m) => m.stats.deaths).join('/') };
}

const PIN_SECONDS = 120, PIN_FROM_S = 40, PIN_EVERY = 30;   // a mech is put beside a monster at a wall once a second
const PIN_OVERLAP_S = 0.5;             // ... and it slips out of the mech within this
const PIN_NEAR = 2;                  // ... the monster walks within this of the wall, the mech this far on its other side (m)

/**
 * A wave on the Forefield where mech 0 keeps appearing right beside a light monster that walks along a wall, so it pushes it
 * towards the wall: { drops, deepest m in a wall, wallTicks, overlap = monster ticks with the two bodies overlapping by
 * more than WALL_EPS (the drop itself puts them so), overlapMax = the longest such time of one monster (s) }
 */
export function pinRun(env, seed) {
  const s = idleSim(env, env.arenas.forefield, seed, 187, 187);
  startWave(s, WAVE_NO);
  s.defense.toSpawn = WAVE_COUNT; s.defense.waveTotal = WAVE_COUNT;
  const p = s.mechs[0], list = s.monsters.list, obs = s.world.arena.obstacles;
  const mechR = env.rules.mech.radius;
  const run = new Int32Array(list.length);
  let drops = 0, deepest = 0, wallTicks = 0, overlap = 0, longest = 0;
  while (s.tick < PIN_SECONDS * s.hz) {
    if (s.tick > PIN_FROM_S * s.hz && s.tick % PIN_EVERY === 0) {
      let best = null, gap = PIN_NEAR, wx = 0, wz = 0;
      for (const m of list) {
        if (!m.alive || m.heavy) continue;
        for (const o of obs) {
          const x = Math.max(o.minX, Math.min(m.x, o.maxX)), z = Math.max(o.minZ, Math.min(m.z, o.maxZ));
          const d = Math.sqrt((m.x - x) * (m.x - x) + (m.z - z) * (m.z - z)) - m.radius;
          if (d < gap) { gap = d; best = m; wx = x; wz = z; }
        }
      }
      if (best) {
        const l = Math.sqrt((best.x - wx) * (best.x - wx) + (best.z - wz) * (best.z - wz)) || 1;
        p.hp = HUGE_HP;
        p.x = p.prevX = best.x + ((best.x - wx) / l) * PIN_NEAR;
        p.z = p.prevZ = best.z + ((best.z - wz) / l) * PIN_NEAR;
        drops++;
      }
    }
    s.step(null);
    let any = false;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m.alive) { run[i] = 0; continue; }
      for (const o of obs) {
        const dx = m.x - Math.max(o.minX, Math.min(m.x, o.maxX)), dz = m.z - Math.max(o.minZ, Math.min(m.z, o.maxZ));
        const d = m.radius - Math.sqrt(dx * dx + dz * dz);
        if (d > deepest) deepest = d;
        if (d > WALL_EPS) any = true;
      }
      const near = m.radius + mechR - Math.sqrt((m.x - p.x) * (m.x - p.x) + (m.z - p.z) * (m.z - p.z));
      if (!m.heavy && p.alive && near > WALL_EPS) { overlap++; run[i]++; longest = Math.max(longest, run[i]); } else run[i] = 0;
    }
    if (any) wallTicks++;
  }
  return { drops, deepest, wallTicks, overlap, overlapMax: longest / s.hz };
}

const pct = (v) => `${(v * 100).toFixed(0)} %`;

export function defensePathChecks({ check, log, balance, rules, arenas }) {
  const env = { balance, rules, arenas };
  const alone = passRun(env, null);
  for (const id of PASS_LEADERS) {
    const r = passRun(env, id);
    check(r.passedAt >= 0 && r.seconds <= alone.seconds * (1 + PASS_LOSS) && r.quickest >= SIDE_SECONDS,
      `C169: a runner behind a ${id} on open ground overtakes it`,
      `${r.seconds.toFixed(1)} s (alone ${alone.seconds.toFixed(1)} s, at most +${pct(PASS_LOSS)}), in front after ${r.passedAt.toFixed(1)} s, touching ${r.touch.toFixed(1)} s`);
  }
  const pin = pinRun(env, WAVE_SEEDS[0]);
  check(pin.drops > 0 && pin.deepest <= WALL_EPS && pin.overlapMax <= PIN_OVERLAP_S, 'C169: a mech close to a monster at a wall does not press it into the wall',
    `deepest ${pin.deepest.toFixed(3)} m, ${pin.drops} tries; bodies overlap at most ${pin.overlapMax.toFixed(2)} s in a row`);
  for (const id of Object.keys(arenas)) {
    const runs = WAVE_SEEDS.map((seed) => waveRun(env, id, seed));
    const speed = median(runs.map((r) => (r.share.runner ? r.share.runner.median : 0)));
    const stand = Math.max.apply(null, runs.map((r) => r.stand));
    const deepest = Math.max.apply(null, runs.map((r) => r.deepest));
    const quickest = Math.min.apply(null, runs.map((r) => r.quickest));
    const slide = Math.max.apply(null, runs.map((r) => r.slide));
    const b = BEFORE[id];
    check(speed >= SPEED_SHARE, `C169: ${id} - a mixed wave of ${WAVE_COUNT}: the runners really run outside narrow places`,
      `median ${pct(speed)} of their speed (at least ${pct(SPEED_SHARE)}; before C169 ${pct(b.runner)})`);
    check(stand <= b.stand, `C169: ${id} - nobody stands longer than before on the way`, `${stand.toFixed(1)} s (before ${b.stand.toFixed(1)} s)`);
    check(deepest <= WALL_EPS, `C169: ${id} - nobody in a wall`, `deepest ${deepest.toFixed(3)} m`);
    check(quickest >= SIDE_SECONDS, `C169: ${id} - the passing side changes at most once in ${SIDE_SECONDS} s`,
      Number.isFinite(quickest) ? `quickest change ${quickest.toFixed(2)} s` : 'no change');
    check(slide <= b.slide, `C169: ${id} - bodies walk where they face`,
      `${pct(slide)} of the steps more than ${FACE_OFF_DEG}° off (before ${pct(b.slide)})`);
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      log(`     ${WAVE_SEEDS[i]}: ${Object.keys(r.share).map((k) => `${k} ${pct(r.share[k].median)}`).join(', ')}; first strike ${r.first.toFixed(0)} s, `
        + `half ${r.half.toFixed(0)} s, last ${r.last.toFixed(0)} s (${r.arrived} of ${WAVE_COUNT}), stand ${r.stand.toFixed(1)} s`);
    }
    const again = waveRun(env, id, WAVE_SEEDS[0]).hashes;
    const diff = again.findIndex((h, i) => h !== runs[0].hashes[i]);
    check(diff === -1 && again.length === runs[0].hashes.length, `C169: ${id} - the same seed gives the same hashes`,
      diff === -1 ? `${again.length} hashes` : `first difference at sample ${diff}`);
  }
}
