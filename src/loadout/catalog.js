// STEEL MEN: Crew - part catalog (block C6): the RTS parts (data/rts/stats.json `parts`, `races`, `rules`) turned into Crew parts.
// Pure and deterministic: no I/O, no DOM, no three.js, no random / time - the same input gives the same catalog on every peer
// (the network lobby, block C7, builds loadouts from it). Every conversion number comes from data/loadout.json.
//
//   const catalog = buildCatalog({ stats, loadout, balance, models });   // see data.js for loading the four files
//   catalog.parts['Basic.legs']          -> Part (below)
//   catalog.bySection.arm                -> parts of a section, sorted (tier, price, id)
//   partsFor(catalog, 'mars', 'arm')     -> arm parts the faction mars can mount (shared + exclusive)
//   catalog.weapons['w_GunMini']     -> derived simulation weapon (balance.weapons format)
//
// Part = { id, set, section, cost{ore,energy}, price, tier (number | {race: n}), factions (null = shared | ['mars', ...]),
//          rtsHp, armor{physical,energy}, mass, hp (crew HP before race modifiers), capacity, speedModifier, turnSpeed, cooling,
//          weapon: null | { id, type, rtsId, ratio, rangeRatio, dps, [C146] rtsEff, fpsEff, value, lifted, sustainedDps }
//          (the RTS -> FPS bridge, bridgeArms), unusedWeapons[], ownModel, modelFallback,
//          [C83] abilities: [{ type, ... }] (RTS abilities, Crew units - normalizeAbilities), shieldArm: { rtsId } | null
//          (an RTS shield-bash arm: no weapon in Crew, bash + C8 arm shield), hover: null | { strafeSpeedFactor,
//          reverseSpeedFactor, pivotTurnFactor } (RTS legs mobility.strafe),
//          [C85] auxWeapon: null | { id, rtsId, type, behavior, damage, burst, range, minRange, splash, cooldown, stopsToFire,
//          homing, stun, ammo } (torso / legs weapon -> slot weapon catalog.weapons[id], data/loadout.json auxWeapons),
//          [C179] added: true only on the parts of data/loadout.json rtsParts.enable (missing on every other part) }
import { PART_ID_SEPARATOR, PART_SECTIONS, WEAPON_TYPES, LOADOUT_IDS } from '../config/loadout.js';

const num = (v, d) => (Number.isFinite(v) ? v : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const roundTo = (v, step) => Math.round(v / step) * step;
const RATIO_SCALE = 1e4;   // [C146 round 2] bridge ratios rounded to 4 decimals (same derived weapons on every JS engine)

export const partId = (set, section) => `${set}${PART_ID_SEPARATOR}${section}`;

// ---------------------------------------------------------------------------------------------------------------- RTS data

/** RTS weapon with the defaults of stats.defaults.weapon filled in */
function rtsWeapon(raw, defaults) {
  const d = defaults ?? {};
  return {
    id: raw.id,
    class: raw.class ?? d.class ?? 'ranged',
    physical: num(raw.damage?.physical, num(d.damage?.physical, 0)),
    energy: num(raw.damage?.energy, num(d.damage?.energy, 0)),
    burst: num(raw.burst, num(d.burst, 1)),
    range: num(raw.range, num(d.range, 10)),
    attackTime: num(raw.attackTime, num(d.attackTime, 1.5)),
    cooldown: num(raw.cooldown, num(d.cooldown, 1)),
    shape: raw.projectileShape ?? d.projectileShape ?? '',
    splash: num(raw.splashRadius, num(d.splashRadius, 0)),
    // [C85] fields of the torso / legs weapons (deriveAuxWeapon; the arm weapons do not read them)
    minRange: num(raw.minRange, num(d.minRange, 0)),
    speed: num(raw.projectileSpeed, num(d.projectileSpeed, 0)),
    accuracy: num(raw.accuracy, num(d.accuracy, 1)),
    stopsToFire: (raw.stopsToFire ?? d.stopsToFire) === true,
    homing: raw.homing === true,
    pierce: raw.pierce && typeof raw.pierce === 'object' ? raw.pierce : null,
    effects: Array.isArray(raw.effects) ? raw.effects : [],
    // [C146] fields of the RTS efficiency (tierEfficiency; RTS tools/check-tiers.ps1 Get-Efficiency)
    hitType: raw.hitType ?? '',
    cone: raw.cone && typeof raw.cone === 'object' ? raw.cone : null,
    targets: Array.isArray(raw.targets) ? raw.targets : (Array.isArray(d.targets) ? d.targets : ['ground']),
    // [C146 round 2] 0 / missing = the rules.combat default, as the RTS script (`if ($w.accuracyOptimalRange)`)
    accuracyOptimalRange: raw.accuracyOptimalRange > 0 ? raw.accuracyOptimalRange : null,
    accuracyLongFactor: raw.accuracyLongFactor > 0 ? raw.accuracyLongFactor : null,
    // [C179] mechanics of the NM2 parts, read by the RTS efficiency (tierEfficiency); block C180 gives them to the simulation
    armorPierce: num(raw.armorPierce, 0),
    ramp: raw.ramp && typeof raw.ramp === 'object' ? raw.ramp : null,
    multiTarget: raw.multiTarget && typeof raw.multiTarget === 'object' ? raw.multiTarget : null,
    // [C180] more of the NM2 mechanics (armMechanics, deriveAuxWeapon)
    burstInterval: num(raw.burstInterval, 0),
    passThrough: raw.passThrough === true,
    selfCentered: raw.selfCentered === true,
  };
}

/**
 * [C85] Slot behaviour of a torso / legs weapon (data/loadout.json auxWeapons.behaviors: the first matching rule wins;
 * conditions class, shapes, hitscan = no projectile speed, [C180] multiTarget = each shot on its own target), else the fallback
 */
function auxBehavior(w, C) {
  for (const r of C.behaviors ?? []) {
    if (r.multiTarget === true && !w.multiTarget) continue;
    if (r.class !== undefined && w.class !== r.class) continue;
    if (r.shapes !== undefined && !r.shapes.includes(w.shape)) continue;
    if (r.hitscan === true && w.speed > 0) continue;
    return r.behavior;
  }
  return C.fallbackBehavior;
}

/**
 * [C85] Simulation weapon of a torso / legs part (balance.weapons format + an `aux` record, src/sim/auxWeapons.js) from
 * its RTS weapon, by data/loadout.json auxWeapons: damage per hit = (physical + energy) x damageScale, range / minRange x
 * rangeScale, speed x speedScale, cooldown = (cooldown + attackTime) x cooldownScale, spread = (1 - accuracy) x
 * spreadPerMissDeg, splash x splashScale, stun = the RTS `stun` effect. type = the Crew weapon type of the arms' mapping
 * (sounds, damage bonus). Ammo is balance data (balance.auxWeapons.weapons.<rtsId>.ammo), only shown here.
 */
function deriveAuxWeapon(w, section, L, balance) {
  const C = L.auxWeapons;
  const baseId = mapWeaponType(w, L.weaponMapping);
  const type = balance.weapons[baseId]?.type ?? C.fallbackType;
  const behavior = auxBehavior(w, C);
  const range = round2(w.range * C.rangeScale);
  const speed = w.speed > 0 ? round2(w.speed * C.speedScale) : 0;
  const cooldown = round2((w.cooldown + w.attackTime) * C.cooldownScale);
  const stun = w.effects.find((e) => e?.type === C.stunEffect);
  const pierce = w.pierce ? { count: num(w.pierce.count, 0), damageFactor: num(w.pierce.damageFactor, 1),
    length: round2(num(w.pierce.length, 0) * C.rangeScale) } : null;
  const def = {
    type,
    playerUsable: false,          // not an arm weapon (arena weapon lists)
    damage: round2((w.physical + w.energy) * C.damageScale),
    damageKind: w.energy > w.physical ? 'energy' : 'physical',   // [C83] the larger damage part of the RTS weapon
    fireInterval: cooldown,
    projectileSpeed: speed,
    spreadDeg: round2((1 - clamp(w.accuracy, 0, 1)) * C.spreadPerMissDeg),
    heatPerShot: 0,
    range,
    optimalRange: range,
    magazine: 0,
    reloadTime: 0,
    aux: {
      slot: section,
      rtsId: w.id,
      behavior,
      burst: Math.max(1, Math.round(w.burst)),
      cooldown,
      minRange: round2(w.minRange * C.rangeScale),
      splash: round2(w.splash * C.splashScale),
      stopsToFire: w.stopsToFire,
      homing: w.homing,
      pierce,
      stun: stun ? num(stun.duration, 0) : 0,
    },
  };
  // [C180] a blow round the mech (RTS selfCentered) throws the bodies away; a salvo on several targets (older weapons: no such field)
  const knock = w.effects.find((e) => e?.type === 'knockback');
  if (w.selfCentered && knock) def.aux.knockback = round2(num(knock.force, 0) * num(C.knockbackScale, 0));
  if (w.multiTarget) def.aux.multiTarget = { leftoverFactor: num(w.multiTarget.leftoverFactor, 1) };
  const ammo = balance.auxWeapons?.weapons?.[w.id]?.ammo ?? balance.auxWeapons?.ammoDefault ?? 0;
  return { def, type, behavior, ammo };
}

/**
 * [C146] RTS damage per second of a weapon as the RTS counts it (Stats.weaponDps, tools/check-tiers.ps1): (physical + energy)
 * x burst x average accuracy ^ accuracyWeight / (attackTime + cooldown), + burn. Average accuracy = Stats.accuracyProfile avg:
 * melee accuracy x meleeAccuracyFactor, a cone 1, else accuracy x (o + (1 - o) x (1 + longFactor) / 2) with
 * o = accuracyOptimalRange | combat.optimalRangeFactor, longFactor = accuracyLongFactor | combat.longRangeFactor.
 * (Before C146 Crew used cooldown + 0.5 x attackTime and no accuracy - unified with the RTS, docs/notes/c146-rts-tier-bridge.md.)
 */
export function tierDps(w, combat, accuracyWeight = 1) {
  const A = combat?.accuracy ?? {};
  const cycle = Math.max(w.attackTime + w.cooldown, Number.EPSILON);
  let avg;
  if (w.class === 'melee') avg = w.accuracy * num(A.meleeAccuracyFactor, 1);
  else if (w.cone) avg = 1;
  else {
    const o = w.accuracyOptimalRange ?? num(A.optimalRangeFactor, 1);
    const lf = w.accuracyLongFactor ?? num(A.longRangeFactor, 1);
    avg = w.accuracy * (o + ((1 - o) * (1 + lf)) / 2);
  }
  const burst = w.burst > 0 ? w.burst : 1;   // [C146 round 2] as the RTS script: 0 / missing = the default 1, no other clamp
  let dps = ((w.physical + w.energy) * burst * Math.max(0, avg) ** accuracyWeight) / cycle;
  for (const e of w.effects) {
    if (e?.type !== 'burn') continue;
    dps += (num(e.damagePerSecond?.physical, 0) + num(e.damagePerSecond?.energy, 0)) * Math.min(1, num(e.duration, 0) / cycle);
  }
  return dps;
}

/**
 * [C146] RTS tier efficiency of a weapon (RTS data/stats.json rules.tiers, tools/check-tiers.ps1 Get-Efficiency): tierDps x
 * range term (range / rangeRef)^rangeWeight (not melee / area) x (1 + area terms: splash, sweep, pierce, cone) x (1 + effect
 * terms: stun, knockback, homing, anti-air). K = rules.tiers (or the Crew bridge's FPS weights over it), combat = rules.combat.
 * [C179] + the NM2 terms of the script: multiTarget (area), armorPierce, armorShred, ramp (effects).
 * Returns { dps, kr, ka, ke, eff }.
 */
export function tierEfficiency(w, K, combat, accuracyWeight = 1) {
  const k = (name) => num(K?.[name], 0);   // a missing coefficient = that term off
  const dps = tierDps(w, combat, accuracyWeight);
  const cycle = Math.max(w.attackTime + w.cooldown, Number.EPSILON);
  const kr = w.class !== 'melee' && w.class !== 'area' && k('rangeRef') > 0 ? (w.range / k('rangeRef')) ** k('rangeWeight') : 1;
  let ka = 1;
  if (w.splash > 0) ka += k('areaWeight') * num(combat?.splashDamageFactor, 0) * w.splash * k('splashTargetsPerUnit');
  if (w.hitType === 'sweep') ka += k('areaWeight') * num(combat?.sweep?.damageFactor, 0) * k('sweepExtra');
  if (w.pierce) ka += k('areaWeight') * num(w.pierce.damageFactor, 1) * k('pierceExtra');
  if (w.cone) ka += k('areaWeight') * k('coneTargetShare') * k('coneExtra');   // coneTargetShare: weaponScale.bridge.rtsFormula
  if (w.multiTarget) ka += k('areaWeight') * k('multiTargetExtra');   // [C179]
  let ke = 1;
  for (const e of w.effects) {
    if (e?.type === 'stun') ke += k('stunWeight') * Math.min(1, num(e.duration, 0) / cycle);
    if (e?.type === 'knockback') ke += k('knockbackPerForce') * num(e.force, 0);
    if (e?.type === 'armorShred') ke += k('armorShredPerPoint') * num(e.max, 0);   // [C179]
  }
  if (w.armorPierce > 0) ke += k('armorPierceWeight') * w.armorPierce;   // [C179]
  if (w.ramp) ke += k('rampWeight') * (num(w.ramp.max, 1) - 1);          // [C179]
  if (w.homing) ke += k('homingBonus');
  if (w.targets.includes('air')) ke += k('antiAirBonus');
  return { dps, kr, ka, ke, eff: dps * kr * ka * ke };
}

/**
 * [C146] Sustained DPS of a simulation weapon (balance.weapons format): dps, or damage / fireInterval over a magazine + reload;
 * [C180] x def.mechanicShare, the strength of its special mechanic (armMechanics; 1 / missing = none)
 */
export const sustainedDps = (def) => withMechanic(def, plainSustainedDps(def));
const withMechanic = (def, dps) => (def?.mechanicShare > 1 ? dps * def.mechanicShare : dps);

function plainSustainedDps(def) {
  if (!def) return 0;
  // [C149 round 2] dps > 0, not isFinite: a prepared simulation weapon (world.js) has dps 0 on every non-laser (the
  // Steelfront assembly shows this DPS on the match's prepared weapons); balance / derived weapons: the same result
  if (def.dps > 0) return def.dps;
  if (!(def.fireInterval > 0) || !Number.isFinite(def.damage)) return 0;
  if (!(def.magazine > 0) || !(def.reloadTime > 0)) return def.damage / def.fireInterval;
  return (def.magazine * def.damage) / (def.magazine * def.fireInterval + def.reloadTime);
}

/**
 * [C146] The RTS tier coefficients as the RTS script counts them: rules.tiers + the constants fixed in RTS
 * tools/check-tiers.ps1 (weaponScale.bridge.rtsFormula, e.g. coneTargetShare)
 */
export function rtsTiers(stats, bridge) {
  return { ...(stats?.rules?.tiers ?? {}), ...(bridge?.rtsFormula ?? {}) };
}

/** [C146] The bridge's tier coefficients: rtsTiers with the Crew FPS weights (weaponScale.bridge.tiers) over it */
export function bridgeTiers(stats, bridge) {
  return { ...rtsTiers(stats, bridge), ...(bridge?.tiers ?? {}) };
}

/** Crew weapon type of an RTS weapon: the first matching rule of loadout.weaponMapping, else its fallback */
export function mapWeaponType(w, mapping) {
  for (const r of mapping.rules) {
    if (r.class !== undefined && w.class !== r.class) continue;
    if (r.shapes !== undefined && !r.shapes.includes(w.shape)) continue;
    if (r.minBurst !== undefined && w.burst < r.minBurst) continue;
    if (r.maxBurst !== undefined && w.burst > r.maxBurst) continue;   // [C149] sniper: a single shot
    if (r.minRange !== undefined && !(w.range >= r.minRange)) continue;   // [C149] sniper: RTS range
    if (r.energyDominant === true && !(w.energy > w.physical)) continue;
    if (r.noShape === true && w.shape) continue;
    if (r.noSplash === true && w.splash > 0) continue;   // [C179] solid shots (rivets), not explosive shells
    if (WEAPON_TYPES.includes(r.type)) return r.type;
  }
  return mapping.fallback;
}

/** Sets / sections an RTS race owns exclusively: entries 'Set' (all sections) or 'Set:section' */
function exclusiveOwners(races) {
  const owners = new Map();    // 'Set' | 'Set:section' -> [race ids]
  for (const [id, race] of Object.entries(races ?? {})) {
    for (const entry of race.exclusive?.partSets ?? []) {
      if (!owners.has(entry)) owners.set(entry, []);
      owners.get(entry).push(id);
    }
  }
  return owners;
}

/**
 * Derived simulation weapon: the balance.json weapon of `type` with damage x ratio (the C146 bridge, see bridgeArms) and range
 * x the RTS range relative to the reference part of the type (see data/loadout.json weaponScale)
 */
function deriveWeapon(w, type, scale, base, reference, rawRatio) {
  const def = { ...base };
  const ratio = clamp(rawRatio, scale.damageRatioMin, scale.damageRatioMax);
  const rangeRatio = clamp(reference && reference.range > 0 ? (w.range / reference.range) ** scale.rangeExponent : 1,
    scale.rangeRatioMin, scale.rangeRatioMax);
  const dmgKey = scale.damageField[type];
  const heatKey = scale.heatField[type];
  if (dmgKey && Number.isFinite(def[dmgKey])) def[dmgKey] = round2(def[dmgKey] * ratio);
  if (heatKey && Number.isFinite(def[heatKey])) def[heatKey] = round2(def[heatKey] * ratio ** scale.heatExponent);
  for (const k of scale.rangeFields) if (Number.isFinite(def[k])) def[k] = round2(def[k] * rangeRatio);
  def.type = base.type;
  return { def, ratio, rangeRatio, clamped: ratio !== rawRatio };
}

/**
 * [C180] Special mechanics of an ADDED arm (part.added; older arms never get here) in Crew units, written into its derived
 * weapon `def` (balance.weapons format, read by src/sim/world.js prepareMechanics). S = weaponScale.mechanics. The bridge
 * counts these mechanics as plain strength; what the simulation now does by itself is taken out of the plain damage again:
 * def.mechanicShare = the RTS efficiency with / without them, damage / mechanicShare (sustainedDps, weaponDps show the product).
 */
function armMechanics(def, w, type, scale, S, L, reference, K, combat, accW) {
  if (!S) return;
  const plain = { ...w };
  const hits = w.burst / Math.max(w.attackTime + w.cooldown, Number.EPSILON);   // RTS hits per second
  if (type === 'cannon' && w.burst > 1 && w.burstInterval > 0) { def.burst = w.burst; def.burstInterval = w.burstInterval; }
  if (w.armorPierce > 0) { def.armorPierce = w.armorPierce; plain.armorPierce = 0; }
  const shred = w.effects.find((e) => e?.type === 'armorShred');
  if (shred && def.fireInterval > 0) {
    // armour points -> share of the armour term t (hp.armorWeight / RTS armorScale); the RTS debt per second whatever the Crew cadence
    const unit = L.hp.armorWeight / S.armorPoints;
    def.armorShred = { amount: num(shred.amount, 0) * hits * def.fireInterval * unit, max: num(shred.max, 0) * unit, duration: num(shred.duration, 0) };
    plain.effects = w.effects.filter((e) => e !== shred);
  }
  if (w.ramp && type === 'laser') {
    def.ramp = { perSecond: round2(num(w.ramp.perHit, 0) * hits), max: num(w.ramp.max, 1), resetAfter: num(w.ramp.resetAfter, 0) };
    plain.ramp = null;
  }
  if (w.class === 'melee') {
    // reach by the RTS range (deriveWeapon scales only range / optimalRange); shorter than the reference = as it is
    const k = clamp(reference?.range > 0 ? w.range / reference.range : 1, 1, S.reachRatioMax);
    const perUnit = reference?.range > 0 ? def.reach / reference.range : 1;   // m per RTS unit of a blow
    def.reach = round2(def.reach * k);
    if (w.hitType === 'sweep') def.sweepAll = true;
    if (w.pierce) {
      def.thrust = { count: num(w.pierce.count, 1), length: round2(num(w.pierce.length, 0) * perUnit), factor: num(w.pierce.damageFactor, 1),
        radius: S.thrustRadius };
      plain.pierce = null;
    }
  } else if (w.pierce && w.passThrough && w.speed > 0) {
    def.projectileSpeed = round2(w.speed * S.speedScale);
    def.range = round2(num(w.pierce.length, w.range) * S.rangeScale);
    def.optimalRange = round2(Math.min(def.optimalRange, def.range * S.passOptimalShare));
    def.pass = { factor: num(w.pierce.damageFactor, 1), radius: S.passRadius };
    def.projectileStyle = 'orb';
    plain.pierce = null;
  }
  const share = tierEfficiency(w, K, combat, accW).eff / tierEfficiency(plain, K, combat, accW).eff;
  if (!(share > 1 + SHARE_EPS)) return;
  def.mechanicShare = Math.round(share * RATIO_SCALE) / RATIO_SCALE;
  const key = scale.damageField[type];
  if (Number.isFinite(def[key])) def[key] = Math.round((def[key] / def.mechanicShare) * RATIO_SCALE) / RATIO_SCALE;
}
const SHARE_EPS = 1e-6;

/**
 * [C146] The RTS -> FPS bridge of the arm weapons (data/loadout.json weaponScale.bridge; docs/notes/c146-rts-tier-bridge.md).
 * arms = [{ part, w (rtsWeapon), type, base (balance weapon of the type) }] of every weapon arm. Steps:
 *  1. fpsEff = tierEfficiency with the RTS rules.tiers and the Crew FPS weights over it (bridge.tiers): what the FPS lacks
 *     (splash into crowds, artillery range) counts less, what the Crew arm does not model (stun, knockback, burn) stays as
 *     raw strength; a melee arm x meleeWeight (user 2026-12-17 'melee posílit');
 *  2. guard (every faction, tier ascending, ranged before melee; parts of bridge.excludedSets | rules.tiers.excludedSets out):
 *     value >= minStep x the best lower tier of its class, >= tierFloor[tier] x the best T1 of its class, melee >= meleeStep x
 *     the best ranged arm of its tier (the user's tier rules, also when the FPS weights break the RTS order);
 *  3. calibration: dpsPerEff = meanDps / mean(value x typeWeight) of the guarded arms (a global RTS change of every weapon
 *     does not change the Crew level, only the order and the steps);
 *  4. Crew sustained DPS target = value x typeWeight[type] x dpsPerEff; ratio = target / sustainedDps(base).
 * [C179] Arms of parts added later (part.added: data/loadout.json rtsParts.enable) never change the others: steps 2 and 3 run on
 * the other arms alone, then the added arms are fitted between them (fitAddedArms) and take the same dpsPerEff.
 * Returns { ratios: Map(part id -> { ratio, fpsEff, rtsEff, value, target, lifted }), dpsPerEff }.
 */
function bridgeArms(arms, stats, B, factionIds, warnings) {
  const K = bridgeTiers(stats, B);
  const rtsK = rtsTiers(stats, B);
  const combat = stats?.rules?.combat ?? {};
  const accW = num(B.accuracyWeight, 1);
  const meleeW = num(B.meleeWeight, 1);
  const excluded = new Set(B.excludedSets ?? rtsK.excludedSets ?? []);
  const minStep = num(B.guard?.minStep, num(rtsK.minStep, 1));
  const meleeStep = num(B.guard?.meleeStep, 1);
  const floors = B.guard?.tierFloor ?? {};
  const margin = 1 + num(B.guard?.margin, 0);
  const info = new Map();
  for (const a of arms) {
    const melee = a.w.class === 'melee';
    const fpsEff = tierEfficiency(a.w, K, combat, accW).eff * (melee ? meleeW : 1);   // [C146 round 2] melee boost (user)
    const rtsEff = tierEfficiency(a.w, rtsK, combat, 1).eff;
    // [C146 round 2] the RTS rules leave out area weapons and those that cannot hit the ground (class 'air'), as the script
    const ruled = !excluded.has(a.part.set) && a.w.class !== 'area' && a.w.targets.includes('ground');
    info.set(a.part.id, { a, fpsEff, rtsEff, value: fpsEff, cls: melee ? 'melee' : 'ranged', guarded: ruled });
  }
  const guarded = [...info.values()].filter((x) => x.guarded && !x.a.part.added);   // [C179] the arms that set the level
  const added = [...info.values()].filter((x) => x.guarded && x.a.part.added);
  const ranks = new Set(guarded.flatMap((x) => factionIds.map((f) => tierFor(x.a.part, f))));
  const tiers = [...ranks].sort((p, q) => p - q);
  const lowest = tiers[0];
  // [C146 round 2] repeated until nothing rises (a shared part with a tier map is a lower tier of one faction and a higher
  // one of another: one pass could lift it after another part used it). The guard only raises, so it settles; at most
  // guarded.length passes. A lifted value gets `margin` over its floor (the derived damage is rounded, round2).
  for (let pass = 0, changed = true; changed && pass <= guarded.length; pass++) {
    changed = false;
    for (const t of tiers) {
      for (const cls of ['ranged', 'melee']) {
        for (const x of guarded) {
          if (x.cls !== cls) continue;
          let floor = 0;
          for (const f of factionIds) {
            if (!availableTo(x.a.part, f) || tierFor(x.a.part, f) !== t) continue;
            for (const y of guarded) {
              if (y === x || !availableTo(y.a.part, f)) continue;
              const ty = tierFor(y.a.part, f);
              if (y.cls === cls && ty < t) floor = Math.max(floor, minStep * y.value);
              if (y.cls === cls && ty === lowest && t > lowest) floor = Math.max(floor, num(floors[t], 0) * y.value);
              if (cls === 'melee' && y.cls === 'ranged' && ty === t) floor = Math.max(floor, meleeStep * y.value);
            }
          }
          if (x.value < floor) { x.value = floor * margin; changed = true; }
        }
      }
    }
  }
  fitAddedArms(added, guarded, factionIds, { minStep, meleeStep, floors, margin, lowest }, warnings);   // [C179]
  const tw = (type) => num(B.typeWeight?.[type], 1);
  let sum = 0;
  for (const x of guarded) sum += x.value * tw(x.a.type);
  const dpsPerEff = guarded.length > 0 && sum > 0 ? num(B.meanDps, 0) / (sum / guarded.length) : 0;
  const ratios = new Map();
  for (const [id, x] of info) {
    const baseDps = sustainedDps(x.a.base);
    const target = x.value * tw(x.a.type) * dpsPerEff;
    // ratio rounded (RATIO_SCALE, 4 decimals): a last-bit difference of `**` between JS engines must not reach the derived damage
    const ratio = baseDps > 0 ? Math.round((target / baseDps) * RATIO_SCALE) / RATIO_SCALE : 1;
    ratios.set(id, { ratio, fpsEff: x.fpsEff, rtsEff: x.rtsEff, value: x.value, target, lifted: x.value > x.fpsEff });
  }
  return { ratios, dpsPerEff };
}

/**
 * [C179] Guard of the arms added later (bridgeArms): the same tier rules, but only the added arm moves. Per faction it gets
 *  - a floor from every arm below it (old or added): minStep x the best lower tier of its class, tierFloor[t] x the best T1,
 *    a melee arm meleeStep x the best ranged arm of its tier;
 *  - a ceiling from the OLD arms above it, which must not be lifted: a higher tier of its class / minStep (/ tierFloor over a
 *    T1), a ranged arm the melee arms of its tier / meleeStep.
 * The ceiling wins (reported when it lies under the floor). Values only rise towards the floors, so the passes settle.
 */
function fitAddedArms(added, old, factionIds, G, warnings) {
  if (added.length === 0) return;
  const all = [...old, ...added];
  for (const x of added) {
    let ceil = Infinity;
    for (const f of factionIds) {
      if (!availableTo(x.a.part, f)) continue;
      const t = tierFor(x.a.part, f);
      for (const y of old) {
        if (!availableTo(y.a.part, f)) continue;
        const ty = tierFor(y.a.part, f);
        if (y.cls === x.cls && ty > t) ceil = Math.min(ceil, y.value / Math.max(G.minStep, t === G.lowest ? num(G.floors[ty], 0) : 0));
        if (x.cls === 'ranged' && y.cls === 'melee' && ty === t) ceil = Math.min(ceil, y.value / G.meleeStep);
      }
    }
    x.ceil = ceil / G.margin;
    x.value = Math.min(x.value, x.ceil);
  }
  for (let pass = 0, changed = true; changed && pass <= added.length; pass++) {
    changed = false;
    for (const x of added) {
      let floor = 0;
      for (const f of factionIds) {
        if (!availableTo(x.a.part, f)) continue;
        const t = tierFor(x.a.part, f);
        for (const y of all) {
          if (y === x || !availableTo(y.a.part, f)) continue;
          const ty = tierFor(y.a.part, f);
          if (y.cls === x.cls && ty < t) floor = Math.max(floor, (ty === G.lowest ? Math.max(G.minStep, num(G.floors[t], 0)) : G.minStep) * y.value);
          if (x.cls === 'melee' && y.cls === 'ranged' && ty === t) floor = Math.max(floor, G.meleeStep * y.value);
        }
      }
      if (x.value >= floor) continue;
      const v = Math.min(floor * G.margin, x.ceil);
      if (v > x.value) { x.value = v; changed = true; }
      x.squeezed = v < floor;
    }
  }
  for (const x of added) {
    if (x.squeezed) warnings.push(`${x.a.part.id}: no room between the older arms for its tier (kept at ${round2(x.value)}, they stay)`);
  }
}

const round2 = (v) => Math.round(v * 100) / 100;

/**
 * [C121] Hit types of the melee variants of an arm set (RTS stats rules.anim: rig.<set>.arm.melee = family,
 * meleeHitTypes.<family> = ['single' | 'sweep' | ...]); a copy, or null (not melee / no family / no list)
 */
function meleeHitTypesOf(stats, set, type) {
  if (type !== 'melee') return null;   // TODO [C179] `type` is the Crew id 'fist', so no arm ever got its family (docs/notes/c179-new-parts.md)
  const A = stats?.rules?.anim;
  const fam = A?.rig?.[set]?.arm?.melee;   // as MechAnimatorV2 (no family: it plays fist = the balance list)
  const list = fam ? A?.meleeHitTypes?.[fam] : null;
  return Array.isArray(list) && list.length > 0 ? list.slice() : null;
}

// ---------------------------------------------------------------------------------------------------------------- [C83] abilities

/**
 * [C83] RTS abilities of a part (`abilities`: an object or a list) as a list of plain objects in Crew units
 * (data/loadout.json abilities): capacity / regenPerSecond / hpPerSecond x slotScale of the section x the scale, radius
 * x radiusScale, evasion value / deflect chance / damageBonus x their scales. Unknown types are kept as they are (block
 * C86 reads them), never a warning. Every entry is a copy (the RTS data stays untouched).
 */
export function normalizeAbilities(raw, section, L) {
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : []);
  const A = L.abilities ?? {};
  const slot = num(L.hp?.slotScale?.[section], 1);
  const hpScale = (k) => slot * num(A[k], 1);
  const out = [];
  for (const a of list) {
    if (!a || typeof a !== 'object' || typeof a.type !== 'string') continue;
    const c = JSON.parse(JSON.stringify(a));
    if (Number.isFinite(c.capacity) && (c.type === 'shield' || c.type === 'areaShield')) c.capacity = round2(c.capacity * hpScale('capacityScale'));
    if (Number.isFinite(c.regenPerSecond)) c.regenPerSecond = round2(c.regenPerSecond * hpScale('regenScale'));
    if (Number.isFinite(c.hpPerSecond)) c.hpPerSecond = round2(c.hpPerSecond * hpScale('repairScale'));
    if (Number.isFinite(c.radius) && c.type === 'areaShield') c.radius = round2(c.radius * num(A.radiusScale, 1));
    if (c.type === 'evasion' && Number.isFinite(c.value)) c.value = round2(c.value * num(A.evasionScale, 1));
    if (c.type === 'deflect' && Number.isFinite(c.chance)) c.chance = round2(c.chance * num(A.deflectScale, 1));
    if (c.type === 'damageBonus' && Number.isFinite(c.multiplier)) c.multiplier = round2(1 + (c.multiplier - 1) * num(A.bonusScale, 1));
    activeUnits(c, A.active);   // [C86] flight / hopRun / charge / detection: RTS units -> m, m/s, Crew damage
    out.push(c);
  }
  return out;
}

/**
 * [C86] An active ability record (a copy) in Crew units by data/loadout.json abilities.active: flight range x rangeScale,
 * speed x speedScale, height x heightScale; hopRun range x hopRangeScale, height x heightScale; charge range x rangeScale,
 * hitDamage x damageScale; detection radius x rangeScale. [C179] harpoon range, breakRange x rangeScale, pullSpeed x
 * speedScale, damagePerSecond x damageScale; blink range x rangeScale; commandAura radius x rangeScale. Other types (cloak,
 * stability, reactor, cooling: seconds and shares only) stay as they are. No section = RTS numbers unchanged.
 */
function activeUnits(c, S) {
  if (!S || typeof S !== 'object') return;
  const sc = (k, f) => { if (Number.isFinite(c[k])) c[k] = round2(c[k] * num(S[f], 1)); };
  const damage = (h) => {   // { physical, energy }
    if (h && typeof h === 'object') for (const k of Object.keys(h)) if (Number.isFinite(h[k])) h[k] = round2(h[k] * num(S.damageScale, 1));
  };
  if (c.type === 'flight') { sc('range', 'rangeScale'); sc('speed', 'speedScale'); sc('height', 'heightScale'); }
  else if (c.type === 'hopRun') { sc('range', 'hopRangeScale'); sc('height', 'heightScale'); }
  else if (c.type === 'charge') { sc('range', 'rangeScale'); damage(c.hitDamage); }
  else if (c.type === 'detection' || c.type === 'commandAura') sc('radius', 'rangeScale');
  else if (c.type === 'harpoon') { sc('range', 'rangeScale'); sc('breakRange', 'rangeScale'); sc('pullSpeed', 'speedScale'); damage(c.damagePerSecond); }
  else if (c.type === 'blink') sc('range', 'rangeScale');
}

/**
 * [C83] Hover legs of the RTS (legs mobility.strafe: true): the factors Crew uses, else null. A missing
 * strafeSpeedFactor = null (convert.js keeps the base strafeSpeedShare; 1 would mean a side step at full walk speed);
 * the reverse / pivot factors default to the neutral 1.
 */
function hoverOf(mobility) {
  if (mobility?.strafe !== true) return null;
  return {
    strafeSpeedFactor: Number.isFinite(mobility.strafeSpeedFactor) ? mobility.strafeSpeedFactor : null,
    reverseSpeedFactor: num(mobility.reverseSpeedFactor, 1),
    pivotTurnFactor: num(mobility.pivotTurnFactor, 1),
  };
}

/**
 * [C83] Is this arm an RTS shield-bash arm (data/loadout.json bash.shieldArm)? Its only weapon has the rule's class and
 * the part carries an ability of the rule's types. Crew drops that weapon: the arm bashes and keeps its C8 arm shield.
 */
function isShieldArm(list, abilities, rule) {
  if (!rule || list.length !== 1 || list[0].class !== rule.weaponClass) return false;
  const types = Array.isArray(rule.abilityTypes) ? rule.abilityTypes : [];
  return abilities.some((a) => types.includes(a.type));
}

// ---------------------------------------------------------------------------------------------------------------- catalog

/**
 * @param {object} input
 * @param {object} input.stats    data/rts/stats.json (parts, races, rules, defaults)
 * @param {object} input.loadout  data/loadout.json
 * @param {object} input.balance  data/balance.json (template weapons: balance.weapons)
 * @param {object} [input.models] data/models.json (mechTypes: which model types exist; without it every faction model is trusted)
 * @returns the catalog (see the header)
 */
export function buildCatalog({ stats, loadout, balance, models = null }) {
  if (!stats?.parts || !loadout || !balance?.weapons) throw new Error('catalog: stats.parts, loadout and balance.weapons are required');
  const L = loadout;
  const rules = stats.rules ?? {};
  const armorScale = num(rules.armorScale, 100);
  const costMod = num(rules.mechModifiers?.cost, 1);
  const defPart = stats.defaults?.part ?? {};
  const defWeapon = stats.defaults?.weapon ?? {};
  const owners = exclusiveOwners(stats.races);
  const modelTypes = models?.mechTypes ? new Set(Object.keys(models.mechTypes)) : null;
  const warnings = [];

  // factions
  const factions = {};
  for (const [id, race] of Object.entries(stats.races ?? {})) {   // [FN1] id = planet id (earth, mars ...)
    const mapped = L.factions?.[id]?.model;
    const model = mapped && (!modelTypes || modelTypes.has(mapped)) ? mapped : L.fallbackModel;
    // faction multipliers come from loadout.json only (Crew keeps its own copy, never race.modifiers of the RTS data)
    const own = L.factions?.[id]?.modifiers;
    if (!own) warnings.push(`faction ${id}: no modifiers in loadout.json (neutral 1 used)`);
    factions[id] = {
      id,
      name: race.name ?? id,
      model,
      modelIsFallback: L.factions?.[id]?.fallback === true || model !== mapped,   // drawn with another race's model
      modifiers: { hp: 1, armor: 1, moveSpeed: 1, acceleration: 1, ...(own ?? {}) },
      neon: race.uiColor?.neon ?? '#ffffff',
      startArm: race.startArm ?? null,
    };
  }

  // reference weapons of the types (RTS strength 1.0 of a type)
  const refs = {};
  for (const [type, refId] of Object.entries(L.weaponScale.references)) {
    const [set, section] = refId.split(PART_ID_SEPARATOR);
    const raw = stats.parts[set]?.[section]?.weapons?.[0];
    refs[type] = raw ? rtsWeapon(raw, defWeapon) : null;
    if (!raw) warnings.push(`reference weapon ${refId} of "${type}" not found`);
  }

  // [C179] parts the Crew offers although the RTS keeps them off (buildable false until their models are in the RTS)
  const enabled = new Set(L.rtsParts?.enable ?? []);
  for (const id of enabled) {
    const [set, section] = String(id).split(PART_ID_SEPARATOR);
    if (!PART_SECTIONS.includes(section) || !stats.parts[set]?.[section]) warnings.push(`rtsParts.enable: unknown part "${id}"`);
  }

  const parts = {};
  const weapons = {};
  const arms = [];   // [C146] weapon arms waiting for the bridge
  for (const [set, sections] of Object.entries(stats.parts)) {
    for (const section of PART_SECTIONS) {
      const raw = sections?.[section];
      const id = partId(set, section);
      if (!raw || (raw.buildable === false && !enabled.has(id))) continue;
      const cost = { ore: num(raw.cost?.ore, num(defPart.cost?.ore, 0)), energy: num(raw.cost?.energy, num(defPart.cost?.energy, 0)) };
      const armor = {
        physical: num(raw.armor?.physical, num(defPart.armor?.physical, 0)),
        energy: num(raw.armor?.energy, num(defPart.armor?.energy, 0)),
      };
      const rtsHp = num(raw.hp, num(defPart.hp, 100));
      const slotScale = num(L.hp.slotScale[section], 1);
      const armorTerm = ((armor.physical + armor.energy) / 2 / armorScale) * L.hp.armorWeight;
      const price = Math.max(L.economy.minPrice, roundTo(
        (cost.ore * L.economy.creditsPerOre + cost.energy * L.economy.creditsPerEnergy) * costMod, L.economy.priceRound));
      const entryAll = owners.get(set);
      const entrySection = owners.get(`${set}:${section}`);
      const exclusive = [...(entryAll ?? []), ...(entrySection ?? [])];
      const part = {
        id, set, section, cost, price,
        tier: raw.requiresTier ?? 1,
        factions: exclusive.length > 0 ? exclusive.slice().sort() : null,
        rtsHp, armor,
        mass: num(raw.mass, num(defPart.mass, 20)),
        hp: rtsHp * (1 + armorTerm) * slotScale,        // before race modifiers
        baseHp: rtsHp * slotScale,                       // without the armour term (the race armour modifier scales that term)
        armorTerm,
        capacity: section === 'legs' ? num(raw.loadCapacity, 0) : 0,
        speedModifier: num(raw.mobility?.speedModifier, 1),
        turnSpeed: num(raw.mobility?.turnSpeed, L.mobility.baselineTurn),
        cooling: section === 'torso'
          ? clamp(1 + (armor.energy - L.cooling.baselineEnergyArmor) * L.cooling.perEnergyArmor, L.cooling.min, L.cooling.max)
          : 1,
        weapon: null,
        auxWeapon: null,   // [C85] torso / legs slot weapon (deriveAuxWeapon summary; the def is catalog.weapons[id])
        unusedWeapons: [],
        ownModel: typeof raw.model === 'string' && raw.model !== '',
        modelFallback: !(typeof raw.model === 'string' && raw.model !== ''),
        abilities: normalizeAbilities(raw.abilities, section, L),   // [C83]
        shieldArm: null,                                             // [C83]
        hover: section === 'legs' ? hoverOf(raw.mobility) : null,    // [C83]
      };
      if (enabled.has(id)) part.added = true;   // [C179] by the list, also after the RTS switches the part on (bridgeArms)
      const list = (raw.weapons ?? []).map((w) => rtsWeapon(w, defWeapon));
      if (section === 'arm' && isShieldArm(list, part.abilities, L.bash?.shieldArm)) {
        part.shieldArm = { rtsId: list[0].id };   // [C83] shield bash -> the Crew bash, the arm shield stays
      } else if (section === 'arm' && list.length > 0) {
        const w = list[0];
        const type = mapWeaponType(w, L.weaponMapping);
        const base = balance.weapons[type];
        if (base) {
          arms.push({ part, w, type, base });   // [C146] derived after the loop: the bridge needs every arm (bridgeArms)
        } else {
          warnings.push(`${id}: no balance weapon "${type}"`);
        }
      } else if (list.length > 0 && section !== 'arm' && L.auxWeapons) {
        // [C85] the torso / legs weapon (the first one) becomes the part's slot weapon; further ones stay unused
        const a = deriveAuxWeapon(list[0], section, L, balance);
        const wid = `${L.auxWeapons.idPrefix}${set}_${section}`;
        weapons[wid] = a.def;
        part.auxWeapon = { id: wid, rtsId: list[0].id, type: a.type, behavior: a.behavior, damage: a.def.damage,
          burst: a.def.aux.burst, range: a.def.range, minRange: a.def.aux.minRange, splash: a.def.aux.splash,
          cooldown: a.def.aux.cooldown, stopsToFire: a.def.aux.stopsToFire, homing: a.def.aux.homing,
          stun: a.def.aux.stun, ammo: a.ammo };
        part.unusedWeapons = list.slice(1).map((w) => ({ rtsId: w.id, type: mapWeaponType(w, L.weaponMapping) }));
      } else if (list.length > 0) {
        part.unusedWeapons = list.map((w) => ({ rtsId: w.id, type: mapWeaponType(w, L.weaponMapping) }));
      }
      parts[id] = part;
    }
  }

  // [C146] arm weapons through the RTS -> FPS bridge (one ratio per part from the whole list: guard and calibration)
  const bridge = bridgeArms(arms, stats, L.weaponScale.bridge ?? {}, Object.keys(factions), warnings);
  // [C146 round 3, review] a missing coefficient = that term off (tierEfficiency); the cone share has no RTS value to fall
  // back on (check-tiers.ps1 has 0.5 in the script), so a cone weapon without it is reported
  if (!Number.isFinite(L.weaponScale.bridge?.rtsFormula?.coneTargetShare) && arms.some((a) => a.w.cone)) {
    warnings.push('weaponScale.bridge.rtsFormula.coneTargetShare missing: the cone bonus of the tier efficiency is off');
  }
  for (const { part, w, type, base } of arms) {
    const set = part.set;
    const b = bridge.ratios.get(part.id);
    const d = deriveWeapon(w, type, L.weaponScale, base, refs[type], b.ratio);
    if (d.clamped) warnings.push(`${part.id}: bridge ratio ${round2(b.ratio)} clamped to ${round2(d.ratio)} (weaponScale.damageRatioMin / Max)`);
    const wid = `${LOADOUT_IDS.weaponPrefix}${set}`;
    d.def.damageKind = w.energy > w.physical ? 'energy' : 'physical';   // [C83] the larger damage part of the RTS weapon
    // [C121] melee: hit type per attack variant of the arm's family (RTS rules.anim.rig.<set>.arm.melee ->
    // rules.anim.meleeHitTypes, same order as the animator's clips); no family = the balance weapon's list
    // [C179] an added melee arm: the RTS weapon's own hitType for every variant (the RTS rule for a set without a family)
    const hitTypes = part.added && w.class === 'melee' && w.hitType ? [w.hitType] : meleeHitTypesOf(stats, set, type);
    if (hitTypes) d.def.variantHitTypes = hitTypes;
    if (part.added) {   // [C180]
      const B = L.weaponScale.bridge ?? {};
      armMechanics(d.def, w, type, L.weaponScale, L.weaponScale.mechanics, L, refs[type], bridgeTiers(stats, B), rules.combat ?? {},
        num(B.accuracyWeight, 1));
    }
    weapons[wid] = d.def;
    part.weapon = { id: wid, type, rtsId: w.id, ratio: round2(d.ratio), rangeRatio: round2(d.rangeRatio), dps: round2(weaponDps(d.def)),
      // [C146] bridge values (tests, workshop info): RTS tier efficiency, FPS efficiency, guarded value, Crew sustained DPS
      rtsEff: round2(b.rtsEff), fpsEff: round2(b.fpsEff), value: round2(b.value), lifted: b.lifted,
      sustainedDps: round2(sustainedDps(d.def)) };
  }

  // bash weapon of arms without a weapon (shields)
  if (L.bash?.enabled && balance.weapons[L.bash.type]) {
    const b = { ...balance.weapons[L.bash.type] };
    const dmgKey = L.weaponScale.damageField[L.bash.type];
    if (dmgKey && Number.isFinite(b[dmgKey])) b[dmgKey] = round2(b[dmgKey] * L.bash.damageShare);
    weapons[LOADOUT_IDS.bashWeapon] = b;
  }

  const bySection = { legs: [], torso: [], arm: [] };
  for (const p of Object.values(parts)) bySection[p.section].push(p);
  const byTier = (p) => minTier(p, L.tiers.start);
  for (const list of Object.values(bySection)) {
    list.sort((a, b) => byTier(a) - byTier(b) || a.price - b.price || (a.id < b.id ? -1 : 1));
  }

  return {
    version: L.version,
    parts, bySection, factions,
    factionIds: Object.keys(factions),
    weapons,                                  // derived simulation weapons: id -> balance.weapons entry
    bridge: { dpsPerEff: bridge.dpsPerEff },  // [C146] Crew sustained DPS per guarded FPS efficiency unit (bridgeArms)
    rules: {
      armorScale,
      mechModifiers: rules.mechModifiers ?? {},
      overloadMinSpeedFactor: num(rules.overload?.minSpeedFactor, 0.4),
      // [C83] ability rules of the RTS (rules.combat), fallbacks in data/loadout.json abilities.rules
      guardMinFactor: num(rules.combat?.guardMinFactor, num(L.abilities?.rules?.guardMinFactor, 0)),
      deflectMaxChance: num(rules.combat?.deflect?.maxChance, num(L.abilities?.rules?.deflectMaxChance, 1)),
      reflectDamageFactor: num(rules.combat?.deflect?.reflectDamageFactor, num(L.abilities?.rules?.reflectDamageFactor, 1)),
    },
    config: L,
    baseMech: balance.mechs?.[L.baseMech] ?? null,
    baseMechId: L.baseMech,
    balanceWeapons: balance.weapons,
    modelTypes: modelTypes ? [...modelTypes] : null,
    warnings,
  };
}

// ---------------------------------------------------------------------------------------------------------------- queries

/** Damage per second of a simulation weapon definition (laser: dps; the others: damage per fire interval); [C180] x mechanicShare */
export const weaponDps = (def) => withMechanic(def, plainWeaponDps(def));

function plainWeaponDps(def) {
  if (!def) return 0;
  if (Number.isFinite(def.dps)) return def.dps;
  return Number.isFinite(def.damage) && def.fireInterval > 0 ? def.damage / def.fireInterval : 0;
}

/** Lowest tier at which any faction can buy the part (tier may be a number or a map per race id) */
export function minTier(part, fallback = 1) {
  const t = part.tier;
  if (typeof t === 'number') return t;
  const values = t && typeof t === 'object' ? Object.values(t).filter(Number.isFinite) : [];
  return values.length > 0 ? Math.min(...values) : fallback;
}

/** Tier the part needs for a faction (a map without that race: the highest of the map) */
export function tierFor(part, faction) {
  const t = part.tier;
  if (typeof t === 'number') return t;
  if (t && typeof t === 'object') {
    if (Number.isFinite(t[faction])) return t[faction];
    const values = Object.values(t).filter(Number.isFinite);
    if (values.length > 0) return Math.max(...values);
  }
  return 1;
}

/** Can the faction mount the part (shared parts: every faction; exclusive: the owners) */
export const availableTo = (part, faction) => part.factions === null || part.factions.includes(faction);

/** Parts of a section (legs | torso | arm) a faction can mount, sorted (tier, price, id) */
export const partsFor = (catalog, faction, section) => catalog.bySection[section].filter((p) => availableTo(p, faction));

/** Part by id or null */
export const getPart = (catalog, id) => (typeof id === 'string' ? (catalog.parts[id] ?? null) : null);

/**
 * [C14] Start kit of a new pilot of the faction (data/loadout.json `start`): { faction, owned: [part ids], loadout, arms: { melee,
 * ranged } }. owned = the parts of every faction + the two weapon arms of the faction; loadout = start legs / torso with the
 * faction's arms in start.armSlots. Unknown faction = the default faction; unknown part ids are left out of `owned`.
 */
export function startKit(catalog, faction) {
  const s = catalog.config.start;
  const f = catalog.factions[faction] ? faction : s.faction;
  const arms = s.byFaction?.[f] ?? {};
  const loadout = { faction: f, legs: s.loadout.legs, torso: s.loadout.torso, armL: s.loadout.armL, armR: s.loadout.armR };
  for (const [role, slot] of Object.entries(s.armSlots ?? {})) if (typeof arms[role] === 'string') loadout[slot] = arms[role];
  const owned = [...new Set([...s.owned, ...Object.values(arms)])].filter((id) => getPart(catalog, id));
  return { faction: f, owned, loadout, arms };
}

/** RTS model type drawn for a faction (data/models.json mechTypes id) */
export const modelTypeOf = (catalog, faction) => catalog.factions[faction]?.model ?? catalog.config.fallbackModel;
