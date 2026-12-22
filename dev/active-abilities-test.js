// STEEL MEN: Crew - checks of block C86 (active part abilities of the RTS on the Q / E slots), headless: catalog (Crew
// units), loadout -> def.act, and in the simulation: jetpack flight to the crosshair distance (arc, landing, cooldown,
// no steering), landing on a roof and falling off its edge, [C170] the flight curve (climb time, hold, no jump of the
// height at obstacles, speed of the way, low ceiling, the client rewound in a flight), hop (heat, cooldown), charge (hit through the C83 rules,
// knock-back, a wall ends it without damage), cloak (hidden while standing, Camo drops it moving, Stealth keeps it,
// an own shot breaks it, cooldown after), detection reveals a cloaked enemy, bots use the abilities, determinism, the
// state hash of a match without these parts unchanged by the block, network (protocol v22 active section, applyActive),
// the prediction context steps a flight like the host, forbidden APIs in activeAbilities.js.
// Open dev/active-abilities-test.html through the local server (port 8090).
import { ArenaSim } from '../src/sim/ArenaSim.js';
import { resolveMatch } from '../src/sim/match.js';
import { createBrain } from '../src/ai/MechBrain.js';
import { createCommand, createMech, stepMechBody } from '../src/sim/mech.js';
import { createStepContext } from '../src/sim/predict.js';
import { EV, SURFACE } from '../src/sim/events.js';
import { ACT_END, ACT_KIND, ACT_MOVE, ACT_STATUS, CLOAK_END, NO_ACT, activeStatus, actDefOf, botSees, hiddenFrom }
  from '../src/sim/activeAbilities.js';
import { ARENA_RULES, NET_QUANT } from '../src/config.js';
import { LOADOUT_DATA, LOADOUT_ROOT_URL } from '../src/config/loadout.js';
import { buildCatalog, getPart } from '../src/loadout/catalog.js';
import { makeLoadout } from '../src/loadout/loadout.js';
import { buildBalancePatch, mergeBalancePatch } from '../src/loadout/convert.js';
import { CONTROL, EventHistory, applyActive, createPacketWriter, createSnapshot, decodeSnapshot, encodeSnapshot, PacketReader }
  from '../src/net/protocol.js';

const out = document.getElementById('out');
const lines = [];
let failures = 0;
const log = (s) => { lines.push(s); out.innerHTML = lines.join('\n'); };
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  log(`<span class="${ok ? 'ok' : 'bad'}">${ok ? 'OK  ' : 'FAIL'}</span> ${label}${detail ? ` - ${detail}` : ''}`);
};
const section = (title) => log(`\n<b>${title}</b>`);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const fetchJson = async (path) => (await fetch(new URL(path, LOADOUT_ROOT_URL))).json();
const f2 = (v) => (Number.isFinite(v) ? v.toFixed(2) : String(v));

const BASE = { legs: 'Basic.legs', torso: 'Basic.torso', armL: 'Basic.arm', armR: 'Basic.arm' };
const RUN_TICKS = 900;

let catalog = null;
let balance = null;
let duelArena = null;

function place(m, x, z, yaw) {
  m.x = m.prevX = x; m.z = m.prevZ = z;
  m.legYaw = m.prevLegYaw = yaw;
  m.twist = m.prevTwist = 0;
  m.pitch = m.prevPitch = 0;
  m.speed = 0; m.strafeSpeed = 0;
}

function balanceWith(loadouts, base = balance) {
  const entries = Object.entries(loadouts).map(([id, parts]) => {
    const l = { ...BASE, ...parts };
    return { id, loadout: makeLoadout('earth',l.legs, l.torso, l.armL, l.armR) };
  });
  const { patch, skipped } = buildBalancePatch(catalog, entries);
  if (skipped.length) throw new Error(`loadouts skipped: ${skipped.join(', ')}`);
  return mergeBalancePatch(base, patch);
}

function duel(b, ids, seed = 7, brains = false, extra = {}) {
  const match = resolveMatch(b, 'duel', { playerMech: ids[0], enemyMechs: ids.slice(1), enemies: ids.length - 1 });
  return new ArenaSim({ balance: b, arena: duelArena, match, rules: ARENA_RULES, seed, createBrain: brains ? createBrain : null,
    autoPlayer: brains, ...extra });
}

function eventsOf(sim, type) {
  const list = [];
  for (let i = 0; i < sim.events.count; i++) if (sim.events.list[i].type === type) list.push({ ...sim.events.list[i] });
  return list;
}

/** Runs until the player's slot k is READY (max n ticks; the start countdown first) */
function untilReady(sim, cmd, k, n = 600) {
  for (let i = 0; i < n; i++) {
    if (activeStatus(sim.world.act, sim.player, k) === ACT_STATUS.READY) return true;
    sim.step(cmd);
  }
  return false;
}

/** One press of slot k (a tick held, a tick released) */
function press(sim, cmd, k) {
  const f = k === 0 ? 'ability1' : 'ability2';
  cmd[f] = true;
  sim.step(cmd);
  const ev = eventsOf(sim, EV.ACTIVE_START);
  cmd[f] = false;
  return ev;
}

// ---------------------------------------------------------------------------------------------------------------- catalog

function catalogChecks() {
  section('Catalog (RTS abilities -> Crew units)');
  const S = catalog.config.abilities?.active;
  check(!!S, 'data/loadout.json abilities.active present');
  const ab = (id, type) => (getPart(catalog, id)?.abilities ?? []).find((a) => a.type === type);
  const jet = ab('Jetpack.torso', 'flight');
  check(jet && near(jet.range, 90 * S.rangeScale) && near(jet.speed, 30 * S.speedScale) && near(jet.height, 30 * S.heightScale)
    && !jet.clips, 'Jetpack: flight range / speed / height scaled (no clips: [C133] the RTS dropped them, the view plays ANIM_RIG.airDefaultClips)',
    JSON.stringify(jet));
  const hop = ab('Speed.legs', 'hopRun');
  check(hop && near(hop.range, 42 * S.hopRangeScale) && near(hop.height, 5 * S.heightScale), 'Speed: hop range x hopRangeScale',
    JSON.stringify(hop));
  const ch = ab('Charge.legs', 'charge');
  check(ch && near(ch.range, 55 * S.rangeScale) && near(ch.hitDamage.physical, 25 * S.damageScale) && ch.speedFactor === 2.6,
    'Charge: range, hit damage scaled', JSON.stringify(ch));
  const det = ab('Recon.torso', 'detection');
  check(det && near(det.radius, 90 * S.rangeScale), 'Recon: detection radius scaled', JSON.stringify(det));
  const camo = ab('Camo.torso', 'cloak'), st = ab('Stealth.legs', 'cloak');
  check(camo && camo.duration === 15 && !camo.whileMoving && st && st.whileMoving === true, 'cloak: seconds unchanged, whileMoving kept');
  // the bot sets are copies of these numbers (balance.activeAbilities.bots.sets)
  const sets = balance.activeAbilities.bots.sets;
  const flat = sets.flat().filter(Boolean);
  const same = (t, src) => { const c = flat.find((a) => a.type === t); return c && Object.keys(src).every((k) => k === 'clips' || JSON.stringify(c[k]) === JSON.stringify(src[k])); };
  check(same('flight', jet) && same('charge', ch) && same('hopRun', hop), 'bot sets = the catalog numbers (places that diverge)');
}

// ---------------------------------------------------------------------------------------------------------------- sim

function flightChecks() {
  section('Jetpack flight');
  const b = balanceWith({ a: { torso: 'Jetpack.torso' }, z: {} });
  const sim = duel(b, ['a', 'z']);
  const p = sim.player;
  const A = actDefOf(p.def, sim.world.act);
  check(A.slots[0]?.kind === ACT_KIND.FLIGHT && A.slots[1] === null, 'def.act: flight on the torso slot');
  const cmd = createCommand();
  check(untilReady(sim, cmd, 0), 'torso slot becomes READY');
  place(p, -50, 95, 0);
  place(sim.mechs[1], 60, -95, Math.PI);
  cmd.aimYaw = 0; cmd.aimPitch = 0;
  const st = press(sim, cmd, 0);
  const a = A.slots[0];
  check(st.length === 1 && st[0].c === ACT_KIND.FLIGHT && p.actMove === ACT_MOVE.FLIGHT, 'ACTIVE_START (flight) on Q',
    JSON.stringify(st[0]));
  check(near(p.actToZ, 95 - a.range, 0.5) && near(p.actToX, -50, 0.5), 'target = the crosshair distance clamped to range',
    `${f2(p.actToX)}, ${f2(p.actToZ)} (range ${a.range})`);
  check(near(p.aux[0].cooldown, a.cooldown, 0.1), 'cooldown starts at take-off', f2(p.aux[0].cooldown));
  let top = 0, end = null, yaw = p.legYaw;
  cmd.throttle = 1; cmd.turn = 1; cmd.sprint = true;   // no steering / sprint in flight
  for (let i = 0; i < 600 && !end; i++) {
    sim.step(cmd);
    top = Math.max(top, p.alt);
    const e = eventsOf(sim, EV.ACTIVE_END);
    if (e.length) end = e[0];
    if (!end && !near(p.legYaw, yaw, 1e-9)) { yaw = NaN; }
  }
  check(top >= a.height * 0.9 && top <= a.height + 0.01, 'the arc reaches the height', f2(top));
  check(!!end && end.b === ACT_MOVE.FLIGHT && end.d === ACT_END.LANDED && p.alt === 0, 'lands (ACTIVE_END, alt 0)', JSON.stringify(end));
  check(near(p.z, 95 - a.range, 1) && !Number.isNaN(yaw), 'landed on the target, the legs never turned', `${f2(p.x)}, ${f2(p.z)}`);
  cmd.throttle = 0; cmd.turn = 0; cmd.sprint = false;
  check(activeStatus(sim.world.act, p, 0) === ACT_STATUS.COOLDOWN && press(sim, cmd, 0).length === 0, 'cooldown: no second jump');

  section('Jetpack to a roof, off its edge');
  p.aux[0].cooldown = 0;
  place(p, 0, 60, 0);
  sim.step(cmd);
  const st2 = press(sim, cmd, 0);
  check(st2.length === 1 && near(p.actToY, 16, 0.01), 'aimed at the 16 m block: lands on its top', `toY ${f2(p.actToY)}`);
  for (let i = 0; i < 600 && p.actMove !== ACT_MOVE.NONE; i++) sim.step(cmd);
  check(near(p.alt, 16, 0.01) && Math.abs(p.z) <= 7 && Math.abs(p.x) <= 7, 'stands on the roof', `alt ${f2(p.alt)} at ${f2(p.x)}, ${f2(p.z)}`);
  for (let i = 0; i < 30; i++) sim.step(cmd);
  check(near(p.alt, 16, 0.01), 'stays up while standing');
  cmd.throttle = 1;
  let fell = null;
  for (let i = 0; i < 300 && !fell; i++) { sim.step(cmd); const e = eventsOf(sim, EV.ACTIVE_END); if (e.length) fell = e[0]; }
  cmd.throttle = 0;
  check(!!fell && fell.b === ACT_MOVE.FALL && p.alt === 0, 'walks off the edge and falls (ACTIVE_END FALL)', JSON.stringify(fell));
}

/**
 * [C170] One whole flight from (x, z) at `alt` with the crosshair at `pitch` (yaw 0 = towards -Z): the state before the
 * press and after every tick, the start and end events. null = it did not start.
 */
function fly(sim, cmd, { x, z, pitch = 0, alt = 0 }) {
  const p = sim.player;
  cmd.ability1 = false;
  sim.step(cmd);   // the button released
  p.aux[0].cooldown = 0;
  place(p, x, z, 0);
  p.alt = p.prevAlt = alt; p.vy = 0;
  p.pitch = p.prevPitch = pitch;
  cmd.aimYaw = 0; cmd.aimPitch = pitch;
  const row = () => ({ x: p.x, z: p.z, alt: p.alt });
  const rows = [row()];
  const start = press(sim, cmd, 0)[0];
  if (!start) return null;
  const f = { rows, start, dur: p.actDur, go: p.actGo, tail: p.actTail, fromY: p.actFromY, toX: p.actToX, toY: p.actToY,
    toZ: p.actToZ, cruise: Math.max(p.actFromY, p.actToY) + p.actApex, cooldown: p.aux[0].cooldown, end: null };
  rows.push(row());
  for (let i = 0; i < 600 && !f.end; i++) {
    sim.step(cmd);
    rows.push(row());
    const e = eventsOf(sim, EV.ACTIVE_END);
    if (e.length) f.end = e[0];
  }
  return f;
}

/** [C170] s a fall from rest takes for `drop` m: gravity, at most flight.maxFallSpeed */
function fallSeconds(drop) {
  const g = balance.activeAbilities.gravity, v = balance.activeAbilities.flight.maxFallSpeed;
  const free = v * v / (2 * g);   // m until the highest speed
  return drop <= free ? Math.sqrt(2 * drop / g) : v / g + (drop - free) / v;
}

/**
 * [C170] What every flight must keep: climb time, hold, fall, no jump of the height, speed of the way, above every
 * obstacle. Its length = climb + hold + fall of this drop + at most `extra` s (waits at obstacles, a long way).
 */
function checkFlight(label, sim, f, { extra = 0 } = {}) {
  if (!f || !f.end) { check(false, `${label}: the flight starts and ends`, f ? 'no ACTIVE_END' : 'no ACTIVE_START'); return; }
  const B = balance.activeAbilities.flight, dt = sim.dt;
  const speedMax = actDefOf(sim.player.def, sim.world.act).slots[0].speed;
  const rise = f.cruise - f.fromY, drop = f.cruise - f.toY;
  const { rows } = f;
  const r = ARENA_RULES.mech.radius - 0.05;
  let t95 = -1, top = 0, level = 0, up = 0, down = 0, fast = 0, under = 0;
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    if (t95 < 0 && b.alt >= f.fromY + 0.95 * rise) t95 = i * dt;
    top = Math.max(top, b.alt);
    if (b.alt >= f.cruise - 0.01) level++;
    up = Math.max(up, (b.alt - a.alt) / dt);
    down = Math.max(down, (a.alt - b.alt) / dt);
    fast = Math.max(fast, Math.hypot(b.x - a.x, b.z - a.z) / dt);
    for (const o of sim.world.arena.obstacles) {   // the body over an obstacle = the feet above its top
      const cx = Math.min(Math.max(b.x, o.minX), o.maxX), cz = Math.min(Math.max(b.z, o.minZ), o.maxZ);
      if (Math.hypot(b.x - cx, b.z - cz) < r) under = Math.max(under, o.maxY - b.alt);
    }
  }
  const n = rows.length - 1;
  const speedAt = (i) => Math.hypot(rows[i].x - rows[i - 1].x, rows[i].z - rows[i - 1].z) / dt;
  const seconds = n * dt;
  const least = B.climbSeconds + B.holdSeconds + fallSeconds(drop);
  check(t95 >= 1.2 && t95 <= 1.6, `${label}: 95 % of the height in 1.2-1.6 s`, `${f2(t95)} s, height ${f2(top)} m`);
  check(near(top, f.cruise, 0.02) && (level - 1) * dt >= B.holdSeconds - 1.5 * dt, `${label}: stays at the full height`,
    `${f2((level - 1) * dt)} s`);
  check(seconds >= least - dt / 2 && seconds <= least + extra + 0.2, `${label}: length of the flight`,
    `${f2(seconds)} s (waits ${f2(f.go)} s at the start, ${f2(f.tail)} s before the landing)`);
  // smoothstep: the highest speed is 1.5 x the mean; the fall is fastest at its end
  const touch = Math.min(B.maxFallSpeed, balance.activeAbilities.gravity * fallSeconds(drop));
  check(up <= 1.5 * rise / B.climbSeconds + 0.01 && down <= touch + 0.01,
    `${label}: the height never jumps`, `up ${f2(up)} m/s, down ${f2(down)} m/s`);
  // user 2026-12-20: at most 30 m/s up, onto a roof too; from the top only level or down
  const peak = rows.findIndex((s) => s.alt >= f.cruise - 0.01);
  const rises = peak < 0 || rows.some((s, i) => i > peak && s.alt > rows[i - 1].alt + 0.011);
  check(up <= B.maxClimbSpeed + 0.01 && !rises, `${label}: climbs at most at maxClimbSpeed, then only level or down`,
    `${f2(up)} / ${B.maxClimbSpeed} m/s, top ${f2(rise)} m over the takeoff`);
  check(fast <= speedMax + 0.01 && speedAt(1) < 1 && speedAt(n) < 1, `${label}: the way speeds up and brakes`,
    `at most ${f2(fast)} m/s, first tick ${f2(speedAt(1))}, last ${f2(speedAt(n))}`);
  check(under <= 0.02, `${label}: above every obstacle it passes`, `lowest ${f2(-under)} m over a top`);
  const last = (rows[n - 2].alt - rows[n - 1].alt) / dt;   // the last whole tick (the landing one is cut short)
  check(f.end.b === ACT_MOVE.FLIGHT && f.end.d === ACT_END.LANDED && near(rows[n].alt, f.toY, 0.01)
    && near(rows[n].x, f.toX, 0.01) && near(rows[n].z, f.toZ, 0.01), `${label}: lands on the target`, JSON.stringify(f.end));
  check(near(f.end.c, touch, 0.1) && near(f.end.c, last, 2 * balance.activeAbilities.gravity * dt + 0.1),
    `${label}: ACTIVE_END = the real fall speed`,
    `${f2(f.end.c)} m/s, last whole tick ${f2(last)}`);
}

function flightCurveChecks() {
  section('[C170] Flight curve: smooth climb, hold, fall');
  const b = balanceWith({ a: { torso: 'Jetpack.torso' }, z: {} });
  const sim = duel(b, ['a', 'z']);
  const p = sim.player;
  const a = actDefOf(p.def, sim.world.act).slots[0];
  const cmd = createCommand();
  check(untilReady(sim, cmd, 0), 'torso slot becomes READY');
  place(sim.mechs[1], 60, -95, Math.PI);
  const r = ARENA_RULES.mech.radius;
  const FACE = 7, ROOF = 16;   // duel arena: block 14 x 14 x 16 m in the middle
  const H = ARENA_RULES.defense.hunter.attacks;
  // LONG = s the full range at full speed needs on top of climb + hold + fall (0 unless the hold is short),
  // WAIT = the most an obstacle may add
  const B = balance.activeAbilities.flight;
  const LONG = Math.max(0, a.range / a.speed + (B.climbSeconds + B.brakeSeconds) / 2
    - B.climbSeconds - B.holdSeconds - fallSeconds(a.height));
  const WAIT = 1.5;

  const short = fly(sim, cmd, { x: -50, z: 95, pitch: -0.9 });
  checkFlight('shortest jump', sim, short);
  check(!!short && near(95 - short.toZ, balance.activeAbilities.flight.minRange, 0.01) && near(short.cooldown, a.cooldown, 0.1),
    'shortest jump: minRange, cooldown from the takeoff', short ? `${f2(95 - short.toZ)} m, ${f2(short.cooldown)} s` : '');
  const half = short ? short.rows[Math.round(0.5 / sim.dt)].alt : 0;   // HunterBrain jumps jumpLeadSeconds = 0.5 s ahead
  check(half > H.leapAirTolerance, 'a bot that jumps 0.5 s before a monster lands is in the air by then', `${f2(half)} m`);

  const full = fly(sim, cmd, { x: -50, z: 95 });
  checkFlight('full range', sim, full, { extra: LONG });
  check(!!full && near(95 - full.toZ, a.range, 0.01), 'full range: the distance', full ? `${f2(95 - full.toZ)} m` : '');

  for (const gap of [4, 1, 0]) {
    const roof = fly(sim, cmd, { x: 0, z: FACE + r + gap });
    checkFlight(`${gap} m from the 16 m block onto its roof`, sim, roof, { extra: WAIT });
    check(!!roof && near(roof.toY, ROOF, 0.01) && near(roof.cruise, a.height, 0.01),
      `${gap} m from the block: lands on the roof, the top is the height over the takeoff`,
      roof ? `roof ${f2(roof.toY)}, top ${f2(roof.cruise)}` : '');
  }
  checkFlight('4 m from the 16 m block over it', sim, fly(sim, cmd, { x: 0, z: FACE + r + 4, pitch: 1 }),
    { extra: LONG + WAIT });
  checkFlight('off the roof, right beside the block', sim, fly(sim, cmd, { x: 0, z: 0, pitch: -1.2, alt: ROOF }),
    { extra: WAIT });
  // a landing just behind the block: first past it, then down (no hit = the crosshair point at the end of the cast)
  const behind = 95 + FACE + r + 1.5;
  const reach = a.range * sim.world.act.aimReach;
  const back = fly(sim, cmd, { x: 0, z: 95, pitch: Math.acos((behind - ARENA_RULES.mech.eyeForward) / reach) });
  checkFlight('landing 1.5 m behind the block', sim, back, { extra: LONG + WAIT });
  check(!!back && back.toY === 0 && near(95 - back.toZ, behind, 0.1), 'landing behind the block: on the ground',
    back ? `z ${f2(back.toZ)}, waits ${f2(back.tail)} s` : '');
  // flying away from a wall the mech touches needs no wait
  const away = fly(sim, cmd, { x: 0, z: -FACE - r });
  check(!!away && away.go === 0, 'away from a wall behind the back: no wait', away ? f2(away.go) : '');

  const LOW = 12;   // m of flight left under the ceiling
  sim.world.arena.ceiling = ARENA_RULES.mech.height + balance.activeAbilities.flight.ceilingMargin + LOW;
  const low = fly(sim, cmd, { x: -50, z: 95, pitch: -0.9 });
  checkFlight('low ceiling', sim, low);
  check(!!low && near(low.cruise, LOW, 0.01), 'low ceiling: lower, not shorter', low ? f2(low.cruise) : '');
}

function hopChecks() {
  section('Hop (hopRun)');
  const b = balanceWith({ a: { legs: 'Speed.legs' }, z: {} });
  const sim = duel(b, ['a', 'z']);
  const p = sim.player;
  const a = actDefOf(p.def, sim.world.act).slots[1];
  const cmd = createCommand();
  check(a?.kind === ACT_KIND.HOP && untilReady(sim, cmd, 1), 'legs slot: hop, READY');
  place(p, -50, 95, 0);
  const heat = p.heat;
  const st = press(sim, cmd, 1);
  check(st.length === 1 && p.actMove === ACT_MOVE.HOP && p.heat > heat, 'E: hop starts, heat added', `heat ${f2(heat)} -> ${f2(p.heat)}`);
  check(near(p.aux[1].cooldown, sim.world.act.hopCooldown, 0.1), 'Crew hop cooldown (balance hop.cooldown)', f2(p.aux[1].cooldown));
  let top = 0;
  for (let i = 0; i < 300 && p.actMove !== ACT_MOVE.NONE; i++) { sim.step(cmd); top = Math.max(top, p.alt); }
  check(p.actMove === ACT_MOVE.NONE && p.alt === 0 && near(p.z, 95 - a.range, 1) && top > a.height * 0.8,
    'lands range ahead, the arc reaches the height', `z ${f2(p.z)}, top ${f2(top)}`);
}

function chargeChecks() {
  section('Charge');
  const b = balanceWith({ a: { legs: 'Charge.legs' }, z: {} });
  const sim = duel(b, ['a', 'z']);
  const p = sim.player, o = sim.mechs[1];
  const a = actDefOf(p.def, sim.world.act).slots[1];
  const cmd = createCommand();
  check(a?.kind === ACT_KIND.CHARGE && untilReady(sim, cmd, 1), 'legs slot: charge, READY');
  place(p, -50, 70, 0);
  place(o, -50, 40, Math.PI);
  const hp = o.hp, shield = o.shield;
  press(sim, cmd, 1);
  check(p.actMove === ACT_MOVE.CHARGE && p.speed > p.def.walkSpeed * 2, 'E: dash at speed x speedFactor', f2(p.speed));
  let hit = null;
  for (let i = 0; i < 120 && !hit; i++) { sim.step(cmd); const e = eventsOf(sim, EV.CHARGE_HIT); if (e.length) hit = e[0]; }
  // [C147] the reactor shield takes a hit first (balance shield.absorb 1), the armour only the rest: count both
  const lost = shield + hp - o.shield - o.hp;
  check(!!hit && hit.b === SURFACE.MECH && hit.d === o.index && near(hit.c, a.damage, 1e-6) && near(lost, a.damage, 1e-6),
    'hits the enemy: its shield + HP fall by hitDamage',
    hit ? `${f2(hit.c)} dmg, shield ${f2(shield)} -> ${f2(o.shield)}, hp ${f2(hp)} -> ${f2(o.hp)}` : 'no hit');
  check(p.actMove === ACT_MOVE.NONE && o.z < 40 - 1, 'the charge ends, the target is knocked back', `target z ${f2(o.z)}`);
  // a wall: no damage
  p.aux[1].cooldown = 0;
  place(p, -35, 45, 0);   // block (-35, 25) 10 x 10 x 10 ahead
  place(o, 60, -95, Math.PI);
  sim.step(cmd);
  press(sim, cmd, 1);
  let end = null, hits = 0;
  for (let i = 0; i < 120 && !end; i++) {
    sim.step(cmd);
    hits += eventsOf(sim, EV.CHARGE_HIT).length;
    const e = eventsOf(sim, EV.ACTIVE_END); if (e.length) end = e[0];
  }
  check(!!end && end.d === ACT_END.BLOCKED && hits === 0, 'a wall ends it without damage', JSON.stringify(end));
}

function cloakChecks() {
  section('Cloak + detection');
  const b = balanceWith({ a: { torso: 'Camo.torso' }, s: { legs: 'Stealth.legs' }, r: { torso: 'Recon.torso' }, z: {} });
  const sim = duel(b, ['a', 'z']);
  const p = sim.player, o = sim.mechs[1];
  const a = actDefOf(p.def, sim.world.act).slots[0];
  const cmd = createCommand();
  check(a?.kind === ACT_KIND.CLOAK && untilReady(sim, cmd, 0), 'Camo torso: cloak, READY');
  place(p, -50, 60, 0);
  place(o, 60, -95, Math.PI);
  press(sim, cmd, 0);
  sim.step(cmd);
  check(p.cloak > 0 && p.cloaked && hiddenFrom(p, o.team) && !hiddenFrom(p, p.team), 'standing: hidden from the enemy only');
  check(!botSees(sim.world.act, p, o.team, 100 * 100) && botSees(sim.world.act, p, o.team, 1), 'bots see it only up close');
  cmd.throttle = 1;
  for (let i = 0; i < 20; i++) sim.step(cmd);
  check(p.cloak > 0 && !p.cloaked, 'Camo: moving drops the hiding (time runs on)');
  cmd.throttle = 0;
  for (let i = 0; i < 60; i++) sim.step(cmd);
  check(p.cloaked, 'standing again: hidden again');
  // an own shot breaks it
  cmd.fireLeft = true; cmd.fireRight = true;
  let off = null;
  for (let i = 0; i < 200 && !off; i++) { sim.step(cmd); const e = eventsOf(sim, EV.CLOAK).filter((x) => x.b === 0); if (e.length) off = e[0]; }
  cmd.fireLeft = false; cmd.fireRight = false;
  check(!!off && off.c === CLOAK_END.ATTACK && p.cloak === 0 && !p.cloaked && near(p.aux[0].cooldown, a.cooldown, 0.2),
    'a shot breaks it (breaksOnAttack), cooldown starts', JSON.stringify(off));
  // Stealth: kept while moving; Recon reveals it
  const sim2 = duel(b, ['s', 'r']);
  const q = sim2.player, d = sim2.mechs[1];
  const c2 = createCommand();
  untilReady(sim2, c2, 1);
  place(q, -50, 60, 0);
  place(d, 60, -95, Math.PI);
  press(sim2, c2, 1);
  c2.throttle = 1;
  for (let i = 0; i < 20; i++) sim2.step(c2);
  check(q.cloaked && !q.revealed, 'Stealth: hidden while moving');
  const rad = actDefOf(d.def, sim2.world.act).detect;
  place(d, q.x + rad * 0.5, q.z, Math.PI);
  sim2.step(c2);
  check(rad > 0 && q.revealed && !hiddenFrom(q, d.team), 'an enemy Recon torso within its radius reveals it', `radius ${rad}`);
}

function botChecks() {
  section('Bots');
  const b = balanceWith({ a: { legs: 'Charge.legs', torso: 'Jetpack.torso' }, z: { legs: 'Charge.legs', torso: 'Camo.torso' } });
  let starts = 0, seedUsed = -1;
  for (const seed of [2, 3, 6, 7, 8]) {
    const sim = duel(b, ['a', 'z'], seed, true);
    for (let i = 0; i < RUN_TICKS * 4 && starts === 0; i++) { sim.step(null); starts += eventsOf(sim, EV.ACTIVE_START).length; }
    if (starts > 0) { seedUsed = seed; break; }
  }
  check(starts > 0, 'AI vs AI with abilities: the bots use them', `${starts} (seed ${seedUsed})`);
  // stock bots get an ability set (balance.activeAbilities.bots), the same for the same seed, never mech 0
  let withAct = 0, total = 0, player = 0, same = true;
  for (let seed = 1; seed <= 40; seed++) {
    const match = resolveMatch(balance, 'ffa', { enemies: 3 });
    const s = new ArenaSim({ balance, arena: duelArena, match, rules: ARENA_RULES, seed });
    const s2 = new ArenaSim({ balance, arena: duelArena, match, rules: ARENA_RULES, seed });
    if (actDefOf(s.mechs[0].def, s.world.act) !== NO_ACT) player++;
    for (let i = 1; i < s.mechs.length; i++) {
      total++;
      const a1 = actDefOf(s.mechs[i].def, s.world.act), a2 = actDefOf(s2.mechs[i].def, s2.world.act);
      if (a1 !== NO_ACT) withAct++;
      if (a1.slots[0]?.type !== a2.slots[0]?.type || a1.slots[1]?.type !== a2.slots[1]?.type) same = false;
    }
  }
  check(withAct > 0, 'stock bots: some carry an ability set', `${withAct}/${total}`);
  check(player === 0, 'mech 0 never gets a bot ability set');
  check(same, 'the same seed gives the same sets (host = client = replay)');
  const off = new ArenaSim({ balance, arena: duelArena, match: resolveMatch(balance, 'ffa', { enemies: 3 }), rules: ARENA_RULES,
    seed: 3, activeBots: false });
  check(off.mechs.every((m) => actDefOf(m.def, off.world.act) === NO_ACT), 'activeBots: false - no bot ability sets');
}

function determinismChecks() {
  section('Determinism and the old hash');
  const b = balanceWith({ a: { legs: 'Charge.legs', torso: 'Jetpack.torso' }, z: { legs: 'Speed.legs', torso: 'Camo.torso' } });
  const run = () => { const s = duel(b, ['a', 'z'], 11, true); for (let i = 0; i < RUN_TICKS; i++) s.step(null); return s.stateHash(); };
  const h1 = run(), h2 = run();
  check(h1 === h2, 'AI vs AI with abilities: same seed = same hash', `${h1} / ${h2}`);
  // a match without these parts hashes as before the block: compare with the balance WITHOUT the activeAbilities section
  const noSection = { ...balance };
  delete noSection.activeAbilities;
  const plainNew = balanceWith({ q: {}, w: { armR: 'GunMini.arm' } });
  const plainOld = balanceWith({ q: {}, w: { armR: 'GunMini.arm' } }, noSection);
  const hashOf = (bal, extra) => { const s = duel(bal, ['q', 'w'], 11, true, extra); for (let i = 0; i < RUN_TICKS; i++) s.step(null); return s.stateHash(); };
  const hn = hashOf(plainNew, {}), ho = hashOf(plainOld, {});
  check(hn === ho, 'no ability parts: hash = without the C86 section', `${hn} / ${ho}`);
  const ffa = (bal, extra) => {
    const s = new ArenaSim({ balance: bal, arena: duelArena, match: resolveMatch(bal, 'ffa', { enemies: 3 }), rules: ARENA_RULES,
      seed: 5, createBrain, autoPlayer: true, ...extra });
    for (let i = 0; i < RUN_TICKS; i++) s.step(null);
    return s.stateHash();
  };
  const fn = ffa(balance, { activeBots: false }), fo = ffa(noSection, {});
  check(fn === fo, 'stock bots without ability sets (activeBots false): hash = without the section', `${fn} / ${fo}`);
}

function netChecks() {
  section('Network (protocol v22) + prediction');
  check(NET_QUANT.version >= 44 && NET_QUANT.altScale > 0, 'protocol version >= 44 (C170 flight waits), altScale');
  const b = balanceWith({ a: { torso: 'Jetpack.torso' }, z: { torso: 'Camo.torso' } });
  const sim = duel(b, ['a', 'z'], 3);
  const p = sim.player;
  const cmd = createCommand();
  untilReady(sim, cmd, 0);
  place(p, -50, 95, 0);
  place(sim.mechs[1], 60, -95, Math.PI);
  // the prediction context (predict.js, the client's ClientPredictor) steps the same body from a copy
  const ctx = createStepContext({ world: sim.world, rules: ARENA_RULES, mechs: sim.mechs.map((m, i) => (i === 0 ? createMech(m.spawn, 0) : m)) });
  const c = ctx.mechs[0];
  Object.assign(c, { x: p.x, z: p.z, prevX: p.x, prevZ: p.z, legYaw: p.legYaw, prevLegYaw: p.legYaw, twist: 0, pitch: 0,
    speed: 0, strafeSpeed: 0, heat: p.heat });
  c.aux[0].cooldown = 0;
  cmd.ability1 = true;
  sim.step(cmd);
  ctx.events.clear(); stepMechBody(ctx, c, cmd, sim.dt);
  cmd.ability1 = false;
  for (let i = 0; i < 20; i++) { sim.step(cmd); ctx.events.clear(); stepMechBody(ctx, c, cmd, sim.dt); }
  check(c.actMove === ACT_MOVE.FLIGHT && near(c.x, p.x, 1e-9) && near(c.z, p.z, 1e-9) && near(c.alt, p.alt, 1e-9),
    'prediction context: the same flight as the host', `${f2(c.alt)} / ${f2(p.alt)}`);
  const w = createPacketWriter();
  const client = { mechIndex: 1, ackCmdTick: 0, ackEventTick: 0, echoStamp: 0, holdMs: 0 };
  const v = encodeSnapshot(w, sim, client, sim.mechs.map(() => CONTROL.AI), new EventHistory(), 1, false);
  const snap = createSnapshot();
  const r = new PacketReader();
  const ok = r.attach(v.slice().buffer) && decodeSnapshot(r, snap);
  const s0 = snap.mechs[0];
  check(ok && s0.auxCount === 2 && near(s0.aux[0].cooldown, p.aux[0].cooldown, 0.002) && snap.mechs[1].auxCount === 2,
    'snapshot: slot section carries the ability cooldowns', ok ? JSON.stringify(s0.aux[0]) : 'decode failed');
  const dst = createMech(p.spawn, 0);
  if (ok) applyActive(s0, dst);
  check(ok && dst.actMove === ACT_MOVE.FLIGHT && near(dst.alt, p.alt, 0.01) && near(dst.actToZ, p.actToZ, 0.01)
    && near(dst.actT, p.actT, 0.002) && near(dst.actApex, p.actApex, 0.01), 'snapshot: active section (alt, flight) round-trip',
    `${f2(dst.alt)} / ${f2(p.alt)}`);

  // [C170] a flight right at an obstacle waits (actGo / actTail travel since v44): rewound to a snapshot in the middle of
  // the climb, the client flies on as the host does (the times travel in whole ms, positions in cm)
  for (let i = 0; i < 300 && p.actMove !== ACT_MOVE.NONE; i++) sim.step(cmd);
  p.aux[0].cooldown = 0;
  place(p, 0, 7 + ARENA_RULES.mech.radius, 0);   // at the wall of the 16 m block
  p.alt = p.prevAlt = 0; p.vy = 0;
  const st = press(sim, cmd, 0);
  for (let i = 0; i < 8; i++) sim.step(cmd);
  const v2 = encodeSnapshot(w, sim, client, sim.mechs.map(() => CONTROL.AI), new EventHistory(), 2, false);
  const r2 = new PacketReader();
  const ok2 = st.length === 1 && r2.attach(v2.slice().buffer) && decodeSnapshot(r2, snap);
  check(ok2 && p.actGo > 0 && near(snap.mechs[0].act.actGo, p.actGo, 0.002) && near(snap.mechs[0].act.actTail, p.actTail, 0.002),
    'snapshot: the waits of a flight travel (v44)', ok2 ? `${f2(snap.mechs[0].act.actGo)} / ${f2(p.actGo)} s` : 'decode failed');
  if (!ok2) return;
  applyActive(snap.mechs[0], c);
  c.x = c.prevX = p.x; c.z = c.prevZ = p.z; c.legYaw = p.legYaw; c.twist = p.twist; c.pitch = p.pitch;
  let off = 0, n = 0;
  for (let i = 0; i < 300; i++) {
    sim.step(cmd); ctx.events.clear(); stepMechBody(ctx, c, cmd, sim.dt);
    if (p.actMove === ACT_MOVE.NONE || c.actMove === ACT_MOVE.NONE) break;
    off = Math.max(off, Math.hypot(c.x - p.x, c.z - p.z, c.alt - p.alt)); n++;
  }
  check(n > 60 && off < 0.15, 'rewound in the middle of a flight at an obstacle: the client flies on like the host',
    `at most ${off.toFixed(3)} m apart in ${n} ticks`);
}

async function scanChecks() {
  section('Source');
  const src = await (await fetch('../src/sim/activeAbilities.js')).text();
  // console.warn is allowed (dev warning at preparation, never per tick)
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const m = code.match(/Math\.random|Date\.now|performance\.now|new Date\b|\bdocument\b|\bwindow\b|from\s+['"]three['"]|\bfetch\s*\(|localStorage/);
  check(!m, 'src/sim/activeAbilities.js uses no forbidden API', m ? m[0] : '');
}

async function main() {
  const [stats, loadoutData, bal, models, arena] = await Promise.all([
    fetchJson(LOADOUT_DATA.stats), fetchJson(LOADOUT_DATA.loadout), fetchJson(LOADOUT_DATA.balance),
    fetchJson(LOADOUT_DATA.models), fetchJson('data/arenas/duel.json'),
  ]);
  balance = bal;
  duelArena = arena;
  catalog = buildCatalog({ stats, loadout: loadoutData, balance, models });
  const steps = [catalogChecks, flightChecks, flightCurveChecks, hopChecks, chargeChecks, cloakChecks, botChecks, determinismChecks, netChecks,
    scanChecks];
  for (const step of steps) {
    try { await step(); } catch (err) { check(false, `${step.name} threw`, String(err?.stack ?? err)); }
  }
  log(failures ? `\n<span class="bad">${failures} check(s) failed</span>` : '\n<span class="ok">all checks passed</span>');
}

main().catch((err) => { console.error(err); log(`<span class="bad">ERROR</span> ${err?.stack || err}`); });
