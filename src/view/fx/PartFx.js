// STEEL MEN: Crew - [C181] world effects of the mech parts of data/partNodes.json (block `fx`): the slow plasma ball and the
// drones of the swarm (projectiles with PROJ_STYLE), the harpoon with its chain, dust and wave of a stomp, the flashes of a
// jump (from, to), the flash of a whip crack. Owned by EffectsView (begin / projectile / end every frame, clear, dispose),
// fed by ArenaView.onEvent (stomp, blink). Everything is drawn in batches (InstancedMesh, one call per kind), made on first
// use; counts per graphics level: GRAPHICS.partNodes. No allocation per frame.
//
// Harpoon: the tip is where the simulation says (mech.harpoon x / y / z), moving on its own clock (#harpoons);
// the head's look comes from the bearer's own model (node anim_Harpoon, hidden on the mech meanwhile by PartNodes).
// DISPLAY ONLY: reads the simulation (missing fields = nothing drawn), own random generator.
import * as THREE from 'three';
import { GRAPHICS, MECH_SHAPE, ANIM_VIEW } from '../../config.js';
import { effectDensity } from '../../core/Graphics.js';
import { PROJ_STYLE, HARPOON_PHASE, HARPOON_TARGET } from '../../sim/events.js';
import { groundAt } from '../../sim/barriers.js';
import { getPartNodeData } from '../PartNodes.js';
import { SMOKE_VERT, SMOKE_FRAG } from './smokeShader.js';

const TAU = Math.PI * 2;
const GOLDEN = 0.6180339887;      // spreads the phases of the shots (id x this)
const RNG_SEED = 0x5eed0181;
const MAX_WAITING = 8;            // stomps whose foot is still in the air
const RING_WIDTH = 0.16;          // of the radius
const RING_SEGMENTS = 48;
const RING_LIFT = 0.15;           // m above the ground
const DUST_OPACITY = 0.5, DUST_SOFT = 0.15, DUST_LUMPS = 0.35, DUST_FADE_IN = 0.12;
const LINK_LONG = 1.5;            // a link is this many times longer than its spacing (they hang in each other)
const EPS = 1e-4;

const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const NO_RAYCAST = () => {};

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _roll = new THREE.Quaternion().setFromAxisAngle(AXIS_Z, Math.PI / 2);
const _q2 = new THREE.Quaternion();
const _from = new THREE.Vector3();
const _tip = new THREE.Vector3();
const _c = new THREE.Color();
const _at = new THREE.Vector3();

// soft glowing ball: brightest where the surface faces the camera; front faces only, so a camera inside sees nothing
const GLOW_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec3 vCol;
void main() {
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vN = normalMatrix * (mat3(instanceMatrix) * normal);
  vV = -mv.xyz;
  vCol = instanceColor;
  gl_Position = projectionMatrix * mv;
}`;
const GLOW_FRAG = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec3 vCol;
void main() {
  float f = max(dot(normalize(vN), normalize(vV)), 0.0);
  gl_FragColor = vec4(vCol * f * f, 1.0);
  #include <colorspace_fragment>
}`;

/** One InstancedMesh with a running count */
class Batch {
  constructor(scene, geo, mat, cap, colors, order = 0) {
    this.scene = scene;
    this.cap = cap;
    this.n = 0;
    const m = this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (colors) {
      for (let i = 0; i < cap; i++) m.setColorAt(i, _c.setRGB(0, 0, 0));   // instanceColor exists before the first draw
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    m.count = 0;
    m.visible = false;
    m.frustumCulled = false;
    m.renderOrder = order;
    m.raycast = NO_RAYCAST;
    scene.add(m);
  }

  add(matrix, color, limit) {
    if (this.n >= limit || this.n >= this.cap) return;
    this.mesh.setMatrixAt(this.n, matrix);
    if (color) this.mesh.setColorAt(this.n, color);
    this.n++;
  }

  finish() {
    const m = this.mesh;
    m.count = this.n;
    m.visible = this.n > 0;
    if (this.n > 0) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    this.n = 0;
  }

  dispose() { this.scene.remove(this.mesh); this.mesh.dispose(); }
}

/** Batches of a model tree (drone, harpoon head): one per mesh, geometry shared with the library, own material copies */
class TreeBatch {
  constructor(scene, root, cap) {
    this.parts = [];
    root.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    root.traverse((o) => {
      if (!o.isMesh || Array.isArray(o.material)) return;
      const mat = o.material.clone();   // an instanced draw needs its own shader: not the model's shared material
      this.parts.push({ mat, local: new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld), batch: new Batch(scene, o.geometry, mat, cap, false) });
    });
  }

  add(matrix, limit) {
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      p.batch.add(_m2.multiplyMatrices(matrix, p.local), null, limit);
    }
  }

  finish() { for (let i = 0; i < this.parts.length; i++) this.parts[i].batch.finish(); }

  dispose() {
    for (const p of this.parts) { p.batch.dispose(); p.mat.dispose(); }
    this.parts.length = 0;
  }
}

export class PartFx {
  /**
   * @param {THREE.Scene} scene
   * @param {object} sim      ArenaSim (read only)
   * @param {object} effects  EffectsView (sparks)
   */
  constructor(scene, sim, effects) {
    this.scene = scene;
    this.sim = sim;
    this.effects = effects;
    this.mechs = null;      // MechsView (setSource)
    this.arms = null;       // () => the own arms (AnimArms / ArmsView)
    this.library = null;    // ModelLibrary (drone model)
    this.fx = null;         // data/partNodes.json fx once loaded
    this.cfg = GRAPHICS.partNodes.full;
    this.rngState = RNG_SEED;
    this.time = 0;
    this.dt = 0;
    const F = GRAPHICS.partNodes.full;
    // flashes / streaks with a life: position, half axes, turn, colour, age, life
    const n = F.glows;
    this.gPos = new Float32Array(n * 3);
    this.gSize = new Float32Array(n * 3);
    this.gQuat = new Float32Array(n * 4);
    this.gCol = new Float32Array(n * 3);
    this.gAge = new Float32Array(n);
    this.gLife = new Float32Array(n);
    this.gCount = 0;
    this.rPos = new Float32Array(F.rings * 4);   // x, y, z, radius
    this.rAge = new Float32Array(F.rings);
    this.rCount = 0;
    this.wPos = new Float32Array(MAX_WAITING * 4);   // stomps waiting for their foot
    this.wLeft = new Float32Array(MAX_WAITING).fill(-1);
    this.uPos = new Float32Array(F.puffs * 3);
    this.uVel = new Float32Array(F.puffs * 3);
    this.uAge = new Float32Array(F.puffs);
    this.uSeed = new Float32Array(F.puffs);
    this.uCount = 0;
    // harpoon tips per mech (#harpoons): way from -> to, drawn now, tick of `to`, s on the way / of the way, was it drawn
    const mn = sim.mechs.length;
    this.hFrom = new Float32Array(mn * 3);
    this.hTo = new Float32Array(mn * 3);
    this.hNow = new Float32Array(mn * 3);
    this.hTick = new Float64Array(mn);
    this.hAge = new Float32Array(mn);
    this.hSpan = new Float32Array(mn).fill(1);
    this.hOn = new Uint8Array(mn);
    this.colors = null;
    this.glows = null; this.balls = null; this.rings = null; this.puffs = null; this.links = null;
    this.drones = null; this.head = null; this.headTip = 0; this.headScale = 1;
    this.owned = [];        // geometries / materials made here
    this.stompDelay = 0;
    this.disposed = false;
  }

  /** Where the drawn nodes are: mechs = MechsView, arms = () => own arms, library = ModelLibrary (may be null) */
  setSource(mechs, arms, library) {
    this.mechs = mechs;
    this.arms = arms;
    this.library = library ?? null;
  }

  #ready() {
    if (this.fx) return true;
    const data = getPartNodeData();
    if (!data?.fx) return false;
    this.fx = data.fx;
    const f = data.fx;
    const col = (hex) => new THREE.Color(hex);
    this.colors = { orb: col(f.orb.color), halo: col(f.orb.halo), drone: col(f.drone.glow), chain: col(f.harpoon.color),
      ring: col(f.stomp.ring), dust: col(f.stomp.dust), blink: col(f.blink.color) };
    for (const p of Object.values(data.parts)) if (p.stomp) this.stompDelay = p.stomp.lift + p.stomp.slam;
    return true;
  }

  rand() {   // own mulberry32, never the simulation's
    let t = (this.rngState = (this.rngState + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // ---------------------------------------------------------------------------------------------------------- events

  /** EV.STOMP at the ground point: the wave and the dust come when the drawn foot is down (data stomp.lift + slam) */
  stomp(x, y, z, radius) {
    if (!this.#ready()) return;
    for (let i = 0; i < MAX_WAITING; i++) {
      if (this.wLeft[i] >= 0) continue;
      this.wLeft[i] = this.stompDelay;
      this.wPos[i * 4] = x; this.wPos[i * 4 + 1] = y; this.wPos[i * 4 + 2] = z; this.wPos[i * 4 + 3] = radius;
      return;
    }
    this.#stompNow(x, y, z, radius);
  }

  #stompNow(x, y, z, radius) {
    const S = this.fx.stomp;
    if (this.rCount < this.cfg.rings) this.#ring(x, y, z, radius);
    const n = Math.min(Math.round((S.puffs * this.cfg.puffs) / GRAPHICS.partNodes.full.puffs), this.cfg.puffs - this.uCount);
    for (let i = 0; i < n; i++) {
      const k = this.uCount++;
      const a = ((i + this.rand()) / n) * TAU;
      const v = S.puffSpeed * (0.6 + 0.4 * this.rand());
      this.uPos[k * 3] = x + Math.cos(a); this.uPos[k * 3 + 1] = y + S.puffSize * 0.3; this.uPos[k * 3 + 2] = z + Math.sin(a);
      this.uVel[k * 3] = Math.cos(a) * v; this.uVel[k * 3 + 1] = S.puffRise * this.rand(); this.uVel[k * 3 + 2] = Math.sin(a) * v;
      this.uAge[k] = 0;
      this.uSeed[k] = this.rand();
    }
    this.effects.burst(x, y + RING_LIFT, z, S.sparks);
  }

  #ring(x, y, z, radius) {
    const k = this.rCount++;
    this.rPos[k * 4] = x; this.rPos[k * 4 + 1] = y + RING_LIFT; this.rPos[k * 4 + 2] = z; this.rPos[k * 4 + 3] = radius;
    this.rAge[k] = 0;
  }

  /** EV.BLINK: a flash where the mech left, one where it came out, a streak between them (feet heights y0, y1) */
  blink(x0, y0, z0, x1, y1, z1) {
    if (!this.#ready()) return;
    const B = this.fx.blink;
    const h = MECH_SHAPE.height * B.heightShare;
    const tall = MECH_SHAPE.height * 0.5;
    const col = this.colors.blink;
    _q.identity();
    this.#flash(x0, y0 + h, z0, B.radius, tall, B.radius, _q, col, B.seconds);
    this.#flash(x1, y1 + h, z1, B.radius, tall, B.radius, _q, col, B.seconds);
    _d.set(x1 - x0, y1 - y0, z1 - z0);
    const len = _d.length();
    if (len > B.radius) {
      _q.setFromUnitVectors(AXIS_Z, _d.multiplyScalar(1 / len));
      this.#flash((x0 + x1) / 2, (y0 + y1) / 2 + h, (z0 + z1) / 2, B.streakWidth, B.streakWidth, len / 2, _q, col, B.streakSeconds);
    }
    this.effects.burst(x0, y0 + h, z0, B.sparks);
    this.effects.burst(x1, y1 + h, z1, B.sparks);
  }

  #flash(x, y, z, sx, sy, sz, q, color, life) {
    if (this.gCount >= this.cfg.glows) return;
    const k = this.gCount++;
    this.gPos[k * 3] = x; this.gPos[k * 3 + 1] = y; this.gPos[k * 3 + 2] = z;
    this.gSize[k * 3] = sx; this.gSize[k * 3 + 1] = sy; this.gSize[k * 3 + 2] = sz;
    q.toArray(this.gQuat, k * 4);
    this.gCol[k * 3] = color.r; this.gCol[k * 3 + 1] = color.g; this.gCol[k * 3 + 2] = color.b;
    this.gAge[k] = 0;
    this.gLife[k] = life;
  }

  // ----------------------------------------------------------------------------------------------------------- frame

  begin(dt) {
    this.dt = dt;
    this.time += dt;
    this.cfg = GRAPHICS.partNodes[effectDensity()] ?? GRAPHICS.partNodes.full;
  }

  /**
   * A projectile of a style of its own at (x, y, z) (interpolated, own ones from the barrel) flying along the unit direction
   * d. @returns true = drawn here; false = the caller draws it by its kind (no data / no model yet)
   */
  projectile(p, x, y, z, dx, dy, dz) {
    if (!(p.style > 0) || !this.#ready()) return false;
    if (p.style === PROJ_STYLE.ORB) return this.#orb(p, x, y, z);
    if (p.style === PROJ_STYLE.DRONE) return this.#drone(p, x, y, z, dx, dy, dz);
    return false;
  }

  #orb(p, x, y, z) {
    const O = this.fx.orb;
    this.balls ??= this.#makeBalls();
    const flown = Math.hypot(x - p.sx, z - p.sz);
    const speed = Math.hypot(p.vx, p.vy, p.vz);
    const age = speed > EPS ? flown / speed : O.growSeconds;
    const grown = O.startShare + (1 - O.startShare) * Math.min(1, age / O.growSeconds);
    const r = O.radius * grown * (1 + O.pulse * Math.sin(TAU * O.pulseHz * this.time + p.id));
    _p.set(x, y, z);
    this.balls.add(_m.compose(_p, _q.identity(), _s.setScalar(r)), this.colors.orb, this.cfg.balls);
    this.#glow(x, y, z, r * O.haloScale, this.colors.halo);
    return true;
  }

  #drone(p, x, y, z, dx, dy, dz) {
    const D = this.fx.drone;
    if (!this.drones) {
      const root = this.library?.getProp(D.prop);
      if (!root) return false;
      this.drones = new TreeBatch(this.scene, root, GRAPHICS.partNodes.full.drones);
    }
    // a small corkscrew about the true path, growing over the first metres: a swarm, not a volley of bullets
    const ramp = Math.min(1, Math.hypot(x - p.sx, z - p.sz) / D.rampM) * D.wobbleM;
    const a = TAU * (D.wobbleHz * this.time + p.id * GOLDEN);
    _d.set(dx, dy, dz);
    _q.setFromUnitVectors(AXIS_Y, _d);
    _p.set(Math.cos(a) * ramp, 0, Math.sin(a) * ramp).applyQuaternion(_q);
    _p.x += x; _p.y += y; _p.z += z;
    this.drones.add(_m.compose(_p, _q, _s.setScalar(D.scale)), this.cfg.drones);
    this.#glow(_p.x, _p.y, _p.z, D.glowRadius, this.colors.drone);
    return true;
  }

  /** A glow of this frame only (halo) */
  #glow(x, y, z, r, color) {
    this.glows ??= this.#makeGlows();
    _at.set(x, y, z);
    this.glows.add(_m.compose(_at, _q2.identity(), _s.setScalar(r)), color, this.cfg.glows);
  }

  /** A held beam that heats up: x its width / share of the way to white at ramp 0..1 (EffectsView.updateBeams) */
  beamWidth(ramp) { return this.#ready() ? 1 + (this.fx.beam.width - 1) * ramp : 1; }
  beamWhite(ramp) { return this.#ready() ? this.fx.beam.white * ramp : 0; }

  /** After the projectiles of the frame: harpoons, flashes, rings, dust */
  end() {
    const dt = this.dt;
    if (this.fx || this.#wanted()) {
      if (this.#ready()) {
        this.#cracks();
        this.#harpoons(dt);
        this.#stompsLanding(dt);
        this.#flashes(dt);
        this.#ringsOf(dt);
        this.#dust(dt);
      }
    }
    this.glows?.finish();
    this.balls?.finish();
    this.drones?.finish();
    this.head?.finish();
    this.links?.finish();
  }

  /** The table is fetched only in a match that has a part of it (MechsView / AnimArms ask for it too) */
  #wanted() {
    const mechs = this.sim.mechs;
    for (let i = 0; i < mechs.length; i++) if (mechs[i].harpoon?.phase > 0) return true;
    return false;
  }

  /** Whip cracks the nodes report (PartNodes.takeCrack): others from MechsView, the own from the cockpit arms */
  #cracks() {
    const list = this.mechs?.partNodes;
    if (list) for (let i = 0; i < list.length; i++) if (list[i]) this.#crackOf(list[i]);
    const own = this.#ownNodes();
    if (own) this.#crackOf(own);
  }

  #crackOf(pn) {
    for (let k = 0; k < 2; k++) {
      const C = pn.takeCrack(k, _at);
      if (!C) continue;
      _c.set(C.color);
      this.#flash(_at.x, _at.y, _at.z, C.radius, C.radius, C.radius, _q.identity(), _c, C.seconds);
      this.effects.burst(_at.x, _at.y, _at.z, C.sparks);
    }
  }

  /**
   * [C181 round 2] The tip on its own clock: with every new state (a tick here, a snapshot sample of 2+ ticks on a network
   * client) it sets off from where it is DRAWN to the new place and gets there within the time between the two states. The
   * views' alpha would play one step again and again when the target stands still, and twice over at 15 Hz snapshots.
   */
  #harpoons(dt) {
    const sim = this.sim;
    const mechs = sim.mechs;
    const A = this.hFrom, B = this.hTo, N = this.hNow;
    const nv = sim.netView;
    for (let i = 0; i < mechs.length; i++) {
      const hp = mechs[i].harpoon;
      if (!hp || !(hp.phase > 0)) { this.hOn[i] = 0; continue; }
      const o = i * 3;
      // tick of the state: a client's other mechs come from the interpolated sample, the own one from the newest snapshot
      const tick = nv && nv.valid && i !== sim.playerIndex ? nv.sampleTick : sim.tick;
      if (!this.hOn[i]) {
        this.hOn[i] = 1;
        A[o] = B[o] = hp.x; A[o + 1] = B[o + 1] = hp.y; A[o + 2] = B[o + 2] = hp.z;
        this.hTick[i] = tick;
        this.hAge[i] = 0;
        this.hSpan[i] = sim.dt;
      } else if (tick !== this.hTick[i]) {
        for (let a = 0; a < 3; a++) A[o + a] = N[o + a];
        B[o] = hp.x; B[o + 1] = hp.y; B[o + 2] = hp.z;
        this.hSpan[i] = Math.max(1, Math.min(ANIM_VIEW.maxInterpTicks, tick - this.hTick[i])) * sim.dt;
        this.hTick[i] = tick;
        this.hAge[i] = 0;
      }
      this.hAge[i] += dt;
      const k = Math.min(1, this.hAge[i] / this.hSpan[i]);
      for (let a = 0; a < 3; a++) N[o + a] = A[o + a] + (B[o + a] - A[o + a]) * k;
      const pn = this.#nodesOf(i);
      if (!this.#startOf(i, pn, hp)) continue;   // the bearer is not seen (fog of war) and I am not its target
      _tip.set(N[o], N[o + 1], N[o + 2]);
      this.#drawHarpoon(pn, hp.phase);
    }
  }

  #nodesOf(i) {
    if (i === this.sim.playerIndex) return this.#ownNodes();
    return this.mechs?.partNodesOfMech(i) ?? null;
  }

  /** PartNodes of the own cockpit arms (null with the grey fallback arms) */
  #ownNodes() {
    const arms = this.arms ? this.arms() : null;
    return arms?.partNodes ?? null;
  }

  /** Mouth of the harpoon tube of mech i into _from; false = nothing to draw */
  #startOf(i, pn, hp) {
    const hidden = i !== this.sim.playerIndex && this.mechs?.isDrawn(i) === false;
    if (hidden && !(hp.targetKind === HARPOON_TARGET.MECH && hp.targetId === this.sim.playerIndex)) return false;
    if (!hidden && pn?.point('harpoon', _from)) return true;
    const m = this.sim.mechs[i];
    _from.set(m.x, groundAt(this.sim.world.arena, m.x, m.z) + (m.alt ?? 0) + MECH_SHAPE.height * this.fx.harpoon.fallbackHeightShare, m.z);
    return true;
  }

  #drawHarpoon(pn, phase) {
    const H = this.fx.harpoon;
    _d.subVectors(_tip, _from);
    let len = _d.length();
    if (len < EPS) return;
    _d.multiplyScalar(1 / len);
    this.#makeHead(pn);
    if (this.head) {
      _q.setFromUnitVectors(AXIS_Y, _d);
      _p.copy(_tip).addScaledVector(_d, -this.headTip);
      this.head.add(_m.compose(_p, _q, _s.setScalar(this.headScale)), this.sim.mechs.length);
      len = Math.max(0, len - this.headTip);
    }
    // chain: taut while it hauls, a little slack in the air
    this.links ??= this.#makeLinks();
    const room = this.cfg.links - this.links.n;
    const n = Math.min(room, Math.ceil(len / (H.linkM * this.cfg.linkStretch)));
    if (n <= 0) return;
    const step = len / n;
    const sag = phase === HARPOON_PHASE.HOLD ? 0 : len * (phase === HARPOON_PHASE.RETURN ? H.returnSagShare : H.sagShare);
    _q.setFromUnitVectors(AXIS_Z, _d);
    _q2.copy(_q).multiply(_roll);
    _s.set(H.linkWidth, H.linkWidth, step * LINK_LONG);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      _p.copy(_from).addScaledVector(_d, t * len);
      _p.y -= sag * 4 * t * (1 - t);
      this.links.add(_m.compose(_p, k & 1 ? _q2 : _q, _s), null, this.cfg.links);
    }
  }

  #stompsLanding(dt) {
    for (let i = 0; i < MAX_WAITING; i++) {
      if (this.wLeft[i] < 0) continue;
      this.wLeft[i] -= dt;
      if (this.wLeft[i] > 0) continue;
      this.wLeft[i] = -1;
      this.#stompNow(this.wPos[i * 4], this.wPos[i * 4 + 1], this.wPos[i * 4 + 2], this.wPos[i * 4 + 3]);
    }
  }

  #flashes(dt) {
    if (this.gCount === 0) return;
    this.glows ??= this.#makeGlows();
    const P = this.gPos, S = this.gSize, Q = this.gQuat, C = this.gCol, A = this.gAge, L = this.gLife;
    let i = 0;
    while (i < this.gCount) {
      A[i] += dt;
      if (A[i] >= L[i]) {
        const last = --this.gCount;   // swap-remove
        if (i !== last) {
          for (let a = 0; a < 3; a++) { P[i * 3 + a] = P[last * 3 + a]; S[i * 3 + a] = S[last * 3 + a]; C[i * 3 + a] = C[last * 3 + a]; }
          for (let a = 0; a < 4; a++) Q[i * 4 + a] = Q[last * 4 + a];
          A[i] = A[last]; L[i] = L[last];
        }
        continue;
      }
      const k = A[i] / L[i];
      const g = 0.45 + 0.55 * (1 - (1 - k) * (1 - k));   // opens fast
      const f = (1 - k) * (1 - k);
      _p.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      _q.set(Q[i * 4], Q[i * 4 + 1], Q[i * 4 + 2], Q[i * 4 + 3]);
      _s.set(S[i * 3] * g, S[i * 3 + 1] * g, S[i * 3 + 2] * g);
      this.glows.add(_m.compose(_p, _q, _s), _c.setRGB(C[i * 3] * f, C[i * 3 + 1] * f, C[i * 3 + 2] * f), this.cfg.glows);
      i++;
    }
  }

  #ringsOf(dt) {
    if (this.rCount === 0 && !this.rings) return;
    this.rings ??= this.#makeRings();
    const P = this.rPos, A = this.rAge;
    const life = this.fx.stomp.seconds;
    let i = 0;
    while (i < this.rCount) {
      A[i] += dt;
      if (A[i] >= life) {
        const last = --this.rCount;
        if (i !== last) { for (let a = 0; a < 4; a++) P[i * 4 + a] = P[last * 4 + a]; A[i] = A[last]; }
        continue;
      }
      const k = 1 - A[i] / life;
      const r = P[i * 4 + 3] * (1 - k * k);
      _m.makeScale(r, 1, r).setPosition(P[i * 4], P[i * 4 + 1], P[i * 4 + 2]);
      this.rings.add(_m, _c.copy(this.colors.ring).multiplyScalar(k), this.cfg.rings);
      i++;
    }
    this.rings.finish();
  }

  #dust(dt) {
    if (this.uCount === 0 && !this.puffs) return;
    this.puffs ??= this.#makePuffs();
    const S = this.fx.stomp;
    const P = this.uPos, V = this.uVel, A = this.uAge;
    const drag = Math.exp(-3 * dt);
    let i = 0;
    while (i < this.uCount) {
      A[i] += dt;
      if (A[i] >= S.puffSeconds) {
        const last = --this.uCount;
        if (i !== last) {
          for (let a = 0; a < 3; a++) { P[i * 3 + a] = P[last * 3 + a]; V[i * 3 + a] = V[last * 3 + a]; }
          A[i] = A[last]; this.uSeed[i] = this.uSeed[last];
        }
        continue;
      }
      for (let a = 0; a < 3; a++) P[i * 3 + a] += V[i * 3 + a] * dt;
      V[i * 3] *= drag; V[i * 3 + 2] *= drag;
      const t = A[i] / S.puffSeconds;
      const size = S.puffSize * (0.5 + t);
      _m.makeScale(size, size, size).setPosition(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      this.puffs.add(_m, _c.setRGB(Math.min(1, t / DUST_FADE_IN) * (1 - t), this.uSeed[i], 0), this.cfg.puffs);
      i++;
    }
    this.puffs.finish();
  }

  // --------------------------------------------------------------------------------------------------------- batches

  #own(o) { this.owned.push(o); return o; }

  #makeGlows() {
    const geo = this.#own(new THREE.IcosahedronGeometry(1, 3));
    const mat = this.#own(new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending }));
    return new Batch(this.scene, geo, mat, GRAPHICS.partNodes.full.glows, true, 6);
  }

  #makeBalls() {
    const geo = this.#own(new THREE.IcosahedronGeometry(1, 3));
    const mat = this.#own(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    return new Batch(this.scene, geo, mat, GRAPHICS.partNodes.full.balls, true);
  }

  #makeRings() {
    const geo = this.#own(new THREE.RingGeometry(1 - RING_WIDTH, 1, RING_SEGMENTS));
    geo.rotateX(-Math.PI / 2);
    const mat = this.#own(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    return new Batch(this.scene, geo, mat, GRAPHICS.partNodes.full.rings, true, 5);
  }

  #makePuffs() {
    const geo = this.#own(new THREE.PlaneGeometry(1, 1));
    const mat = this.#own(new THREE.ShaderMaterial({
      uniforms: { uColor: { value: this.colors.dust }, uOpacity: { value: DUST_OPACITY }, uSoft: { value: DUST_SOFT },
        uLumps: { value: DUST_LUMPS } },
      vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG, transparent: true, depthWrite: false,
    }));
    return new Batch(this.scene, geo, mat, GRAPHICS.partNodes.full.puffs, true, 4);
  }

  #makeLinks() {
    const geo = this.#own(new THREE.TorusGeometry(0.4, 0.1, 4, 8));   // in the XY plane, 1 x 1 with the tube
    geo.rotateY(Math.PI / 2);                                          // its plane along the chain (z)
    const mat = this.#own(new THREE.MeshLambertMaterial({ color: this.colors.chain }));
    return new Batch(this.scene, geo, mat, GRAPHICS.partNodes.full.links, false);
  }

  /** Head of the harpoon from the first bearer whose model is there (every bearer in one batch) */
  #makeHead(pn) {
    if (this.head || !pn) return;
    const node = pn.points.get('harpoonHead');
    const tip = pn.points.get('harpoon');
    if (!node || !tip) return;
    this.headScale = pn.model.mechType.scale;
    this.headTip = node.position.distanceTo(tip.position) * this.headScale;
    // from the type's source tree: the mech's own copy may wear a damage / flash / cloak material right now
    this.head = new TreeBatch(this.scene, pn.model.mechType.roots.torso.getObjectByName(node.name) ?? node, this.sim.mechs.length);
  }

  // ----------------------------------------------------------------------------------------------------------- state

  /** Round restart: every running effect gone */
  clear() {
    this.gCount = 0; this.rCount = 0; this.uCount = 0;
    this.wLeft.fill(-1);
    this.hOn.fill(0);   // a new harpoon sets every other field of its mech
    this.hTick.fill(0); this.hAge.fill(0);
    for (const b of [this.glows, this.balls, this.rings, this.puffs, this.links, this.drones, this.head]) b?.finish();   // n = 0
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const b of [this.glows, this.balls, this.rings, this.puffs, this.links, this.drones, this.head]) b?.dispose();
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    this.glows = this.balls = this.rings = this.puffs = this.links = this.drones = this.head = null;
    this.mechs = null; this.arms = null; this.library = null;
  }
}
