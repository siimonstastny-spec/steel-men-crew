// STEEL MEN: Crew - [C157] dev page: the weak spot follows the drawn model in every animation (docs/notes/c157-weak-spots-pose.md).
// Every Defense and Monster Hunter type with a weak spot goes through all its states (standing, walking, turning, every attack,
// leap, rising, holding a mech, signatures - also those switched off in the data) in the real MonstersView with the real GLB.
// Per state: the largest distance between the point of the drawn model (bone matrix) and the simulation's ball, in radii.
// Checked too:
//   - src/sim/monsterPoseData.js is what today's models / monsterShapes.js give. If not: copy the text from the box at the
//     bottom of the page over that file (after every change of a model, its anim or a weak spot's bone)
//   - the early rejection circle (weakBound) holds the spot in every pose; the copied constants of monsterPose.js
// ?only=twinmaw,cragback = these types. Logic: dev/weakspot-pose-lib.js.

import * as THREE from 'three';
import { ArenaSim } from '../src/sim/ArenaSim.js';
import { resolveMatch } from '../src/sim/match.js';
import { MONSTER_STATE } from '../src/sim/monsters.js';
import { HUNT_ATTACK } from '../src/sim/defenseWorld.js';
import { POSE_STATE, POSE_HUNT } from '../src/sim/monsterPose.js';
import { MONSTER_POSES } from '../src/sim/monsterPoseData.js';
import { ARENA_RULES } from '../src/config.js';
import { MonstersView } from '../src/view/MonstersView.js';
import { poseRecord, poseFile, recordGap, play, holdReach } from './weakspot-pose-lib.js';

const LIMIT = 0.35;           // radii: the block's tolerance ...
const LIMIT_SWITCH = 0.6;     // ... between two ticks, where a pose changes (the drawn one is up to a tick ahead)
const DATA_TOL = 2e-5;        // the generated numbers are rounded to 5 places (the curl table to 4: 2e-4)
const TABLE_TOL = 2e-4;
const HOLD_SCALES = [0.6, 1, 1.5];   // a knocked-down mech: monsters of the first wave .. the biggest
const HOLD_SHARE = 0.7;       // ... a weak spot within the mech's aim at least this part of the time (lurer: claws hammering up and down)
const LOAD_SECONDS = 60;     // the models have to be there by then
/** size of the plays: scale = growth by the wave (C115), exact = as a network client steps the pose */
const PLAYS = Object.freeze([{ scale: 1, exact: false }, { scale: 1.6, exact: false }, { scale: 1, exact: true }]);

const out = document.getElementById('out');
const lines = [];
let failures = 0;
const log = (s) => { lines.push(s); out.innerHTML = lines.join('\n'); };
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  log(`<span class="${ok ? 'ok' : 'bad'}">${ok ? 'OK  ' : 'FAIL'}</span> ${label}${detail ? ` - ${detail}` : ''}`);
};

const same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);

/** Largest difference of a record against the file, the curl table apart (coarser numbers) */
function stale(rec, file) {
  if (!file) return true;
  const a = { ...rec }, b = { ...file };
  let table = 0;
  if (a.curl && b.curl) {
    table = recordGap(a.curl.table, b.curl.table);
    a.curl = { ...a.curl, table: 0 }; b.curl = { ...b.curl, table: 0 };
  }
  for (const k of ['human', 'animal', 'limbs', 'curl']) { a[k] = a[k] ?? null; b[k] = b[k] ?? null; }
  return recordGap(a, b) > DATA_TOL || table > TABLE_TOL;
}

async function modelsOf(view, def) {
  const wait = def.types.map((t, i) => (t.weakSpots.length ? i : -1)).filter((i) => i >= 0);
  for (let n = 0; n < LOAD_SECONDS * 10; n++) {
    if (wait.every((i) => view.typeModel[i])) return true;
    await new Promise((r) => { setTimeout(r, 100); });
  }
  return false;
}

async function main() {
  const load = async (p) => (await fetch(p)).json();
  const balance = await load('../data/balance.json');
  const data = { defense: await load('../data/defense.json'), hunter: await load('../data/hunter.json') };
  const only = (new URLSearchParams(location.search).get('only') || '').split(',').filter(Boolean);
  check(same(POSE_STATE, MONSTER_STATE) && same(POSE_HUNT, HUNT_ATTACK), 'monsterPose.js: copies of MONSTER_STATE and HUNT_ATTACK');

  const users = new Map();      // family -> { fam, types }
  const worlds = [];
  let allThere = true;         // every model loaded in time
  for (const mode of ['defense', 'hunter']) {
    const b = { ...balance, defense: data[mode] };
    const match = resolveMatch(b, mode, { allies: 0 });
    const sim = new ArenaSim({ balance: b, arena: await load(`../data/arenas/${match.arena}.json`), match, rules: ARENA_RULES, seed: 1 });
    const view = new MonstersView(new THREE.Scene(), sim);
    log(`…    ${mode}: loading the models`);
    const there = await modelsOf(view, sim.world.defense);
    lines.pop();
    check(there, `${mode}: every model with a weak spot loaded`);
    allThere = allThere && there;
    worlds.push({ mode, sim, view });
    sim.world.defense.types.forEach((t, i) => {
      if (!t.weakSpots.length || !view.typeModel[i]) return;
      const name = t.view.family;
      if (!users.has(name)) users.set(name, { fam: view.typeModel[i], types: [] });
      users.get(name).types.push(t);
    });
  }

  // the generated data
  const records = {}, old = [];
  if (!allThere) {   // a part of the models only: such data would damage the file, none are offered
    check(false, 'src/sim/monsterPoseData.js: not compared, some model did not load', 'close the other pages with models and reload this one alone');
  } else for (const [name, u] of users) {
    records[name] = poseRecord(u.fam, u.types);
    if (stale(records[name], MONSTER_POSES[name])) old.push(name);
  }
  const extra = allThere ? Object.keys(MONSTER_POSES).filter((n) => !records[n]) : [];
  if (allThere) check(old.length === 0 && extra.length === 0, 'src/sim/monsterPoseData.js = the models and monsterShapes.js of today',
    old.length || extra.length ? `changed: ${[...old, ...extra].join(', ')} -> copy the text from the box below over the file, reload` : `${users.size} families`);
  if (old.length || extra.length) {
    const text = document.getElementById('text');
    text.value = poseFile(records);
    document.getElementById('gen').hidden = false;
    document.getElementById('copy').onclick = () => { text.select(); navigator.clipboard?.writeText(text.value); };
  }

  // the plays
  log('');
  for (const { mode, sim, view } of worlds) {
    const def = sim.world.defense;
    for (let i = 0; i < def.types.length; i++) {
      const t = def.types[i];
      if (!t.weakSpots.length || !view.typeModel[i] || (only.length && !only.includes(t.id))) continue;
      for (const p of PLAYS) {
        const r = play(sim, view, i, 0, p.scale, p.exact);
        let most = 0, half = 0;
        const rows = [];
        for (const [name, e] of r.steps) {
          rows.push([e.most, name]);
          most = Math.max(most, e.most); half = Math.max(half, e.half);
        }
        rows.sort((a, b) => b[0] - a[0]);
        check(most <= LIMIT && half <= LIMIT_SWITCH && r.reach <= 0,
          `${mode} ${t.id}${p.scale !== 1 ? ` x${p.scale}` : ''}${p.exact ? ' (client)' : ''}: ${most.toFixed(2)} r off at most, ${half.toFixed(2)} r between two ticks`,
          `${rows.slice(0, 4).map((x) => `${x[1]} ${x[0].toFixed(2)}`).join(', ')}; ${(-r.reach).toFixed(2)} m inside weakBound`);
        await new Promise((ok) => { setTimeout(ok, 0); });   // the page stays alive
      }
      if (!def.pin || !t.hunt) continue;
      for (const scale of HOLD_SCALES) {   // [C109] the mech on the ground under it
        const h = holdReach(sim, i, scale);
        check(h.share >= HOLD_SHARE, `${mode} ${t.id} x${scale} holding a mech: the mech's shots reach the weak spot`,
          `${(100 * h.share).toFixed(0)} % of the time; ${h.pose.dist.toFixed(1)} m, cockpit ${(h.pose.lie * 180 / Math.PI).toFixed(0)} deg, turned ${(h.pose.side * 180 / Math.PI).toFixed(0)} deg`);
      }
    }
  }
  for (const w of worlds) w.view.dispose();

  log('');
  log(failures === 0 ? '<span class="ok">ALL OK</span>' : `<span class="bad">FAIL: ${failures}</span>`);
}

main().catch((e) => { log(`<span class="bad">FAIL: ${e.message}</span>`); console.error(e); });
