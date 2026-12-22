// STEEL MEN: Crew - [C181] page of the moving mech parts (data/partNodes.json): one part at a time on its faction's mech, driven
// the way the game drives it (MechAnimatorV2 + PartNodes + PartFx), but by a small repeating script instead of a simulation.
//   ?part=WhipPlasma.arm   part of the table (see `parts` there; the select lists them). [C182] Any other part of
//                          data/models-v2.json (Cooling.legs) is drawn too and the panel says that nothing on it moves; an id
//                          no faction has = a Basic mech and a warning in the panel
//   &side=armL|armR|both   arm parts: which arm wears it (default armR)
//   &t=0.42                stands still at this second of the script (screenshots; blow / shot / stomp / jump = second 0.60)
//   &level=full|reduced|minimal   GRAPHICS.partNodes entry   &speed=8 walking m/s (dampers)   &near=1 close camera
//   &view=front|side|back  where the camera starts           &checks=1 = the numeric checks only (dev/part-nodes-checks.js)
// Console: window.steelMenCrew.partNodes { state }. No server state, nothing is saved.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MODEL_DEV, GRAPHICS } from '../src/config.js';
import { ANIM_DEV } from '../src/config/anim.js';
import { ModelLibrary } from '../src/view/assets/ModelLibrary.js';
import { mechModelKey } from '../src/view/assets/mechModelKey.js';
import { armSetOf } from '../src/view/assets/armSet.js';
import { loadAnimLibrary } from '../src/anim/v2/RigLibrary.js';
import { createArmInput } from '../src/anim/armPhase.js';
import { loadPartNodeData, PartNodes } from '../src/view/PartNodes.js';
import { PartFx } from '../src/view/fx/PartFx.js';
import { PROJ_STYLE } from '../src/sim/events.js';
import { runPartNodeChecks } from './part-nodes-checks.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const info = $('info');
const STEP = 1 / 60;
const HIT = 0.6;          // s of the script: the shot, the blow, the stomp, the jump
const LENGTH = { melee: 2.6, fire: 2.4, beam: 4, stomp: 3, blink: 3, harpoon: 4.6, heat: 6, swarm: 5, idle: 4 };
const HARPOON = { reach: 26, speed: 60, hold: 1.6, height: 6 };   // m, m/s, s, m of the script's target
const BLINK_M = 14;
const slotOf = (id) => id.slice(id.lastIndexOf('.') + 1);

/** What the script plays for a part: from the drives of its motions, no part names here */
function playOf(spec) {
  const has = (d) => (spec.motions ?? []).some((m) => m.drive === d || m.type === d);
  if (has('strike') || has('whip')) return 'melee';
  if (has('ramp')) return 'beam';
  if (has('stomp')) return 'stomp';
  if (has('blink')) return 'blink';
  if (has('harpoon')) return 'harpoon';
  if (has('heat')) return 'heat';
  if (has('launch')) return 'swarm';
  if (has('recoil') || has('charge')) return 'fire';
  return 'idle';
}

const state = { table: null, models: null, lib: null, model: null, animator: null, pn: null, fx: null, id: null, note: '', play: 'idle', ticket: 0,
  t: 0, last: -1, slow: 1, loop: true, paused: false, shots: 0, near: query.get('near') === '1', cfg: GRAPHICS.partNodes.full,
  inputs: [createArmInput(), createArmInput()], ramp: 0 };
const mech = { index: 0, alive: true, arriving: 0, x: 0, z: 0, alt: 0, reactorHeat: 0, aux: [{ cooldown: 0 }, { cooldown: 0 }],
  harpoon: { phase: 0, targetKind: 0, targetId: -1, x: 0, y: 0, z: 0 } };
const sim = { mechs: [mech], playerIndex: -1, tick: 0, dt: STEP, world: { arena: {} } };
const shots = [];   // projectiles of the script { style, id, x, y, z, sx, sy, sz, vx, vy, vz, life }

// ---- scene -------------------------------------------------------------------------------------------------------------
let renderer, scene, camera, controls, grid;
function buildScene() {
  renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ANIM_DEV.maxPixelRatio));
  scene = new THREE.Scene();
  scene.background = new THREE.Color(ANIM_DEV.background);
  camera = new THREE.PerspectiveCamera(ANIM_DEV.fovDeg, 1, ANIM_DEV.near, ANIM_DEV.far);
  controls = new OrbitControls(camera, $('view'));
  scene.add(new THREE.HemisphereLight(MODEL_DEV.hemiSky, MODEL_DEV.hemiGround, MODEL_DEV.hemiIntensity));
  const sun = new THREE.DirectionalLight(MODEL_DEV.sunColor, MODEL_DEV.sunIntensity);
  sun.position.set(MODEL_DEV.sunDir.x, MODEL_DEV.sunDir.y, MODEL_DEV.sunDir.z).multiplyScalar(100);
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(ANIM_DEV.groundSize, ANIM_DEV.groundSize), new THREE.MeshStandardMaterial({ color: ANIM_DEV.groundColor }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  grid = new THREE.GridHelper(ANIM_DEV.groundSize, ANIM_DEV.gridDivisions, ANIM_DEV.gridCenterColor, ANIM_DEV.gridColor);
  grid.position.y = ANIM_DEV.gridLift;
  scene.add(grid);
  const resize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();
}

/** Camera: the mech faces -Z, its left (armL) is -X; from the front / side / back, near = at the part's height */
function placeCamera() {
  const slot = slotOf(state.id);
  const view = query.get('view') ?? (state.play === 'swarm' ? 'back' : 'front');
  const y = slot === 'legs' ? 2.5 : slot === 'torso' ? 7.5 : 5.5;
  const sx = slot === 'arm' ? ($('side').value === 'armL' ? -1 : 1) : 1;
  const d = state.near ? 8 : 20;
  const dir = view === 'side' ? [sx, 0.15, -0.15] : view === 'back' ? [0.5 * sx, 0.3, 1] : [0.8 * sx, 0.25, -1];
  controls.target.set(slot === 'arm' ? 2 * sx : 0, y, 0);
  camera.position.set(dir[0] * d + controls.target.x, dir[1] * d + y, dir[2] * d);
  controls.update();
}

// ---- mech ----------------------------------------------------------------------------------------------------------------
/** [C182] Faction of data/models-v2.json that has the part, undefined = nobody */
function factionOf(id) {
  const v2 = state.models.v2Data;
  return Object.keys(v2.factions).find((f) => Object.hasOwn(v2.factions[f].parts ?? {}, id));
}

/** Entry of the part in data/partNodes.json, null = nothing on it moves [C182] */
const specOf = (id) => (Object.hasOwn(state.table.parts, id) ? state.table.parts[id] : null);

/** Faction (catalog mech type) that has the part; nobody = the first one, drawn Basic [C182] */
function typeOf(id) {
  const fac = factionOf(id) ?? Object.keys(state.models.v2Data.factions)[0];
  return state.models.typeIdForRace(fac) ?? Object.keys(state.catalog.mechTypes).find((t) => state.catalog.mechTypes[t].v2 === fac);
}

function keyOf(id, side) {
  const slot = slotOf(id);
  const parts = { legs: null, torso: null, armL: null, armR: null };
  if (slot === 'arm') { if (side !== 'armR') parts.armL = id; if (side !== 'armL') parts.armR = id; } else parts[slot] = id;
  return mechModelKey(typeOf(id), parts);
}

async function build() {
  state.id = $('part').value;
  const key = keyOf(state.id, $('side').value);
  const ticket = ++state.ticket;
  info.textContent = `loading ${key}…`;
  await state.models.loadMech(key);
  if (ticket !== state.ticket) return;
  state.fx?.dispose();
  state.pn?.dispose();
  state.animator?.dispose();
  state.model?.dispose();
  const model = state.model = state.models.createMech(key, ANIM_DEV.teamColor);
  if (!model) { info.textContent = `${key}: not loaded (console)`; return; }
  scene.add(model.root);
  state.play = playOf(specOf(state.id) ?? {});
  // [C182] drawn as Basic = the picture is not the part (unknown id, no V2 file, broken file)
  const drawn = Object.values(model.mechType.v2?.parts ?? {}).some((p) => p.part === state.id && !p.fallback);
  state.note = drawn ? '' : `POZOR: díl ${state.id} ${factionOf(state.id) ? 'nemá model V2 nebo se nenačetl' : 'v datech modelů není'}, nakreslený je základní díl (Basic).\n`;
  state.animator = state.lib.createAnimator(model);
  const type = state.play === 'melee' ? 'melee' : state.play === 'beam' ? 'laser' : 'projectile';
  const arm = (s) => (slotOf(state.id) === 'arm' && ($('side').value === s || $('side').value === 'both') ? type : null);
  state.animator.setWeapons(arm('armL'), arm('armR'), armSetOf(model.mechType, 'armL'), armSetOf(model.mechType, 'armR'));
  state.pn = PartNodes.create(model, state.table);
  state.fx = new PartFx(scene, sim, { burst() {} });
  state.fx.setSource({ partNodes: [state.pn], partNodesOfMech: () => state.pn, isDrawn: () => true }, () => null, state.models);
  restart();
  placeCamera();
}

function restart() {
  state.t = 0; state.last = -1; state.shots = 0;
  shots.length = 0;
  state.pn?.reset();
  state.fx?.clear();
  mech.harpoon.phase = 0; mech.reactorHeat = 0; mech.aux[0].cooldown = 0; mech.x = 0;
  state.ramp = 0;
}

// ---- script ----------------------------------------------------------------------------------------------------------------
const _v = new THREE.Vector3();
const crossed = (at) => state.last < at && state.t >= at;

function launch(style, x, y, z, vx, vy, vz) {
  shots.push({ style, id: ++state.shots, x, y, z, sx: x, sy: y, sz: z, vx, vy, vz, life: 1.8 });
}

/** One step of the script: arm inputs, mech fields and events at second state.t */
function script(dt) {
  const t = state.t;
  const since = t - HIT;
  for (const inp of state.inputs) {
    Object.assign(inp, createArmInput());
    inp.raise = state.play === 'idle' ? 0 : Math.min(1, t / 0.3);
    if (state.play === 'melee') { inp.interval = 1.2; if (since < 0) inp.swing = Math.max(0, 1 + since / 0.5); else inp.sinceFire = since; if (inp.swing === 0) inp.swing = -1; }
    if (state.play === 'fire') {
      const pair = state.pn?.barrels(0) > 1 || state.pn?.barrels(1) > 1;
      const gap = pair ? 0.35 : 1.5;
      inp.interval = pair ? 0 : gap;
      if (since >= 0) inp.sinceFire = since % (pair && since >= 0.7 ? Infinity : gap);
      if (pair && since >= 0.7) inp.sinceFire = since - 0.35;
    }
    if (state.play === 'beam') inp.beamOn = since >= 0 && since < 2.4;
  }
  if (state.play === 'beam') state.ramp = since >= 0 && since < 2.4 ? Math.min(1, since / 1.8) : 0;
  if (state.play === 'fire' && specOf(state.id)?.orb) {
    for (const at of [HIT, HIT + 1.5]) if (crossed(at)) for (const k of [0, 1]) if (state.pn.point(`orb${k}`, _v)) launch(PROJ_STYLE.ORB, _v.x, _v.y, _v.z, 0, 0, -14);
  }
  if (state.play === 'stomp' && crossed(HIT)) { state.pn.stomp(); state.fx.stomp(0, 0, 0, 15); }
  if (state.play === 'blink' && crossed(HIT)) { state.pn.blink(); state.fx.blink(mech.x, 0, 0, mech.x + BLINK_M, 0, 0); mech.x += BLINK_M; }
  if (state.play === 'heat') mech.reactorHeat = Math.max(0, Math.min(1, t < 4 ? t / 3.5 : 1 - (t - 4) / 1.6));
  if (state.play === 'swarm') {
    if (crossed(HIT)) {
      mech.aux[0].cooldown = 2.6;
      for (let i = 0; i < 6; i++) { state.pn.launchDrone(); const a = (i / 5 - 0.5) * 1.1; launch(PROJ_STYLE.DRONE, 0, 8, 1.4, Math.sin(a) * 14, 5, -Math.cos(a) * 14); }
    }
    mech.aux[0].cooldown = Math.max(0, mech.aux[0].cooldown - dt);
  }
  if (state.play === 'harpoon') {
    const h = mech.harpoon;
    const fly = HARPOON.reach / HARPOON.speed;
    const out = since < 0 ? 0 : since < fly ? since / fly : since < fly + HARPOON.hold ? 1 : Math.max(0, 1 - (since - fly - HARPOON.hold) / fly);
    h.phase = since < 0 || since > 2 * fly + HARPOON.hold ? 0 : since < fly ? 1 : since < fly + HARPOON.hold ? 2 : 3;
    const drag = h.phase === 2 ? (since - fly) * 3 : h.phase === 3 ? HARPOON.hold * 3 : 0;
    h.x = 3 * out; h.y = 7.8 + (HARPOON.height - 7.8) * out; h.z = -2.3 - (HARPOON.reach - drag) * out;
  }
}

function advance(dt) {
  state.last = state.t;
  state.t += dt;
  if (state.t >= LENGTH[state.play]) { if (state.loop) restart(); else { state.t = LENGTH[state.play]; } }
  const { pn, animator, model, fx } = state;
  script(dt);
  const speed = Number($('speed').value);
  model.root.position.x = mech.x;
  animator.setLegLift(pn ? pn.legLift(0) : 0, pn ? pn.legLift(1) : 0);
  animator.update(dt, speed, 0, state.inputs[0], state.inputs[1]);
  const side = $('side').value;
  const arm = slotOf(state.id) === 'arm';
  pn?.update(dt, arm && side !== 'armR' ? state.inputs[0] : null, arm && side !== 'armL' ? state.inputs[1] : null, mech, state.ramp, state.ramp, state.cfg);
  model.root.updateMatrixWorld(true);
  fx.begin(dt);
  fx.cfg = state.cfg;   // the page's level instead of the saved graphics settings
  for (let i = shots.length - 1; i >= 0; i--) {
    const p = shots[i];
    p.life -= dt;
    if (p.life <= 0) { shots.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    _v.set(p.vx, p.vy, p.vz).normalize();
    fx.projectile(p, p.x, p.y, p.z, _v.x, _v.y, _v.z);
  }
  sim.tick++;   // the harpoon's clock: a new state every step
  fx.end();
  grid.position.z = (grid.position.z + speed * dt) % (ANIM_DEV.groundSize / ANIM_DEV.gridDivisions);
}

function text() {
  const pn = state.pn;
  const r = renderer.info.render;
  info.textContent = `${state.note}${state.id}: ${state.play}, t ${state.t.toFixed(2)} / ${LENGTH[state.play]} s (událost v ${HIT} s)\n`
    + (pn ? pn.motions.map((m) => `${m.on ? '•' : '–'} ${m.type} ${m.spec.drive ?? ''} (${m.pairs ? `${m.pairs.length} páry` : m.nodes.length})`).join('\n') : 'tento díl se nehýbe (není v data/partNodes.json nebo nemá své uzly)')
    + `\nvykreslení ${r.calls} volání, ${Math.round(r.triangles / 1000)} tis. trojúhelníků`;
}

let last = performance.now();
let acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(ANIM_DEV.maxFrameDt, (now - last) / 1000) * state.slow;
  last = now;
  if (state.model && state.animator && state.fx) {
    if (!state.paused) { acc += dt; while (acc >= STEP) { acc -= STEP; advance(STEP); } }
    controls.update();
    renderer.render(scene, camera);
    text();
  }
}

/** ?t=…: the script run from 0 to that second in steps of 1/60 s, then still */
function freezeAt(t) {
  state.paused = true;
  $('pause').classList.add('on');
  while (state.t + STEP / 2 < Math.min(t, LENGTH[state.play] - STEP)) advance(STEP);
}

async function checks() {
  document.body.classList.add('checks');
  const parts = Object.keys(state.table.parts);
  const keys = new Map();
  for (const id of parts) for (const side of slotOf(id) === 'arm' ? ['armL', 'armR'] : ['x']) keys.set(`${id}|${side}`, keyOf(id, side));
  await Promise.all([...keys.values()].map((k) => state.models.loadMech(k)));
  const list = runPartNodeChecks({ THREE, PartNodes, PartFx, table: state.table,
    modelOf: (id, slot) => state.models.createMech(keys.get(`${id}|${slotOf(id) === 'arm' ? slot : 'x'}`), ANIM_DEV.teamColor) });
  const bad = list.filter((r) => !r.ok);
  info.textContent = `${bad.length ? `FAIL ${bad.length}` : 'ALL OK'} (${list.length} kontrol)\n\n`
    + list.map((r) => `${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.info ? `  [${r.info}]` : ''}`).join('\n');
  window.steelMenCrew = { ...(window.steelMenCrew ?? {}), partNodes: { list } };
}

async function main() {
  state.models = new ModelLibrary();
  const [catalog, , table, lib] = await Promise.all([state.models.loadCatalog(), state.models.loadV2Data(), loadPartNodeData(), loadAnimLibrary()]);
  if (!catalog || !table || !lib) { info.textContent = 'data se nenačetla (konzole)'; return; }
  Object.assign(state, { table, lib, catalog });
  if (query.get('checks') === '1') { await checks(); return; }
  buildScene();
  const ids = Object.keys(table.parts);
  const asked = query.get('part');
  if (asked && !ids.includes(asked)) ids.push(asked);   // [C182] a still / unknown part gets its line too, never another part instead
  for (const id of ids) $('part').add(new Option(id, id));
  const pick = (id, v, list) => { if (v && list.includes(v)) $(id).value = v; };
  pick('part', asked, ids);
  $('side').value = 'armR';
  pick('side', query.get('side'), ['armL', 'armR', 'both']);
  pick('level', query.get('level'), Object.keys(GRAPHICS.partNodes));
  if (query.get('speed')) $('speed').value = query.get('speed');
  const setLevel = () => { state.cfg = GRAPHICS.partNodes[$('level').value]; };
  const setSpeed = () => { $('speedV').textContent = $('speed').value; };
  setLevel(); setSpeed();
  $('part').addEventListener('change', build);
  $('side').addEventListener('change', build);
  $('level').addEventListener('change', setLevel);
  $('speed').addEventListener('input', setSpeed);
  $('play').addEventListener('click', restart);
  $('loop').addEventListener('click', () => { state.loop = !state.loop; $('loop').classList.toggle('on', state.loop); });
  $('slow').addEventListener('click', () => { state.slow = state.slow === 1 ? 0.2 : 1; $('slow').classList.toggle('on', state.slow !== 1); });
  $('pause').addEventListener('click', () => { state.paused = !state.paused; $('pause').classList.toggle('on', state.paused); });
  $('step').addEventListener('click', () => { state.paused = true; $('pause').classList.add('on'); advance(STEP); });
  $('near').addEventListener('click', () => { state.near = !state.near; $('near').classList.toggle('on', state.near); placeCamera(); });
  $('near').classList.toggle('on', state.near);
  await build();
  const t = Number(query.get('t'));
  if (query.has('t') && t >= 0) freezeAt(t);
  window.steelMenCrew = { ...(window.steelMenCrew ?? {}), partNodes: { state, mech, advance } };
  requestAnimationFrame(frame);
}

main().catch((err) => { info.textContent = String(err?.stack ?? err); console.error(err); });
