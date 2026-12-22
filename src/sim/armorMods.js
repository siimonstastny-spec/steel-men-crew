// STEEL MEN: Crew - [C180] armour against the drill fist (armorPierce) and the rivet gun (armorShred). Crew has no armour of its
// own: it is part of the HP (HP = base x (1 + t), t = the part's armour term). A hit that ignores the share p of armour
// lowered by the debt s therefore deals damage x (1 + t) / (1 + max(0, t - s) x (1 - p)).
//   t: mech part = def.parts[i].armorTerm (workshop loadouts; stock mechs balance.partMechanics.armor.mech), vehicle = its
//      own armour (def.taken), monster / Steelfront structure = balance.partMechanics.armor
//   s: the debt on the whole target from everybody's rivets, summed up to the weapon's max, gone `duration` s after the last hit
// The factor acts on the HP only (after shields and guard). sim.armor.pierce is set around the hit of a piercing weapon.
// Nothing pierces / no debt = the hit exactly as before. Host only; deterministic, no allocation per tick.

import { SURFACE } from './events.js';

const makeTable = (n) => ({ v: new Float64Array(n), t: new Float64Array(n), id: new Float64Array(n) });

/** sim.armor (ArenaSim constructor, after the monsters, vehicles and structures) */
export function createArmor(sim) {
  sim.armor = {
    pierce: 0,   // share of armour the hit being applied now ignores
    count: 0,    // debts running
    mech: makeTable(sim.mechs.length),
    monster: makeTable(sim.monsters ? sim.monsters.list.length : 0),
    vehicle: makeTable(sim.vehicles ? sim.vehicles.list.length : 0),
    structure: makeTable(sim.steelfront ? sim.steelfront.list.length : 0),
  };
}

function clearTable(T) { T.v.fill(0); T.t.fill(0); T.id.fill(0); }

export function resetArmor(sim) {
  const A = sim.armor;
  A.pierce = 0; A.count = 0;
  clearTable(A.mech); clearTable(A.monster); clearTable(A.vehicle); clearTable(A.structure);
}

/** Damage factor of armour term t under pierce p and debt s */
export const armorFactor = (t, p, s) => (1 + t) / (1 + Math.max(0, t - s) * (1 - p));

const debtOf = (T, k, id) => (T.v[k] > 0 && T.id[k] === id ? T.v[k] : 0);

/** Nothing to do for any hit now (the usual case) */
const idle = (A) => !A || (A.pierce === 0 && A.count === 0);

/** x HP damage to part pi of a mech */
export function mechArmor(sim, m, pi) {
  const A = sim.armor;
  if (idle(A) || !sim.world.parts) return 1;
  const s = debtOf(A.mech, m.index, 0);
  if (s === 0 && A.pierce === 0) return 1;
  return armorFactor(m.def.parts[pi].armorTerm ?? sim.world.parts.armorMech, A.pierce, s);
}

/** x damage to monster m (pool record) */
export function monsterArmor(sim, m) {
  const A = sim.armor;
  if (idle(A) || !sim.world.parts) return 1;
  const s = debtOf(A.monster, m.slot, m.id);
  return s === 0 && A.pierce === 0 ? 1 : armorFactor(sim.world.parts.armorMonster, A.pierce, s);
}

/** x damage to vehicle v by damage kind `kind` (its def.taken = 1 / (1 + t) already holds the armour) */
export function vehicleArmor(sim, v, kind) {
  const A = sim.armor;
  if (idle(A)) return 1;
  const s = debtOf(A.vehicle, v.index, 0);
  const taken = v.def.taken[kind] ?? 1;
  return (s === 0 && A.pierce === 0) || !(taken > 0) ? 1 : armorFactor(1 / taken - 1, A.pierce, s);
}

/** x damage to Steelfront structure s */
export function structureArmor(sim, st) {
  const A = sim.armor;
  if (idle(A) || !sim.world.parts) return 1;
  const s = debtOf(A.structure, st.index, 0);
  return s === 0 && A.pierce === 0 ? 1 : armorFactor(sim.world.parts.armorStructure, A.pierce, s);
}

/** The debt s a target has now (tests, debug): surface + index as in a raycast hit, a structure = its index */
export function armorDebt(sim, surface, index) {
  const A = sim.armor;
  const T = surface === SURFACE.MECH ? A.mech : surface === SURFACE.MONSTER ? A.monster : surface === SURFACE.VEHICLE ? A.vehicle : A.structure;
  return T.v[index] ?? 0;
}

/** A landed hit of a shredding weapon (shred = { amount, max, duration }): surface + index of the hit, a structure's own index */
export function addShred(sim, shred, surface, index) {
  const A = sim.armor;
  let T = null, id = 0;
  if (surface === SURFACE.MECH) T = A.mech;
  else if (surface === SURFACE.MONSTER) { T = A.monster; id = sim.monsters.list[index].id; } else if (surface === SURFACE.VEHICLE) T = A.vehicle;
  else if (surface === SURFACE.OBSTACLE) T = A.structure;
  if (!T || index < 0 || index >= T.v.length) return;
  if (T.id[index] !== id) {   // the pool slot holds another monster now: its debt is not this one's
    if (T.v[index] > 0) A.count--;
    T.v[index] = 0; T.id[index] = id;
  }
  if (T.v[index] === 0) A.count++;
  T.v[index] = Math.max(T.v[index], Math.min(shred.max, T.v[index] + shred.amount));
  T.t[index] = shred.duration;
}

function stepTable(A, T, dt, bodies) {
  for (let i = 0; i < T.v.length; i++) {
    if (T.v[i] === 0) continue;
    T.t[i] -= dt;
    if (T.t[i] <= 0 || (bodies && !bodies[i].alive)) { T.v[i] = 0; T.t[i] = 0; A.count--; }
  }
}

/** Debts run out, or their target is destroyed (its slot / its respawn starts without one); ArenaSim.step */
export function stepArmor(sim, dt) {
  const A = sim.armor;
  if (A.count === 0) return;
  stepTable(A, A.mech, dt, sim.mechs);
  stepTable(A, A.monster, dt, null);
  stepTable(A, A.vehicle, dt, sim.vehicles ? sim.vehicles.list : null);
  stepTable(A, A.structure, dt, null);
}

export function hashArmor(sim, add) {
  const A = sim.armor;
  if (A.count === 0) return;
  add(A.count);
  const all = [A.mech, A.monster, A.vehicle, A.structure];   // the hash may allocate (tests, every few seconds)
  for (const T of all) for (let i = 0; i < T.v.length; i++) if (T.v[i] > 0) { add(i); add(T.v[i]); add(T.t[i]); }
}
