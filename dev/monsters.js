// STEEL MEN: Crew - dev page for block C25: the Defense monsters without the arena (own renderer, orbit camera).
//   gallery   every monster type (columns) x the tiers it can get in a game (rows, t1 in front): common types the
//             tiers by wave (not the boss-only ones), each boss the two tiers of its first wave + boss.repeatTiers
//             (C104: 8 types x 7 tiers would not fit the pool of 40); the bosses are the last columns;
//             walking goes back and forth across the cell (the view measures the walk from the drawn movement)
//   stress    40 monsters (the pool) walking around the building, with the portals and the building (hit / destroy);
//             "open portal" steps the open portals (1, 2, ... all, 1) through sim.defense.openPortals / openMask (C24 order)
//   ?type=warden&next=1   [C162] only the candidate model of that type (models/monsters/next/ + monsterShapesNext.js; none now, all eight are in the game), docs/notes/c162-gait.md
//   anim      walk / run (2x the speed) / idle / attack loop / walk + attack cycle / death + respawn loop; "hit" flashes all and splashes
//   graphics  full / reduced / minimal (GRAPHICS.defense): rebuilds the monster view (dispose check)
// The simulation is a real ArenaSim in Defense mode that is never stepped: this page drives the monster states itself.
// Console: window.steelMenCrew.monsters = { sim, view, scene, effects, renderer }.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ARENA_RULES, ARENA_FX, MODEL_DEV } from '../src/config.js';
import { ArenaSim } from '../src/sim/ArenaSim.js';
import { resolveMatch } from '../src/sim/match.js';
import { EV } from '../src/sim/events.js';
import { Rng } from '../src/sim/Rng.js';
import { MONSTER_STATE, spawnMonster } from '../src/sim/monsters.js';
import { stepMonsterPose } from '../src/sim/monsterPose.js';   // [C157] the weak spot follows the drawn pose
import { getRenderSettings, effectScale } from '../src/core/Graphics.js';
import { EffectsView } from '../src/view/EffectsView.js';
import { MonstersView } from '../src/view/MonstersView.js';
import { DefenseSceneView } from '../src/view/DefenseSceneView.js';
import { shapesWithNext, nextType, useCandidate } from './monster-next-lib.js';   // [C162]

// [C162] ?type=warden&next=1 = only this type, drawn by its candidate of models/monsters/next/ (monsterShapesNext.js): walking
// in a circle, its own weak spot and dying time
const QUERY = new URLSearchParams(location.search);
const NEXT_NAME = QUERY.get('next') === '1' ? QUERY.get('type') || 'warden' : '';
const next = { type: -1, ready: false, note: '', ref: null };

const DEV = Object.freeze({
  seed: 'monsters-dev',
  galleryCenter: { x: -60, z: -40 },   // away from the building (0, 0) and the portals
  galleryGap: 3,                       // m between the columns / rows (on top of the widest monster)
  galleryYaw: Math.PI - 0.45,          // facing the camera at +z, turned a little (3/4 view)
  galleryWalkMeters: 6,                // walking in the gallery: back and forth over this length across the cell
  stressCount: 40,
  stressRadius: [22, 70],              // m from the building
  stressBossEvery: 40,                 // one boss in this many
  walkSeconds: 2.4,                    // 'cycle': walking between two attacks
  pauseSeconds: 0.8,                   // 'attack' / 'death': standing between two loops
  hitDamage: 10,
  coreHitShare: 0.12,                  // 'core hit' takes this share of the building HP
  camera: { gallery: { dist: 70, height: 26, targetY: 5 }, stress: { dist: 120, height: 85, targetY: 0 } },
  infoEverySeconds: 0.25,
  runSpeed: 2,                         // [C162] 'run' = this many times the type's speed (the game has no running yet)
  nextRadius: 14,                    // [C162] m: a candidate walks round this circle ...
  nextRoundSeconds: 2.5,             // ... or a wider one: at least this many s of its speed
  nextQueue: { slow: 0.15, seconds: 14 },   // 'queue': its speed goes down to this share and up again within this time (s)
  nextTrot: 0.6,                   // a candidate that gallops at its own speed (gaitAt): 'walk' = this share of it, 'run' = all
  nextCamera: { dist: 2.8, height: 0.9, targetY: 0.45, distMin: 30 },   // times its height; m
});

const canvas = document.getElementById('view');
const bar = document.getElementById('bar');
const info = document.getElementById('info');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MODEL_DEV.maxPixelRatio));
const scene = new THREE.Scene();
scene.background = new THREE.Color(MODEL_DEV.background);
const camera = new THREE.PerspectiveCamera(MODEL_DEV.fovDeg, 1, MODEL_DEV.near, MODEL_DEV.far);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.minDistance = MODEL_DEV.orbitMinDistance;
controls.maxDistance = MODEL_DEV.orbitMaxDistance;
scene.add(new THREE.HemisphereLight(MODEL_DEV.hemiSky, MODEL_DEV.hemiGround, MODEL_DEV.hemiIntensity));
const sun = new THREE.DirectionalLight(MODEL_DEV.sunColor, MODEL_DEV.sunIntensity);
sun.position.set(MODEL_DEV.sunDir.x, MODEL_DEV.sunDir.y, MODEL_DEV.sunDir.z).multiplyScalar(MODEL_DEV.far / 10);
scene.add(sun);
const groundGeo = new THREE.PlaneGeometry(MODEL_DEV.far, MODEL_DEV.far);
const groundMat = new THREE.MeshLambertMaterial({ color: MODEL_DEV.groundColor });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---- state -------------------------------------------------------------------------------------------------------------
let sim = null;
let effects = null;
let view = null;          // MonstersView
let defScene = null;      // DefenseSceneView (portals + building)
const rng = new Rng(DEV.seed);
const st = { spots: false, layout: 'gallery', anim: 'cycle', acc: 0, last: 0, infoAt: 0, fps: 0, frames: 0, fpsAt: 0 };
const demo = [];          // per pool slot: { t: s in the current phase, phase: 'walk'|'idle'|..., angle, r }  (stress)
const buttons = { layout: {}, anim: {}, tier: {} };

const load = async (p) => {
  const res = await fetch(p);
  if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`);
  return res.json();
};

function addButton(label, onClick, group = null, key = null) {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('click', onClick);
  bar.appendChild(b);
  if (group) buttons[group][key] = b;
  return b;
}
function addSep() { const s = document.createElement('span'); s.className = 'sep'; bar.appendChild(s); }
function mark(group, key) { for (const [k, b] of Object.entries(buttons[group])) b.classList.toggle('on', k === key); }

// ---- views -------------------------------------------------------------------------------------------------------------
function buildViews() {
  view = new MonstersView(scene, sim, NEXT_NAME ? { effects, rng, shapes: shapesWithNext() } : { effects, rng });
  next.ready = false;
  if (st.spots) view.showWeakSpots(true);
  defScene = new DefenseSceneView(scene, sim, { effects, rng });
}
function disposeViews() {
  view?.dispose(); view = null;
  defScene?.dispose(); defScene = null;
}

/** Graphics tier of the Defense view: a dev shortcut into the live render settings (the game sets it via the settings) */
function setTier(tier) {
  if (st.disposed) return;
  getRenderSettings().effectDensity = tier;
  mark('tier', tier);
  disposeViews();
  buildViews();
}

// ---- monsters ----------------------------------------------------------------------------------------------------------
function clearMonsters() {
  for (const m of sim.monsters.list) m.active = false;
  sim.monsters.active = 0;
  sim.defense.alive = 0;
  sim.defense.bossAlive = 0;
  demo.length = 0;
}

function add(type, tier, x, z, yaw, angle = 0, r = 0) {
  const slot = spawnMonster(sim, type, tier, x, z, yaw, -1);
  // gallery: cx / cz = cell centre, yaw0 = facing there, s = position along it (-L/2..L/2), dir = +1 out / -1 back
  if (slot >= 0) demo[slot] = { t: 0, phase: 'walk', angle, r, cx: x, cz: z, yaw0: yaw, s: 0, dir: 1 };
  return slot;
}

/** Tier indices of the common tiers (by wave, not boss-only) */
function commonTiers(def) {
  const out = [];
  def.tiers.forEach((tr, k) => { if (!tr.bossOnly) out.push(k); });
  return out;
}

/**
 * C104: tier indices a type can get in a game. Common type: every common tier. Boss: the tier of its first boss wave
 * and the one below it (src/sim/defense.js pickTier: lowerTierChance), then boss.repeatTiers (repeat passes).
 */
function typeTiers(def, typeIndex) {
  const k = def.boss.types.indexOf(typeIndex);
  if (!def.types[typeIndex].boss || k < 0) return commonTiers(def);
  const wave = def.boss.every * (k + 1);
  const reached = commonTiers(def).filter((ti) => def.tiers[ti].fromWave <= wave);
  const out = reached.slice(-2);   // the wave's tier and the lower one
  for (const ti of def.boss.repeatTiers) if (!out.includes(ti)) out.push(ti);
  return out;
}

function buildGallery() {
  clearMonsters();
  const def = sim.world.defense;
  const types = def.types;
  const width = types.reduce((w, t) => Math.max(w, t.radius * 2), 0) + DEV.galleryGap;
  const lines = ['columns (left -> right):'];
  let x = 0;
  const cols = types.map((t) => { const cx = x + t.radius; x += t.radius * 2 + DEV.galleryGap; return cx; });
  const offX = DEV.galleryCenter.x - (x - DEV.galleryGap) / 2;
  const offZ = DEV.galleryCenter.z - ((def.tiers.length - 1) * width) / 2;
  const tierName = (ti) => def.tiers[ti].view ?? ti;
  let missing = 0;
  types.forEach((t, i) => {
    const tiers = typeTiers(def, i);
    lines.push(`  ${t.id.padEnd(16)} r ${t.radius} m  h ${t.height} m  ${t.attack.kind}${t.attack.area ? ' area' : ''}${t.boss ? '  BOSS' : ''}  family ${t.view?.family ?? '-'}  tiers ${tiers.map(tierName).join(' ')}`);
    for (const k of tiers) if (add(i, k, offX + cols[i], offZ + k * width, DEV.galleryYaw) < 0) missing++;
  });
  lines.push(`rows (back -> front): ${def.tiers.map((tr, k) => tierName(k)).join(', ')} (empty cell = a tier the type never gets)`);
  if (missing > 0) lines.push(`!! ${missing} monsters did not fit the pool (${sim.monsters.list.length})`);
  st.galleryText = lines.join('\n');
  setCamera('gallery');
}

/** [C162] Only the candidate, in the tier of its first boss wave */
function buildNext() {
  clearMonsters();
  const def = sim.world.defense, t = def.types[next.type], c = DEV.galleryCenter, cam = DEV.nextCamera;
  const slot = add(next.type, typeTiers(def, next.type)[0], c.x, c.z, DEV.galleryYaw);
  if (slot >= 0) demo[slot].round = 0;
  st.galleryText = `candidate ${t.id}  r ${t.radius} m  h ${t.height} m  speed ${t.speed} m/s  ${next.note}`;
  camera.position.set(c.x, cam.height * t.height, c.z + Math.max(cam.distMin, cam.dist * t.height));
  controls.target.set(c.x, cam.targetY * t.height, c.z);
  controls.update();
}
/**
 * [C162] The camera goes along with the candidate (its circle at full speed is wider than the view): target and camera move by
 * as much as the monster moved, the user's turn and zoom stay
 */
function followNext(alpha) {
  if (next.type < 0) return;
  const m = sim.monsters.list.find((q) => q.active);
  if (!m) return;
  const x = m.prevX + (m.x - m.prevX) * alpha, z = m.prevZ + (m.z - m.prevZ) * alpha;
  const dx = x - controls.target.x, dz = z - controls.target.z;
  controls.target.x += dx; controls.target.z += dz;
  camera.position.x += dx; camera.position.z += dz;
}
/** [C162] How fast a candidate goes against its own speed */
function nextPace(type) {
  if (st.anim === 'game speed') return 1;   // exactly as it goes in the game when nothing is in its way
  if (st.anim === 'queue') {
    const q = DEV.nextQueue;
    return q.slow + (1 - q.slow) * (0.5 + 0.5 * Math.cos((sim.tick * sim.dt * Math.PI * 2) / q.seconds));
  }
  const at = shapesWithNext()[type.view.family].anim.animal?.gaitAt;
  const gallops = Array.isArray(at) && at[0] < 1;   // it runs / gallops at its own speed
  return st.anim === 'run' ? (gallops ? 1 : DEV.runSpeed) : st.anim === 'walk' && gallops ? DEV.nextTrot : 1;
}
/** [C162] How fast it goes now, in which gait (monsterPose.js stepPace) */
function nextSpeedText() {
  const m = sim.monsters.list.find((q) => q.active);
  if (!m || !m.ps) return '';
  const limbs = view.typeModel[m.type]?.limbs;
  const gait = limbs?.quad ? `   gait ${['walk', 'trot', 'gallop'][m.ps.gear]}` : limbs?.biped?.gears ? `   gait ${['walk', 'run'][m.ps.gear]}` : '';
  return `now ${m.ps.speed.toFixed(1)} m/s = ${Math.round((100 * m.ps.speed) / m.speed)} % of its speed in the game${gait}`;
}
/** [C162] Its model has just been loaded: weak spot and pose of the new body */
function nextLoaded() {
  if (next.type < 0 || next.ready || !view.typeModel[next.type]) return;
  next.ready = true;
  const list = useCandidate(sim, view, next.type, next.ref);
  next.note = `weakSpots ${JSON.stringify(list)}`;
  setLayout(st.layout);
}

function buildStress() {
  clearMonsters();
  const def = sim.world.defense;
  const normal = [];
  const bosses = [];
  def.types.forEach((t, i) => (t.boss ? bosses : normal).push(i));
  const n = Math.min(DEV.stressCount, sim.monsters.list.length);
  for (let i = 0; i < n; i++) {
    const boss = bosses.length > 0 && i % DEV.stressBossEvery === 0;
    const type = boss ? bosses[rng.int(bosses.length)] : normal[rng.int(normal.length)];
    const tiers = typeTiers(def, type);   // C104: a common type never gets a boss-only tier
    const tier = tiers[rng.int(tiers.length)];
    const angle = rng.angle();
    const r = rng.range(DEV.stressRadius[0], DEV.stressRadius[1]);
    const c = sim.core;
    add(type, tier, c.x + Math.cos(angle) * r, c.z + Math.sin(angle) * r, 0, angle, r);
  }
  st.galleryText = `stress: ${n} monsters walking around the building`;
  setCamera('stress');
}

function setLayout(name) {
  st.layout = name;
  mark('layout', name);
  if (next.type >= 0) buildNext();   // [C162]
  else if (name === 'gallery') buildGallery(); else buildStress();
  view?.reset();
  dispatchEvents();
}

function setCamera(name) {
  const c = DEV.camera[name];
  const tx = name === 'gallery' ? DEV.galleryCenter.x : sim.core.x;
  const tz = name === 'gallery' ? DEV.galleryCenter.z : sim.core.z;
  camera.position.set(tx, c.height, tz + c.dist);
  controls.target.set(tx, c.targetY, tz);
  controls.update();
}

function setAnim(name) {
  st.anim = name;
  mark('anim', name);
  for (let slot = 0; slot < demo.length; slot++) {
    const d = demo[slot];
    const m = sim.monsters.list[slot];
    if (!d || !m.active) continue;
    if (m.state === MONSTER_STATE.DYING) respawn(m);
    d.t = 0; d.phase = 'walk';
    m.state = MONSTER_STATE.WALK; m.timer = 0;
  }
}

function respawn(m) {
  m.id = sim.monsters.nextId++;
  m.alive = true;
  m.state = MONSTER_STATE.WALK; m.timer = 0;
  m.hp = m.maxHp;
  m.spawnTick = sim.tick;
  m.hitTick = -1;
  const e = sim.events.push(EV.MONSTER_SPAWN, m.slot, m.type, m.tier, m.x, 0, m.z);
  if (e) { e.d = -1; e.u = m.id; e.v = m.boss ? 1 : 0; }
}

function kill(m) {
  m.alive = false;
  m.state = MONSTER_STATE.DYING;
  m.timer = view.dyingSec[m.type];   // [C162] = sim.rules.defense.dyingSeconds but for a candidate
  const e = sim.events.push(EV.MONSTER_KILLED, m.slot, m.type, m.tier, m.x, 0, m.z);
  if (e) { e.d = -1; e.u = m.id; e.v = m.boss ? 1 : 0; }
}

function hitAll() {
  for (const m of sim.monsters.list) {
    if (!m.active || !m.alive) continue;
    m.hitTick = sim.tick;
    const e = sim.events.push(EV.HIT_MONSTER, m.slot, m.type, DEV.hitDamage, m.x, m.height * 0.6, m.z);
    if (e) { e.d = -1; e.u = m.id; }
  }
  dispatchEvents();
}

/** Next state of the attack sequence (windup -> attack -> recover); false when the sequence is over */
function nextAttackState(m, type) {
  const R = sim.rules.defense;
  if (m.state === MONSTER_STATE.WINDUP) { m.state = MONSTER_STATE.ATTACK; m.timer = R.strikeSeconds; return true; }
  if (m.state === MONSTER_STATE.ATTACK) { m.state = MONSTER_STATE.RECOVER; m.timer = type.attack.recover; return true; }
  return false;
}

function startWindup(m, type) {
  m.state = MONSTER_STATE.WINDUP;
  m.timer = type.attack.windup;
}

/** One fixed step of the demo: states, timers and the walk (around the building in 'stress', across the cell in 'gallery') */
function tick() {
  const dt = sim.dt;
  sim.tick++;
  const types = sim.world.defense.types;
  const list = sim.monsters.list;
  for (let slot = 0; slot < list.length; slot++) {
    const m = list[slot];
    const d = demo[slot];
    if (!m.active || !d) continue;
    const type = types[m.type];
    m.prevX = m.x; m.prevZ = m.z; m.prevYaw = m.yaw;
    d.t += dt;
    if (m.timer > 0) m.timer = Math.max(0, m.timer - dt);
    let walking = false;
    switch (st.anim) {
      case 'walk': case 'run': case 'game speed': case 'queue': walking = true; break;
      case 'idle': break;
      case 'attack':
        if (m.state === MONSTER_STATE.WALK) { if (d.t >= DEV.pauseSeconds) startWindup(m, type); }
        else if (m.timer <= 0 && !nextAttackState(m, type)) { m.state = MONSTER_STATE.WALK; d.t = 0; }
        break;
      case 'cycle':
        if (m.state === MONSTER_STATE.WALK) { walking = true; if (d.t >= DEV.walkSeconds) startWindup(m, type); }
        else if (m.timer <= 0 && !nextAttackState(m, type)) { m.state = MONSTER_STATE.WALK; d.t = 0; }
        break;
      case 'death':
        if (m.state === MONSTER_STATE.WALK) { if (d.t >= DEV.pauseSeconds) kill(m); }
        else if (m.timer <= 0) { respawn(m); d.t = 0; }
        break;
      default: break;
    }
    if (!walking) continue;
    const speed = m.speed * (d.round !== undefined ? nextPace(type) : st.anim === 'run' ? DEV.runSpeed : 1);
    if (d.round !== undefined) {     // [C162] a candidate: round a circle that starts and ends where it stands
      d.round += (speed * dt) / Math.max(DEV.nextRadius, DEV.nextRoundSeconds * m.speed);
      m.yaw = d.yaw0 + d.round;
      m.x -= Math.sin(m.yaw) * speed * dt; m.z -= Math.cos(m.yaw) * speed * dt;
      continue;
    }
    if (st.layout === 'stress') {   // around the building, counter-clockwise; facing the walk direction
      d.angle += (speed * dt) / Math.max(1, d.r);
      const c = sim.core;
      m.x = c.x + Math.cos(d.angle) * d.r;
      m.z = c.z + Math.sin(d.angle) * d.r;
      const vx = -Math.sin(d.angle), vz = Math.cos(d.angle);
      m.yaw = Math.atan2(-vx, -vz);   // forward = (-sin yaw, -cos yaw)
    } else {                         // back and forth across its cell, turning at the ends
      const half = DEV.galleryWalkMeters / 2;
      d.s += d.dir * speed * dt;
      if (d.s > half) { d.s = half; d.dir = -1; }
      else if (d.s < -half) { d.s = -half; d.dir = 1; }
      m.yaw = d.dir > 0 ? d.yaw0 : d.yaw0 + Math.PI;
      m.x = d.cx - Math.sin(d.yaw0) * d.s;   // forward = (-sin yaw, -cos yaw)
      m.z = d.cz - Math.cos(d.yaw0) * d.s;
    }
  }
  for (const m of list) if (m.active) stepMonsterPose(sim, m, dt);   // [C157] as the end of monsters.js stepMonsters
  dispatchEvents();
}

function dispatchEvents() {
  const ev = sim.events;
  for (let i = 0; i < ev.count; i++) {
    const e = ev.list[i];
    view?.onEvent(e);
    defScene?.onEvent(e);
  }
  ev.clear();
}

// ---- portals (C24 opens them one by one: sim.defense.openPortals / portalOrder / openMask, read by portalState.js) ---
/** One more portal open in the simulation's opening order per click; after the last, back to one */
function openNextPortal() {
  const d = sim.defense;
  const n = sim.world.defense.portals.length;
  const order = Array.isArray(d.portalOrder) ? d.portalOrder : sim.world.defense.portals.map((p, i) => i);
  const open = Number.isFinite(d.openPortals) ? d.openPortals : n;
  d.openPortals = open >= n ? 1 : open + 1;
  let mask = 0;
  for (let j = 0; j < d.openPortals; j++) mask |= 1 << order[j];
  d.openMask = mask;
}

// ---- building ----------------------------------------------------------------------------------------------------------
function coreHit() {
  const c = sim.core;
  if (!c.alive) return;
  const dmg = c.maxHp * DEV.coreHitShare;
  c.hp = Math.max(0, c.hp - dmg);
  c.hitTick = sim.tick;
  sim.events.push(EV.CORE_HIT, Math.floor(c.hp), -1, dmg, c.x, c.h * 0.7, c.z + c.d / 2);
  if (c.hp <= 0) { c.alive = false; c.destroyedTick = sim.tick; sim.events.push(EV.CORE_DESTROYED, 1, 0, 0, c.x, c.h / 2, c.z); }
  dispatchEvents();
}
function coreReset() {
  const c = sim.core;
  c.hp = c.maxHp; c.alive = true; c.hitTick = -1; c.destroyedTick = -1;
  defScene?.reset();
}

// ---- loop ----------------------------------------------------------------------------------------------------------------
function frame(now) {
  if (st.disposed) return;   // the views are gone: stop the loop
  requestAnimationFrame(frame);
  const dt = st.last ? Math.min(0.25, (now - st.last) / 1000) : 0;
  st.last = now;
  st.acc += dt;
  nextLoaded();
  while (st.acc >= sim.dt) { tick(); st.acc -= sim.dt; }
  const alpha = st.acc / sim.dt;
  followNext(alpha);   // [C162]
  controls.update();
  camera.updateMatrixWorld();
  view.update(dt, alpha, camera, false);
  defScene.update(dt, false);
  effects.update(dt, alpha);
  renderer.render(scene, camera);
  st.frames++;
  if (now - st.fpsAt >= 1000) { st.fps = (st.frames * 1000) / (now - st.fpsAt); st.frames = 0; st.fpsAt = now; }
  if (now >= st.infoAt) { st.infoAt = now + DEV.infoEverySeconds * 1000; showInfo(); }
}

function showInfo() {
  const r = renderer.info.render;
  const g = getRenderSettings();
  info.textContent = [
    `draw calls ${r.calls}   triangles ${r.triangles}   monsters active ${sim.monsters.active}  drawn ${view.drawn}   ` +
      `graphics ${g.effectDensity}   ${st.fps.toFixed(0)} FPS`,
    `building ${Math.round(sim.core.hp)} / ${sim.core.maxHp}${sim.core.alive ? '' : '  DESTROYED'}   anim ${st.anim}`,
    st.galleryText ?? '',
    ...(next.type >= 0 ? [nextSpeedText()] : []),   // [C162]
  ].join('\n');
}

// ---- start ---------------------------------------------------------------------------------------------------------------
async function start() {
  const [balance, defense, arena] = await Promise.all([
    load('../data/balance.json'), load('../data/defense.json'), load('../data/arenas/defense.json'),
  ]);
  const bal = { ...balance, defense };
  sim = new ArenaSim({ balance: bal, arena, match: resolveMatch(bal, 'defense', { allies: 0 }), rules: ARENA_RULES, seed: DEV.seed });
  if (!sim.monsters) throw new Error('the simulation has no Defense (sim.monsters)');
  effects = new EffectsView(scene, sim, ARENA_FX, effectScale(), rng);
  if (NEXT_NAME) {   // [C162]
    next.type = nextType(sim.world.defense.types, NEXT_NAME);
    if (next.type < 0) throw new Error(`no candidate for type "${NEXT_NAME}" in src/view/assets/monsterShapesNext.js`);
    const file = shapesWithNext()[sim.world.defense.types[next.type].view.family].model.file;
    const meta = await load(`../models/monsters/${file}.json`).catch(() => null);
    next.ref = meta?.weakRef ?? null;
    next.note = meta ? 'loading the model...' : `MISSING: models/monsters/${file}.glb + .json (block C162, model session): a stand-in is drawn`;
  }
  buildViews();

  addButton('gallery', () => setLayout('gallery'), 'layout', 'gallery');
  addButton('stress 40', () => setLayout('stress'), 'layout', 'stress');
  addSep();
  for (const a of [...(NEXT_NAME ? ['game speed', 'queue'] : []), 'walk', 'run', 'idle', 'attack', 'cycle', 'death']) addButton(a, () => setAnim(a), 'anim', a);
  addButton('hit', hitAll);
  addButton('weak spots', () => { st.spots = !st.spots; view.showWeakSpots(st.spots); });   // [C162]
  addSep();
  for (const t of ['full', 'reduced', 'minimal']) addButton(t, () => setTier(t), 'tier', t);
  addSep();
  addButton('core hit', coreHit);
  addButton('core reset', coreReset);
  addButton('open portal', openNextPortal);
  addButton('dispose', () => {   // everything out of the scene: the info line shows what is left (lights + ground)
    if (st.disposed) return;
    st.disposed = true;
    disposeViews();
    effects.dispose();
    renderer.render(scene, camera);
    info.textContent = `after dispose: scene children ${scene.children.length} (lights + ground = 3), ` +
      `geometries ${renderer.info.memory.geometries}, textures ${renderer.info.memory.textures}. Reload the page.`;
  });

  mark('tier', getRenderSettings().effectDensity);
  setLayout('gallery');
  setAnim('cycle');
  window.steelMenCrew = { ...(window.steelMenCrew ?? {}), monsters: { sim, get view() { return view; }, get scene() { return defScene; }, effects, renderer } };
  requestAnimationFrame((now) => { st.last = now; st.fpsAt = now; frame(now); });
}

start().catch((err) => { info.textContent = `error: ${err.message}\n${err.stack ?? ''}`; console.error(err); });
