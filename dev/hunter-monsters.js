// STEEL MEN: Crew - dev page of block C132: the Monster Hunter giants one at a time (tabs; the five C122 / C132 monsters
// first, gold edge), orbit camera, the light of the isle (MAP_PLANETS.venus + MAP_SETTINGS.acid_sea look), sand and the
// shallow water ring of the isle. The real MonstersView + EffectsView (textures, death pose, fluid, flash) - no copy.
//   still (the rest pose, nothing moves at all: no breathing, no glances) /
//   idle / walk / wind-up (held) / attack (bite loop) / leap (crouch, flight, landing)   - the states, driven by this page
//   hit (fluid) / weak spot hit / fire (a hit every few ticks: the colour-loss check of PLAN 2026-12-15)
//   death (ARENA_DEFENSE.hunter.dyingSeconds, then the monster comes back) / place: land or shallow water
//   tier (data tiers) / LOD auto, 0, 1 / graphics full, reduced, minimal (rebuilds the views: texture size) / weak spots
//   [C153] walk speed (slider, share of the type's speed), circle (an endless walk), turn on the spot (slider deg/s), slow
//   motion 0.25x, camera from the side / the front (follows the monster), bones + footfalls: lines of the drawn bones,
//   rings = the feet of the jointed walk (green = standing, orange = swinging), small grey rings = the last footfalls
//   (a standing foot's ring must stay in place). Families without the jointed walk show the bones only.
//   [C156] roll (curl up, a straight, open, loop) / roll with a crash: the signature 'roll' with the times and the speed of
//   data/hunter.json, whether it is enabled there or not; types without it stand. A rolling family without anim.curl gets the
//   trial pose of the test (CURL_T.pose; the info line says so). 'smrt 1x' and the hits work in the middle of the roll.
//   [C158] own moves (loops): bite, bite + holding a downed mech, ranged attack, special move (second head, tail strike, pull,
//   burrow, dive, roll - enabled in the data or not), tail (Skimmer only); a type without the move stands, the info line says
//   which moves are drawn with the family's own animation. The pull catches an invisible mech.
//   [C163] hive_drone = the hive's swarm flyer: it never stands or walks. This page leads the flyers of the simulation's pool
//   (sim.monsters.fx.flyers) and the game's own drawing shows them (src/view/HunterFlyers.js), enlarged to DEV.drone.height:
//   flight round (climbing and sinking), hovering, the strike (at an invisible mech), shot down, the whole pool at once. Buttons
//   of walking animals are hidden for it and its own for the others.
// The simulation is a real ArenaSim in Monster Hunter mode (isle, no wave ever starts) that is never stepped: this page
// sets the monster's state and timer itself. Console: window.steelMenCrew.hunterMonsters = { sim, view, effects, ... }.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ARENA_RULES, ARENA_FX, MODEL_DEV, MAP_PLANETS, MAP_SETTINGS, MAP_WATER } from '../src/config.js';
import { ArenaSim } from '../src/sim/ArenaSim.js';
import { resolveMatch } from '../src/sim/match.js';
import { EV, EV_FLAG } from '../src/sim/events.js';
import { Rng } from '../src/sim/Rng.js';
import { MONSTER_STATE, spawnMonster } from '../src/sim/monsters.js';
import { stepMonsterPose } from '../src/sim/monsterPose.js';   // [C157] the weak spot follows the drawn pose
import { HUNT_ATTACK, SIG_KIND } from '../src/sim/defenseWorld.js';
import { weakSpotCenter } from '../src/sim/raycast.js';
import { getRenderSettings, effectScale } from '../src/core/Graphics.js';
import { EffectsView } from '../src/view/EffectsView.js';
import { MonstersView } from '../src/view/MonstersView.js';
import { MONSTER_SHAPES, MONSTER_BONES } from '../src/view/assets/monsterShapes.js';   // [C132 QA D1] which file a family loads
import { MAX_LEGS } from '../src/view/monsterGait.js';   // [C153]
import { curlPoint, PIECE } from '../src/view/monsterCurl.js';   // [C156]
import { SIG, RFX, RSIG } from '../src/sim/monsterSig.js';
import { deepRadiusAt, shoreRadiusAt } from '../src/sim/barriers.js';   // [C159] the isle's coast
import { CURL_T } from './monster-gait-test.js';          // the trial anim.curl
import { movesOf } from './monster-moves-lib.js';         // [C158] the phases of every move with the data's times
import { MOVE } from '../src/sim/monsterMoves.js';

const DEV = Object.freeze({
  seed: 'hunter-monsters-dev',
  newTypes: ['scythe', 'leaper', 'lurer', 'burrower', 'abyssal'],   // C122 / C132: first tabs
  drone: { height: 6, radius: 6.94 },   // the hive's flyer, enlarged to look at (radius = height x the model's footprint)
  // [C163] how this page leads it: m over the ground, the circle (radius, m up and down, waves per turn), attack run from this
  // far, seconds between two runs, before it is shot down and before the next one comes; the pool: rings this far apart
  air: { up: 11, radius: 14, wave: 3, waves: 2, runMeters: 34, pauseSeconds: 1.2, downAfter: 2, backAfter: 5.5, ringStep: 5, rings: 3, camShare: 2.2 },
  mechsAt: -400,                 // z: the mechs stand out of the way
  never: 1e6,                   // s: no wave starts by itself
  landAt: { x: 0, z: 40 },        // on the sand (the isle's buildings stand ~94 m out on the axes)
  waterShare: 0.5,                // in the shallows: this share of the way from the shore to the deep water
  yaw: Math.PI * 0.8,             // facing the camera at +z, turned a little (3/4 view)
  walkMeters: 24,                 // walking back and forth over this length
  // [C153]
  circleMeters: 30,               // radius of the endless walk
  walkShare: { min: 0.05, max: 1, step: 0.05, start: 1 },      // slider: share of the type's speed
  turnDeg: { min: 10, max: 260, step: 10, start: 60 },         // slider: turning on the spot, deg per s
  slowMotion: 0.25,
  viewDistShare: 2.6, viewHeightShare: 0.4,                    // side / front camera: x the monster height
  footRing: { inner: 0.6, segments: 20, sizeShare: 0.045, printShare: 0.6, lift: 0.06 },   // ring size x the height; m over the ground
  prints: 48,                     // how many past footfalls stay drawn
  colors: { bone: 0x35e0ff, stand: 0x46e05a, swing: 0xff9a2e, print: 0x555a5f },
  leapMeters: 22,                 // a leap covers this
  rollMeters: 56, crashMeters: 34,   // [C156] a roll covers this; the crash comes after this
  pullFromShare: 0.6, pullToShare: 1.2,   // [C158] the tentacles catch at this share of their range, drag to this x the radius
  settleSeconds: 1.5,            // 'still': the new monster grows and puts its feet down, then nothing moves
  pauseSeconds: 0.9,              // standing between two loops (attack / wind-up / leap)
  deathPauseSeconds: 1.5,         // after the death, before it comes back
  fireEveryTicks: 3,              // 'fire': a hit this often (beams hit every tick, rapid fire every 2-4)
  camDistShare: 2.3, camHeightShare: 0.9, camTargetShare: 0.45,   // x the monster height
  groundSize: 1200, groundColor: 0xb8a66e,   // the isle's sand (MAP_SETTINGS.acid_sea sand surface)
  waterSegments: 96,
  infoEverySeconds: 0.25,
});

const canvas = document.getElementById('view');
const tabs = document.getElementById('tabs');
const bar = document.getElementById('bar');
const info = document.getElementById('info');

const look = { ...MAP_PLANETS.venus.look, ...MAP_SETTINGS.acid_sea.look };
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MODEL_DEV.maxPixelRatio));
const scene = new THREE.Scene();
scene.background = new THREE.Color(look.background);
scene.fog = new THREE.Fog(look.background, look.fogNear, look.fogFar);
const camera = new THREE.PerspectiveCamera(MODEL_DEV.fovDeg, 1, MODEL_DEV.near, MODEL_DEV.far);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
const hemi = new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiIntensity);
const sun = new THREE.DirectionalLight(look.sunColor, look.sunIntensity);
sun.position.set(look.sunDir.x, look.sunDir.y, look.sunDir.z).normalize().multiplyScalar(500);
scene.add(hemi, sun);
const groundGeo = new THREE.PlaneGeometry(DEV.groundSize, DEV.groundSize).rotateX(-Math.PI / 2);
const groundMat = new THREE.MeshLambertMaterial({ color: DEV.groundColor });
scene.add(new THREE.Mesh(groundGeo, groundMat));
let waterGeo = null;
let waterMat = null;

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
let view = null;
const rng = new Rng(DEV.seed);
const st = { type: 0, tier: 0, anim: 'idle', wet: false, fire: false, weak: false, lod: -1,
  speedShare: DEV.walkShare.start, turnDeg: DEV.turnDeg.start, slow: false, bones: false, cam: 'free', camYaw: 0,   // [C153]
  move: null, moveOf: '', step: -1, went: false,   // [C158] the move being played, its step, whether it walked away
  next: false, walkOnly: [], airOnly: [],   // [C163] a flyer takes off now; buttons shown only for the walking animals / only for the flyer
  trial: new Set(),  // [C156] families rolling with the trial pose
  slot: -1, t: 0, s: 0, dir: 1, leapFrom: null, acc: 0, last: 0, infoAt: 0, fps: 0, frames: 0, fpsAt: 0, disposed: false };
const groups = { type: {}, anim: {}, tier: {}, lod: {}, gfx: {}, place: {}, cam: {} };

const load = async (p) => {
  const res = await fetch(p);
  if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`);
  return res.json();
};

function button(parent, label, onClick, group = null, key = null, cls = '') {
  const b = document.createElement('button');
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click', onClick);
  parent.appendChild(b);
  if (group) groups[group][key] = b;
  return b;
}
function sep(parent) { const s = document.createElement('span'); s.className = 'sep'; parent.appendChild(s); }
function label(parent, text) { const s = document.createElement('span'); s.className = 'lbl'; s.textContent = text; parent.appendChild(s); }
/** [C153] Slider with its value behind the label */
function slider(parent, text, range, unit, onInput) {   // returns its two elements
  const s = document.createElement('span');
  s.className = 'lbl';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = range.min; input.max = range.max; input.step = range.step; input.value = range.start;
  const show = () => { s.textContent = `${text} ${input.value}${unit}`; };
  input.addEventListener('input', () => { onInput(Number(input.value)); show(); });
  show();
  parent.append(s, input);
  return [s, input];
}
function mark(group, key) { for (const [k, b] of Object.entries(groups[group])) b.classList.toggle('on', k === String(key)); }

// ---- views -------------------------------------------------------------------------------------------------------------
function buildViews() {
  effects = new EffectsView(scene, sim, ARENA_FX, effectScale(), rng);
  view = new MonstersView(scene, sim, { effects, rng });
  view.forceLod = st.lod;
  if (st.weak) view.showWeakSpots(true);
  const w = swarm();   // [C163]
  if (w) { w.height = DEV.drone.height; w.forceLod = st.lod; if (isDrone()) w.load(); }
  // [C132 QA D1] the monster is drawn only once its GLB (and textures) arrived, not as the placeholder boxes before:
  // MonstersView's own handler on the same lease promise runs first, so typeModel is set when this one runs
  const v = view;
  st.loaded = new Set();
  for (const t of def().types) {
    const file = MONSTER_SHAPES[t.view?.family]?.model?.file;
    if (file) v.models.load(file).then(() => { if (view === v) st.loaded.add(file); });
  }
}

/** [C132 QA D1] The current type's model is there (or the type has none / it failed: then the procedural shape) */
function modelReady() {
  if (isDrone()) return swarm()?.ready ?? false;   // [C163]
  const file = MONSTER_SHAPES[typeOf().view?.family]?.model?.file;
  return !file || st.loaded.has(file);
}
function disposeViews() {
  view?.dispose(); view = null;
  effects?.dispose(); effects = null;
}

// ---- [C153] bones and footfalls ----------------------------------------------------------------------------------------
const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _col = new THREE.Color();
const _bent = [0, 0];
/** Lines of the drawn bones (read from the model's bone texture: exactly what the shader gets) + rings of the feet */
class GaitOverlay {
  constructor() {
    const max = (MONSTER_BONES.length + MAX_LEGS) * 2;
    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.lineMat = new THREE.LineBasicMaterial({ color: DEV.colors.bone, depthTest: false, transparent: true });
    this.lines = new THREE.LineSegments(this.lineGeo, this.lineMat);
    const F = DEV.footRing;
    this.ringGeo = new THREE.RingGeometry(F.inner, 1, F.segments).rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({ depthTest: false, transparent: true });
    this.rings = new THREE.InstancedMesh(this.ringGeo, this.ringMat, MAX_LEGS + DEV.prints);
    for (const o of [this.lines, this.rings]) { o.frustumCulled = false; o.renderOrder = 1000; scene.add(o); }
    this.pivots = MONSTER_BONES.map(() => new THREE.Vector3());
    this.prints = [];                          // [x, z] of the last footfalls
    this.stood = new Uint8Array(MAX_LEGS);
    this.clear();
  }

  clear() { this.prints.length = 0; this.stood.fill(1); this.rings.count = 0; this.lineGeo.setDrawRange(0, 0); }

  update() {
    const m = monster();
    const fam = view?.typeModel[st.type];
    if (!m || !m.active || !fam || !modelReady()) { this.rings.count = 0; this.lineGeo.setDrawRange(0, 0); return; }
    const md = fam.model;
    const off = m.slot * md.texBones * 16;
    const pos = this.lineGeo.attributes.position;
    let n = 0;
    const line = (a, b) => { pos.setXYZ(n++, a.x, a.y, a.z); pos.setXYZ(n++, b.x, b.y, b.z); };
    // [C156] curled up: the bones are in unit space, bent and moved by the root as in the shader (MonstersView monCurlUp)
    const root = off + md.curlSlot * 16;
    const bend = fam.curl ? md.data[root + 16] : 0;
    const at = (bone, p, out) => {
      out.set(p[0], p[1], p[2]).applyMatrix4(_mat.fromArray(md.data, off + bone * 16));
      if (!(bend > 0)) return out;
      const C = fam.curl;
      curlPoint(C, bend, 1 / view.widthModel[m.type], out.y, out.z, C.py[bone], C.pz[bone], C.kind[bone], _bent);
      const side = C.kind[bone] === PIECE.LEG ? 1 + (C.legSide - 1) * bend : 1;
      return out.set(out.x * side, _bent[0], _bent[1]).applyMatrix4(_mat.fromArray(md.data, root));
    };
    const body = MONSTER_BONES.indexOf('body');
    for (const bn of fam.bones) at(bn.index, bn.at, this.pivots[bn.index]);
    for (const bn of fam.bones) if (bn.index !== body) line(this.pivots[bn.parent >= 0 ? bn.parent : body], this.pivots[bn.index]);
    const L = fam.limbs;
    let k = 0;
    if (L) {
      const g = view.gait;
      const size = m.height * DEV.footRing.sizeShare;
      const ring = (x, z, r, color) => {
        this.rings.setMatrixAt(k, _mat.makeScale(r, 1, r).setPosition(x, DEV.footRing.lift, z));
        this.rings.setColorAt(k++, _col.setHex(color));
      };
      L.legs.forEach((l, i) => {
        line(this.pivots[l.paw ? l.pawBone : l.shin], at(l.paw ? l.pawBone : l.shin, l.F, _pos));   // to the point on the ground
        const o = m.slot * MAX_LEGS + i;
        const stands = g.v[o] < 0 ? 1 : 0;
        if (stands && !this.stood[i]) { this.prints.push([g.x[o], g.z[o]]); if (this.prints.length > DEV.prints) this.prints.shift(); }
        this.stood[i] = stands;
        ring(g.x[o], g.z[o], size, stands ? DEV.colors.stand : DEV.colors.swing);
      });
      for (const p of this.prints) ring(p[0], p[1], size * DEV.footRing.printShare, DEV.colors.print);
    }
    pos.needsUpdate = true;
    this.lineGeo.setDrawRange(0, n);
    this.rings.count = k;
    if (k) { this.rings.instanceMatrix.needsUpdate = true; this.rings.instanceColor.needsUpdate = true; }
  }

  dispose() {
    scene.remove(this.lines, this.rings);
    this.rings.dispose();
    this.lineGeo.dispose(); this.lineMat.dispose(); this.ringGeo.dispose(); this.ringMat.dispose();
  }
}
let overlay = null;
function setBones(on) {
  st.bones = on;
  overlay?.dispose();
  overlay = on ? new GaitOverlay() : null;
}

/** Camera: 'free' (orbit, stays where it is) or beside / in front of the monster, going along with it */
function setCam(mode) {
  st.cam = mode;
  mark('cam', mode);
  controls.enabled = mode === 'free';
  st.camYaw = monster()?.yaw ?? DEV.yaw;
  if (mode === 'free') frameCamera();
}
function followCamera(alpha) {
  const m = monster();
  if (!m) return;
  if (isDrone()) { followDrone(alpha); return; }   // [C163]
  const H = typeOf().height * (def().tiers[st.tier]?.size ?? 1);
  if (st.anim === 'circle') st.camYaw = m.yaw;   // goes round with it; turning on the spot is watched from a fixed place
  const a = st.camYaw + (st.cam === 'side' ? Math.PI / 2 : 0);
  const x = m.prevX + (m.x - m.prevX) * alpha, z = m.prevZ + (m.z - m.prevZ) * alpha;
  const d = H * DEV.viewDistShare, h = H * DEV.viewHeightShare;
  camera.position.set(x - Math.sin(a) * d, h, z - Math.cos(a) * d);
  controls.target.set(x, h, z);
  camera.lookAt(controls.target);
}

// ---- [C163] the hive's flyer -------------------------------------------------------------------------------------------
const DRONE = 'hive_drone';
const isDrone = () => typeOf().id === DRONE;
const swarm = () => view?.rangedView?.swarm ?? null;
const flyers = () => sim.monsters.fx.flyers;
const flyerSpeed = () => def().types[swarm()?.type ?? 0].rsig?.flyerSpeed ?? DEV.air.radius;

function followDrone(alpha) {
  const f = flyers()[0], H = DEV.drone.height, d = H * DEV.viewDistShare;
  if (f.active) {   // a fallen one is watched from where the camera was
    const yaw = Math.atan2(-f.vx, -f.vz), a = yaw + (st.cam === 'side' ? Math.PI / 2 : 0);
    const x = f.px + (f.x - f.px) * alpha, y = f.py + (f.y - f.py) * alpha, z = f.pz + (f.z - f.pz) * alpha;
    camera.position.set(x - Math.sin(a) * d, y, z - Math.cos(a) * d);
    controls.target.set(x, y, z);
  }
  camera.lookAt(controls.target);
}

/** All flyers out of the pool (and out of the drawing) */
function clearFlyers() {
  for (const f of flyers()) f.active = false;
  sim.monsters.fx.flyerCount = 0;
  swarm()?.reset();
}

/** Puts flyer k of the pool into the air at x, y, z flying along vx, vy, vz */
function launch(k, x, y, z, vx, vy, vz) {
  const f = flyers()[k], fx = sim.monsters.fx;
  if (!f.active) fx.flyerCount++;
  f.active = true; f.id = fx.nextId++;
  f.x = f.px = x; f.y = f.py = y; f.z = f.pz = z;
  f.vx = vx; f.vy = vy; f.vz = vz;
  f.hp = f.maxHp = 1; f.life = DEV.never; f.target = -1;
  f.slot = st.slot; f.mid = monster().id; f.type = swarm()?.type ?? 0;   // its tier colour = the chosen tier
}

/** Its end as the simulation tells it: b = RFX.FLYER_DOWN (shot) / FLYER_HIT (it stung) */
function endFlyer(k, b) {
  const f = flyers()[k];
  if (!f.active) return;
  f.active = false;
  sim.monsters.fx.flyerCount--;
  const e = sim.events.push(EV.MONSTER_FX, f.slot, b, 0, f.x, f.y, f.z);
  if (e) { e.d = k; e.u = f.mid; e.v = -1; }
}

/** Flyer k on its circle at angle a (radius r, direction s = 1 / -1) with the speed that belongs to it */
function onCircle(f, a, r, s, up) {
  const h = homeOf(), A = DEV.air, v = flyerSpeed();
  f.x = h.x + Math.cos(a) * r; f.z = h.z + Math.sin(a) * r;
  f.y = up + Math.sin(a * A.waves) * A.wave;
  f.vx = -Math.sin(a) * v * s; f.vz = Math.cos(a) * v * s;
  f.vy = (Math.cos(a * A.waves) * A.wave * A.waves * v * s) / r;
}

/** One fixed step of the chosen flight (st.t = since it began, st.s = the way along the circle) */
function droneTick(dt) {
  const fs = flyers(), A = DEV.air, h = homeOf(), v = flyerSpeed(), name = st.anim;
  st.t += dt;
  for (const f of fs) { f.px = f.x; f.py = f.y; f.pz = f.z; }
  if (!fs[0].active && st.t >= A.backAfter) st.next = true;
  const next = st.next;   // the next one comes now
  if (next) { st.next = false; st.t = 0; }
  if (name === 'air hover') {
    if (next) launch(0, h.x, A.up, h.z, -Math.sin(DEV.yaw) * 0.01, 0, -Math.cos(DEV.yaw) * 0.01);
    return;
  }
  if (name === 'air attack') {   // a run at the invisible mech in the middle
    const o = sim.mechs[0], y = o.def.aimY + o.alt;
    if (next) {
      caught(h.x, h.z);
      const d = Math.hypot(A.runMeters, A.up), sx = Math.sin(DEV.yaw), sz = Math.cos(DEV.yaw);
      launch(0, h.x + sx * A.runMeters, y + A.up, h.z + sz * A.runMeters, (-sx * A.runMeters * v) / d, (-A.up * v) / d, (-sz * A.runMeters * v) / d);
      fs[0].target = 0;
    }
    if (!fs[0].active) return;
    const f = fs[0];
    f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
    const c = swarm().cfg;   // it reaches the mech's armour this far from its middle; the next run soon after it has gone
    if (Math.hypot(f.x - o.x, f.y - y, f.z - o.z) <= c.strikeReach) { endFlyer(0, RFX.FLYER_HIT); st.t = A.backAfter - A.pauseSeconds - c.fall.lieSeconds; }
    return;
  }
  const all = name === 'air swarm';
  st.s += v * dt;
  for (let k = 0; k < (all ? fs.length : 1); k++) {
    const ring = k % A.rings, r = A.radius + ring * A.ringStep, s = ring === 1 ? -1 : 1;
    const a = s * (st.s / r) + (k / fs.length) * Math.PI * 2;
    const f = fs[k];
    if (next) launch(k, 0, 0, 0, 0, 0, 0);
    if (!f.active) continue;
    onCircle(f, a, r, s, A.up);
    if (next) { f.px = f.x; f.py = f.y; f.pz = f.z; }
  }
  if (name === 'air down' && fs[0].active && st.t >= A.downAfter) { endFlyer(0, RFX.FLYER_DOWN); st.t = 0; }
}

/** Buttons of walking animals for them, the flights for the flyer */
function showButtons() {
  const d = isDrone();
  for (const b of st.walkOnly) b.style.display = d ? 'none' : '';
  for (const b of st.airOnly) b.style.display = d ? '' : 'none';
}

/** Graphics tier: a dev shortcut into the live render settings; rebuilds the views (texture size / normal map, counts) */
function setGraphics(tier) {
  getRenderSettings().effectDensity = tier;
  getRenderSettings().effectScale = { full: 1, reduced: 0.5, minimal: 0.2 }[tier] ?? 1;
  mark('gfx', tier);
  disposeViews();
  buildViews();
}

// ---- the monster -------------------------------------------------------------------------------------------------------
const def = () => sim.world.defense;
const monster = () => (st.slot >= 0 ? sim.monsters.list[st.slot] : null);
const typeOf = () => def().types[st.type];
const attackOf = (kind) => (typeOf().attacks ?? []).findIndex((a) => a.hunt === kind);

/** Where the monster stands: on the sand or in the shallows of the isle */
function homeOf() {
  const w = sim.world.arena.water;
  if (st.wet && w) {   // [C159] between the coast and the deep edge in that direction (-z)
    const shore = shoreRadiusAt(w, 0, -1);
    return { x: 0, z: -(shore + (deepRadiusAt(w, 0, -1) - shore) * DEV.waterShare) };
  }
  return DEV.landAt;
}

/** (Re)places the current type / tier: frees the slot, spawns anew (a new id: the view starts its animation fresh) */
function respawn() {
  const m = monster();
  if (m && m.active) { m.active = false; m.alive = false; sim.monsters.active--; }
  sim.defense.alive = 0;
  const h = homeOf();
  st.slot = spawnMonster(sim, st.type, st.tier, h.x, h.z, DEV.yaw, -1);
  st.t = 0; st.s = 0; st.dir = 1;
  dispatchEvents();
  clearFlyers();   // [C163] the flyer's stand-in monster only lends its id and tier: it is never drawn
  if (isDrone()) { const n = monster(); n.active = false; n.alive = false; sim.monsters.active--; sim.defense.alive = 0; }
}

function frameCamera() {
  const t = typeOf();
  const h = homeOf();
  if (isDrone()) {   // [C163] the whole circle
    const A = DEV.air, d = A.radius * A.camShare;
    camera.position.set(h.x + d * 0.5, A.up * 1.5, h.z + d);
    controls.target.set(h.x, A.up * 0.7, h.z);
    controls.minDistance = DEV.drone.height * 0.3;
    controls.maxDistance = d * 5;
    controls.update();
    return;
  }
  const H = t.height * (def().tiers[st.tier]?.size ?? 1);
  camera.position.set(h.x + H * DEV.camDistShare * 0.5, H * DEV.camHeightShare, h.z + H * DEV.camDistShare);
  controls.target.set(h.x, H * DEV.camTargetShare, h.z);
  controls.minDistance = Math.max(2, H * 0.3);
  controls.maxDistance = H * 12;
  controls.update();
}

function setType(i) {
  st.type = i;
  st.tier = Math.min(st.tier, def().tiers.length - 1);
  mark('type', i);
  showButtons();   // [C163]
  if (isDrone()) swarm()?.load();
  respawn();
  frameCamera();
  setAnim(isDrone() === st.anim.startsWith('air ') ? st.anim : isDrone() ? 'air circle' : 'idle');
}
function setTier(k) { st.tier = k; mark('tier', k); respawn(); setAnim(st.anim); }
function setPlace(wet) { st.wet = wet; mark('place', wet ? 'water' : 'land'); respawn(); frameCamera(); setAnim(st.anim); }
function setLod(l) { st.lod = l; mark('lod', l); if (view) view.forceLod = l; if (swarm()) swarm().forceLod = l; }

function setAnim(name) {
  st.anim = name;
  mark('anim', name);
  const m = monster();
  if (!m) return;
  if (isDrone()) { moveEnd(m); clearFlyers(); st.next = true; st.t = 0; st.s = 0; return; }   // [C163]
  if (!m.alive || name === 'still') respawn();   // 'still': a new monster starts from its rest pose, no step half done
  const n = monster();
  if (n.sig > 0) rollPhase(n, SIG.NONE, 0);   // [C156]
  moveEnd(n);   // [C158]
  n.state = MONSTER_STATE.WALK; n.timer = 0; n.atk = -1; n.y = 0;
  // [C132 QA D2] back to the centre, facing the camera (walk / leap moved it away)
  const h = homeOf();
  const back = rollMeters() / 2;   // [C156] the roll runs through the centre
  n.x = n.prevX = h.x + Math.sin(DEV.yaw) * back; n.z = n.prevZ = h.z + Math.cos(DEV.yaw) * back; n.yaw = n.prevYaw = DEV.yaw;
  st.t = 0; st.s = 0; st.dir = 1;
  st.camYaw = DEV.yaw;   // [C153]
  overlay?.clear();
}

// ---- [C156] the roll ---------------------------------------------------------------------------------------------------
const rollSig = () => (typeOf().sig?.kind === SIG_KIND.ROLL ? typeOf().sig : null);
const rollMeters = () => (st.anim === 'roll' ? DEV.rollMeters : st.anim === 'rollcrash' ? DEV.crashMeters : 0);

/** Enters a phase of the roll for `seconds`, with the event the simulation sends (src/sim/monsters.js sigPhase / endSig) */
function rollPhase(m, phase, seconds) {
  m.sig = phase; m.sigT = seconds;
  m.state = phase === SIG.NONE ? MONSTER_STATE.WALK : MONSTER_STATE.ATTACK;
  m.atk = -1; m.timer = 0;
  const e = sim.events.push(EV.MONSTER_SIG, m.slot, phase, seconds, m.x, 0, m.z);
  if (e) { e.d = -1; e.u = m.id; e.v = phase === SIG.NONE ? 0 : SIG_KIND.ROLL; }
}

// ---- [C158] the own moves ----------------------------------------------------------------------------------------------
const PLAIN_MOVES = ['bite', 'hold', 'ranged', 'tail'];   // buttons of their own; any other move of movesOf = the special one
/** The move of the chosen animation for the current type, null = it has none */
function moveNow() {
  const name = st.anim.startsWith('move ') ? st.anim.slice(5) : '';
  if (!name) return null;
  if (st.moveOf !== `${st.type} ${name}`) {
    const list = movesOf(typeOf(), def(), sim.rules.defense).filter((x) => x.name !== 'bite cut short');
    st.move = (name === 'special' ? list.find((x) => !PLAIN_MOVES.includes(x.name)) ?? list.find((x) => x.name === 'tail')
      : list.find((x) => x.name === name)) ?? null;
    st.moveOf = `${st.type} ${name}`;
  }
  return st.move;
}

/** Enters step i of the move: state, attack, timer as the simulation sets them; a signature phase sends its event */
function moveStep(m, mv, i) {
  const p = mv.steps[i];
  st.step = i; st.t = 0;
  m.state = p.state; m.atk = p.atk;
  m.timer = p.sig > 0 ? 0 : p.sec;
  if (mv.name === 'ranged' && p.state === MONSTER_STATE.ATTACK) roarFx(m);   // [C167]
  const was = m.sig, sig = p.sig ?? 0;
  if (sig === was) return;
  m.sig = sig; m.sigT = sig > 0 ? p.sec : 0;
  const pull = mv.name === 'pull', far = pull ? typeOf().sig.maxRange * DEV.pullFromShare : 0;
  const x = m.x - Math.sin(m.yaw) * far, z = m.z - Math.cos(m.yaw) * far;
  if (pull && sig === SIG.PULL_AIM) { m.sigTarget = 0; caught(x, z); }
  const e = sim.events.push(EV.MONSTER_SIG, m.slot, sig, p.sec, x, 0, z);
  if (e) { e.d = -1; e.u = m.id; e.v = sig > 0 ? typeOf().sig.kind : 0; }
}
/** [C167] The event of a roar as monsterRanged.js roar() sends it (types with the ranged signature 'roar'; no hit here) */
function roarFx(m) {
  const g = typeOf().rsig;
  if (g?.kind !== RSIG.ROAR) return;
  const y = m.height * sim.rules.defense.hunter.ranged.beamMuzzleShare;
  const e = sim.events.push(EV.MONSTER_FX, m.slot, RFX.ROAR, 0, m.x, y, m.z);
  if (e) { e.d = -1; e.u = m.id; e.v = g.reach * (m.scale ?? 1); }
}
/** The invisible mech the tentacles hold (it stands far away otherwise) */
function caught(x, z) { const o = sim.mechs[0]; o.x = o.prevX = x; o.z = o.prevZ = z; }

function moveEnd(m) {
  st.step = -1;
  m.sigTarget = -1;
  caught(0, DEV.mechsAt);
}

/** One step of a move: stands, plays its phases, turns round if it went somewhere */
function moveTick(m, mv, dt) {
  if (st.step < 0) { if (st.t >= DEV.pauseSeconds) { st.went = false; moveStep(m, mv, 0); } return; }
  const p = mv.steps[st.step], k = Math.min(1, st.t / p.sec);
  if (m.sigT > 0) m.sigT = Math.max(0, m.sigT - dt);
  m.y = p.y ? p.y(k) : 0;
  if (p.speed) { m.x -= Math.sin(m.yaw) * p.speed * dt; m.z -= Math.cos(m.yaw) * p.speed * dt; st.went = true; }
  if (m.sig === SIG.PULL_DRAG) {
    const from = typeOf().sig.maxRange * DEV.pullFromShare, d = from + (m.radius * DEV.pullToShare - from) * k;
    caught(m.x - Math.sin(m.yaw) * d, m.z - Math.cos(m.yaw) * d);
  }
  if (k < 1) return;
  if (st.step + 1 < mv.steps.length) { moveStep(m, mv, st.step + 1); return; }
  if (m.sig > 0) rollPhase(m, SIG.NONE, 0);
  moveEnd(m);
  m.state = MONSTER_STATE.WALK; m.atk = -1; m.timer = 0; m.y = 0;
  if (st.went) { st.dir = -st.dir; m.yaw = m.prevYaw = st.dir > 0 ? DEV.yaw : DEV.yaw + Math.PI; }
  st.t = 0;
}

/** One step of 'roll' / 'rollcrash': stands, curls up, rolls rollMeters, opens (or crashes and opens), goes back */
function rollTick(m, g, dt) {
  if (m.sig === SIG.NONE) {
    if (st.t < DEV.pauseSeconds) return;
    if (st.s > 0) { st.dir = -st.dir; m.yaw = m.prevYaw = st.dir > 0 ? DEV.yaw : DEV.yaw + Math.PI; st.s = 0; st.t = 0; return; }   // turned round
    rollPhase(m, SIG.ROLL_CURL, g.curlSeconds);
    return;
  }
  m.sigT = Math.max(0, m.sigT - dt);
  if (m.sig === SIG.ROLL) {
    const d = Math.min(g.speed * dt, rollMeters() - st.s);
    st.s += d;
    m.x -= Math.sin(m.yaw) * d; m.z -= Math.cos(m.yaw) * d;
    if (st.s < rollMeters() - 1e-6) return;
    if (st.anim === 'rollcrash') rollPhase(m, SIG.ROLL_CRASH, g.crashSeconds); else rollPhase(m, SIG.ROLL_UNCURL, g.uncurlSeconds);
  } else if (m.sigT <= 0) {
    if (m.sig === SIG.ROLL_CURL) rollPhase(m, SIG.ROLL, rollMeters() / g.speed);
    else { rollPhase(m, SIG.NONE, 0); st.t = 0; }
  }
}

/** Hit event at a point of the body (weak = at its first weak spot); the view splashes its fluid and flashes */
function hit(weak = false) {
  if (isDrone()) { for (const f of flyers()) if (f.active) f.hp *= 0.99; return; }   // [C163] fewer HP: it flashes
  const m = monster();
  if (!m || !m.alive) return;
  const t = typeOf();
  let x, y, z;
  if (weak && t.weakSpots?.length) {
    const ws = { x: 0, y: 0, z: 0, r: 0 };
    weakSpotCenter(m, t, def().tiers[m.tier], 0, ws);
    x = ws.x; y = ws.y; z = ws.z;
  } else {
    const a = rng.next() * Math.PI * 2;
    x = m.x + Math.cos(a) * m.radius * 0.8;
    z = m.z + Math.sin(a) * m.radius * 0.8;
    y = m.height * (0.3 + rng.next() * 0.45);
  }
  m.hitTick = sim.tick;
  const e = sim.events.push(EV.HIT_MONSTER, m.slot, m.type, 10, x, y, z);
  if (e) { e.d = -1; e.u = m.id; if (weak) e.f |= EV_FLAG.WEAK; }
}

function kill() {
  if (isDrone()) { for (let k = 0; k < flyers().length; k++) endFlyer(k, RFX.FLYER_DOWN); st.t = 0; return; }   // [C163]
  const m = monster();
  if (!m || !m.alive) return;
  if (m.sig > 0) rollPhase(m, SIG.NONE, 0);   // [C156]
  moveEnd(m); m.y = 0;   // [C158]
  m.alive = false;
  m.state = MONSTER_STATE.DYING;
  m.atk = -1;
  m.timer = deathSeconds();
  sim.defense.alive = 0;
  const e = sim.events.push(EV.MONSTER_KILLED, m.slot, m.type, m.tier, m.x, 0, m.z);
  if (e) { e.d = -1; e.u = m.id; e.v = 0; }
  st.t = 0;
}

/** One fixed step of the page: the state machine of the chosen animation, timers, the walk / leap movement */
function tick() {
  const dt = sim.dt;
  sim.tick++;
  const m = monster();
  if (!m) { dispatchEvents(); return; }
  if (isDrone()) {   // [C163]
    if (modelReady()) droneTick(dt);
    if (st.fire && sim.tick % DEV.fireEveryTicks === 0) hit(false);
    dispatchEvents();
    return;
  }
  if (!m.active) {   // [C132 QA V2] gone after a death: the pause runs on, then it comes back
    st.t += dt;
    dispatchEvents();
    if (st.t >= deathSeconds() + DEV.deathPauseSeconds) { respawn(); setAnim(st.anim); }
    return;
  }
  const t = typeOf();
  const R = sim.rules.defense;
  m.prevX = m.x; m.prevZ = m.z; m.prevYaw = m.yaw;
  st.t += dt;
  if (m.timer > 0) m.timer = Math.max(0, m.timer - dt);
  if (m.state === MONSTER_STATE.DYING) {
    if (m.timer <= 0) { m.active = false; sim.monsters.active--; }
  } else if (!m.alive) {
    // (gone) - comes back below
  } else if (st.anim === 'walk') {
    const half = DEV.walkMeters / 2;
    st.s += st.dir * m.speed * st.speedShare * dt;
    if (st.s > half) { st.s = half; st.dir = -1; } else if (st.s < -half) { st.s = -half; st.dir = 1; }
    const h = homeOf();
    m.yaw = st.dir > 0 ? DEV.yaw : DEV.yaw + Math.PI;
    m.x = h.x - Math.sin(DEV.yaw) * st.s;   // forward = (-sin yaw, -cos yaw)
    m.z = h.z - Math.cos(DEV.yaw) * st.s;
  } else if (st.anim === 'circle') {   // [C153] an endless walk: no turning back
    const v = m.speed * st.speedShare * dt;
    m.yaw += v / DEV.circleMeters;
    m.x -= Math.sin(m.yaw) * v;
    m.z -= Math.cos(m.yaw) * v;
  } else if (st.anim === 'turn') {     // [C153]
    m.yaw += st.turnDeg * (Math.PI / 180) * dt;
  } else if (st.anim === 'windup' || st.anim === 'attack') {
    const ai = Math.max(0, attackOf(HUNT_ATTACK.BITE));
    const at = t.attacks?.[ai];
    if (m.state === MONSTER_STATE.WALK) {
      if (st.t >= DEV.pauseSeconds && at) { m.atk = ai; m.state = MONSTER_STATE.WINDUP; m.timer = at.windup; st.t = 0; }
    } else if (m.state === MONSTER_STATE.WINDUP && m.timer <= 0) {
      if (st.anim === 'windup') { if (st.t >= at.windup + DEV.pauseSeconds) { m.state = MONSTER_STATE.WALK; m.atk = -1; st.t = 0; } }
      else { m.state = MONSTER_STATE.ATTACK; m.timer = R.strikeSeconds; }
    } else if (m.state === MONSTER_STATE.ATTACK && m.timer <= 0) { m.state = MONSTER_STATE.RECOVER; m.timer = at.recover; }
    else if (m.state === MONSTER_STATE.RECOVER && m.timer <= 0) { m.state = MONSTER_STATE.WALK; m.atk = -1; st.t = 0; }
  } else if (st.anim === 'leap') {
    const ai = attackOf(HUNT_ATTACK.LEAP);
    const at = ai >= 0 ? t.attacks[ai] : null;
    const h = homeOf();
    if (!at) { /* no leap: stands */ } else if (m.state === MONSTER_STATE.WALK) {
      if (st.t >= DEV.pauseSeconds) { m.atk = ai; m.state = MONSTER_STATE.WINDUP; m.timer = at.windup; }
    } else if (m.state === MONSTER_STATE.WINDUP && m.timer <= 0) {
      m.state = MONSTER_STATE.LEAP; m.timer = at.flight; st.leapFrom = { x: m.x, z: m.z };
    } else if (m.state === MONSTER_STATE.LEAP) {
      const k = 1 - m.timer / Math.max(1e-3, at.flight);
      // [C132 QA D2] always forward along its facing (the facing alternates: there and back), not dir x facing
      m.x = st.leapFrom.x - Math.sin(m.yaw) * DEV.leapMeters * k;
      m.z = st.leapFrom.z - Math.cos(m.yaw) * DEV.leapMeters * k;
      if (m.timer <= 0) { m.state = MONSTER_STATE.RECOVER; m.timer = at.recover; }
    } else if (m.state === MONSTER_STATE.RECOVER && m.timer <= 0) {
      m.state = MONSTER_STATE.WALK; m.atk = -1; st.t = 0;
      st.dir = -st.dir; m.yaw = st.dir > 0 ? DEV.yaw : DEV.yaw + Math.PI;   // back the other way next time
      if (Math.hypot(m.x - h.x, m.z - h.z) > DEV.leapMeters * 1.5) { m.x = h.x; m.z = h.z; }
    }
  } else if (rollMeters() > 0) {   // [C156]
    if (rollSig()) rollTick(m, rollSig(), dt);
  } else if (moveNow()) {   // [C158]
    moveTick(m, moveNow(), dt);
  } else if (st.anim === 'death') {
    if (st.t >= DEV.pauseSeconds) kill();
  }
  if (m.active) stepMonsterPose(sim, m, dt);   // [C157] as the end of monsters.js stepMonsters
  if (st.fire && m.alive && sim.tick % DEV.fireEveryTicks === 0) hit(false);
  dispatchEvents();
}

/** Dying time of the current type (the giants: ARENA_DEFENSE.hunter.dyingSeconds) */
function deathSeconds() {
  const R = sim.rules.defense;
  return typeOf().hunt ? (R.hunter?.dyingSeconds ?? R.dyingSeconds) : R.dyingSeconds;
}

function dispatchEvents() {
  const ev = sim.events;
  for (let i = 0; i < ev.count; i++) {
    // [C132 QA D1] the sea-emerge splash belongs to a monster rising from water: on land (every respawn here) skip it
    if (ev.list[i].type === EV.MONSTER_SPAWN && !st.wet) continue;
    view?.onEvent(ev.list[i]);
  }
  ev.clear();
}

// ---- water ring of the isle (simple: one flat ring at MAP_WATER.level, the shallow colour) -----------------------------
function buildWater() {
  const w = sim.world.arena.water;
  if (!w) return;
  waterGeo = new THREE.RingGeometry(w.shoreRadius, DEV.groundSize / 2, DEV.waterSegments, 1).rotateX(-Math.PI / 2);
  const p = waterGeo.attributes.position;   // [C159] inner circle (first waterSegments + 1 vertices) onto the coast
  for (let i = 0; i <= DEV.waterSegments; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i)), k = shoreRadiusAt(w, p.getX(i), p.getZ(i)) / r;
    p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k);
  }
  waterMat = new THREE.MeshLambertMaterial({ color: MAP_WATER.colors.shallow, transparent: true,
    opacity: MAP_WATER.alpha.shallow, depthWrite: false });
  const mesh = new THREE.Mesh(waterGeo, waterMat);
  mesh.position.y = MAP_WATER.level;
  mesh.renderOrder = MAP_WATER.renderOrder;
  scene.add(mesh);
}

// ---- loop ----------------------------------------------------------------------------------------------------------------
function frame(now) {
  if (st.disposed) return;
  requestAnimationFrame(frame);
  const dt = (st.last ? Math.min(0.25, (now - st.last) / 1000) : 0) * (st.slow ? DEV.slowMotion : 1);   // [C153]
  st.last = now;
  st.acc += dt;
  while (st.acc >= sim.dt) { tick(); st.acc -= sim.dt; }
  const alpha = st.acc / sim.dt;
  if (st.cam === 'free') controls.update(); else followCamera(alpha);   // [C153]
  camera.updateMatrixWorld();
  if (modelReady()) view.update(st.anim === 'still' && st.t > DEV.settleSeconds ? 0 : dt, alpha, camera, false);   // 'still': the view's clock stands
  else view.reset();   // [C132 QA D1] nothing drawn while the model loads
  effects.update(dt, alpha);
  overlay?.update();   // [C153]
  renderer.render(scene, camera);
  st.frames++;
  if (now - st.fpsAt >= 1000) { st.fps = (st.frames * 1000) / (now - st.fpsAt); st.frames = 0; st.fpsAt = now; }
  if (now >= st.infoAt) { st.infoAt = now + DEV.infoEverySeconds * 1000; showInfo(); }
}

function showInfo() {
  const r = renderer.info.render;
  const g = getRenderSettings();
  const t = typeOf();
  const m = monster();
  const mf = view.typeModel[st.type];
  const md = mf?.model;
  const defs = md?.mat.defines ?? {};
  const shape = t.view?.family ?? '-';
  const fl = t.view?.fluid;
  const states = Object.fromEntries(Object.entries(MONSTER_STATE).map(([k, v]) => [v, k]));
  info.textContent = [
    `${t.id}  family ${shape}  h ${t.height} m  r ${t.radius} m  tier ${def().tiers[st.tier]?.view ?? st.tier}  ` +
      `state ${m ? states[m.state] ?? m.state : '-'}${m && m.timer > 0 ? ` ${m.timer.toFixed(2)} s` : ''}`,
    `model ${!modelReady() ? 'LOADING…' : mf ? `loaded  LOD tris ${md.lods.map((L) => L.mesh.geometry.index.count / 3).join(' / ')}` : 'not (procedural shape)'}  ` +
      `textures ${defs.MON_TEX ? `yes${defs.MON_NMAP ? ' + normal map' : ''}` : 'no'}  paint ${defs.MON_PAINT ? 'yes' : 'no'}  ` +
      `death ${mf?.moves?.[MOVE.DEATH] ? 'own track (C158)' : mf?.deathX ? `pose (fall ${JSON.stringify(mf.anim.deathFall ?? {})})` : 'no (falls as Defense)'}`,
    `own moves: ${Object.keys(MOVE).filter((n) => mf?.moves?.[MOVE[n]]).map((n) => n.toLowerCase()).join(', ') || '-'}` +   // [C158]
      `${st.anim.startsWith('move ') ? `  playing: ${moveNow()?.name ?? 'this type does not have it'}` : ''}`,
    gaitInfo(mf, m),   // [C153]
    ...(rollSig() ? [rollInfo(mf, m)] : []),   // [C156]
    `fluid ${fl ?`${fl.kind} ${fl.color} glow ${fl.glow}` : '- (ichor colour)'}  place ${st.wet ? 'shallow water' : 'land'}  ` +
      `fire ${st.fire ? 'ON' : 'off'}  LOD ${st.lod < 0 ? 'auto' : st.lod}`,
    `draw calls ${r.calls}  triangles ${r.triangles}  graphics ${g.effectDensity}  ${st.fps.toFixed(0)} FPS  ` +
      `geometries ${renderer.info.memory.geometries}  textures ${renderer.info.memory.textures}`,
  ].join('\n');
}

/** [C153] The jointed walk in numbers: how low it walks, whether its steps had to be shortened (strideScale < 1), feet up */
function gaitInfo(mf, m) {
  const L = mf?.limbs;
  if (isDrone()) {   // [C163]
    const w = swarm();
    return `flies (never walks)  in the air ${sim.monsters.fx.flyerCount}  drawn per LOD ${w?.fam?.model.lods.map((x) => x.n).join(' / ') ?? '-'}  ` +
      `strike ${(100 * (w?.strike[0] ?? 0)).toFixed(0)} %  bank ${(((w?.roll[0] ?? 0) * 180) / Math.PI).toFixed(0)} deg  in the game ${w?.cfg.height ?? '-'} m high`;
  }
  if (!L) return 'gait: not jointed (C119 / quad / biped)';
  const g = view.gait;
  let up = 0;
  for (let i = 0; i < L.legs.length; i++) if (g.v[m.slot * MAX_LEGS + i] >= 0) up++;
  return `gait ${L.gait}  legs ${L.legs.length}  body lower by ${((100 * L.crouch) / L.hipY).toFixed(0)} % of the hips  ` +
    `steps x ${L.strideScale.toFixed(2)}  room ${L.room.toFixed(3)}  feet up ${up}  walk ${(100 * st.speedShare).toFixed(0)} %`;
}

/** [C156] The roll in numbers */
function rollInfo(mf, m) {
  const C = mf?.curl;
  if (!C) return 'roll: no anim.curl - the stand-in (squashed body)';
  const names = Object.fromEntries(Object.entries(SIG).map(([k, v]) => [v, k]));
  return `roll ${st.trial.has(typeOf().view.family) ? 'TRIAL POSE (the family has no anim.curl)' : 'anim.curl'}  centre ${C.y} / ${C.z}  ` +
    `radius ${C.r}  shell ${C.a.toFixed(2)} x ${C.h.toFixed(2)}  phase ${m ? names[m.sig] : '-'}  ` +
    `curled ${m ? (100 * (m.ps?.q ?? 0)).toFixed(0) : 0} %  turned ${m ? (((m.ps?.phi ?? 0) * 180) / Math.PI).toFixed(0) : 0} deg`;
}

// ---- start ---------------------------------------------------------------------------------------------------------------
async function start() {
  const [balance, hunter, arena] = await Promise.all([
    load('../data/balance.json'), load('../data/hunter.json'), load('../data/arenas/isle.json'),
  ]);
  const hd = JSON.parse(JSON.stringify(hunter));   // the whole file is balance.defense (as dev/hunter-checks.js)
  hd.waves.firstBreak = DEV.never;   // no wave starts: this page spawns the monster itself
  if (hd.pin) hd.pin.chance = 0;
  // the hive's swarm flyer has no type of its own in data/hunter.json: a stand-in type, on this page only
  hd.monsters.hive_drone = { ...JSON.parse(JSON.stringify(hd.monsters.hive)), ...DEV.drone,
    view: { ...hd.monsters.hive.view, family: 'hive_drone', scale: 1 } };
  delete hd.monsters.hive_drone.rangedSignature;
  const bal = { ...balance, defense: hd };
  sim = new ArenaSim({ balance: bal, arena, match: resolveMatch(bal, 'hunter', { allies: 0 }), rules: ARENA_RULES, seed: DEV.seed });
  if (!sim.monsters || !sim.world.defense.hunter) throw new Error('the simulation has no Monster Hunter (sim.world.defense.hunter)');
  for (const o of sim.mechs) { o.x = o.prevX = 0; o.z = o.prevZ = DEV.mechsAt; }   // out of the way (the monster never thinks)
  buildWater();
  for (const t of def().types) {   // [C156] a rolling monster whose family has no anim.curl yet: the trial pose, on this page only
    const an = t.sig?.kind === SIG_KIND.ROLL ? MONSTER_SHAPES[t.view?.family]?.anim : null;
    if (an && !an.curl && Object.isExtensible(an)) { an.curl = CURL_T.pose; st.trial.add(t.view.family); }
  }
  buildViews();

  const types = def().types;
  const order = [...DEV.newTypes.map((id) => types.findIndex((t) => t.id === id)).filter((i) => i >= 0),
    ...types.map((t, i) => i).filter((i) => !DEV.newTypes.includes(types[i].id))];
  for (const i of order) button(tabs, types[i].id, () => setType(i), 'type', i, DEV.newTypes.includes(types[i].id) ? 'new' : '');

  for (const [k, l] of [['still', 'bez animace'], ['idle', 'klid'], ['walk', 'chůze'], ['circle', 'chůze do kruhu'], ['turn', 'otáčení na místě'],['windup', 'nápřah'], ['attack', 'útok'], ['leap', 'skok'],
    ['roll', 'kutálení'], ['rollcrash', 'kutálení s nárazem'],   // [C156]
    ['move bite', 'kousnutí'], ['move hold', 'kousnutí + držení mecha'], ['move ranged', 'útok na dálku'],   // [C158]
    ['move special', 'zvláštní pohyb'], ['move tail', 'ocas'],
    ['death', 'smrt (smyčka)']]) st.walkOnly.push(button(bar, l, () => setAnim(k === 'move special' && rollSig() ? 'roll' : k), 'anim', k));
  for (const [k, l] of [['air circle', 'let dokola'], ['air hover', 'vznášení na místě'], ['air attack', 'nálet a bodnutí'],   // [C163]
    ['air down', 'sestřelení (smyčka)'], ['air swarm', 'celý roj (16)']]) st.airOnly.push(button(bar, l, () => setAnim(k), 'anim', k));
  button(bar, 'smrt 1×', () => kill());
  sep(bar);
  // [C153]
  st.walkOnly.push(...slider(bar, 'rychlost chůze ×', DEV.walkShare, '', (v) => { st.speedShare = v; }),
    ...slider(bar, 'otáčení', DEV.turnDeg, ' °/s', (v) => { st.turnDeg = v; }));
  const slowBtn = button(bar, `zpomalit ${DEV.slowMotion}×`, () => { st.slow = !st.slow; slowBtn.classList.toggle('on', st.slow); });
  const boneBtn = button(bar, 'kosti a došlapy', () => { setBones(!st.bones); boneBtn.classList.toggle('on', st.bones); });
  st.walkOnly.push(boneBtn);
  label(bar, 'kamera');
  for (const [k, l] of [['free', 'volná'], ['side', 'zboku'], ['front', 'zepředu']]) button(bar, l, () => setCam(k), 'cam', k);
  sep(bar);
  button(bar, 'zásah', () => { hit(false); dispatchEvents(); });
  button(bar, 'slabé místo', () => { hit(true); dispatchEvents(); });
  const fireBtn = button(bar, 'palba', () => { st.fire = !st.fire; fireBtn.classList.toggle('on', st.fire); });
  sep(bar);
  label(bar, 'úroveň');
  def().tiers.forEach((tr, k) => button(bar, String(k + 1), () => setTier(k), 'tier', k));
  sep(bar);
  label(bar, 'LOD');
  for (const [k, l] of [[-1, 'auto'], [0, '0'], [1, '1']]) button(bar, l, () => setLod(k), 'lod', k);
  st.airOnly.push(button(bar, '2', () => setLod(2), 'lod', 2));   // [C163] the flyer may have a middle one: 2 = the simplest
  sep(bar);
  label(bar, 'grafika');
  for (const t of ['full', 'reduced', 'minimal']) button(bar, t, () => setGraphics(t), 'gfx', t);
  sep(bar);
  button(bar, 'pevnina', () => setPlace(false), 'place', 'land');
  button(bar, 'mělčina', () => setPlace(true), 'place', 'water');
  const weakBtn = button(bar, 'slabá místa', () => { st.weak = !st.weak; view.showWeakSpots(st.weak); weakBtn.classList.toggle('on', st.weak); });
  button(bar, 'dispose', () => {   // everything out of the scene: what is left = lights, ground, water
    if (st.disposed) return;
    st.disposed = true;
    setBones(false);   // [C153]
    disposeViews();
    renderer.render(scene, camera);
    info.textContent = `after dispose: scene children ${scene.children.length} (2 lights + ground + water = 4), ` +
      `geometries ${renderer.info.memory.geometries}, textures ${renderer.info.memory.textures}. Reload the page.`;
  });

  mark('gfx', getRenderSettings().effectDensity);
  mark('lod', -1);
  mark('place', 'land');
  mark('cam', 'free');   // [C153]
  const want = new URLSearchParams(location.search).get('type');
  const first = want ? Math.max(0, types.findIndex((t) => t.id === want)) : order[0];
  st.anim = 'idle';
  setType(first);
  setTier(0);
  window.steelMenCrew = { ...(window.steelMenCrew ?? {}),
    hunterMonsters: { sim, get view() { return view; }, get effects() { return effects; }, renderer, scene, st, hit, kill } };
  requestAnimationFrame((now) => { st.last = now; st.fpsAt = now; frame(now); });
}

start().catch((err) => { info.textContent = `error: ${err.message}\n${err.stack ?? ''}`; console.error(err); });
