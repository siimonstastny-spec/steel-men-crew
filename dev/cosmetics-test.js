// STEEL MEN: Crew - checks of block C18 (cosmetics): data/cosmetics.json and its cleaning, shape checks of stored / received data,
// repair of worn items (unknown, other slot, other faction, not owned), the shop rules (free = get, premium = soon), ownership
// shared by two pilots (a pilot reset keeps it), a loadout with cosmetics survives mount / save / load / reload, a workshop-built
// enemy ([C90] the campaign way, missions are gone) wears its cosmetics, the network start payload carries them both ways (host <-> client) without changing the data
// fingerprint, a match with cosmetics has the same stateHash as without, and the arena view (MechsView) draws them on an enemy.
// Open dev/cosmetics-test.html through the local server (port 8090). The page saves the real profile and restores it at the end.
import * as THREE from 'three';
import { ArenaSim } from '../src/sim/ArenaSim.js';
import { resolveMatch } from '../src/sim/match.js';
import { Rng } from '../src/sim/Rng.js';
import { createBrain } from '../src/ai/MechBrain.js';
import { ARENA_SIM, ARENA_AI, MECH_SHAPE, MECH_VIEW, TARGET_SHAPES, PROFILE, NET_LOBBY } from '../src/config.js';
import { LOADOUT_IDS, LOADOUT_ROOT_URL } from '../src/config/loadout.js';
import { COSMETIC_FIRE_MAX_POINTS, COSMETIC_FLAME_MAX_MECHS, COSMETIC_LIMITS, COSMETICS_DATA, COSMETICS_VIEW } from '../src/config/cosmetics.js';
import { COSMETIC_SLOT_ANCHOR, COSMETIC_SLOT_RENAMES } from '../src/config/cosmetics.js';   // [C177]
import { PROFILE_TRANSFER } from '../src/config/profile.js';                               // [C177] transfer backup key
import { decodeTransfer, encodeTransfer } from '../src/core/ProfileTransfer.js';            // [C177]
import { CosmeticFlames } from '../src/view/fx/CosmeticFlames.js';   // [C175]
import { effectDensity } from '../src/core/Graphics.js';               // [C175]
import { buildCosmeticCatalog, cosmeticFit, cosmeticFitsFaction, cosmeticVariant, getCosmetic, usedCosmeticSlots } from '../src/cosmetics/catalog.js';
import { cleanCosmeticsShape, cleanCosmeticsState, sameCosmetics } from '../src/cosmetics/shape.js';
import { COSMETIC_ERROR, canWearCosmetic, mountCosmetic, repairCosmetics, repairLoadoutCosmetics, repairProgressCosmetics } from '../src/cosmetics/loadout.js';
import { SHOP_STATE, acquireCosmetic, canAcquire, shopEntries } from '../src/cosmetics/shop.js';
import { matchCosmeticsFor, mechCosmeticsList, setMatchCosmetics } from '../src/cosmetics/matchCosmetics.js';
import { CosmeticLibrary } from '../src/cosmetics/CosmeticLibrary.js';
import { loadLoadoutData } from '../src/loadout/data.js';
import { startKit } from '../src/loadout/catalog.js';
import { copyLoadout, repairLoadout } from '../src/loadout/loadout.js';
import { buildBalancePatch, enemyMechId, mergeBalancePatch } from '../src/loadout/convert.js';
import { buildSession } from '../src/loadout/session.js';   // [C90] free play only
import { ensureStarted, loadSlot, mountPart, saveSlot } from '../src/loadout/progress.js';
import {
  createPilot, getActivePilot, getCosmetics, getProgress, reloadProfile, resetPilot, setActivePilot, setPilotFactions, updateCosmetics,
  updateProgress, applyTransferData, getTransferData,
} from '../src/core/Profile.js';
import { cleanNetLoadout, dataFingerprint, matchFromStart, netCosmetics, netMechId, planMatch, readStartPayload, startBalance, startPayload } from '../src/net/matchSetup.js';
import { ModelLibrary } from '../src/view/assets/ModelLibrary.js';
import { MechsView } from '../src/view/MechsView.js';
import { mechModelKey, modelPartsOfEntry } from '../src/view/assets/mechModelKey.js';   // [C62], [C63] mechModelKey
import { modelTypeOf } from '../src/loadout/catalog.js';                                // [C63]

const out = document.getElementById('out');
const lines = [];
let failures = 0;
const log = (s) => { lines.push(s); out.innerHTML = lines.join('\n'); };
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  log(`<span class="${ok ? 'ok' : 'bad'}">${ok ? 'OK  ' : 'FAIL'}</span> ${label}${detail ? ` - ${detail}` : ''}`);
};
const section = (title) => log(`\n<b>${title}</b>`);
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const fetchJson = async (path) => (await fetch(new URL(path, LOADOUT_ROOT_URL))).json();
const rules = { sim: ARENA_SIM, mech: MECH_SHAPE, targets: TARGET_SHAPES, ai: ARENA_AI };
const EARS = 'bunny_ears';
const SIM_TICKS = 900;
const HASH_EVERY = 30;

const KEY = PROFILE.storageKey;
const stored = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
function loadRaw(data) {
  if (data === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, JSON.stringify(data));
  return reloadProfile();
}

/** A match of a session, run headless: state hashes every HASH_EVERY ticks */
function runHashes(balance, arena, session) {
  const b = mergeBalancePatch(balance, session.arenaOptions.balancePatch);
  const sim = new ArenaSim({ balance: b, arena, match: resolveMatch(b, session.arenaMode, session.arenaOptions), rules, seed: 11, createBrain, autoPlayer: true });
  const hashes = [];
  for (let i = 0; i < SIM_TICKS; i++) {
    sim.step(null);
    if (i % HASH_EVERY === 0) hashes.push(sim.stateHash());
  }
  hashes.push(sim.stateHash());
  return hashes;
}

const lobbyOf = (sizes, slotPeers) => {
  const slots = [];
  for (let i = 1; i <= NET_LOBBY.slots; i++) slots.push({ slot: i, peerId: slotPeers[i] ?? null, name: slotPeers[i] ? `P${i}` : '', ready: true });
  return { mode: 'duel', difficulty: 'medium', sizes, slots };
};

/** [C175] ?only=horns runs only the demon horns checks (CLAUDE.md: verify only what a change touches); [C177] ?only=slots the
 *  slot rename + migration checks */
const ONLY = new URLSearchParams(location.search).get('only');

function finish() {
  log(`\n<b class="${failures ? 'bad' : 'ok'}">${failures ? `${failures} FAILED` : 'ALL OK'}</b>`);
  window.steelMenCrewCosmeticsTest = { failures };
}

async function main() {
  if (ONLY === 'horns') {
    const { catalog } = await loadLoadoutData({ fresh: true });
    await hornChecks(catalog, await fetchJson(COSMETICS_DATA.file));
    finish();
    return;
  }
  if (ONLY === 'gentleman') {   // [C176]
    const { catalog } = await loadLoadoutData({ fresh: true });
    await gentlemanChecks(catalog, await fetchJson(COSMETICS_DATA.file));
    finish();
    return;
  }
  if (ONLY === 'bunny_makeup') {   // [C178]
    const { catalog } = await loadLoadoutData({ fresh: true });
    await bunnyMakeupChecks(catalog, await fetchJson(COSMETICS_DATA.file));
    finish();
    return;
  }
  if (ONLY === 'slots') {   // [C177]
    const { catalog } = await loadLoadoutData({ fresh: true });
    await slotMigrationChecks(catalog, await fetchJson(COSMETICS_DATA.file));
    finish();
    return;
  }
  const { catalog, balance } = await loadLoadoutData({ fresh: true });
  const duel = await fetchJson('data/arenas/duel.json');
  const raw = await fetchJson(COSMETICS_DATA.file);
  const ids = catalog.factionIds;

  // ---- data ----
  section('Data (data/cosmetics.json)');
  const cat = buildCosmeticCatalog(raw, { factionIds: ids });
  const ears = getCosmetic(cat, EARS);
  check(cat.problems.length === 0, 'the data has no problems', cat.problems.join('; '));
  check(['headSet', 'makeup', 'back', 'shoulderL', 'shoulderR'].every((s) => cat.slots.includes(s)) && usedCosmeticSlots(cat).join() === 'headSet,makeup'
    && !cat.slots.includes('head') && !cat.slots.includes('headSkin'),
    '[C177] slots headSet / makeup / back / shoulderL / shoulderR (no old head / headSkin); headSet and makeup have items now');
  check(!!ears && ears.slot === 'headSet' && ears.factions === null && ears.price.currency === 'free' && ears.price.amount === 0
    && ears.model === 'models/cosmetics/bunny_ears.glb' && ears.placeholder === 'bunnyEars', 'bunny ears: headSet, all factions, free, GLB + placeholder');
  check(['earth', 'venus', 'mars', 'mercury'].every((t) => !!raw.fit?.[t]?.headSet && cosmeticFit(cat, t, 'headSet').scale > 0) && cosmeticFit(cat, 'nope', 'headSet').offset.join() === '0,0,0',
    'fit per model type, [C63] all four V2 types incl. venus (defaults for an unknown type)');
  const synth = buildCosmeticCatalog({
    slots: ['headSet', 'back', 'bad slot!'],
    items: [
      { id: 'y_horns', slot: 'headSet', placeholder: 'bunnyEars', factions: ['mars'], price: { currency: 'free', amount: 0 } },
      { id: 'gold_crown', slot: 'headSet', placeholder: 'bunnyEars', factions: null, price: { currency: 'premium', amount: 199 } },
      { id: 'cape', slot: 'back', placeholder: 'bunnyEars', factions: null, price: { currency: 'free', amount: 0 } },
      { id: 'Bad Id', slot: 'headSet', placeholder: 'x', price: { currency: 'free' } },
      { id: 'nowhere', slot: 'feet', placeholder: 'x', price: { currency: 'free' } },
      { id: 'no_price', slot: 'headSet', placeholder: 'x' },
      { id: 'alien', slot: 'headSet', placeholder: 'x', factions: ['Q'], price: { currency: 'free' } },
      { id: 'no_look', slot: 'headSet', price: { currency: 'free' } },
      { id: 'y_horns', slot: 'headSet', placeholder: 'x', price: { currency: 'free' } },
    ],
    fit: { earth: { headSet: { offset: [0, 1, 'x'], scale: -2 } } },
  }, { factionIds: ids });
  check(synth.list.map((i) => i.id).join() === 'y_horns,gold_crown,cape' && synth.problems.length === 6 && !synth.slots.includes('bad slot!'),
    'broken items are dropped with a problem line (id, slot, price, faction, look, repeat)', synth.problems.join('; '));
  check(cosmeticFit(synth, 'earth', 'headSet').offset.join() === '0,0,0' && cosmeticFit(synth, 'earth', 'headSet').scale === 1, 'a broken fit falls back to the defaults');
  check(buildCosmeticCatalog(null).list.length === 0 && buildCosmeticCatalog('x').problems.length === 1, 'no data = an empty catalog');

  // ---- shape ----
  section('Shape of stored / received cosmetics');
  check(cleanCosmeticsShape({ headSet: EARS, back: null }).headSet === EARS && Object.keys(cleanCosmeticsShape({ headSet: EARS, back: null })).length === 1,
    'empty slots are left out');
  check([null, 5, 'x', [EARS], {}, { headSet: 7 }, { 'bad slot': EARS }, { headSet: 'Bad Id' }, { headSet: 'x'.repeat(40) }].every((v) => cleanCosmeticsShape(v) === null),
    'garbage shapes give nothing');
  const many = Object.fromEntries(Array.from({ length: COSMETIC_LIMITS.maxSlots + 5 }, (_, i) => [`s${String.fromCharCode(97 + i)}`, EARS]));
  check(Object.keys(cleanCosmeticsShape(many)).length === COSMETIC_LIMITS.maxSlots, 'at most maxSlots slots');
  check(cleanCosmeticsState({ owned: [EARS, EARS, 'Bad', 7] }).owned.join() === EARS && cleanCosmeticsState(null).owned.length === 0, 'owned: unique valid ids');
  check(sameCosmetics({ headSet: EARS }, { headSet: EARS, back: null }) && !sameCosmetics({ headSet: EARS }, null) && sameCosmetics(null, {}), 'sameCosmetics');

  // ---- repair / wear ----
  section('Wearing and repair');
  const rep = repairCosmetics(synth, { headSet: 'nope', back: 'y_horns' }, { faction: 'mars' });
  check(rep.cosmetics === null && rep.dropped.length === 2, 'unknown id and an item in the wrong slot are dropped');
  check(repairCosmetics(synth, { headSet: 'y_horns' }, { faction: 'earth' }).cosmetics === null && repairCosmetics(synth, { headSet: 'y_horns' }, { faction: 'mars' }).cosmetics?.headSet === 'y_horns',
    'an item of another faction is dropped');
  check(repairCosmetics(synth, { back: 'cape' }, { owned: [] }).cosmetics === null && repairCosmetics(synth, { back: 'cape' }, { owned: ['cape'] }).cosmetics?.back === 'cape',
    'an item that is not owned is dropped (when ownership is checked)');
  const loX = { ...startKit(catalog, 'earth').loadout, faction: 'earth' };
  check(canWearCosmetic(synth, loX, 'headSet', 'y_horns', ['y_horns']).code === COSMETIC_ERROR.FACTION
    && canWearCosmetic(synth, loX, 'headSet', 'cape', ['cape']).code === COSMETIC_ERROR.SLOT
    && canWearCosmetic(synth, loX, 'back', 'cape', []).code === COSMETIC_ERROR.NOT_OWNED
    && canWearCosmetic(synth, loX, 'feet', null, []).code === COSMETIC_ERROR.SLOT
    && canWearCosmetic(synth, loX, 'back', null, []).ok, 'canWearCosmetic: faction / slot / ownership; "None" is always fine');

  // ---- shop ----
  section('Shop');
  const st = { owned: [] };
  check(canAcquire(st, synth, 'gold_crown').code === COSMETIC_ERROR.SOON && canAcquire(st, synth, 'nope').code === COSMETIC_ERROR.UNKNOWN, 'premium = soon, unknown = refused');
  check(acquireCosmetic(st, synth, 'cape').ok && st.owned.join() === 'cape' && acquireCosmetic(st, synth, 'cape').code === COSMETIC_ERROR.OWNED, 'a free item is acquired once');
  const cards = shopEntries(synth, st, { faction: 'earth' });
  check(cards.length === 3 && cards.find((c) => c.item.id === 'cape').state === SHOP_STATE.OWNED && cards.find((c) => c.item.id === 'gold_crown').state === SHOP_STATE.SOON
    && cards.find((c) => c.item.id === 'y_horns').fits === false && shopEntries(synth, st, { faction: 'earth', onlyFaction: true }).length === 2
    && shopEntries(synth, st, { slot: 'back' }).length === 1, 'cards: states, faction filter, slot filter');

  // ---- profile: shared ownership, loadouts ----
  const backup = localStorage.getItem(KEY);
  try {
    section('Profile: ownership shared by the pilots, loadouts');
    loadRaw(null);
    setPilotFactions(ids, catalog.config.start.faction);
    createPilot(0, { name: 'Ears Earth', faction: 'earth' });
    updateProgress((p) => { ensureStarted(p, catalog); });
    const got = updateCosmetics((d) => acquireCosmetic(d, cat, EARS));
    check(got.ok && getCosmetics().owned.includes(EARS) && stored()?.cosmetics?.owned?.includes(EARS), 'acquired bunny ears are saved in profile.cosmetics');
    createPilot(1, { name: 'Ears Mars', faction: 'mars' });
    updateProgress((p) => { ensureStarted(p, catalog); });
    check(getActivePilot().faction === 'mars' && getCosmetics().owned.includes(EARS), 'the second pilot owns them too (shared by the device)');
    const wearY = updateProgress((p) => mountCosmetic(p, cat, 'headSet', EARS, getCosmetics().owned));
    check(wearY.ok && getProgress().active.cosmetics?.headSet === EARS, 'pilot 2 wears the ears');
    setActivePilot(0);
    check(!getProgress().active.cosmetics, 'pilot 1 has its own loadout (wears nothing yet)');
    updateProgress((p) => mountCosmetic(p, cat, 'headSet', EARS, getCosmetics().owned));
    updateProgress((p) => saveSlot(p, 0, 'Bunny'));
    const s = stored();
    const p0 = s?.pilots?.slots?.[0]?.progress;
    check(p0?.active?.cosmetics?.headSet === EARS && p0?.slots?.[0]?.cosmetics?.headSet === EARS, 'active and saved loadout carry the cosmetics in the storage');
    // mounting a part keeps the cosmetics
    const armR = getProgress().active.armR;
    const basic = catalog.config.start.owned.find((id) => catalog.parts[id]?.section === 'arm');   // the basic arm fits every torso
    const other = basic && basic !== armR ? basic : getProgress().owned.find((id) => id !== armR && catalog.parts[id]?.section === 'arm');
    if (other) {
      const m = updateProgress((p) => mountPart(p, catalog, 'armR', other));
      check(m.ok && getProgress().active.cosmetics?.headSet === EARS, 'mounting a part keeps the worn cosmetics', other);
    }
    updateProgress((p) => mountCosmetic(p, cat, 'headSet', null, getCosmetics().owned));
    check(!getProgress().active.cosmetics, '"None" takes the ears off');
    reloadProfile();
    const loaded = updateProgress((p) => loadSlot(p, catalog, 0, { catalog: cat, owned: getCosmetics().owned }));
    check(loaded.ok && getProgress().active.cosmetics?.headSet === EARS && getActivePilot().name === 'Ears Earth', 'after a reload the saved loadout loads with its cosmetics');
    resetPilot(1);
    check(getCosmetics().owned.includes(EARS) && reloadProfile().cosmetics.owned.includes(EARS), 'resetting a pilot keeps the cosmetics of the device');
    // garbage in the storage
    const g = stored();
    g.cosmetics = { owned: [EARS, 'Bad Id', 9] };
    g.pilots.slots[0].progress.active.cosmetics = { headSet: 'Bad Id', back: EARS, 'x y': EARS };
    loadRaw(g);
    check(getCosmetics().owned.join() === EARS && JSON.stringify(getProgress().active.cosmetics) === JSON.stringify({ back: EARS }),
      'garbage in the storage is cleaned (shape)');
    updateProgress((p) => repairProgressCosmetics(p, cat, getCosmetics().owned));
    check(!getProgress().active.cosmetics, 'the repair against the catalog drops an item worn in the wrong slot');
  } finally {
    if (backup === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, backup);
    reloadProfile();
  }

  // ---- loadout helpers (pure) ----
  section('Loadout helpers');
  const withEars = { ...loX, cosmetics: { headSet: EARS } };
  check(copyLoadout(withEars).cosmetics?.headSet === EARS && !('cosmetics' in copyLoadout(loX)), 'copyLoadout keeps the cosmetics (no key when none)');
  check(repairLoadout(catalog, withEars, null)?.cosmetics?.headSet === EARS, 'repairLoadout keeps the cosmetics');
  const pY = { initialized: false, credits: 0, owned: [], slots: [null, null, null], active: null };
  ensureStarted(pY, catalog, 'earth');
  pY.slots[1] = { ...copyLoadout(pY.active), cosmetics: { headSet: 'y_horns' } };
  const ly = loadSlot(pY, catalog, 1, { catalog: synth, owned: ['y_horns'] });
  check(ly.ok && ly.repaired && !pY.active.cosmetics, 'loading a slot drops an item of another faction (repaired)');

  // ---- a workshop-built enemy wears cosmetics ([C90] the missions are gone: the session is built by hand the way a
  // campaign will build it - free play session of the player + an enemy mech from a loadout under enemyMechId) ----
  section('Workshop-built enemy wears cosmetics');
  const freeSession = buildSession(catalog, { loadout: withEars, setup: { mode: 'duel', enemies: 1, difficulty: 'easy' }, cosmetics: cat });
  check(freeSession.arenaOptions.cosmetics?.[LOADOUT_IDS.playerMech]?.headSet === EARS, 'free play session: arenaOptions.cosmetics of the player by balance mech id',
    JSON.stringify(freeSession.arenaOptions.cosmetics));
  {
    const enemyId = enemyMechId('campaign', 0);
    const enemyLoadout = { faction: 'mars', legs: 'Basic.legs', torso: 'Basic.torso', armL: 'Basic.arm', armR: 'GunMini.arm' };
    const sessionWith = (wear) => {
      const { patch } = buildBalancePatch(catalog, [{ id: LOADOUT_IDS.playerMech, loadout: wear ? withEars : loX }, { id: enemyId, loadout: enemyLoadout }]);
      const arenaOptions = { enemies: 1, difficulty: 'easy', playerMech: LOADOUT_IDS.playerMech, enemyMechs: [enemyId], balancePatch: patch };
      if (wear) arenaOptions.cosmetics = { [LOADOUT_IDS.playerMech]: { headSet: EARS }, [enemyId]: { headSet: EARS } };
      return { arenaMode: 'duel', arenaOptions };
    };
    const session = sessionWith(true);
    const plain = sessionWith(false);
    check(JSON.stringify(plain.arenaOptions.balancePatch) === JSON.stringify(session.arenaOptions.balancePatch) && !plain.arenaOptions.cosmetics,
      'the balance patch is the same with and without cosmetics');
    const a = runHashes(balance, duel, session);
    const b = runHashes(balance, duel, plain);
    check(a.length === b.length && a.every((h, i) => h === b[i]), 'stateHash of a match with cosmetics = without', `${a.length} hashes`);
    // the arena view draws the enemy's ears (MechsView + the round's table, as MainMenu sets it)
    section('Arena view: the enemy wears the ears');
    setMatchCosmetics(session.arenaOptions.cosmetics);
    const merged = mergeBalancePatch(balance, session.arenaOptions.balancePatch);
    const sim = new ArenaSim({ balance: merged, arena: duel, match: resolveMatch(merged, session.arenaMode, session.arenaOptions), rules, seed: 3, createBrain, autoPlayer: true });
    sim.step(null);   // one tick: the interpolation fields are set as in the arena
    const list = mechCosmeticsList(sim);
    check(list[sim.playerIndex]?.headSet === EARS && list.some((c, i) => i !== sim.playerIndex && c?.headSet === EARS), 'mechCosmeticsList finds the worn items by mech index');
    const library = new ModelLibrary();
    const types = sim.mechs.map((m, i) => (i === sim.playerIndex ? null : merged.mechs[m.def.id]?.model ?? null));
    const parts = sim.mechs.map((m) => modelPartsOfEntry(merged.mechs[m.def.id]));   // [C62] V2 parts of the loadouts
    const scene = new THREE.Scene();
    const view = new MechsView(scene, sim, MECH_VIEW, MECH_SHAPE, new Rng(1), { library, types, parts });
    await library.loadMechs();   // [C62] after the view: it requests the keys of its mechs (lazy V2 loading)
    view.update(1 / 60, 1);
    await view.cosmeticLibrary?.request(EARS);
    await tick();
    view.update(1 / 60, 1);
    const enemySlot = view.slots.findIndex((mi) => mi !== sim.playerIndex && list[mi]?.headSet === EARS);
    const model = view.models[enemySlot];
    check(!!model && model.hasCosmetics, 'the enemy model wears a piece', model ? '' : `types ${types.join()} / failed ${[...library.failed].join()}`);
    if (model) {
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3();
      model.torso.traverse((o) => { if (o.isMesh && o.parent?.name?.startsWith('cosmetic:')) box.expandByObject(o); });
      const h = model.info.height;
      check(!box.isEmpty() && box.min.y > h * 0.6 && box.max.y > h && box.max.y < h * 1.8, 'the ears sit on top of the head',
        `mech height ${h.toFixed(2)} m, ears ${box.min.y.toFixed(2)} .. ${box.max.y.toFixed(2)} m`);
      const piece = view.cosmeticLibrary.piece(EARS);
      log(`     piece: ${piece?.relative ? 'placeholder (no GLB yet)' : 'GLB'}, ${piece?.parts.length} parts`);
    }
    view.dispose();
    check(view.cosmeticLibrary === null && scene.children.length === 0, 'MechsView.dispose removes the models and frees the cosmetic library');
    library.dispose();
    setMatchCosmetics(null);
    check(matchCosmeticsFor(enemyId) === null, 'a new round replaces the table');
  }

  // ---- placeholder fallback ----
  section('Placeholder');
  const ph = new CosmeticLibrary({ catalog: cat, placeholdersOnly: true });
  const piece = await ph.request(EARS);
  check(!!piece && piece.relative && piece.parts.length > 0 && piece.parts.some((p) => p.material.name === 'team'), 'placeholder ears: parts with a team material');
  check((await ph.request('nope')) === null && ph.isFailed('nope'), 'an unknown item gives no piece (no error)');
  const teamSrc = piece.parts.find((p) => p.material.name === 'team').material;
  const bodySrc = piece.parts.find((p) => p.material.name === 'body').material;
  const red = ph.teamMaterial(teamSrc, 0xc8302c);
  check(red !== teamSrc && red === ph.teamMaterial(teamSrc, 0xc8302c) && ph.teamMaterial(teamSrc, 0x3ea6ff) !== red && ph.teamMaterial(bodySrc, 0xc8302c) === bodySrc,
    'team material painted once per colour; body stays shared');
  ph.dispose();

  // ---- [C173] the GLB ears: the inner cup is a fixed pink, never the team paint ----
  section('C173: bunny ears GLB, pink inner cup');
  {
    const glbLib = new CosmeticLibrary({ catalog: cat });
    const ears = await glbLib.request(EARS);
    const mats = ears ? [...new Set(ears.parts.map((p) => p.material))] : [];
    const inner = mats.find((m) => m.name === 'inner');
    check(!!ears && !ears.relative && !!inner && mats.some((m) => m.name === 'body'), 'the GLB ears have the materials body + inner',
      ears ? mats.map((m) => m.name).join() : 'no piece');
    check(mats.length > 0 && mats.every((m) => glbLib.teamMaterial(m, 0xc8302c) === m), 'no material of the ears takes the team paint (inner is not team*)');
    check(!!inner && inner.color.r > inner.color.g * 1.5 && inner.color.b > inner.color.g, 'the inner cup is pink (red > green, blue > green)',
      inner ? `#${inner.color.getHexString(THREE.SRGBColorSpace)}` : '');
    glbLib.dispose();
  }

  // ---- network ----
  section('Network: cosmetics travel with the lobby loadout');
  const kitX = startKit(catalog, 'earth').loadout;
  const kitY = startKit(catalog, 'mars').loadout;
  const garbage = cleanNetLoadout({ ...kitX, cosmetics: { headSet: 'Bad Id', 'x y': EARS } });
  check(!!garbage && !garbage.cosmetics && cleanNetLoadout({ ...kitX, cosmetics: { headSet: EARS } }).cosmetics.headSet === EARS,
    'presence: garbage cosmetics are dropped, the loadout stays');
  const clientSlot = NET_LOBBY.teamSlots + 1;
  const lobby = lobbyOf([1, 1], { 1: 'host', [clientSlot]: 'c1' });
  const rawLo = { host: { ...kitX, cosmetics: { headSet: EARS } }, c1: { ...kitY, cosmetics: { headSet: EARS } } };
  const plan = planMatch(balance, duel, lobby, 'host', { catalog, loadoutOf: (id) => rawLo[id] ?? null });
  const planPlain = planMatch(balance, duel, lobby, 'host', { catalog, loadoutOf: (id) => (rawLo[id] ? { ...rawLo[id], cosmetics: undefined } : null) });
  check(plan.ok && planPlain.ok && plan.mechs.every((m) => m.loadout?.cosmetics?.headSet === EARS), 'host plan: both loadouts keep their cosmetics');
  const hash = dataFingerprint(plan.balance, duel);
  check(hash === dataFingerprint(planPlain.balance, duel), 'data fingerprint is the same with and without cosmetics');
  const payload = startPayload({ seed: 'c18', lobby, plan, dataHash: hash, hostId: 'host' });
  const back = readStartPayload(JSON.parse(JSON.stringify(payload)));
  check(!!back && back.mechs.every((m) => m.loadout?.cosmetics?.headSet === EARS), 'the start payload carries them to the client');
  const worn = back ? netCosmetics(back, cat) : {};
  const balance2 = back ? startBalance(balance, catalog, back) : null;
  const match2 = balance2 ? matchFromStart(balance2, back) : null;
  check(!!match2 && dataFingerprint(balance2, duel) === hash && match2.mechs.every((e, i) => e.mech === netMechId(i) && worn[e.mech]?.headSet === EARS),
    "client: the host's mech (0) and its own (1) wear the ears; the host sees the client's mech the same way", JSON.stringify(worn));
  const evil = { ...back, mechs: back.mechs.map((m) => ({ ...m, loadout: { ...m.loadout, cosmetics: { headSet: 'nope' } } })) };
  check(Object.keys(netCosmetics(evil, cat)).length === 0, 'unknown items from the network are dropped');

  await slotMigrationChecks(catalog, raw);   // [C177]
  await skullChecks(catalog, raw);   // [C63]
  await hornChecks(catalog, raw);    // [C175]
  await gentlemanChecks(catalog, raw);   // [C176]
  await bunnyMakeupChecks(catalog, raw);   // [C178]

  finish();
}

// ---- [C177] slot ids renamed (head -> headSet, headSkin -> makeup): migration of stored / transferred / received cosmetics ----
async function slotMigrationChecks(catalog, raw) {
  section('[C177] Slot ids: headSet / makeup, migration of the old head / headSkin');
  const OLD = { head: EARS, headSkin: SKULL };
  const NEW = { headSet: EARS, makeup: SKULL };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check(COSMETIC_SLOT_RENAMES.head === 'headSet' && COSMETIC_SLOT_RENAMES.headSkin === 'makeup'
    && COSMETIC_SLOT_ANCHOR.headSet === 'head' && COSMETIC_SLOT_ANCHOR.makeup === 'head' && !('head' in COSMETIC_SLOT_ANCHOR),
    'renames head -> headSet, headSkin -> makeup; both new slots sit on the anchor head (the anchor keeps its name)');
  const cat = buildCosmeticCatalog(raw, { factionIds: catalog.factionIds });
  check(Object.values(COSMETIC_SLOT_RENAMES).every((s) => cat.slots.includes(s)) && Object.keys(COSMETIC_SLOT_RENAMES).every((s) => !cat.slots.includes(s))
    && cat.slots.every((s) => Object.hasOwn(COSMETIC_SLOT_ANCHOR, s)), 'the data has the new slots only, each with an anchor');
  const once = cleanCosmeticsShape(OLD);
  check(same(once, NEW), 'an old shape gets the new keys', JSON.stringify(once));
  check(same(cleanCosmeticsShape(once), NEW) && same(cleanCosmeticsShape(NEW), NEW), 'idempotent: a new shape stays as it is');
  check(same(cleanCosmeticsShape({ head: 'demon_horns', headSet: EARS }), { headSet: EARS }) && same(cleanCosmeticsShape({ headSet: EARS, head: 'demon_horns' }), { headSet: EARS })
    && same(cleanCosmeticsShape({ head: 'Bad Id', headSet: EARS }), { headSet: EARS }) && same(cleanCosmeticsShape({ head: EARS, headSet: 'Bad Id' }), { headSet: EARS }),
    'old and new key together: the valid new one wins (in any order)');
  const rep = repairCosmetics(cat, OLD, { faction: 'earth', owned: [EARS, SKULL] });
  check(same(rep.cosmetics, NEW) && rep.dropped.length === 0, 'repair against the catalog keeps the migrated items (nothing dropped)', JSON.stringify(rep));
  const lo = { faction: 'earth', cosmetics: { ...OLD } };
  check(repairLoadoutCosmetics(lo, cat, [EARS, SKULL]) && same(lo.cosmetics, NEW) && !repairLoadoutCosmetics(lo, cat, [EARS, SKULL]),
    'repairLoadoutCosmetics rewrites old keys once (changed), then nothing to do');
  // network: an older client sends the old keys (cleanNetLoadout / netCosmetics go through the same shape cleaning)
  const kit = startKit(catalog, 'earth').loadout;
  check(same(cleanNetLoadout({ ...kit, faction: 'earth', cosmetics: OLD })?.cosmetics, NEW), 'network: a loadout with the old keys arrives with the new ones');
  const net = netCosmetics({ mechs: [{ loadout: { ...kit, faction: 'earth', cosmetics: OLD } }] }, cat);
  check(same(Object.values(net)[0], NEW), 'network: netCosmetics against the catalog keeps them', JSON.stringify(net));

  // saved profile + transfer code with the old keys
  const backup = localStorage.getItem(KEY);
  const transferBackup = localStorage.getItem(PROFILE_TRANSFER.backupKey);
  try {
    loadRaw(null);
    setPilotFactions(catalog.factionIds, catalog.config.start.faction);
    createPilot(0, { name: 'Old Keys', faction: 'earth' });
    updateProgress((p) => { ensureStarted(p, catalog); });
    updateCosmetics((d) => acquireCosmetic(d, cat, EARS));
    updateCosmetics((d) => acquireCosmetic(d, cat, SKULL));
    updateProgress((p) => saveSlot(p, 0, 'Old'));
    const g = stored();
    const pr = g.pilots.slots[0].progress;
    pr.active.cosmetics = { ...OLD };
    pr.slots[0].cosmetics = { ...OLD };
    loadRaw(g);   // a profile saved before C177
    check(same(getProgress().active.cosmetics, NEW) && same(getProgress().slots[0].cosmetics, NEW),
      'a stored profile with the old keys loads with the ears and the skull worn (new keys), active + saved loadout');
    updateProgress((p) => repairProgressCosmetics(p, cat, getCosmetics().owned));
    check(same(getProgress().active.cosmetics, NEW), 'the catalog repair keeps them');
    const s = stored()?.pilots?.slots?.[0]?.progress;
    check(same(s?.active?.cosmetics, NEW) && same(s?.slots?.[0]?.cosmetics, NEW), 'saved again with the new keys');
    loadRaw(stored());
    check(same(getProgress().active.cosmetics, NEW), 'a new profile loads unchanged');
    // transfer code of an older build: the same data with the old keys
    const data = getTransferData();
    data.pilots.slots[0].progress.active.cosmetics = { ...OLD };
    data.pilots.slots[0].progress.slots[0].cosmetics = { ...OLD };
    const code = await encodeTransfer(data, { compress: false });
    const dec = await decodeTransfer(code);
    loadRaw(null);
    check(dec.ok && applyTransferData(dec.data) && same(getProgress().active.cosmetics, NEW) && same(getProgress().slots[0].cosmetics, NEW)
      && getCosmetics().owned.includes(SKULL), 'import of a transfer code with the old keys: the ears and the skull stay worn (new keys)');
  } finally {
    if (backup === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, backup);
    if (transferBackup === null) localStorage.removeItem(PROFILE_TRANSFER.backupKey); else localStorage.setItem(PROFILE_TRANSFER.backupKey, transferBackup);
    reloadProfile();
  }
}

// ---- [C63] the skull (slot makeup, [C177] was headSkin): variants per V2 model type, skin shells on the head group ----
const SKULL = 'skull';
const V2_TYPES = ['earth', 'venus', 'mars', 'mercury'];
const MARS_REPLACES = ['Y2_H_Helmet', 'Y2_H_Visor', 'Y2_H_Band', 'Y2_H_Chin'];
// torso variants whose head meshes have other names (Venus Camo) / other plates under the skull (Mercury Lightbending)
const VARIANT_KEYS = [mechModelKey('venus', { torso: 'Camo.torso' }), mechModelKey('mercury', { torso: 'Lightbending.torso' }),
  mechModelKey('mars', { torso: 'Armor.torso' })];

/** World box of the meshes under a node (visible ones only when asked) */
function worldBox(node, visibleOnly = false) {
  const box = new THREE.Box3();
  node.updateWorldMatrix(true, true);   // parents too (a fresh model has stale parent matrices: C1 of verify-final-v2)
  node.traverse((o) => {
    if (!o.isMesh) return;
    if (visibleOnly) { for (let p = o; p; p = p.parent) if (!p.visible) return; }   // hidden by any ancestor = not drawn
    box.expandByObject(o);
  });
  return box;
}
const groupOf = (node, name) => { let g = null; node?.traverse((o) => { if (!g && o.name === name) g = o; }); return g; };

async function skullChecks(catalog, raw) {
  section('[C63] Data: the skull item (makeup, variants per V2 model type)');
  const factionModels = Object.fromEntries(catalog.factionIds.map((f) => [f, modelTypeOf(catalog, f)]));
  const cat = buildCosmeticCatalog(raw, { factionIds: catalog.factionIds, factionModels });
  const skull = getCosmetic(cat, SKULL);
  check(cat.problems.length === 0, 'the data has no problems with factionModels', cat.problems.join('; '));
  check(!!skull && skull.slot === 'makeup' && skull.kind === 'shell' && skull.model === null && skull.price.currency === 'free'
    && V2_TYPES.every((t) => cosmeticVariant(skull, t)?.model === `models/cosmetics/skull_${t}.glb` && cosmeticVariant(skull, t).modelSet === 'v2'),
    'skull: makeup, shell, free, one GLB per V2 type (modelSet v2)');
  const mars = cosmeticVariant(skull, 'mars');
  check(mars?.kind === 'replace' && mars.replaces.join() === MARS_REPLACES.join() && mars.emissive
    && cosmeticVariant(skull, 'venus').emissive && !cosmeticVariant(skull, 'mercury').emissive && !cosmeticVariant(skull, 'earth').emissive
    && cosmeticVariant(skull, 'earth').kind === 'shell', 'mars replaces its 4 head pieces; emissive venus + mars, not mercury (variant A) / earth');
  check(cosmeticVariant(skull, 'nope') === null && cosmeticVariant(getCosmetic(cat, EARS), 'mars')?.model === getCosmetic(cat, EARS).model,
    'a type without a variant draws nothing; an item without variants gives its own model');
  check(catalog.factionIds.every((f) => cosmeticFitsFaction(skull, f) === V2_TYPES.includes(factionModels[f])),
    'every faction with a V2 type may wear it', JSON.stringify(factionModels));
  const synth = buildCosmeticCatalog({
    slots: ['makeup'],
    items: [
      { id: 'only_mars', slot: 'makeup', kind: 'shell', variants: { mars: { model: 'm.glb' }, 'Bad Type': { model: 'x.glb' } }, factions: null, price: { currency: 'free' } },
      { id: 'no_variant', slot: 'makeup', variants: { venus: { model: 'v.glb' } }, factions: ['earth'], price: { currency: 'free' } },
      { id: 'bad_replace', slot: 'makeup', variants: { mars: { model: 'm.glb', kind: 'replace', replaces: [] } }, price: { currency: 'free' } },
    ],
  }, { factionIds: ['earth', 'mars'], factionModels: { earth: 'earth', mars: 'mars' } });
  check(synth.list.map((i) => i.id).join() === 'only_mars' && getCosmetic(synth, 'only_mars').factions.join() === 'mars' && synth.problems.length === 4,
    'variants: the factions are cut to the types with a variant; a bad variant / no faction / a replace without names is a problem', synth.problems.join('; '));

  section('[C63] Drawing: skull + ears on the V2 mechs');
  const library = new ModelLibrary();
  const cos = new CosmeticLibrary({ catalog: cat });
  const keys = [...V2_TYPES, ...VARIANT_KEYS];
  const types = await library.loadMechs(keys);
  check(types.length === keys.length, 'the V2 types and torso variants load', [...library.failed].join());
  for (const key of keys) {
    const type = library.getMechType(key);
    if (!type) continue;
    const mt = type.catalogType;
    await cos.request(SKULL, mt);
    await cos.request(EARS, mt);
    const model = library.createMech(key, 0x3ea6ff);
    model.root.updateMatrixWorld(true);   // before measuring the head (verify-final-v2 C1)
    const head = model.head;
    const headBox = worldBox(head);
    const kidsBefore = head.children.length;
    model.setCosmetics({ headSet: EARS, makeup: SKULL }, cos);
    const shell = groupOf(head, 'cosmetic:makeup');
    const ears = groupOf(model.torso, 'cosmetic:headSet');
    const shellBox = shell ? worldBox(shell) : new THREE.Box3();
    const hh = headBox.max.y - headBox.min.y;
    const near = !shellBox.isEmpty() && shellBox.intersectsBox(headBox) && Math.abs(shellBox.max.y - headBox.max.y) < 0.15 * hh
      && Math.abs((shellBox.min.x + shellBox.max.x) / 2) < 0.05 * hh;
    check(!!shell && shell.children.length > 0 && near, `${key}: the skull sits on the head group`,
      `head y ${headBox.min.y.toFixed(2)}..${headBox.max.y.toFixed(2)}, skull y ${shellBox.min.y.toFixed(2)}..${shellBox.max.y.toFixed(2)} m`);
    const earBox = ears ? worldBox(ears) : new THREE.Box3();
    check(!!ears && !earBox.isEmpty() && earBox.min.y > headBox.max.y - 0.35 * hh && earBox.max.y > headBox.max.y + 0.5 * hh,
      `${key}: the ears stand on top of the head together with the skull`, `ears y ${earBox.min.y.toFixed(2)}..${earBox.max.y.toFixed(2)} m`);
    if (mt === 'mars') {
      const pieces = MARS_REPLACES.map((n) => head.getObjectByName(n));
      check(pieces.every((p) => p && !p.visible), `${key}: the replaced head pieces are hidden`);
      model.setCosmeticsVisible(false);
      check(pieces.every((p) => p.visible) && !shell.visible, `${key}: hidden cosmetics (far LOD) show the original head again`);
      model.setCosmeticsVisible(true);
      check(pieces.every((p) => !p.visible) && shell.visible, `${key}: shown again`);
      model.setCosmetics({ headSet: EARS }, cos);
      check(pieces.every((p) => p.visible) && !groupOf(head, 'cosmetic:makeup') && head.children.length === kidsBefore,
        `${key}: taking the skull off brings the original head back`);
      model.setCosmetics({ headSet: EARS, makeup: SKULL }, cos);
    }
    model.setDamage('torso', 0.8);
    model.setFlash('torso', 1);
    const sm = groupOf(head, 'cosmetic:makeup')?.children[0];
    check(!!sm && sm.material !== cos.piece(SKULL, mt).parts[0].material, `${key}: the skull flashes / darkens with the torso (own material copy)`);
    model.setDamage('torso', 0);
    model.setFlash('torso', 0);
    check(sm.material === cos.piece(SKULL, mt).parts[0].material, `${key}: back to the shared material`);
    const shellNow = groupOf(head, 'cosmetic:makeup');
    head.visible = false;   // the own cockpit view hides the head group
    check(!!shellNow && worldBox(shellNow, true).isEmpty(), `${key}: hiding the head group (own cockpit view) hides the skull`);
    head.visible = true;
    model.dispose();
    check(model.root.parent === null && !model.hasCosmetics, `${key}: dispose removes the pieces`);
  }
  cos.dispose();
  library.dispose();

  section('[C63] Graphics: no glow on low settings');
  const lit = new CosmeticLibrary({ catalog: cat, glow: true });
  const dim = new CosmeticLibrary({ catalog: cat, glow: false });
  const pl = await lit.request(SKULL, 'venus');
  const pd = await dim.request(SKULL, 'venus');
  check(!!pl && pl.parts.some((p) => p.material.emissiveMap), 'venus skull glows (emission texture) on normal graphics');
  check(!!pd && pd.parts.every((p) => !p.material.emissiveMap && p.material.emissiveIntensity === 0), 'low graphics: no emission');
  const pm = await lit.request(SKULL, 'mercury');
  check(!!pm && pm.parts.every((p) => !p.material.emissiveMap), 'mercury skull (variant A) has no emission texture');
  check((await lit.request(SKULL, 'nope')) === null && lit.isFailed(SKULL, 'nope') && !lit.isFailed(SKULL, 'venus'), 'a type without a variant: no piece, no error');
  lit.dispose();
  dim.dispose();
}

// ---- [C175] burning demon horns (slot headSet, fx flames): data, placeholder fire points, flames on the V2 mechs, cleanup ----
const HORNS = 'demon_horns';
const FIRE_NAME = /^fire_[LR]_\d+$/;

/** JSON chunk of a GLB file (path from the project root) or null */
async function glbNodes(path) {
  try {
    const buf = await (await fetch(new URL(path, LOADOUT_ROOT_URL))).arrayBuffer();
    const view = new DataView(buf);
    const len = view.getUint32(12, true);   // the first chunk (JSON) right after the 12-byte header
    return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len)));
  } catch { return null; }
}

async function hornChecks(catalog, raw) {
  section('[C175] Data: demon horns');
  const cat = buildCosmeticCatalog(raw, { factionIds: catalog.factionIds });
  const horns = getCosmetic(cat, HORNS);
  check(cat.problems.length === 0, 'the data has no problems', cat.problems.join('; '));
  check(!!horns && horns.slot === 'headSet' && horns.factions === null && horns.price.currency === 'free' && horns.price.amount === 0
    && horns.model === 'models/cosmetics/demon_horns.glb' && horns.placeholder === 'demonHorns' && horns.fx?.type === 'flames',
    'demon horns: headSet (worn instead of the ears), all factions, free, GLB + placeholder demonHorns, fx flames');
  check(getCosmetic(cat, EARS)?.fx === null, 'the ears have no effect');
  const synth = buildCosmeticCatalog({
    slots: ['headSet'],
    items: [{ id: 'odd_fx', slot: 'headSet', placeholder: 'demonHorns', fx: { type: 'smoke' }, price: { currency: 'free' } }],
  });
  check(getCosmetic(synth, 'odd_fx')?.fx === null && synth.problems.length === 1, 'an unknown fx type is a problem, the item stays without it',
    synth.problems.join('; '));
  // own fit of the item (items[].fit.<type>) over fit.<type>.<slot>; the ears keep the slot's fit
  const fitStr = (f) => JSON.stringify([f.offset, f.scale, f.rotation]);
  check(V2_TYPES.every((t) => !!raw.items.find((i) => i.id === HORNS)?.fit?.[t]
    && fitStr(cosmeticFit(cat, t, 'headSet', HORNS)) === fitStr({ rotation: [0, 0, 0], ...raw.items.find((i) => i.id === HORNS).fit[t] })
    && fitStr(cosmeticFit(cat, t, 'headSet', HORNS)) !== fitStr(cosmeticFit(cat, t, 'headSet'))),
    'the horns use their own fit on all four V2 types (not the slot fit)');
  check(V2_TYPES.every((t) => fitStr(cosmeticFit(cat, t, 'headSet', EARS)) === fitStr(cosmeticFit(cat, t, 'headSet'))
    && fitStr(cosmeticFit(cat, t, 'headSet')) === fitStr({ rotation: [0, 0, 0], ...raw.fit[t].headSet })),
    'the ears keep fit.<type>.headSet');
  const synthFit = buildCosmeticCatalog({
    slots: ['headSet'],
    items: [{ id: 'own_fit', slot: 'headSet', placeholder: 'demonHorns', fit: { earth: { scale: 3 }, 'Bad Type': { scale: 2 } }, price: { currency: 'free' } }],
    fit: { earth: { headSet: { scale: 1.5 } }, mars: { headSet: { scale: 1.2 } } },
  });
  check(cosmeticFit(synthFit, 'earth', 'headSet', 'own_fit').scale === 3 && cosmeticFit(synthFit, 'mars', 'headSet', 'own_fit').scale === 1.2
    && cosmeticFit(synthFit, 'earth', 'headSet').scale === 1.5 && synthFit.problems.length === 1,
    'own fit wins for its types only (others: the slot fit); a bad type is a problem', synthFit.problems.join('; '));

  section('[C175] Placeholder: horns with fire points');
  const ph = new CosmeticLibrary({ catalog: cat, placeholdersOnly: true, glow: true });
  const piece = await ph.request(HORNS);
  const mats = piece ? [...new Set(piece.parts.map((p) => p.material))] : [];
  check(!!piece && piece.relative && piece.parts.length === 2 && mats.length === 1 && mats[0].name === 'horn' && ph.teamMaterial(mats[0], 0xc8302c) === mats[0],
    'placeholder: two horns of material horn (never the team paint)');
  check(!!mats[0] && mats[0].emissiveIntensity > 0, 'the horn glows on normal graphics');
  const fire = piece?.fire ?? [];
  const left = fire.filter((f) => f.name.startsWith('fire_L_'));
  const right = fire.filter((f) => f.name.startsWith('fire_R_'));
  const pos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const sane = fire.every((f) => {
    pos.setFromMatrixPosition(f.matrix);
    dir.setFromMatrixColumn(f.matrix, 1).normalize();
    return FIRE_NAME.test(f.name) && f.scale > 0 && f.scale <= 1 && dir.y > 0 && Math.sign(pos.x) === (f.name[5] === 'L' ? 1 : -1);
  });
  check(piece?.fx?.type === 'flames' && left.length >= 3 && left.length === right.length && sane,
    'fire_L_* / fire_R_* points: L on +X, R on -X, flames point up, fireScale 0..1', fire.map((f) => `${f.name} ${f.scale}`).join(', '));
  const tip = left[left.length - 1];
  check(!!tip && tip.scale === Math.max(...left.map((f) => f.scale)), 'the tip burns the most');
  const earsPiece = await ph.request(EARS);
  check(!!earsPiece && earsPiece.fire.length === 0 && earsPiece.fx === null, 'the ears have no fire points');
  ph.dispose();
  const dim = new CosmeticLibrary({ catalog: cat, placeholdersOnly: true, glow: false });
  const dimPiece = await dim.request(HORNS);
  check(!!dimPiece && dimPiece.parts.every((p) => p.material.emissiveIntensity > 0), 'low graphics: the horn still glows (fire without flames)');
  dim.dispose();

  section('[C175] Flames on the V2 mechs (graphics: ' + effectDensity() + ')');
  const glbLib = new CosmeticLibrary({ catalog: cat });
  const glb = await glbLib.request(HORNS);
  log(`     piece: ${glb?.relative ? 'placeholder (no GLB yet)' : 'GLB'}, ${glb?.parts.length} parts, ${glb?.fire.length} fire points`);
  check(!!glb && glb.fire.length > 0, 'the drawn piece (GLB or placeholder) has fire points');
  // the GLB as written by C174: its fire_* nodes and the extras fireUnit of a node, read from the file's JSON chunk
  const glbJson = await glbNodes(horns.model);
  if (glb && !glb.relative && glbJson) {
    const fireNodes = glbJson.nodes.filter((n) => /^fire_[LR]_\d+$/.test(n.name ?? ''));
    const unitNode = glbJson.nodes.find((n) => Number(n.extras?.fireUnit) > 0);
    check(glb.fire.length === Math.min(fireNodes.length, COSMETIC_FIRE_MAX_POINTS) && glb.fire.every((f) => fireNodes.some((n) => n.name === f.name)),
      'GLB: every fire_* node of the file is a fire point', `${glb.fire.length} / ${fireNodes.length} in the file`);
    check(!unitNode || glb.fireUnit === unitNode.extras.fireUnit, 'GLB: extras fireUnit is read (node userData, not the scene)',
      `piece ${glb.fireUnit}, file ${unitNode?.extras.fireUnit ?? 'none'} on node ${unitNode?.name ?? '-'}`);
  } else check(glb?.fireUnit === null, 'placeholder: no fireUnit (flames in head units)');
  const library = new ModelLibrary();
  const types = await library.loadMechs(V2_TYPES);
  check(types.length === V2_TYPES.length, 'the V2 types load', [...library.failed].join());
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
  const flames = new CosmeticFlames(scene);
  const tier = COSMETICS_VIEW.flames.byDensity[effectDensity()];
  const frame = (models) => {   // one frame of the view: the flames of these models
    if (flames.begin(1 / 30, camera)) for (const m of models) flames.addModel(m);
    flames.end();
    return flames.count;
  };
  for (const key of V2_TYPES) {
    const type = library.getMechType(key);
    if (!type) continue;
    const model = library.createMech(key, 0x3ea6ff);
    scene.add(model.root);
    const h = model.info.height;
    camera.position.set(0, h, h * 2);
    camera.lookAt(0, h, 0);
    camera.updateMatrixWorld(true);
    model.setCosmetics({ headSet: HORNS }, glbLib);
    const groupFire = model.cosmeticFire;
    check(groupFire.length === 1 && groupFire[0].points === glb.fire && model.cosmeticsVisible, `${key}: the worn horns list their fire points`);
    const wantUnit = glb.fireUnit > 0 ? glb.fireUnit : (glb.relative ? 1 : type.cosmeticUnit);
    check(groupFire[0]?.unit === wantUnit, `${key}: flame unit = the GLB's fireUnit (else the head unit)`, `${groupFire[0]?.unit} / ${wantUnit}`);
    // the group's scale = model scale x fit.scale (x head unit for a placeholder): the horns' own fit, the ears' slot fit
    const fitScaleOf = (id) => {
      const g = model.torso.getObjectByName('cosmetic:headSet');
      const p = glbLib.piece(id, type.catalogType);
      return g && p ? g.scale.x / (type.scale * (p.relative ? type.cosmeticUnit : 1)) : NaN;
    };
    const hornScale = cosmeticFit(cat, type.catalogType, 'headSet', HORNS).scale;
    check(Math.abs(fitScaleOf(HORNS) - hornScale) < 1e-6, `${key}: the horns sit by their own fit`, `scale ${fitScaleOf(HORNS)} / ${hornScale}`);
    const n = frame([model]);
    const max = glb.fire.length * ((tier?.tongues ?? 0) + 1);
    if (!tier) check(n === 0, `${key}: minimal graphics: no flames`);
    else {
      check(n > 0 && n <= max, `${key}: the horns burn`, `${n} quads (max ${max})`);
      const m = new THREE.Matrix4();
      const at = new THREE.Vector3();
      let low = Infinity, high = -Infinity;
      for (let i = 0; i < n; i++) { flames.mesh.getMatrixAt(i, m); at.setFromMatrixPosition(m); low = Math.min(low, at.y); high = Math.max(high, at.y); }
      check(low > h * 0.75 && high < h * 2, `${key}: the flames sit on the head, above the mech`, `y ${low.toFixed(2)} .. ${high.toFixed(2)} m, mech ${h.toFixed(2)} m`);
      // around the horns: over a second, no quad (tongue or spark) starts farther from its nearest fire point than the
      // farther of a tongue's travel and the spark reach (1.2 tongue lengths), in the same flame unit
      const F = COSMETICS_VIEW.flames;
      const g = groupFire[0].group;
      g.updateWorldMatrix(true, false);
      const unitM = groupFire[0].unit * new THREE.Vector3().setFromMatrixScale(g.matrixWorld).y;
      const firePos = glb.fire.map((f) => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(g.matrixWorld, f.matrix)));
      const bound = Math.max(F.tongue.rise + F.tongue.wobble, F.spark.reach * F.tongue.length) * unitM * 1.01;
      let worst = 0;
      for (let step = 0; step < 30; step++) {
        const k = frame([model]);
        for (let i = 0; i < k; i++) {
          flames.mesh.getMatrixAt(i, m);
          at.setFromMatrixPosition(m);
          worst = Math.max(worst, Math.min(...firePos.map((p) => p.distanceTo(at))));
        }
      }
      check(worst <= bound, `${key}: flames and sparks stay at the horns`, `farthest ${worst.toFixed(3)} m, bound ${bound.toFixed(3)} m`);
    }
    model.setCosmeticsVisible(false);
    check(frame([model]) === 0, `${key}: hidden cosmetics (far mech on low graphics / own cockpit) do not burn`);
    model.setCosmeticsVisible(true);
    model.root.visible = false;
    check(frame([model]) === 0, `${key}: a hidden mech does not burn`);
    model.root.visible = true;
    camera.position.set(0, h, COSMETICS_VIEW.flames.maxDistance * 2);
    camera.updateMatrixWorld(true);
    check(frame([model]) === 0, `${key}: too far from the camera: no flames`);
    model.setCosmetics({ headSet: EARS }, glbLib);
    await glbLib.request(EARS, type.catalogType);
    model.setCosmetics({ headSet: EARS }, glbLib);
    check(model.cosmeticFire.length === 0 && model.hasCosmetics && frame([model]) === 0, `${key}: the ears instead of the horns: the fire is gone`);
    const earScale = cosmeticFit(cat, type.catalogType, 'headSet').scale;
    check(Math.abs(fitScaleOf(EARS) - earScale) < 1e-6, `${key}: the ears keep the slot fit`, `scale ${fitScaleOf(EARS)} / ${earScale}`);
    model.setCosmetics({ headSet: HORNS }, glbLib);
    model.dispose();
    check(model.cosmeticFire.length === 0 && frame([model]) === 0, `${key}: dispose of the mech clears its fire`);
  }

  // capacity: maxMechs burning mechs always fit; with more, the nearest to the camera burn first
  const F = COSMETICS_VIEW.flames;
  check(F.maxMechs === COSMETIC_FLAME_MAX_MECHS && F.maxInstances >= F.maxMechs * COSMETIC_FIRE_MAX_POINTS * ((F.byDensity.full?.tongues ?? 0) + 1),
    `room for ${F.maxMechs} burning mechs in one view`, `${F.maxInstances} quads`);
  if (tier && library.getMechType('earth')) {
    // 2 x maxMechs mechs on a spiral around the camera, mech i at 4 + 4 i metres (all within maxDistance, ~5 m apart): more
    // than fit, so the farthest must be the ones skipped
    const STEP = 4;
    const TURN = 25 * Math.PI / 180;
    const count = Math.min(2 * F.maxMechs, Math.floor(F.maxDistance / STEP) - 1);
    const row = [];
    for (let i = 0; i < count; i++) {
      const mm = library.createMech('earth', 0x3ea6ff);
      mm.root.position.set(STEP * (i + 1) * Math.cos(i * TURN), 0, STEP * (i + 1) * Math.sin(i * TURN));
      mm.setCosmetics({ headSet: HORNS }, glbLib);
      scene.add(mm.root);
      row.push(mm);
    }
    camera.position.set(0, row[0].info.height, 0);
    camera.lookAt(STEP, row[0].info.height, 0);
    camera.updateMatrixWorld(true);
    const reversed = [...row].reverse();   // added farthest first: the order of addModel must not matter
    const k = frame(reversed);
    const m = new THREE.Matrix4();
    const at = new THREE.Vector3();
    const burning = new Set();
    for (let i = 0; i < k; i++) {   // each quad belongs to the mech whose root is nearest on the ground
      flames.mesh.getMatrixAt(i, m);
      at.setFromMatrixPosition(m);
      let best = -1, bestD = Infinity;
      row.forEach((mm, j) => { const d = Math.hypot(mm.root.position.x - at.x, mm.root.position.z - at.z); if (d < bestD) { bestD = d; best = j; } });
      burning.add(best);
    }
    const nearest = [...burning].sort((a, b) => a - b);
    const prefix = nearest.every((v, i) => v === i);
    const tooMany = count * glb.fire.length * (tier.tongues + (tier.sparkStride > 0 ? 1 : 0)) > F.maxInstances;   // the row cannot burn whole
    check(k <= F.maxInstances && prefix && burning.size >= Math.min(count, F.maxMechs) && (!tooMany || burning.size < count),
      `${count} burning mechs: the nearest ${burning.size} burn, the farther ones are skipped (no error)`, `${k} quads, burning ${nearest.join()}`);
    for (const mm of row) mm.dispose();
  }
  const mesh = flames.mesh;
  flames.dispose();
  check(!mesh || (mesh.parent === null && scene.children.every((o) => o.name !== 'cosmeticFlames')) && flames.mesh === null && !flames.begin(1 / 30, camera),
    'CosmeticFlames.dispose leaves the scene and draws nothing more');
  glbLib.dispose();
  library.dispose();
}

// ---- [C176] old gentleman (slot headSet): top hat + monocle + moustache, one GLB per V2 type modelled on its own head ----
const GENTLEMAN = 'gentleman';
const GENT_MATERIALS = ['glass', 'gold', 'hair', 'hat', 'team_band'];   // sorted; only team_band is team*
const GENT_MAX_TRIS = 2000;

async function gentlemanChecks(catalog, raw) {
  section('[C176] Data: gentleman');
  const factionModels = Object.fromEntries(catalog.factionIds.map((f) => [f, modelTypeOf(catalog, f)]));
  const cat = buildCosmeticCatalog(raw, { factionIds: catalog.factionIds, factionModels });
  const gent = getCosmetic(cat, GENTLEMAN);
  check(cat.problems.length === 0, 'the data has no problems', cat.problems.join('; '));
  // factions null in the data; with factionModels the catalog narrows an item with variants to the factions of a V2 type
  check(!!gent && gent.slot === 'headSet' && gent.kind === 'mount' && gent.model === null && gent.placeholder === null
    && raw.items.find((i) => i.id === GENTLEMAN)?.factions === null
    && catalog.factionIds.every((f) => cosmeticFitsFaction(gent, f) === V2_TYPES.includes(factionModels[f]))
    && gent.price.currency === 'free' && gent.price.amount === 0 && gent.fx === null
    && V2_TYPES.every((t) => cosmeticVariant(gent, t)?.model === `models/cosmetics/gentleman_${t}.glb` && cosmeticVariant(gent, t).kind === 'mount'
      && cosmeticVariant(gent, t).modelSet === 'v2'),
    'gentleman: headSet (instead of ears / horns), mount, all factions, free, one GLB per V2 type (modelSet v2)');
  const fitStr = (f) => JSON.stringify([f.offset, f.scale, f.rotation]);
  check(V2_TYPES.every((t) => fitStr(cosmeticFit(cat, t, 'headSet', GENTLEMAN)) === fitStr({ offset: [0, 0, 0], scale: 1, rotation: [0, 0, 0] })
    && fitStr(cosmeticFit(cat, t, 'headSet', GENTLEMAN)) !== fitStr(cosmeticFit(cat, t, 'headSet'))),
    'its own fit is the identity on all four types (the GLB is modelled on the head anchor), not the slot fit');

  section('[C176] GLB: gentleman per V2 type');
  const lib = new CosmeticLibrary({ catalog: cat, glow: true });
  for (const t of V2_TYPES) {
    const piece = await lib.request(GENTLEMAN, t);
    const json = await glbNodes(`models/cosmetics/gentleman_${t}.glb`);
    const tris = (json?.meshes ?? []).reduce((n, m) => n + m.primitives.reduce((k, p) => k + json.accessors[p.indices].count / 3, 0), 0);
    check(!!piece && !piece.relative && piece.kind === 'mount' && piece.modelSet === 'v2' && piece.parts.length === GENT_MATERIALS.length,
      `${t}: the GLB loads as a mount piece in RTS units`, piece ? `${piece.parts.length} parts` : 'no piece');
    if (!piece) continue;
    const names = piece.parts.map((p) => p.material.name).sort();
    check(names.join() === GENT_MATERIALS.join(), `${t}: materials hat, team_band, gold, glass, hair`, names.join());
    const painted = piece.parts.filter((p) => lib.teamMaterial(p.material, 0x3ea6ff) !== p.material).map((p) => p.material.name);
    check(painted.join() === 'team_band' && piece.parts.every((p) => p.material.userData?.runtimeColor === undefined),
      `${t}: only the hat band takes the team paint`, painted.join());
    const glass = piece.parts.find((p) => p.material.name === 'glass')?.material;
    check(!!glass && glass.transparent && glass.opacity < 1 && piece.parts.every((p) => p.material === glass || !p.material.transparent),
      `${t}: the lens is the only transparent material`);
    check(tris > 0 && tris <= GENT_MAX_TRIS, `${t}: at most ${GENT_MAX_TRIS} triangles`, `${tris}`);
  }
  check((await lib.request(GENTLEMAN, 'nope')) === null, 'a type without a variant draws nothing (no error)');
  lib.dispose();
}

// ---- [C178] bunny make-up (slot makeup): a painted shell per V2 type, like the skull, fixed colours, no glow ----
const BUNNY_MAKEUP = 'bunny_makeup';
const BUNNY_MAKEUP_MAX_TRIS = 1500;

async function bunnyMakeupChecks(catalog, raw) {
  section('[C178] Data + GLB: bunny make-up');
  const factionModels = Object.fromEntries(catalog.factionIds.map((f) => [f, modelTypeOf(catalog, f)]));
  const cat = buildCosmeticCatalog(raw, { factionIds: catalog.factionIds, factionModels });
  const item = getCosmetic(cat, BUNNY_MAKEUP);
  check(cat.problems.length === 0, 'the data has no problems', cat.problems.join('; '));
  check(!!item && item.slot === 'makeup' && item.kind === 'shell' && item.model === null
    && raw.items.find((i) => i.id === BUNNY_MAKEUP)?.factions === null
    && catalog.factionIds.every((f) => cosmeticFitsFaction(item, f) === V2_TYPES.includes(factionModels[f]))
    && item.price.currency === 'free' && item.price.amount === 0,
    'bunny make-up: makeup (worn with any headSet piece), shell, all factions, free');
  check(!!item && V2_TYPES.every((t) => {
    const v = cosmeticVariant(item, t);
    return v?.model === `models/cosmetics/bunny_makeup_${t}.glb` && v.kind === 'shell' && v.modelSet === 'v2' && !v.emissive;
  }), 'one GLB per V2 type (modelSet v2), replaces nothing (the visors stay), no glow');
  const lib = new CosmeticLibrary({ catalog: cat, glow: true });
  for (const t of V2_TYPES) {
    const piece = await lib.request(BUNNY_MAKEUP, t);
    const json = await glbNodes(`models/cosmetics/bunny_makeup_${t}.glb`);
    const tris = (json?.meshes ?? []).reduce((n, m) => n + m.primitives.reduce((k, p) => k + json.accessors[p.indices].count / 3, 0), 0);
    check(!!piece && piece.kind === 'shell' && piece.parts.length > 0 && piece.parts.every((p) => !!p.material.map),
      `${t}: the GLB loads as a shell with a painted texture`, piece ? `${piece.parts.length} parts` : 'no piece');
    if (!piece) continue;
    check(piece.parts.every((p) => lib.teamMaterial(p.material, 0x3ea6ff) === p.material && p.material.userData?.runtimeColor === undefined),
      `${t}: no team material (fixed colours)`, piece.parts.map((p) => p.material.name).join());
    check(tris > 0 && tris <= BUNNY_MAKEUP_MAX_TRIS, `${t}: at most ${BUNNY_MAKEUP_MAX_TRIS} triangles`, `${tris}`);
  }
  lib.dispose();
}

main().catch((err) => {
  failures++;
  log(`<span class="bad">CRASH</span> ${err?.stack ?? err}`);
});
