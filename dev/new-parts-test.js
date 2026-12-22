// STEEL MEN: Crew - checks of block C180 (mechanics of the 16 new parts, RTS NM2), headless: catalog numbers (nothing counted
// twice), then every mechanic in the simulation - its effect, an ally, a wall, its end - on mechs, monsters (Defense) and
// vehicles / structures (Steelfront); determinism, a match without the new parts hashes as without the block's data,
// network (protocol v45: part section, projectile look, events, prediction of cadence, reactor and harpoon pull), bots.
// Open dev/new-parts-test.html through the local server (port 8090). ?only=catalog,drill,... runs some sections (keys: main()).
import { ArenaSim } from '../src/sim/ArenaSim.js';
import { resolveMatch } from '../src/sim/match.js';
import { createBrain } from '../src/ai/MechBrain.js';
import { createCommand } from '../src/sim/mech.js';
import { EV, HARPOON_END, HARPOON_PHASE, HARPOON_TARGET, PROJ_STYLE, SURFACE } from '../src/sim/events.js';
import { ACT_STATUS, activeStatus, knockMech } from '../src/sim/activeAbilities.js';
import { spawnMonster } from '../src/sim/monsters.js';
import { placeWaveUnit } from '../src/sim/vehicles.js';
import { armorDebt } from '../src/sim/armorMods.js';
import { traitsOf } from '../src/sim/partMechanics.js';
import { ARENA_RULES, NET_QUANT } from '../src/config.js';
import { LOADOUT_DATA, LOADOUT_ROOT_URL } from '../src/config/loadout.js';
import { buildCatalog, sustainedDps } from '../src/loadout/catalog.js';
import { makeLoadout } from '../src/loadout/loadout.js';
import { buildBalancePatch, mergeBalancePatch } from '../src/loadout/convert.js';
import { ClientPredictor } from '../src/net/ClientPredictor.js';
import { CONTROL, EventHistory, applyParts, createPacketWriter, createSnapshot, decodeSnapshot, encodeSnapshot, PacketReader }
  from '../src/net/protocol.js';

const out = document.getElementById('out');
const lines = [];
let failures = 0;
const log = (s) => { lines.push(s); out.innerHTML = lines.join('\n'); };
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  log(`<span class="${ok ? 'ok' : 'bad'}">${ok ? 'OK  ' : 'FAIL'}</span> ${label}${detail !== '' ? ` - ${detail}` : ''}`);
};
const section = (title) => log(`\n<b>${title}</b>`);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const f2 = (v) => (Number.isFinite(v) ? v.toFixed(2) : String(v));
const fetchJson = async (path) => (await fetch(new URL(path, LOADOUT_ROOT_URL))).json();

let catalog = null, balance = null, data = null;

const BASE = { legs: 'Basic.legs', torso: 'Basic.torso', armL: 'Basic.arm', armR: 'Basic.arm' };
const FACTION = { CannonTwin: 'earth', CannonMagnetic: 'earth', Command: 'earth', Damper: 'earth', FistDrill: 'mars', GunRivet: 'mars',
  Harpoon: 'mars', Stomp: 'mars', WhipPlasma: 'venus', OrbPlasma: 'venus', DroneSwarm: 'venus', Phase: 'venus', BeamMelter: 'mercury',
  SpearPhoton: 'mercury', Reactor: 'mercury', Cooling: 'mercury' };
const HALF = 200;
const MECH_R = ARENA_RULES.mech.radius;
const WALL_FRONT = -39;   // z of the thin wall's near side
/** Open ground with a thin wall (x -20..20, z -41..-39) and a block (x 60..80, z -80..-60) */
const ARENA = { id: 'new_parts', size: 2 * HALF, wallHeight: 20, playerStart: { x: 0, z: 0, yawDeg: 0 },
  obstacles: [{ x: 0, z: -40, w: 40, d: 2, h: 16 }, { x: 70, z: -70, w: 20, d: 20, h: 16 }],
  teamSpawns: [0, 1].map((t) => [0, 1, 2, 3].map((i) => ({ x: -150 + 20 * i, z: t ? -150 : 150, yawDeg: 0 }))) };

/** balance with one mech per loadout { id: { legs?, torso?, armL?, armR? } } (faction by its new part, else by the first owner) */
function balanceWith(loadouts, base = balance) {
  const entries = Object.entries(loadouts).map(([id, parts]) => {
    const l = { ...BASE, ...parts };
    const own = Object.values(parts).map((p) => FACTION[p.split('.')[0]] ?? catalog.parts[p]?.factions?.[0]).find(Boolean) ?? 'earth';
    return { id, loadout: makeLoadout(own, l.legs, l.torso, l.armL, l.armR) };
  });
  const { patch, skipped } = buildBalancePatch(catalog, entries);
  if (skipped.length) throw new Error(`loadouts skipped: ${skipped.join(', ')}`);
  return mergeBalancePatch(base, patch);
}

/** Simulation of two teams: a / b = arrays of loadouts; without brains nobody drives (sim.commands); mech 0 = a[0] */
function teams(a, b, { seed = 7, brains = false, base = balance, arena = ARENA } = {}) {
  const all = {};
  a.forEach((l, i) => { all[`a${i}`] = l; });
  b.forEach((l, i) => { all[`b${i}`] = l; });
  const bal = balanceWith(all, base);
  const match = resolveMatch(bal, 'duel', { playerMech: 'a0', enemyMechs: ['b0'], enemies: 1 });
  match.teamMatch = true;
  match.mechs = [...a.map((l, i) => ({ mech: `a${i}`, team: 0, spawn: i, ai: brains })),
    ...b.map((l, i) => ({ mech: `b${i}`, team: 1, spawn: i, ai: brains }))];
  return new ArenaSim({ balance: bal, arena, match, rules: ARENA_RULES, seed, createBrain: brains ? createBrain : null, autoPlayer: brains });
}

function place(m, x, z, yaw = 0) {
  m.x = m.prevX = x; m.z = m.prevZ = z;
  m.legYaw = m.prevLegYaw = yaw;
  m.twist = m.prevTwist = 0; m.pitch = m.prevPitch = 0;
  m.speed = 0; m.strafeSpeed = 0; m.alt = m.prevAlt = 0; m.vy = 0;
}

/** A target that survives: a lot of HP in every part, no shield */
function bulk(m, hp = 1e5) {
  for (let i = 0; i < m.partHp.length; i++) m.partHp[i] = hp;
  m.shield = 0;
}

const eventsOf = (sim, type) => {
  const l = [];
  for (let i = 0; i < sim.events.count; i++) if (sim.events.list[i].type === type) l.push({ ...sim.events.list[i] });
  return l;
};
const hpOf = (m) => m.partHp.reduce((s, v) => s + Math.max(0, v), 0);

/** n ticks with command c of mech 0, each(i) after every tick; returns the events of `types` with their tick */
function run(sim, c, n, types = [], each = null) {
  const ev = [];
  for (let i = 0; i < n; i++) {
    sim.step(c);
    for (const t of types) for (const e of eventsOf(sim, t)) ev.push({ ...e, tick: sim.tick });
    if (each) each(i);
  }
  return ev;
}
const noShields = (sim, from = 1) => () => { for (let i = from; i < sim.mechs.length; i++) { sim.mechs[i].shield = 0; sim.mechs[i].shieldDelay = 9; } };
/** Damage (parts only) mech k took from now on */
const lossOf = (sim, k) => { const h = hpOf(sim.mechs[k]); return () => h - hpOf(sim.mechs[k]); };
const lossesOf = (sim) => sim.mechs.map((m, i) => lossOf(sim, i));
const weapon = (sim, i = 0) => sim.mechs[0].arms[i].weapon;
/** One press of slot k (0 = Q, 1 = E): the events of its tick */
function pressSlot(sim, c, k) {
  const f = k ? 'ability2' : 'ability1';
  c[f] = true;
  sim.step(c);
  const ev = [];
  for (let i = 0; i < sim.events.count; i++) ev.push({ ...sim.events.list[i] });
  c[f] = false;
  return ev;
}

// ---------------------------------------------------------------------------------------------------------------- catalog

function catalogChecks() {
  section('Catalog: what a mechanic adds is no longer in the plain damage');
  const before = buildCatalog({ stats: data.stats, balance, models: data.models,
    loadout: { ...data.loadout, weaponScale: { ...data.loadout.weaponScale, mechanics: undefined } } });
  const share = { BeamMelter: 1.6, OrbPlasma: 1.2, SpearPhoton: 1.175, FistDrill: 1.15, GunRivet: 1.12, WhipPlasma: 1, CannonTwin: 1, CannonMagnetic: 1 };
  for (const [set, k] of Object.entries(share)) {
    const w = catalog.weapons[`w_${set}`], o = before.weapons[`w_${set}`];
    const key = o.dps > 0 ? 'dps' : 'damage';
    check(near(w[key] * k, o[key], 2e-4) && near(w.mechanicShare ?? 1, k, 1e-4) && near(sustainedDps(w), sustainedDps(o), 0.01),
      `${set}: plain ${key} / ${k}, shown DPS unchanged`, `${o[key]} -> ${w[key]}`);
  }
  const olds = Object.keys(before.weapons).filter((id) => !(id.split('_')[1] in FACTION));
  check(olds.length > 20 && olds.every((id) => JSON.stringify(before.weapons[id]) === JSON.stringify(catalog.weapons[id]))
    && before.bridge.dpsPerEff === catalog.bridge.dpsPerEff, `${olds.length} older weapons: not a single number changed`);
  const reach = (s) => catalog.weapons[`w_${s}`].reach;
  check(reach('WhipPlasma') > reach('SpearPhoton') && reach('SpearPhoton') > reach('Hammer') && reach('FistDrill') === reach('Hammer')
    && reach('WhipPlasma') <= reach('Hammer') * catalog.config.weaponScale.mechanics.reachRatioMax, 'reach: whip > spear > the others',
    `${reach('WhipPlasma')} / ${reach('SpearPhoton')} / ${reach('Hammer')} m`);
  check(catalog.parts['DroneSwarm.torso'].auxWeapon.behavior === 'drone' && catalog.weapons.x_Stomp_legs.aux.knockback === 6, 'drones and stomp behaviours');
  check(catalog.warnings.length === 0, 'no catalog warnings', catalog.warnings.join(' | '));
}

// ---------------------------------------------------------------------------------------------------------------- arms

function drillChecks() {
  section('Drill fist: ignores half of the armour');
  const strike = (pierce) => {
    const sim = teams([{ armL: 'FistDrill.arm' }], [{ legs: 'Damper.legs', torso: 'Command.torso' }]);
    const w = weapon(sim);
    const p = w.armorPierce;
    if (!pierce) w.armorPierce = 0;
    place(sim.mechs[0], 0, 0); place(sim.mechs[1], 0, -8);
    bulk(sim.mechs[1]);
    const c = createCommand(); c.fireLeft = true;
    const ev = run(sim, c, 40, [EV.HIT_MECH], noShields(sim)).filter((e) => e.a === 1);
    return { d: ev.reduce((s, e) => s + e.c, 0), t: sim.mechs[1].def.parts[ev[0]?.b ?? 0].armorTerm, p, clean: sim.armor.pierce === 0 };
  };
  const a = strike(true), b = strike(false);
  const want = (1 + a.t) / (1 + a.t * (1 - a.p));
  check(b.d > 0 && a.t > 0 && a.p === 0.5 && near(a.d / b.d, want, 1e-6) && a.clean, 'damage x (1 + t) / (1 + t (1 - p)) of the struck part',
    `x${(a.d / b.d).toFixed(4)}, t ${a.t}`);
}

function rivetChecks() {
  section('Rivet gun: armour debt');
  const sim = teams([{ armL: 'GunRivet.arm' }], [{}, {}]);
  const [p, o] = sim.mechs;
  place(p, 0, 0); place(o, 0, -20); place(sim.mechs[2], 100, 100);
  bulk(o);
  const w = weapon(sim), c = createCommand();
  c.fireLeft = true;
  const first = run(sim, c, 30, [EV.HIT_MECH], noShields(sim)).filter((e) => e.a === 1);
  const hits = first.length;
  check(hits > 5 && near(armorDebt(sim, SURFACE.MECH, 1), Math.min(w.armorShred.max, hits * w.armorShred.amount), 1e-9), 'every rivet adds to the debt',
    `${hits} hits, ${armorDebt(sim, SURFACE.MECH, 1).toFixed(4)}`);
  const last = first[hits - 1];
  const t = o.def.parts[last.b].armorTerm;
  const k = (1 + t) / (1 + Math.max(0, t - (hits - 1) * w.armorShred.amount));
  check(t > 0 && near(first[0].c, w.damage, 1e-6) && near(last.c / w.damage, k, 1e-6), 'the first hit is plain, a later one x (1 + t) / (1 + t - s)',
    `${first[0].c.toFixed(3)} -> ${last.c.toFixed(3)}, t ${t}`);
  check(armorDebt(sim, SURFACE.MECH, 2) === 0 && armorDebt(sim, SURFACE.MECH, 0) === 0, 'nobody else has a debt');
  run(sim, c, 900, [], (i) => { noShields(sim)(); p.heat = 0; p.arms[0].ammo = w.magazine; if (i % 100 === 0) bulk(o); });
  check(near(armorDebt(sim, SURFACE.MECH, 1), w.armorShred.max, 1e-9), 'at most the maximum', armorDebt(sim, SURFACE.MECH, 1));
  c.fireLeft = false;
  run(sim, c, Math.round((w.armorShred.duration - 1) * sim.hz));
  const still = armorDebt(sim, SURFACE.MECH, 1);
  run(sim, c, Math.round(2 * sim.hz));
  check(still > 0 && armorDebt(sim, SURFACE.MECH, 1) === 0, `the debt ends ${w.armorShred.duration} s after the last hit`);
  c.fireLeft = true;
  run(sim, c, 60, [], noShields(sim));
  const again = armorDebt(sim, SURFACE.MECH, 1);
  sim.reset(3);
  check(again > 0 && armorDebt(sim, SURFACE.MECH, 1) === 0 && sim.armor.count === 0, 'a new round starts without debts');
}

function twinChecks() {
  section('Double cannon: two shots, the muzzles take turns');
  const sim = teams([{ armL: 'CannonTwin.arm' }], [{}]);
  place(sim.mechs[0], 0, 100); place(sim.mechs[1], 100, 100);
  const w = weapon(sim), c = createCommand();
  c.fireLeft = true;
  sim.step(c);
  c.fireLeft = false;   // one tap: both shots
  let ev = run(sim, c, 60, [EV.FIRE]);
  check(ev.length === 2 && ev[0].c === 0 && ev[1].c === 1 && near((ev[1].tick - ev[0].tick) / sim.hz, w.burstInterval, 1.01 / sim.hz),
    'one tap fires the pair, muzzle 0 then 1', ev.map((e) => `${e.c}@${e.tick}`).join(' '));
  c.fireLeft = true;
  ev = run(sim, c, 1200, [EV.FIRE], () => { sim.mechs[0].heat = 0; });
  const cadence = (ev[ev.length - 1].tick - ev[0].tick) / sim.hz / (ev.length - 1);
  check(ev.every((e, i) => e.c === i % 2) && near(cadence, w.fireInterval, 0.05), 'held: the mean cadence stays fireInterval', `${cadence.toFixed(3)} / ${w.fireInterval} s`);
  const mag = catalog.weapons.w_CannonMagnetic;
  check(mag.projectileSpeed === 0 && mag.magazine === 0 && catalog.parts['CannonMagnetic.arm'].weapon.type === 'sniper', 'magnetic cannon: single hitscan shots (sniper)');
}

function orbChecks() {
  section('Plasma ball: through enemies, a wall stops it');
  const sim = teams([{ armL: 'OrbPlasma.arm' }, {}], [{}, {}, {}, {}]);
  const [p, ally, a, b, side, behind] = sim.mechs;
  const w = weapon(sim), c = createCommand();
  const mx = p.arms[0].mount.muzzle.x;   // the ball starts beside the mech's middle and flies to the crosshair
  place(p, 0, 60); place(ally, 0, 45); place(a, 0, 30); place(b, 0, 10); place(side, 4.6 - mx, -10); place(behind, 0, -60);
  for (const m of [a, b, side, behind, ally]) bulk(m);
  c.fireLeft = true;
  const loss = lossesOf(sim);
  sim.step(c); c.fireLeft = false;
  let style = 0, max = 0;
  const ev = run(sim, c, 150, [EV.HIT_MECH, EV.IMPACT], () => {
    noShields(sim)();
    const q = sim.projectiles;
    if (q.count) { style = q.list[0].style; max = Math.max(max, Math.hypot(q.list[0].vx, q.list[0].vy, q.list[0].vz)); }
  });
  check(style === PROJ_STYLE.ORB && near(max, w.projectileSpeed, 0.01), 'a slow projectile marked ORB', `${f2(max)} m/s`);
  check(near(loss[2](), w.damage, 0.01) && near(loss[3](), w.damage * w.pass.factor, 0.01), 'the first enemy takes it all, the next x damageFactor, once each',
    `${f2(loss[2]())}, ${f2(loss[3]())} of ${f2(w.damage)}`);
  check(near(loss[4](), w.damage * w.pass.factor, 0.01), 'an enemy the ball only brushes is hit too', f2(loss[4]()));
  check(loss[1]() === 0 && loss[0]() === 0, 'an ally in its way takes nothing');
  const wall = ev.find((e) => e.type === EV.IMPACT);
  check(loss[5]() === 0 && wall && near(wall.z, WALL_FRONT, 0.5) && sim.projectiles.count === 0, 'the wall ends it, nobody behind it is hit', wall && `z ${f2(wall.z)}`);
  place(p, 150, 190); c.fireLeft = true;
  let far = 0;
  run(sim, c, 260, [], () => { if (sim.projectiles.count) { c.fireLeft = false; far = Math.max(far, 190 - sim.projectiles.list[0].z); } });
  check(sim.projectiles.count === 0 && near(far, w.range, 5), 'it goes out at its range', `${f2(far)} / ${w.range} m`);
}

function beamChecks() {
  section('Melter beam: more and more on one target');
  const sim = teams([{ armL: 'BeamMelter.arm' }], [{}, {}]);
  const [p, a, b] = sim.mechs;
  place(p, 0, 60); place(a, 0, 30); place(b, 30, 60);
  bulk(a, 1e6); bulk(b, 1e6);
  const w = weapon(sim), c = createCommand();
  c.fireLeft = true;
  const perTick = [];
  let h = hpOf(a);
  const tick = () => { noShields(sim)(); p.heat = 0; perTick.push(h - hpOf(a)); h = hpOf(a); };
  run(sim, c, 40, [], tick);
  const start = perTick.find((d) => d > 0);
  check(near(start, w.dps * sim.dt, 1e-6), 'starts at the plain damage', `${f2(start * sim.hz)} DPS`);
  run(sim, c, 240, [], tick);
  const top = perTick[perTick.length - 1];
  check(near(top / start, w.ramp.max, 1e-6) && p.beamRamp[0] === 1, `grows to x${w.ramp.max} and no more`, `x${(top / start).toFixed(3)}`);
  const grow = perTick.filter((d) => d > 0).findIndex((d) => d >= top - 1e-9) / sim.hz;
  check(near(grow, (w.ramp.max - 1) / w.ramp.perSecond, 0.1), 'in the time of the data', `${f2(grow)} s`);
  c.fireLeft = false;
  run(sim, c, Math.round((w.ramp.resetAfter - 0.3) * sim.hz));
  check(p.beamRamp[0] === 1, 'a short pause keeps it');
  run(sim, c, Math.round(0.6 * sim.hz));
  check(p.beamRamp[0] === 0, 'a longer pause ends it');
  c.fireLeft = true;
  run(sim, c, 90, [], () => { noShields(sim)(); p.heat = 0; });
  const before = p.beamRamp[0];
  place(a, 100, 0); place(b, 0, 30);
  run(sim, c, 1, [], noShields(sim));
  check(before > 0.3 && p.beamRamp[0] < 0.02, 'another target starts from the beginning', `${before.toFixed(2)} -> ${p.beamRamp[0].toFixed(3)}`);
}

function meleeChecks() {
  section('Photon spear and plasma whip');
  const c = createCommand();
  c.fireLeft = true;
  {
    const sim = teams([{ armL: 'SpearPhoton.arm' }], [{}, {}, {}]);
    const [p, a, b, d] = sim.mechs;
    const w = weapon(sim);
    place(p, 0, 0); place(a, 0, -10); place(b, 0.5, -17); place(d, 0, -24);
    for (const m of [a, b, d]) bulk(m);
    const loss = lossesOf(sim);
    run(sim, c, 40, [], noShields(sim));
    check(near(loss[1](), w.damage, 0.01) && near(loss[2](), w.damage * w.thrust.factor, 0.01) && loss[3]() === 0,
      'spear: the struck enemy and the one behind it (count 1)', `${f2(loss[1]())}, ${f2(loss[2]())}, ${f2(loss[3]())}`);
  }
  {
    const sim = teams([{ armL: 'SpearPhoton.arm' }, {}], [{}, {}]);
    const [p, ally, a, b] = sim.mechs;
    place(p, 0, -24); place(a, 0, WALL_FRONT + MECH_R); place(b, 0, -41 - MECH_R); place(ally, 8, -30);
    for (const m of [ally, a, b]) bulk(m);
    const loss = lossesOf(sim);
    run(sim, c, 40, [], noShields(sim));
    check(loss[2]() > 0 && loss[3]() === 0 && loss[1]() === 0, 'a wall ends the thrust, an ally beside takes nothing', `${f2(loss[2]())}, ${f2(loss[3]())}`);
  }
  const sim = teams([{ armL: 'WhipPlasma.arm' }, {}], [{}, {}, {}, {}]);
  const [p, ally, a, b, far, back] = sim.mechs;
  const w = weapon(sim);
  place(p, 0, 100); place(a, 0, 87.5); place(b, 9, 91); place(far, 0, 78); place(back, 0, 112); place(ally, -8, 92);
  for (const m of [a, b, far, back, ally]) bulk(m);
  let loss = lossesOf(sim);
  run(sim, c, 40, [], noShields(sim));
  const nearFirst = loss[3]() > loss[2]();   // the assist strikes the nearer one, the sweep takes the other
  const full = Math.max(loss[2](), loss[3]()), part = Math.min(loss[2](), loss[3]());
  check(near(full, w.damage, 0.01) && near(part, w.damage * balance.meleeSweep.damageFactor, 0.01) && loss[4]() === 0 && loss[5]() === 0,
    `whip: reaches 12.5 m (a fist ${f2(catalog.weapons.w_Hammer.reach + MECH_R)} m) and hits the others in its arc`,
    `${f2(loss[2]())}, ${f2(loss[3]())}${nearFirst ? ' (nearer one struck)' : ''}, beyond / behind ${f2(loss[4]())} / ${f2(loss[5]())}`);
  check(loss[1]() === 0, 'the ally in the arc takes nothing');
  place(p, 14, -34); place(a, 14, -46.5); place(b, 8, -28); place(far, 100, 100); place(back, 120, 100);
  p.arms[0].cooldown = 0; c.fireLeft = false; sim.step(c); c.fireLeft = true;
  c.aimYaw = 0;
  loss = lossesOf(sim);
  run(sim, c, 40, [], noShields(sim));
  check(loss[2]() === 0, 'no sweep through a wall', f2(loss[2]()));
}

// ---------------------------------------------------------------------------------------------------------------- slots

function stompChecks() {
  section('Stomp (E)');
  const sim = teams([{ legs: 'Stomp.legs' }, {}], [{}, { legs: 'Damper.legs' }, {}, {}]);
  const [p, ally, a, damper, wall, far] = sim.mechs;
  const w = p.def.aux[1], c = createCommand();
  c.throttle = 1; c.aimYaw = 1.2;   // walking, the torso turned away
  const set = () => { place(p, 0, -27); place(ally, 8, -27); place(a, -10, -27); place(damper, 0, -17); place(wall, 0, -35.7); place(far, 0, 0); };
  set();
  for (const m of sim.mechs) bulk(m);
  run(sim, c, 20, [], noShields(sim));
  const twist = p.twist, speed = p.speed;
  set(); p.twist = twist; p.speed = speed;
  const loss = lossesOf(sim);
  const ax = a.x, dz = damper.z, allyX = ally.x;
  const ev = pressSlot(sim, c, 1);
  const e = ev.find((q) => q.type === EV.STOMP);
  check(!!e && e.a === 0 && e.c === w.splash && near(e.x, p.x, 1) && speed > 0.5 && Math.abs(twist) > 0.6 && !ev.some((q) => q.type === EV.EMP_BLAST),
    'EV.STOMP (mech, radius), also while walking and looking aside', JSON.stringify(e));
  check(near(loss[2](), w.damage, 0.5) && near(loss[3](), w.damage, 0.5) && loss[5]() === 0, 'damage within the radius, none beyond', `${f2(loss[2]())}, ${f2(loss[5]())}`);
  check(loss[1]() === 0 && near(ally.x, allyX, 1e-6), 'an ally is neither hurt nor thrown');
  check(near(ax - a.x, w.knockback, 0.3) && near(damper.z, dz, 1e-9), 'enemies fly away, damper legs stand', `${f2(ax - a.x)} m, damper ${f2(damper.z - dz)} m`);
  check(loss[4]() > 0 && wall.z >= WALL_FRONT + MECH_R - 0.01, 'nobody is thrown through a wall', `z ${f2(wall.z)} (wall at ${WALL_FRONT})`);
  check(p.aux[1].ammo === w.ammo - 1 && p.aux[1].cooldown > 4, 'cooldown and ammo');
  // [round 2] who evades is not thrown either; protected and neutral units of a campaign are left alone
  const again = (setUp) => {
    const s = teams([{ legs: 'Stomp.legs' }], [{}, {}]);
    place(s.mechs[0], 0, 60); place(s.mechs[1], -10, 60); place(s.mechs[2], 10, 60);
    for (const m of s.mechs) bulk(m);
    setUp(s, s.mechs[1]);
    const h = lossOf(s, 1), ev2 = pressSlot(s, createCommand(), 1);
    return { still: s.mechs[1].x === -10 && h() === 0, other: s.mechs[2].x > 14, evaded: ev2.some((k) => k.type === EV.EVADED && k.a === 1) };
  };
  const ev1 = again((s, o) => { s.world.damage.evasionMax = 1; o.def.abilities = { ...o.def.abilities, any: true, evasion: [{ parts: [o.def.corePart], value: 1 }] }; });
  check(ev1.evaded && ev1.still && ev1.other, 'a mech that evades the stomp is not thrown, the other one is', JSON.stringify(ev1));
  const neutral = again((s, o) => { o.neutral = true; }), guarded = again((s, o) => { o.invulnerable = true; });
  check(neutral.still && neutral.other && guarded.still && guarded.other, 'neutral and protected units: no damage, no throw');
  const x0 = damper.x, x1 = a.x;
  knockMech(sim, damper, 1, 0, 5, 1); knockMech(sim, a, 1, 0, 5, 1);
  check(damper.x === x0 && a.x > x1 + 1, 'damper legs: no throw at all moves the mech (charge, monsters)');
}

function droneChecks() {
  section('Drone swarm (Q)');
  const sim = teams([{ torso: 'DroneSwarm.torso' }, {}], [{}, {}, {}, {}]);
  const [p, ally, a, b, out2, back] = sim.mechs;
  place(p, 0, 60); place(ally, 5, 45); place(a, 0, 20); place(b, 18, 25); place(out2, 0, -120); place(back, 0, 95);
  for (const m of sim.mechs) bulk(m);
  const w = p.def.aux[0], c = createCommand();
  const loss = lossesOf(sim);
  let most = 0;
  c.ability1 = true;
  const fire = [];
  run(sim, c, 1, [], () => fire.push(...eventsOf(sim, EV.AUX_FIRE)));
  c.ability1 = false;
  fire.push(...run(sim, c, 90, [EV.AUX_FIRE], () => {
    noShields(sim)();
    let n = 0;
    for (let i = 0; i < sim.projectiles.count; i++) if (sim.projectiles.list[i].style === PROJ_STYLE.DRONE) n++;
    most = Math.max(most, n);
  }));
  check(fire.length === w.burst && fire.every((e, i) => e.c === i && e.d === 5) && most > 1, 'a salvo of projectiles marked DRONE, AUX_FIRE c = its place',
    `${fire.length} drones, ${most} in the air`);
  check(near(loss[3](), w.damage, 0.01) && near(loss[2](), w.damage * (w.burst - 1), 0.05), 'one drone per target, the others on the one under the crosshair',
    `${f2(loss[2]())} / ${f2(loss[3]())}, ${w.damage} each`);
  check(loss[1]() === 0 && loss[5]() === 0 && loss[4]() === 0, 'not on an ally, behind the mech or out of range');
  place(p, 0, -20); place(a, 0, -60); place(b, 100, 100); p.aux[0].cooldown = 0;
  const l2 = lossOf(sim, 2);
  pressSlot(sim, c, 0);
  check(p.aux[0].targetCount === 0, 'an enemy behind a wall is no target');
  run(sim, c, 120, [], noShields(sim));
  check(l2() === 0 && sim.projectiles.count === 0, 'and the wall takes the drones');
  // [round 2] nobody in sight, a building under the crosshair: a block 14 x 14 m, 33 m ahead
  const open = teams([{ torso: 'DroneSwarm.torso' }], [{}], { arena: { ...ARENA, obstacles: [{ x: 0, z: 0, w: 14, d: 14, h: 16 }] } });
  place(open.mechs[0], 0, 40); place(open.mechs[1], 150, 150);
  const q = createCommand();
  pressSlot(open, q, 0);
  const hits = run(open, q, 90, [EV.IMPACT]).filter((e) => e.a === SURFACE.OBSTACLE && Math.abs(e.x) <= 7.1 && near(e.z, 7, 0.1));
  check(open.mechs[0].aux[0].targetCount === 0 && hits.length === w.burst, 'without a target straight at the crosshair: all hit a building 33 m away', `${hits.length} of ${w.burst}`);
}

function harpoonSim(enemy = {}) {
  const sim = teams([{ torso: 'Harpoon.torso' }, { torso: 'Harpoon.torso' }], [enemy, {}]);
  place(sim.mechs[0], 0, 60); place(sim.mechs[1], 150, 150); place(sim.mechs[2], 0, 10); place(sim.mechs[3], 100, 100);
  for (const m of sim.mechs) bulk(m);
  return sim;
}
/** ... with the enemy caught */
function harpoonHold() {
  const sim = harpoonSim();
  const c = createCommand();
  pressSlot(sim, c, 0);
  run(sim, c, 30, [], noShields(sim));
  if (sim.mechs[0].harpoon.phase !== HARPOON_PHASE.HOLD) throw new Error('harpoon does not hold');
  return sim;
}

function harpoonChecks() {
  section('Harpoon (Q)');
  let sim = harpoonSim();
  let [p, , o] = sim.mechs;
  const a = p.def.act.slots[0];
  const c = createCommand();
  const phases = [];
  const see = () => { noShields(sim)(); for (const e of eventsOf(sim, EV.HARPOON)) phases.push(e); };
  pressSlot(sim, c, 0); see();
  check(phases[0]?.b === HARPOON_PHASE.FLIGHT && phases[0].c === HARPOON_TARGET.MECH && phases[0].d === 2 && activeStatus(sim.world.act, p, 0) === ACT_STATUS.ACTIVE,
    'flies at the enemy under the crosshair', JSON.stringify(phases[0]));
  run(sim, c, 30, [], see);
  check(p.harpoon.phase === HARPOON_PHASE.HOLD && p.harpoon.targetId === 2 && near(p.harpoon.x, o.x, 0.3) && near(p.harpoon.z, o.z, 0.3), 'holds it, the tip on the target');
  const z0 = o.z, h0 = hpOf(o);
  run(sim, c, 60, [], see);
  check(near((o.z - z0) / 2, a.pullSpeed, 0.4), 'pulls it at pullSpeed', `${f2((o.z - z0) / 2)} / ${a.pullSpeed} m/s`);
  check(near((h0 - hpOf(o)) / 2, a.dps, a.dps * 0.3), 'hurts it per second', `${f2((h0 - hpOf(o)) / 2)} / ${a.dps}`);
  sim.commands[2].throttle = -1; o.speed = 0;
  run(sim, c, 60, [], () => { see(); o.mobility = 1; });   // (the 1e5 HP of a test leg count as more than whole)
  check(near(o.speed, -o.def.reverseSpeed * a.slowFactor, 0.02), 'slows its legs', `${f2(o.speed)} of ${f2(-o.def.reverseSpeed)}`);
  sim.commands[2].throttle = 0;
  run(sim, c, 180, [], see);
  const end = phases.find((e) => e.b === HARPOON_PHASE.RETURN), idle = phases.find((e) => e.b === HARPOON_PHASE.IDLE);
  check(end?.v === HARPOON_END.TIME && !!idle && o.harpoonSlow === 1 && p.harpoon.phase === 0, 'lets go after its time and comes back', phases.map((e) => `${e.b}/${e.v}`).join(' '));
  check(p.aux[0].cooldown > 0 && activeStatus(sim.world.act, p, 0) === ACT_STATUS.COOLDOWN, 'then the cooldown', f2(p.aux[0].cooldown));

  sim = harpoonSim(); [p, , o] = sim.mechs;
  place(o, 0, 45);
  pressSlot(sim, c, 0);
  run(sim, c, 120, [], noShields(sim));
  check(near(p.z - o.z, 2 * MECH_R + sim.world.parts.harpoon.gap, 0.3), 'the pull stops in front of the bearer', `${f2(p.z - o.z)} m`);

  sim = harpoonSim(); [p, , o] = sim.mechs; phases.length = 0;
  place(p, 0, -20); place(o, 0, -60);
  pressSlot(sim, c, 0); see();
  run(sim, c, 60, [], see);
  check(phases[0].c === HARPOON_TARGET.NONE && phases[1]?.v === HARPOON_END.MISS && p.aux[0].cooldown < a.cooldown * 0.5, 'an enemy behind a wall: a miss (short cooldown)',
    phases.map((e) => `${e.b}/${e.v}`).join(' '));

  sim = harpoonHold(); [p, , o] = sim.mechs;
  place(p, 0, -60); place(o, 0, -30); p.harpoon.x = 0; p.harpoon.z = -30;   // the wall is between them now
  run(sim, c, 120, [], noShields(sim));
  check(p.harpoon.phase === HARPOON_PHASE.HOLD && o.z >= WALL_FRONT + MECH_R - 0.01 && o.z < -33, 'the held mech stops at the wall', `z ${f2(o.z)} (wall at ${WALL_FRONT})`);

  const ends = (s, n = 3) => run(s, createCommand(), n, [EV.HARPOON]).find((e) => e.b === HARPOON_PHASE.RETURN)?.v;
  let s = harpoonHold();
  s.mechs[2].x += 12; s.mechs[2].prevX = s.mechs[2].x;
  check(ends(s) === HARPOON_END.DISTANCE, 'a jump of the target (blink) tears it loose');
  s = harpoonHold();
  let v;
  for (let i = 0; i < 60 && v === undefined; i++) { place(s.mechs[0], 0, s.mechs[0].z + 1.5); s.step(createCommand()); v = eventsOf(s, EV.HARPOON)[0]?.v; }
  check(v === HARPOON_END.DISTANCE && s.mechs[0].z - s.mechs[2].z > a.breakRange - 1, 'farther than breakRange: torn', `${f2(s.mechs[0].z - s.mechs[2].z)} m`);
  s = harpoonHold(); s.mechs[0].stun = 1;
  check(ends(s) === HARPOON_END.BEARER, 'the bearer stunned: it lets go');
  s = harpoonHold();
  for (let i = 0; i < s.mechs[2].partHp.length; i++) s.mechs[2].partHp[i] = 0.01;
  v = run(s, createCommand(), 40, [EV.HARPOON], noShields(s)).find((e) => e.b === HARPOON_PHASE.RETURN)?.v;
  check(!s.mechs[2].alive && v === HARPOON_END.TARGET_LOST, 'the target dead: it comes back');
  s = harpoonHold();
  const yaw = Math.atan2(10, 50);
  place(s.mechs[1], 10, 60, yaw);
  s.commands[1].aimYaw = yaw; s.step(createCommand());
  s.commands[1].ability1 = true;
  s.step(createCommand());
  check(s.mechs[1].harpoon.phase === HARPOON_PHASE.FLIGHT && s.mechs[1].harpoon.targetKind === HARPOON_TARGET.NONE, "not aimed at a target an ally's harpoon holds");
  // [round 2] a blind harpoon flies past the campaign's neutral / protected units and catches the enemy behind them
  for (const flag of ['neutral', 'invulnerable']) {
    s = harpoonSim();
    place(s.mechs[2], 0, 40); place(s.mechs[3], 0, 20);
    s.mechs[2][flag] = true;
    const q = createCommand();
    pressSlot(s, q, 0);
    s.mechs[0].harpoon.targetKind = HARPOON_TARGET.NONE; s.mechs[0].harpoon.targetId = -1;   // (aimed past everybody)
    s.mechs[0].harpoon.dx = 0; s.mechs[0].harpoon.dy = 0; s.mechs[0].harpoon.dz = -1;
    run(s, q, 20, [], noShields(s));
    check(s.mechs[0].harpoon.targetId === 3 && s.mechs[2].z === 40, `a blind harpoon passes a unit that is ${flag}`, `target ${s.mechs[0].harpoon.targetId}`);
  }
  s = harpoonHold();
  s.reset(9);
  check(s.mechs[0].harpoon.phase === 0 && s.mechs[2].harpoonSlow === 1, 'a new round: back in the torso');
}

function blinkChecks() {
  section('Blink (E)');
  const sim = teams([{ legs: 'Phase.legs' }], [{}]);
  const p = sim.mechs[0], a = p.def.act.slots[1];
  place(sim.mechs[1], 150, 150);
  const c = createCommand();
  const go = (x, z, yaw, cmd, twist = 0) => {
    Object.assign(c, { throttle: 0, strafe: 0, aimYaw: yaw + twist, ability2: false }, cmd);
    sim.step(c);
    place(p, x, z, yaw); p.twist = twist; p.aux[1].cooldown = 0;
    c.ability2 = true; sim.step(c); c.ability2 = false;
    return eventsOf(sim, EV.BLINK)[0] ?? null;
  };
  let e = go(0, 40, 0, { throttle: 1 });
  check(!!e && near(p.z, 40 - a.range, 0.6) && near(p.x, 0, 0.3) && near(p.prevZ, p.z, 0.6), 'at once the whole range ahead', `z ${f2(p.z)}`);
  check(e && near(e.x, 0, 1e-6) && near(e.z, 40, 1e-6) && near(e.u, 0, 1e-6) && near(e.v, 40 - a.range, 1e-6) && e.a === 0, 'EV.BLINK from / to', JSON.stringify(e));
  check(near(p.aux[1].cooldown, a.cooldown, 0.1), 'cooldown', f2(p.aux[1].cooldown));
  e = go(0, -10, 0, { throttle: 1 });
  check(!!e && near(p.z, -10 - a.range, 0.6), 'through a wall', `z ${f2(p.z)} (wall at -40)`);
  e = go(0, 100, 0, { strafe: 1 });
  check(!!e && near(p.x, a.range, 0.6) && near(p.z, 100, 0.6), 'sideways with the side step', `${f2(p.x)}, ${f2(p.z)}`);
  e = go(0, 100, 0, {}, 0.6);
  check(!!e && near(p.x, -Math.sin(0.6) * a.range, 1.5) && near(p.z, 100 - Math.cos(0.6) * a.range, 1.5), 'standing: where the torso looks', `${f2(p.x)}, ${f2(p.z)}`);
  e = go(0, 20, 0, { throttle: 1 });   // 60 m ahead = z -40 = in the wall
  check(!!e && p.z > WALL_FRONT + MECH_R - 0.6 && p.z < -30, 'the place is taken by a wall: a shorter blink', `z ${f2(p.z)}`);
  e = go(0, -170, 0, { throttle: 1 });
  check(!!e && p.z >= -HALF + MECH_R - 0.01 && p.z < -190, 'never off the map', `z ${f2(p.z)}`);
  e = go(0, -HALF + 4, 0, { throttle: 1 });
  check(!e && p.aux[1].cooldown === 0, 'no free place at all: nothing happens, no cooldown');
  // [round 2] closed pockets: a walled yard (inside x 90..110, z -10..10), and the real ones of red_mine
  const yard = { ...ARENA, obstacles: [{ x: 100, z: -11, w: 24, d: 2, h: 12 }, { x: 100, z: 11, w: 24, d: 2, h: 12 }, { x: 89, z: 0, w: 2, d: 24, h: 12 }, { x: 111, z: 0, w: 2, d: 24, h: 12 }] };
  const jump = (s, x, z, yaw) => {
    const q = createCommand(), m = s.mechs[0];
    q.aimYaw = yaw; s.step(q);
    place(m, x, z, yaw); m.aux[1].cooldown = 0; q.ability2 = true; s.step(q);
    return { x: m.x, z: m.z };
  };
  const closed = teams([{ legs: 'Phase.legs' }], [{}], { arena: yard }), gate = teams([{ legs: 'Phase.legs' }], [{}], { arena: { ...yard, obstacles: yard.obstacles.slice(0, 3) } });
  const inside = (q) => q.x > 90 && q.x < 110 && Math.abs(q.z) < 10;
  const from = 100 - a.range;
  check(!inside(jump(closed, from, 0, -Math.PI / 2)) && inside(jump(gate, from, 0, -Math.PI / 2)), 'never into a yard without a way out; with one it may', `from x ${from}`);
  check(!inside(jump(closed, 100, 0, -Math.PI / 2)), 'out of a pocket it gets');
  const mine = () => teams([{ legs: 'Phase.legs' }], [{}], { arena: data.redMine });
  const m1 = mine(), m2 = mine(), R1 = m1.world.arena.reach, R2 = m2.world.arena.reach;
  const pocket = (q) => Math.hypot(q.x - 116, q.z - 209) < 12;
  let bad = 0, tries = 0;
  for (let k = 0; k < 40; k++) { const t = (k / 40) * 2 * Math.PI; bad += pocket(jump(m1, 116 - Math.sin(t) * 60, 209 - Math.cos(t) * 60, t + Math.PI)) ? 1 : 0; tries++; }
  check(bad === 0 && R1.cells.length === R2.cells.length && R1.cells.every((v, i) => v === R2.cells[i]), 'red_mine: not into the pocket; two builds of the world give the same grid', `${bad} of ${tries}`);
  p.partHp[0] = 0; p.partHp[1] = 0;
  check(go(0, 40, 0, { throttle: 1 }) === null, 'without legs: none');
}

// ---------------------------------------------------------------------------------------------------------------- passive

function auraChecks() {
  section('Command aura');
  const sim = teams([{ torso: 'Command.torso' }, { armL: 'GunMini.arm' }, {}, { torso: 'Command.torso' }], [{}]);
  const [bearer, ally, far, second, foe] = sim.mechs;
  const T = traitsOf(bearer.def).aura;
  place(bearer, 0, 0); place(ally, 30, 0); place(second, 60, 0); place(far, 0, T.radius + 40); place(foe, -20, 0);
  const c = createCommand();
  sim.step(c); sim.step(c);
  const want = 1 + T.rate, spread = 1 - T.accuracy * balance.partMechanics.spreadPerAccuracy;
  check(near(ally.rateBonus, want) && near(ally.fireRateFactor, want, 1e-9) && near(ally.spreadFactor, spread), 'allies in the radius fire faster and straighter',
    `x${ally.rateBonus}, spread x${f2(ally.spreadFactor)}`);
  check(near(bearer.rateBonus, want), 'the bearer too, two auras do not add up', `x${bearer.rateBonus}`);
  check(foe.rateBonus === 1 && foe.spreadFactor === 1 && far.rateBonus === 1, 'not the enemy, not an ally out of the radius');
  for (const m of [bearer, second]) { m.partHp[m.def.corePart] = 0; m.alive = false; }
  sim.step(c); sim.step(c);
  check(ally.rateBonus === 1 && ally.fireRateFactor === 1 && ally.spreadFactor === 1, 'gone with the bearers');
}

function reactorChecks() {
  section('Reactor torso and cooling legs');
  const sim = teams([{ torso: 'Reactor.torso', armL: 'RepeaterLaser.arm' }], [{}]);
  const p = sim.mechs[0], T = traitsOf(p.def).reactor;
  place(p, 0, 100); place(sim.mechs[1], 150, 150);
  const c = createCommand();
  const cool = () => { p.heat = 0; p.arms[0].ammo = 40; };
  run(sim, c, 90);
  check(p.reactorHeat === 0 && p.rateBonus === 1, 'cold without a shot');
  c.fireLeft = true;
  run(sim, c, Math.round(5 * sim.hz), [], cool);
  check(near(p.reactorHeat, 5 * T.heatUp, 0.05) && near(p.rateBonus, 1 + T.max * p.reactorHeat, 1e-9), 'firing heats it, the fire gets faster',
    `heat ${f2(p.reactorHeat)}, x${p.rateBonus.toFixed(3)}`);
  run(sim, c, Math.round(20 * sim.hz), [], cool);
  check(p.reactorHeat === 1 && near(p.rateBonus, 1 + T.max), 'at most max', `x${p.rateBonus}`);
  c.fireLeft = false;
  run(sim, c, Math.round((T.coolDelay - 0.5) * sim.hz));
  check(p.reactorHeat === 1, 'keeps the heat for a while');
  run(sim, c, Math.round(3 * sim.hz));
  check(p.reactorHeat < 1 && near(1 - p.reactorHeat, 2.5 * T.coolDown, 0.08), 'then it cools', f2(p.reactorHeat));

  const s = teams([{ legs: 'Cooling.legs', torso: 'Harpoon.torso' }, { torso: 'Harpoon.torso' }], [{}]);
  for (const m of s.mechs) place(m, m.index * 60, 100);
  const f = traitsOf(s.mechs[0].def).cooling;
  for (const i of [0, 1]) { s.mechs[i].shield = 0; s.mechs[i].shieldDelay = 0; }
  const q = createCommand();
  s.commands[1].ability1 = true;
  pressSlot(s, q, 0);
  s.commands[1].ability1 = false;
  check(near(s.mechs[0].shield / s.mechs[1].shield, f.shield, 1e-6), 'cooling legs: the shield recharges faster', `x${f.shield}`);
  let cd = null;
  run(s, q, 60, [], () => { const m = s.mechs; if (!cd && m[0].aux[0].cooldown > 0 && m[1].aux[0].cooldown > 0) cd = [m[0].aux[0].cooldown, m[1].aux[0].cooldown]; });
  check(cd !== null && near(cd[0] / cd[1], f.cooldown, 0.02), 'cooling legs: the Q cooldown is shorter', cd && cd.map(f2).join(' / '));
  const heat = (legs) => {
    const h = teams([{ legs, armL: 'GunMini.arm' }], [{}]), k = createCommand();
    place(h.mechs[0], 0, 100);
    k.fireLeft = true;
    run(h, k, 60);
    return h.mechs[0].heat;
  };
  check(heat('Cooling.legs') === heat('Basic.legs'), 'the weapon heat stays the same');
}

// ---------------------------------------------------------------------------------------------------------------- monsters, vehicles, structures

function monsterChecks() {
  section('Against monsters (Defense)');
  const bal = balanceWith({ a: { legs: 'Stomp.legs', torso: 'Harpoon.torso', armL: 'FistDrill.arm' } }, { ...balance, defense: data.defense });
  const match = resolveMatch(bal, 'defense', { playerMech: 'a', allies: 0 });
  const sim = new ArenaSim({ balance: bal, arena: data.forefield, match, rules: ARENA_RULES, seed: 4 });
  const p = sim.mechs[0], D = sim.world.defense, c = createCommand();
  const light = D.types.findIndex((t) => !t.heavy && !t.boss), heavy = D.types.findIndex((t) => t.heavy);
  const spawn = (type, dx, dz) => { const m = sim.monsters.list[spawnMonster(sim, type, 0, p.x + dx, p.z + dz, 0, 0)]; m.hp = m.maxHp = 1e6; m.stun = 99; return m; };
  for (let i = 0; i < 900 && !p.alive; i++) sim.step(c);
  bulk(p); p.protect = 0;
  // open ground: 18 m around and 55 m ahead without any obstacle (the start is in the sunken bunker)
  let gx = 0, gz = 0;
  const lim = sim.world.arena.half - 60;
  const free = (x, z) => sim.world.arena.obstacles.every((o) => x < o.minX - 18 || x > o.maxX + 18 || z < o.minZ - 18 || z > o.maxZ + 55);
  for (let x = -lim, found = false; x <= lim && !found; x += 10) for (let z = -lim; z <= lim && !found; z += 10) if (free(x, z)) { gx = x; gz = z; found = true; }
  place(p, gx, gz);
  sim.step(c);
  place(p, gx, gz);
  const a = spawn(light, 8, 0), b = spawn(heavy, 0, 11);
  const ox = a.x, oz = b.z, ha = a.hp;
  pressSlot(sim, c, 1);
  const w = p.def.aux[1];
  check(ha - a.hp >= w.damage - 0.01 && a.x - ox > w.knockback * 0.6 && near(b.z, oz, 0.05), 'stomp: hurts them, throws the light one, a heavy one stays',
    `${f2(ha - a.hp)}, ${f2(a.x - ox)} m, heavy ${f2(b.z - oz)} m`);
  b.alive = false; b.active = false;
  a.x = a.prevX = p.x; a.z = a.prevZ = p.z - 40;
  c.aimPitch = -0.1;
  run(sim, c, 5);
  pressSlot(sim, c, 0);
  run(sim, c, 25);
  const held = p.harpoon.phase === HARPOON_PHASE.HOLD && p.harpoon.targetKind === HARPOON_TARGET.MONSTER && p.harpoon.targetId === a.id;
  const z1 = a.z;
  run(sim, c, 30);
  check(held && a.z - z1 > 3, 'harpoon: holds and pulls a monster', `${f2(a.z - z1)} m in 1 s`);
  const drill = p.arms[0].weapon, t = balance.partMechanics.armor.monster;
  const hits = [];
  c.fireLeft = true; c.aimPitch = 0;
  run(sim, c, 40, [], () => {
    a.x = p.x; a.z = p.z - MECH_R - a.radius - 1; a.stun = 99;
    for (const e of eventsOf(sim, EV.HIT_MONSTER)) if (e.u === a.id && e.c > 60) hits.push(e.c);
  });
  c.fireLeft = false;
  const plain = drill.damage * ((1 + t) / (1 + t * (1 - drill.armorPierce)));
  check(hits.length > 0 && [1, ...D.types[a.type].weakSpots.map((q) => q.mul)].some((mul) => near(hits[0], plain * mul, 0.01)),
    'drill fist: armour of a monster from the data', `${f2(hits[0])}, plain ${f2(plain)}`);
}

function steelfrontChecks() {
  section('Against vehicles and structures (Steelfront)');
  const sf = JSON.parse(JSON.stringify(data.steelfront));
  sf.factions = { default: ['mars', 'venus'] };
  const base = { ...balance, steelfront: sf, steelfrontMonsters: { defense: data.defense, hunter: data.hunter } };
  const make = (loadout) => {
    const bal = balanceWith({ a: loadout }, base);
    const match = resolveMatch(bal, 'steelfront', { factions: ['mars', 'venus'] });
    match.mechs[0].mech = 'a';
    const sim = new ArenaSim({ balance: bal, arena: data.sfArena, match, rules: ARENA_RULES, seed: 4 });
    const c = createCommand();
    for (let i = 0; i < 900 && !sim.mechs[0].alive; i++) sim.step(c);
    sim.mechs[0].protect = 0;
    return sim;
  };
  /** The middle of a lane and the way along it */
  const spot = (sim) => {
    const L = sim.world.steelfront.lanes[1].points, i = Math.floor(L.length / 2), p = L[i], q = L[i - 1];
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    return { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, ux: (q.x - p.x) / d, uz: (q.z - p.z) / d };
  };
  const tank = (sim, x, z, team = 1) => { const v = placeWaveUnit(sim, team, 0, 1, x, z); v.hp = v.maxHp = 1e6; v.ai = false; v.speed = 0; return v; };
  const c = createCommand();
  let sim = make({ legs: 'Stomp.legs', torso: 'Harpoon.torso', armL: 'GunRivet.arm' });
  let p = sim.mechs[0];
  const S = spot(sim), yaw = Math.atan2(-S.ux, -S.uz);
  place(p, S.x, S.z, yaw);
  let v = tank(sim, S.x + S.ux * 9, S.z + S.uz * 9);
  c.aimYaw = yaw;
  const h = v.hp, x = v.x, z = v.z;
  pressSlot(sim, c, 1);
  check(h - v.hp > 5 && Math.hypot(v.x - x, v.z - z) > 1, 'stomp: hurts and pushes a tank', `${f2(h - v.hp)}, ${f2(Math.hypot(v.x - x, v.z - z))} m`);
  v.alive = false; v = tank(sim, S.x + S.ux * 30, S.z + S.uz * 30);
  c.aimPitch = -0.15;
  run(sim, c, 5, [], () => { place(p, S.x, S.z, yaw); p.pitch = -0.15; });
  pressSlot(sim, c, 0);
  run(sim, c, 25);
  const kind = p.harpoon.targetKind, d0 = Math.hypot(v.x - p.x, v.z - p.z);
  run(sim, c, 30);
  check(kind === HARPOON_TARGET.VEHICLE && d0 - Math.hypot(v.x - p.x, v.z - p.z) > 1, 'harpoon: pulls a tank', `${f2(d0 - Math.hypot(v.x - p.x, v.z - p.z))} m in 1 s`);
  const rivets = (each) => { c.fireLeft = true; run(sim, c, 60, [], () => { p.heat = 0; bulk(p); each?.(); }); c.fireLeft = false; };
  rivets(() => { v.x = S.x + S.ux * 25; v.z = S.z + S.uz * 25; });
  check(armorDebt(sim, SURFACE.VEHICLE, v.index) > 0, 'rivets: armour debt of a tank', armorDebt(sim, SURFACE.VEHICLE, v.index).toFixed(4));
  v.alive = false;
  // an enemy tower: the mech stands in front of it towards the middle of the map
  const at = sim.world.steelfront.structures.findIndex((q) => q.team === 1 && q.kind === 0);
  const box = sim.world.steelfront.structures[at];
  const front = (gap) => { const l = Math.hypot(box.x, box.z) || 1; const d = Math.max(box.hw, box.hd) + gap; return { x: box.x - (box.x / l) * d, z: box.z - (box.z / l) * d, yaw: Math.atan2(-box.x / l, -box.z / l) }; };
  let f = front(25);
  place(p, f.x, f.z, f.yaw); c.aimYaw = f.yaw; c.aimPitch = 0;
  rivets(() => { place(p, f.x, f.z, f.yaw); });
  check(armorDebt(sim, SURFACE.OBSTACLE, at) > 0, 'rivets: armour debt of an enemy tower', armorDebt(sim, SURFACE.OBSTACLE, at).toFixed(4));
  f = front(5);
  const drill = (pierce) => {
    const s = make({ armL: 'FistDrill.arm' });
    const q = s.mechs[0], k = createCommand();
    if (!pierce) q.arms[0].weapon.armorPierce = 0;
    k.aimYaw = f.yaw; k.fireLeft = true;
    let sum = 0;
    for (let i = 0; i < 40; i++) { place(q, f.x, f.z, f.yaw); bulk(q); s.step(k); for (const e of eventsOf(s, EV.SF_HIT)) if (e.d === 0 && e.a === at) sum += e.c; }
    return sum;
  };
  const t = balance.partMechanics.armor.structure, da = drill(true), db = drill(false);
  check(db > 0 && near(da / db, (1 + t) / (1 + t / 2), 1e-6), 'drill fist: armour of a building from the data', `x${(da / db).toFixed(4)}`);
  sim = make({ armL: 'WhipPlasma.arm' }); p = sim.mechs[0];
  place(p, S.x, S.z, yaw); c.aimYaw = yaw;
  const v1 = tank(sim, S.x + S.ux * 8, S.z + S.uz * 8), v2 = tank(sim, S.x + S.ux * 8 - S.uz * 8, S.z + S.uz * 8 + S.ux * 8);
  const own = tank(sim, S.x + S.ux * 8 + S.uz * 8, S.z + S.uz * 8 - S.ux * 8, 0);
  const h1 = v1.hp, h2 = v2.hp, h3 = own.hp;
  c.fireLeft = true; run(sim, c, 30); c.fireLeft = false;
  check(h1 - v1.hp > 0 && h2 - v2.hp > 0 && own.hp === h3, 'whip: hits the tanks beside the struck one, no allied one', `${f2(h1 - v1.hp)}, ${f2(h2 - v2.hp)}`);
  sim = make({ torso: 'Command.torso' }); p = sim.mechs[0];
  place(p, S.x, S.z, yaw);
  const friend = tank(sim, S.x + S.ux * 12, S.z + S.uz * 12, 0), foe = tank(sim, S.x - S.ux * 12, S.z - S.uz * 12);
  run(sim, c, 20);
  check(friend.auraRate > 0 && foe.auraRate === 0, 'command aura: allied tanks too, not the enemy ones', friend.auraRate);
  sim = make({ torso: 'Harpoon.torso' }); p = sim.mechs[0];
  f = front(25);
  place(p, f.x, f.z, f.yaw); c.aimYaw = f.yaw;
  sim.step(c); place(p, f.x, f.z, f.yaw);
  c.ability1 = true;
  const ev = run(sim, c, 40, [EV.HARPOON]);
  c.ability1 = false;
  check(ev[0]?.c === HARPOON_TARGET.NONE && ev.some((e) => e.b === HARPOON_PHASE.RETURN && e.v === HARPOON_END.MISS), 'harpoon: a building is no target', ev.map((e) => `${e.b}/${e.c}/${e.v}`).join(' '));
}

// ---------------------------------------------------------------------------------------------------------------- bots, determinism, network

const ALL = [{ legs: 'Damper.legs', torso: 'Command.torso', armL: 'CannonTwin.arm', armR: 'CannonMagnetic.arm' },
  { legs: 'Stomp.legs', torso: 'Harpoon.torso', armL: 'GunRivet.arm', armR: 'FistDrill.arm' },
  { legs: 'Phase.legs', torso: 'DroneSwarm.torso', armL: 'OrbPlasma.arm', armR: 'WhipPlasma.arm' },
  { legs: 'Cooling.legs', torso: 'Reactor.torso', armL: 'BeamMelter.arm', armR: 'SpearPhoton.arm' }];

function determinismChecks() {
  section('Bots with the new parts, determinism, the old hash');
  const count = {};
  const play = (n, seed, tally) => {
    const sim = teams(ALL, ALL, { brains: true, seed });
    sim.mechs.forEach((m, i) => { place(m, -60 + 30 * (i % 4), m.team ? 5 : 90, m.team ? Math.PI : 0); });
    const hs = [];
    for (let i = 0; i < n; i++) {
      sim.step(null);
      if (tally) for (let k = 0; k < sim.events.count; k++) { const e = sim.events.list[k]; count[e.type] = (count[e.type] ?? 0) + 1; }
      if (i % 60 === 59) hs.push(sim.stateHash());
    }
    return hs.join(' ');
  };
  const h1 = play(1800, 21, true), h2 = play(1800, 21, false);
  check(h1 === h2, '4 v 4 bots with all 16 parts: the same hashes twice (60 s)');
  check(count[EV.STOMP] > 0 && count[EV.HARPOON] > 2 && count[EV.AUX_FIRE] > 0, 'bots stomp, shoot the harpoon and the drones',
    `stomp ${count[EV.STOMP]}, harpoon ${count[EV.HARPOON]}, drones ${count[EV.AUX_FIRE]}, blink ${count[EV.BLINK] ?? 0}`);
  const old = { ...balance };
  delete old.partMechanics;
  const plain = (base) => {
    const s = teams([{ armL: 'RocketVolley.arm' }, { torso: 'Jetpack.torso' }], [{ armR: 'Hammer.arm' }, {}], { brains: true, base });
    for (let i = 0; i < 900; i++) s.step(null);
    return s.stateHash();
  };
  const a = plain(balance), b = plain(old);
  check(a === b, 'older parts only: the hash without the partMechanics section', `${a} / ${b}`);
}

function netChecks() {
  section(`Network (protocol v${NET_QUANT.version})`);
  const sim = teams([{ legs: 'Cooling.legs', torso: 'Reactor.torso', armL: 'BeamMelter.arm' }],
    [{ torso: 'Harpoon.torso', armL: 'GunRivet.arm' }, { torso: 'DroneSwarm.torso', armL: 'OrbPlasma.arm' }]);
  const [p, hook, orb] = sim.mechs;
  place(p, 0, 60); place(hook, 0, 10, Math.PI); place(orb, 20, 20, Math.PI);
  for (const m of sim.mechs) bulk(m);
  const c = createCommand();
  c.fireLeft = true;
  const H = new EventHistory();
  sim.commands[1].aimYaw = Math.PI; sim.commands[2].aimYaw = Math.PI;
  sim.step(c); H.record(sim);
  sim.commands[1].ability1 = true; sim.commands[2].ability1 = true; sim.commands[2].fireLeft = true;
  const w = createPacketWriter(), snap = createSnapshot(), client = { mechIndex: 0, ackCmdTick: 0, ackEventTick: 0, echoStamp: 0, holdMs: 0 };
  const styles = new Set();
  let ok = true, evHook = null, evs = 0;
  for (let i = 0; i < 40; i++) {
    sim.step(c); H.record(sim); noShields(sim, 0)(); p.heat = 0;
    const v = encodeSnapshot(w, sim, client, sim.mechs.map(() => CONTROL.AI), H, 1, false);
    const r = new PacketReader();
    ok = !!v && r.attach(v.slice().buffer) && decodeSnapshot(r, snap) && ok;
    for (let k = 0; k < snap.projCount; k++) {
      const q = snap.projectiles[k], s = sim.projectiles.list[k];
      if (q.style) styles.add(q.style);
      if (q.style !== s.style || q.kind !== s.kind) ok = false;
    }
    for (let k = 0; k < snap.eventCount; k++) if (snap.events[k].type === EV.HARPOON) { evs++; if (snap.events[k].b === HARPOON_PHASE.HOLD) evHook = { ...snap.events[k] }; }
    client.ackEventTick = snap.eventsThrough;
  }
  check(ok && styles.has(PROJ_STYLE.DRONE) && styles.has(PROJ_STYLE.ORB), 'snapshots decode, drones and the ball keep their look', [...styles].join(', '));
  check(evs === 2 && evHook?.a === 1 && evHook.d === 0 && evHook.c === HARPOON_TARGET.MECH, 'EV.HARPOON travels', JSON.stringify(evHook));
  const s1 = snap.mechs[1].parts.harpoon;
  check(hook.harpoon.phase === HARPOON_PHASE.HOLD && s1.phase === hook.harpoon.phase && s1.targetId === 0 && s1.targetKind === HARPOON_TARGET.MECH
    && near(s1.x, hook.harpoon.x, 0.06) && near(s1.z, hook.harpoon.z, 0.06) && near(s1.t, hook.harpoon.t, 0.002), 'harpoon state (phase, target, tip) in the snapshot', JSON.stringify(s1));
  check(near(snap.mechs[0].parts.reactorHeat, p.reactorHeat, 0.003) && near(snap.mechs[0].parts.beamRamp[0], p.beamRamp[0], 0.005) && p.beamRamp[0] > 0
    && snap.ownTimers.reactorHeat === p.reactorHeat, 'reactor heat and beam ramp', `${f2(p.reactorHeat)}, ${f2(p.beamRamp[0])}`);
  const pred = new ClientPredictor({ world: sim.world, rules: ARENA_RULES, mechs: sim.mechs, me: 0 });
  pred.reconcile(snap, { commandAt: () => null, cmdTick: sim.tick });
  c.throttle = 1;
  let off = 0;
  for (let i = 0; i < 20; i++) { sim.step(c); noShields(sim, 0)(); pred.step(c, sim.tick); off = Math.max(off, Math.hypot(pred.mech.x - p.x, pred.mech.z - p.z)); }
  check(off < 0.35 && pred.hook !== null, 'prediction of a mech held by a harpoon stays with the host', `at most ${off.toFixed(3)} m apart in 20 ticks`);
  check(near(pred.mech.reactorHeat, p.reactorHeat, 1e-9) && near(pred.mech.rateBonus, p.rateBonus, 1e-9), 'prediction of the reactor', `x${p.rateBonus.toFixed(4)}`);

  /** The same commands on the host and in the prediction */
  const same = (s, n, drive) => {
    const q = new ClientPredictor({ world: s.world, rules: ARENA_RULES, mechs: s.mechs, me: 0 });
    const k = createCommand(), host = [], own = [];
    for (let i = 0; i < n; i++) {
      drive(k, i);
      s.step(k);
      for (const e of eventsOf(s, EV.FIRE)) host.push(`${s.tick}:${e.c}`);
      q.step(k, s.tick);
      q.drainShots((arm, tick, x, y, z, barrel) => { own.push(`${tick}:${barrel}`); });
    }
    return { host: host.join(' '), own: own.join(' '), d: Math.hypot(q.mech.x - s.mechs[0].x, q.mech.z - s.mechs[0].z) };
  };
  const twin = same(teams([{ armL: 'CannonTwin.arm' }], [{}]), 200, (k, i) => { k.fireLeft = i % 90 < 50; });
  check(twin.host.length > 0 && twin.host === twin.own, "double cannon: the predicted shots and muzzles = the host's", twin.own);
  const s3 = teams([{ legs: 'Phase.legs' }], [{}]);
  const blink = same(s3, 60, (k, i) => { k.throttle = 1; k.ability2 = i === 20; });
  check(blink.d < 1e-6 && s3.mechs[0].aux[1].cooldown > 5, 'blink: predicted to the same place', `${blink.d} m apart`);
  applyParts(snap.mechs[1], s3.mechs[0]);
  check(s3.mechs[0].harpoon.phase === HARPOON_PHASE.HOLD && s3.mechs[0].harpoon.targetId === 0, 'applyParts writes the state into a mech');
}

async function scanChecks() {
  section('Source');
  for (const f of ['partMechanics', 'armorMods', 'pierce', 'drones', 'harpoon', 'bodies', 'reach']) {
    const src = await (await fetch(`../src/sim/${f}.js`)).text();
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const m = code.match(/Math\.random|Date\.now|performance\.now|new Date\b|\bdocument\b|\bwindow\b|from\s+['"]three['"]|\bfetch\s*\(|localStorage/);
    check(!m, `src/sim/${f}.js uses no forbidden API`, m ? m[0] : '');
  }
}

async function main() {
  const [stats, loadout, bal, models, defense, hunter, steelfront, forefield, sfArena, redMine] = await Promise.all([
    fetchJson(LOADOUT_DATA.stats), fetchJson(LOADOUT_DATA.loadout), fetchJson(LOADOUT_DATA.balance), fetchJson(LOADOUT_DATA.models),
    fetchJson('data/defense.json'), fetchJson('data/hunter.json'), fetchJson('data/steelfront.json'), fetchJson('data/arenas/forefield.json'),
    fetchJson('data/arenas/steelfront1.json'), fetchJson('data/arenas/red_mine.json'),
  ]);
  balance = bal;
  data = { stats, loadout, models, defense, hunter, steelfront, forefield, sfArena, redMine };
  catalog = buildCatalog({ stats, loadout, balance, models });
  const only = new URLSearchParams(location.search).get('only');
  const wanted = only ? only.split(',') : null;
  const steps = { catalog: catalogChecks, drill: drillChecks, rivets: rivetChecks, twin: twinChecks, orb: orbChecks, beam: beamChecks, melee: meleeChecks,
    stomp: stompChecks, drones: droneChecks, harpoon: harpoonChecks, blink: blinkChecks, aura: auraChecks, reactor: reactorChecks,
    monsters: monsterChecks, steelfront: steelfrontChecks, determinism: determinismChecks, net: netChecks, source: scanChecks };
  for (const [name, step] of Object.entries(steps)) {
    if (wanted && !wanted.includes(name)) continue;
    try { await step(); } catch (err) { check(false, `${name} threw`, String(err?.stack ?? err)); }
  }
  log(failures ? `\n<span class="bad">${failures} check(s) failed</span>` : '\n<span class="ok">all checks passed</span>');
}

main().catch((err) => { console.error(err); log(`<span class="bad">ERROR</span> ${err?.stack || err}`); });
