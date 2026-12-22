// STEEL MEN: Crew - [C113] Monster Hunter ranged signatures: the TEMPORARY look (stand-ins) until block C111 delivers the
// models and clips (docs/notes/c113-hunter-ranged-signatures.md, docs/monster-hunter/GUIDE.md "Podpisy"). MonstersView
// owns one (a type with rangedSignature data) and calls: pose() from huntPose (the body's wind-up swell), onEvent(),
// update() after its own drawing, dispose(). Works the same on the host and on a network client: zones / flyers come from
// sim.monsters.fx (host: the simulation; client: the snapshot, protocol v28), the monsters' state / attack / yaw from
// their records, short shows (roar rings, flash) from the MONSTER_FX events.
//
// Anim hooks (data monsters.<id>.rangedSignature.anim -> type.rsig.anim): clipOf(m, type) names the clip of the current
// wind-up / strike (cast / charge / roar / flash); a model family with that clip plays it (C111), else the stand-ins here:
//   wind-up   - the body swells (castSwell, breath in); a lure blinks (flash ball pulsing at castGlowHz)
//   slime / lava pools - flat discs (lava pulsing), growing in and shrinking out over puddleFadeSeconds
//   lob / lava ball    - a ball on a drawn arc (ballArcShare x the throw's length; the simulation needs none: over cover)
//                        from the throw's start to its warn circle (LeapMarkers draws the circle)
//   geyser column      - a translucent cylinder of the zone's radius, columnHeight m high, rising and falling over its seconds
//   swarm flyers       - [C163] the model, flying (HunterFlyers.js); flat flapping diamonds until it has arrived
//   beam               - a thin aim line while charging (narrowing as it nears), then the beam (width x beamWidthShare)
//   roar               - [C167] rings one after another out of the mouths, widening into the cone of the hit (roarSeconds);
//                        they stay where the roar was let out (the hit is done at once), also when the monster turns or dies
//   flash              - a white ball for flashSeconds
// Every count / size / colour from rules.defense.hunter.view.ranged (src/config/arena.js); round meshes with fewer
// segments under lowEffectScale effect density; particles x the effect density. No allocation per frame; every mesh /
// geometry / material freed by dispose(). The cockpit's blinding / ink / sway / status icons are HudDefense + ArenaView.

import * as THREE from 'three';
import { clamp, lerp } from '../sim/math.js';
import { EV } from '../sim/events.js';
import { MONSTER_STATE } from '../sim/monsters.js';
import { RSIG, RZONE, RFX, huntAtk, zoneFlies } from '../sim/monsterSig.js';   // import-free module
import { getRenderSettings } from '../core/Graphics.js';
import { HunterFlyers } from './HunterFlyers.js';   // [C163]

const TAU = Math.PI * 2;
const FLYER_FLAT = 0.3;        // a flyer's body height share of its size (a flat diamond)
const FLYER_SMOOTH = 12;       // 1/s: a client's flyer follows the snapshot this fast (exponential smoothing)
const BALL_SEGMENTS = [10, 8]; // stand-in ball (width, height segments)
const LURE_GLOW_SHARE = 0.25; // the lure's blinking ball while winding up: this share of the flash's size (at most)
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Euler();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

// [C167] a ring of the roar: geometry = torus of radius 1 and tube 1, so position - normal = the circle in its middle and the
// real radius and thickness (m) come per instance: aRing = (radius, half thickness, opacity share). Soft edge and a darker
// rim by how much the surface faces the camera: the same from the front and from the side. Nothing deeper than uFloor.
const RING_VERT = /* glsl */ `
attribute vec3 aRing;
uniform float uFloor;
varying vec3 vN;
varying vec3 vV;
varying float vA;
void main() {
  vec4 wp = modelMatrix * instanceMatrix * vec4((position - normal) * aRing.x + normal * aRing.y, 1.0);
  wp.y = max(wp.y, uFloor);
  vN = mat3(modelMatrix) * (mat3(instanceMatrix) * normal);
  vV = cameraPosition - wp.xyz;
  vA = aRing.z;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const RING_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uEdge;
uniform float uOpacity;
uniform float uSoft;
uniform vec2 uCore;
varying vec3 vN;
varying vec3 vV;
varying float vA;
void main() {
  float f = abs(dot(normalize(vN), normalize(vV)));
  float a = uOpacity * vA * smoothstep(0.0, uSoft, f);
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(uEdge, uColor, smoothstep(uCore.x, uCore.y, f)), a);
  #include <colorspace_fragment>
}`;
const MIN_SOFT = 1e-3;         // smoothstep needs its edges apart

/** Clip hook of a signature kind's wind-up (type.rsig.anim key) */
const HOOK = new Array(RSIG.GEYSER + 1).fill('cast');
HOOK[RSIG.ROAR] = 'roar'; HOOK[RSIG.BEAM] = 'charge'; HOOK[RSIG.FLASH] = 'flash';

export class HunterRangedView {
  /**
   * @param {THREE.Scene} scene
   * @param {object} sim  ArenaSim / the network mirror's sim
   * @param {object|null} effects  EffectsView (splat / burst), null = no particles
   * @param {object|null} view  MonstersView ([C163] the flyers' model is drawn as its monsters; null = diamonds)
   */
  constructor(scene, sim, effects = null, view = null) {
    this.scene = scene;
    this.sim = sim;
    this.effects = effects;
    this.def = sim.world.defense;
    const c = sim.rules.defense.hunter.view.ranged;
    this.cfg = c;
    this.muzzleShare = sim.rules.defense.hunter.ranged.beamMuzzleShare;
    const fx = sim.monsters.fx;
    const nz = fx ? fx.zones.length : 1, nf = fx ? fx.flyers.length : 1;
    const cap = sim.monsters.list.length;
    this.capacity = cap;
    this.time = 0;
    // per pool slot: the monster the shows belong to, its roar ([C167] start; the middle of the mouths, yaw, first radius,
    // flight length, last radius, scale at that moment) and flash (start, place)
    this.id = new Float64Array(cap);
    this.roarT = new Float32Array(cap).fill(-1);
    this.roarX = new Float32Array(cap); this.roarY = new Float32Array(cap); this.roarZ = new Float32Array(cap);
    this.roarYaw = new Float32Array(cap);
    this.roarR0 = new Float32Array(cap); this.roarR1 = new Float32Array(cap);
    this.roarLen = new Float32Array(cap);
    this.roarScale = new Float32Array(cap);
    this.flashT = new Float32Array(cap).fill(-1);
    this.flashX = new Float32Array(cap); this.flashY = new Float32Array(cap); this.flashZ = new Float32Array(cap);
    // per flyer slot: drawn position (smoothed) and its id
    this.flyerId = new Float64Array(nf);
    this.fx = new Float32Array(nf); this.fy = new Float32Array(nf); this.fz = new Float32Array(nf);
    const weak = (getRenderSettings().effectScale ?? 1) < c.lowEffectScale;
    const seg = weak ? c.lowSegments : c.segments;
    this.meshes = [];
    this.geos = [];
    this.mats = [];
    const basic = (color, opacity) => this.mat(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    // pools: flat discs
    this.discGeo = this.geo(new THREE.CircleGeometry(1, seg).rotateX(-Math.PI / 2));
    this.slime = this.instanced(this.discGeo, basic(c.slimeColor, c.slimeOpacity), nz);
    this.lava = this.instanced(this.discGeo, basic(0xffffff, c.lavaOpacity), nz);
    this.lavaColor = new THREE.Color(c.lavaColor);
    // lobbed balls (per-instance colour: crystal / lava)
    this.ballGeo = this.geo(new THREE.SphereGeometry(1, BALL_SEGMENTS[0], BALL_SEGMENTS[1]));
    this.balls = this.instanced(this.ballGeo, this.mat(new THREE.MeshBasicMaterial({ color: 0xffffff })), nz);
    this.crystalColor = new THREE.Color(c.crystalColor);
    this.lavaBallColor = new THREE.Color(c.lavaBallColor);
    // geyser columns: an open cylinder 0..1 up
    this.tubeGeo = this.geo(new THREE.CylinderGeometry(1, 1, 1, seg, 1, true).translate(0, 0.5, 0));
    this.columns = this.instanced(this.tubeGeo, basic(c.columnColor, c.columnOpacity), nz);
    // flyers: a flat diamond
    this.flyerGeo = this.geo(new THREE.OctahedronGeometry(1, 0));
    this.flyers = this.instanced(this.flyerGeo, this.mat(new THREE.MeshLambertMaterial({ color: c.flyerColor })), nf);
    // beams / charge lines: the same tube laid along the direction (per monster)
    this.beams = this.instanced(this.tubeGeo, basic(c.beamColor, 1), cap);
    this.charges = this.instanced(this.tubeGeo, basic(c.beamColor, c.chargeOpacity), cap);
    // [C167] roar rings: circles round the Z axis (the monster's forward at yaw 0), size and opacity per instance (RING_VERT)
    this.rings = Math.max(1, weak ? c.roarLowRings : c.roarRings);
    this.ringGeo = this.geo(new THREE.TorusGeometry(1, 1, c.roarTubeSegments, weak ? c.roarLowSegments : c.roarSegments));
    this.ringLook = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap * this.rings) * 3), 3);
    this.ringLook.setUsage(THREE.DynamicDrawUsage);
    this.ringGeo.setAttribute('aRing', this.ringLook);
    this.roars = this.instanced(this.ringGeo, this.mat(new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(c.roarColor) }, uEdge: { value: new THREE.Color(c.roarEdgeColor) },
        uOpacity: { value: c.roarOpacity }, uSoft: { value: Math.max(MIN_SOFT, c.roarSoft) },
        uCore: { value: new THREE.Vector2(c.roarCore[0], c.roarCore[1]) }, uFloor: { value: -c.roarGroundDepth },
      },
      vertexShader: RING_VERT, fragmentShader: RING_FRAG, transparent: true, depthWrite: false,
    })), cap * this.rings);
    // flash balls (and the lure's blinking while it winds up)
    this.flashMat = basic(c.flashColor, 1);
    this.flashes = this.instanced(this.ballGeo, this.flashMat, cap);
    // [C163] the swarm flyers as models (a type with the signature 'swarm')
    this.swarm = view && fx && c.swarm && this.def.types.some((t) => t.rsig?.kind === RSIG.SWARM)
      ? new HunterFlyers(scene, sim, effects, view) : null;
  }

  geo(g) { this.geos.push(g); return g; }
  mat(m) { this.mats.push(m); return m; }

  instanced(geo, mat, n) {
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.scene.add(mesh);
    this.meshes.push(mesh);
    return mesh;
  }

  reset() {
    this.id.fill(0);
    this.roarT.fill(-1);
    this.flashT.fill(-1);
    this.flyerId.fill(0);
    for (const mesh of this.meshes) mesh.count = 0;
    this.swarm?.reset();
  }

  /** The ranged signature attack monster m runs now (its wind-up / strike), null = none (off / another attack) */
  attackOf(m, type) {
    if (m.atk < 0 || !type.attacks) return null;
    const at0 = type.attacks[m.atk];
    if (!at0 || !at0.rsig) return null;
    const at = huntAtk(this.def, at0);
    return at === at0 ? null : at;
  }

  /** The clip hook of monster m's current ranged signature wind-up (type.rsig.anim[hook]: C111's clip name), '' = none */
  clipOf(m, type) {
    if (m.state !== MONSTER_STATE.WINDUP && m.state !== MONSTER_STATE.ATTACK) return '';
    const at = this.attackOf(m, type);
    if (!at) return '';
    const hook = HOOK[at.rsig.kind] ?? 'cast';
    return at.rsig.anim?.[hook] ?? '';
  }

  /** The body of monster m winding up a ranged signature (MonstersView.huntPose): swells; k = the wind-up's progress */
  pose(m, type, st, k, out) {
    if (st !== MONSTER_STATE.WINDUP) return out;
    const at = this.attackOf(m, type);
    if (!at || this.clipOf(m, type)) return out;   // a clip plays the wind-up
    const sw = 1 + this.cfg.castSwell * clamp(k, 0, 1);
    out.sw *= sw; out.sy *= sw;
    return out;
  }

  own(m) {
    const s = m.slot;
    if (this.id[s] === m.id) return;
    this.id[s] = m.id; this.roarT[s] = -1; this.flashT[s] = -1;
  }

  /** A simulation event (MonstersView forwards them): roar / flash shows, particles of impacts and downed flyers */
  onEvent(e) {
    if (e.type !== EV.MONSTER_FX) return;
    const k = getRenderSettings().effectScale ?? 1;
    const fx = this.effects;
    this.swarm?.onEvent(e);   // [C163] a flyer's end: it falls
    switch (e.b) {
      case RFX.ROAR: case RFX.FLASH: {
        const s = e.a;
        if (s < 0 || s >= this.capacity) return;
        const m = this.sim.monsters.list[s];
        if (!m || m.id !== e.u) return;
        this.own(m);
        if (e.b === RFX.ROAR) this.startRoar(s, m, e);
        else { this.flashT[s] = this.time; this.flashX[s] = e.x; this.flashY[s] = e.y; this.flashZ[s] = e.z; }
        break;
      }
      case RFX.IMPACT:
        if (fx) fx.burst(e.x, 0, e.z, Math.round(this.cfg.segments * k));
        break;
      case RFX.FLYER_DOWN: case RFX.FLYER_HIT:
        if (fx) fx.burst(e.x, e.y, e.z, Math.round(this.cfg.lowSegments * k));
        break;
      default: break;
    }
  }

  /**
   * [C167] Monster m (slot s) lets out a roar (event ROAR: x, z = its middle, v = the range past its radius): the rings fly
   * from between its mouths to the end of the hit (monsterRanged.js roar: radius + v ahead, halfArc to the sides)
   */
  startRoar(s, m, e) {
    const c = this.cfg, mouth = c.roarMouth;
    const type = this.def.types[m.type];
    const at = type ? this.attackOf(m, type) : null;
    const half = Math.min((at ? at.rsig.halfArc : type?.rsig?.halfArc) ?? 0, c.roarMaxHalfDeg * (Math.PI / 180));
    const h = m.height * (this.def.tiers[m.tier]?.size ?? 1);
    const reach = m.radius + (e.v > 0 ? e.v : m.radius);
    const ahead = Math.min(mouth.ahead * h, reach);
    this.roarT[s] = this.time;
    this.roarX[s] = e.x - Math.sin(m.yaw) * ahead;
    this.roarY[s] = mouth.up * h;
    this.roarZ[s] = e.z - Math.cos(m.yaw) * ahead;
    this.roarYaw[s] = m.yaw;
    this.roarLen[s] = reach - ahead;
    this.roarR0[s] = mouth.radius * h;
    this.roarR1[s] = Math.max(this.roarR0[s], reach * Math.tan(half));
    this.roarScale[s] = m.scale ?? 1;
  }

  /** [C167] The rings of the roar in slot s at time t from instance n on; returns the next free instance */
  drawRoar(s, t, n) {
    const c = this.cfg;
    const age = t - this.roarT[s];
    if (age >= c.roarSeconds) { this.roarT[s] = -1; return n; }
    const flight = c.roarSeconds * (1 - c.roarSpread);
    const gap = this.rings > 1 ? (c.roarSeconds * c.roarSpread) / (this.rings - 1) : 0;
    const sin = Math.sin(this.roarYaw[s]), cos = Math.cos(this.roarYaw[s]);
    _m.makeRotationY(this.roarYaw[s]);
    for (let i = 0; i < this.rings; i++) {
      const k = (age - i * gap) / flight;
      if (k < 0 || k >= 1) continue;   // not out yet / gone
      const go = 1 - Math.pow(1 - k, c.roarEase);
      const d = this.roarLen[s] * go;
      _m.setPosition(this.roarX[s] - sin * d, this.roarY[s], this.roarZ[s] - cos * d);
      this.roars.setMatrixAt(n, _m);
      const show = clamp(k / c.roarFadeIn, 0, 1) * clamp((1 - k) / (1 - c.roarFadeFrom), 0, 1);
      this.ringLook.setXYZ(n, lerp(this.roarR0[s], this.roarR1[s], go), lerp(c.roarTube[0], c.roarTube[1], go) * this.roarScale[s], show);
      n++;
    }
    return n;
  }

  /**
   * Per frame after MonstersView drew the bodies
   * @param {number} dt frame seconds; frozen = round over (nothing moves); camera = for the flyers' LOD (null = none)
   */
  update(dt, alpha, frozen = false, camera = null) {
    const c = this.cfg;
    if (!frozen) this.time += dt;
    const t = this.time;
    const sim = this.sim;
    const fx = sim.monsters.fx;
    let ns = 0, nl = 0, nb = 0, nc = 0, nf = 0;
    if (fx && fx.zoneCount > 0) {
      const zs = fx.zones;
      for (let i = 0; i < zs.length; i++) {
        const z = zs[i];
        if (!z.active) continue;
        if (z.kind === RZONE.SLIME || z.kind === RZONE.LAVA) {   // pools: grow in, shrink out
          const age = z.dur - z.t;
          const f = c.puddleFadeSeconds > 0 ? clamp(Math.min(age, z.t) / c.puddleFadeSeconds, 0, 1) : 1;
          const r = z.r * f;
          _m.makeScale(r, 1, r);
          _m.setPosition(z.x, c.puddleLift * (z.kind === RZONE.LAVA ? 2 : 1), z.z);
          if (z.kind === RZONE.SLIME) this.slime.setMatrixAt(ns++, _m);
          else {
            this.lava.setMatrixAt(nl, _m);
            _c.copy(this.lavaColor).multiplyScalar(1 - c.lavaPulseShare * (0.5 + 0.5 * Math.sin(t * TAU * c.lavaPulseHz + i)));
            this.lava.setColorAt(nl++, _c);
          }
        } else if (zoneFlies(z.kind)) {   // a ball on its arc from the throw's start to the circle
          const k = z.dur > 0 ? clamp(1 - z.t / z.dur, 0, 1) : 1;
          const dx = z.x - z.sx, dz = z.z - z.sz;
          const len = Math.sqrt(dx * dx + dz * dz);
          const h = 4 * c.ballArcShare * len * k * (1 - k);
          _v.set(lerp(z.sx, z.x, k), h + c.ballSize, lerp(z.sz, z.z, k));
          _q.identity();
          _s.setScalar(c.ballSize);
          _m.compose(_v, _q, _s);
          this.balls.setMatrixAt(nb, _m);
          this.balls.setColorAt(nb++, z.kind === RZONE.LOB ? this.crystalColor : this.lavaBallColor);
        } else if (z.kind === RZONE.COLUMN) {   // the geyser's column rises and falls over its seconds
          const k = z.dur > 0 ? clamp(z.t / z.dur, 0, 1) : 0;
          _m.makeScale(z.r, Math.max(1e-3, c.columnHeight * Math.sin(Math.PI * k)), z.r);
          _m.setPosition(z.x, 0, z.z);
          this.columns.setMatrixAt(nc++, _m);
        }
      }
    }
    this.swarm?.update(dt, alpha, camera, frozen);   // [C163]
    if (fx && fx.flyerCount > 0 && !this.swarm?.ready) {
      const fs = fx.flyers;
      const follow = frozen ? 0 : 1 - Math.exp(-FLYER_SMOOTH * dt);
      for (let i = 0; i < fs.length; i++) {
        const f = fs[i];
        if (!f.active) { this.flyerId[i] = 0; continue; }
        if (this.flyerId[i] !== f.id) { this.flyerId[i] = f.id; this.fx[i] = f.x; this.fy[i] = f.y; this.fz[i] = f.z; }
        else { this.fx[i] += (f.x - this.fx[i]) * follow; this.fy[i] += (f.y - this.fy[i]) * follow; this.fz[i] += (f.z - this.fz[i]) * follow; }
        const dx = f.x - f.px, dz = f.z - f.pz;
        const yaw = dx * dx + dz * dz > 1e-8 ? Math.atan2(-dx, -dz) : 0;
        _e.set(0, yaw, c.flyerFlapDeg * (Math.PI / 180) * Math.sin(t * TAU * c.flyerFlapHz + i));
        _q.setFromEuler(_e);
        _v.set(this.fx[i], this.fy[i], this.fz[i]);
        _s.set(c.flyerSize, c.flyerSize * FLYER_FLAT, c.flyerSize);
        _m.compose(_v, _q, _s);
        this.flyers.setMatrixAt(nf++, _m);
      }
    }
    // per monster: roar rings, beams / charge lines, flashes and the lure's blink
    let nbm = 0, nch = 0, nr = 0, nfl = 0;
    const list = sim.monsters.list;
    const types = this.def.types;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (this.roarT[i] >= 0) nr = this.drawRoar(i, t, nr);   // [C167] also when it has died since
      if (!m.active || !m.alive) continue;
      const type = types[m.type];
      if (!type?.rsig) continue;
      if (this.id[i] !== m.id) this.own(m);
      const at = this.attackOf(m, type);
      const kind = at ? at.rsig.kind : 0;
      const hy = m.height * this.muzzleShare;
      if (kind === RSIG.BEAM && (m.state === MONSTER_STATE.WINDUP || m.state === MONSTER_STATE.ATTACK)) {
        const fire = m.state === MONSTER_STATE.ATTACK;
        let yaw = m.yaw;
        if (!fire && m.strikeTarget >= 0 && m.strikeTarget < sim.mechs.length) {
          const o = sim.mechs[m.strikeTarget];
          yaw = Math.atan2(-(o.x - m.x), -(o.z - m.z));
        }
        const k = !fire && at.windup > 0 ? clamp(1 - m.timer / at.windup, 0, 1) : 1;
        const w = fire ? at.rsig.width * (m.scale ?? 1) * c.beamWidthShare : c.chargeWidth * lerp(1, c.chargeMinShare, k);
        if (fire) nbm = this.line(this.beams, nbm, m, yaw, hy, at.rsig.reach, w);
        else nch = this.line(this.charges, nch, m, yaw, hy, at.rsig.reach, w);
      }
      if (kind === RSIG.FLASH && m.state === MONSTER_STATE.WINDUP) {   // the lure blinks faster as the flash nears
        const k = at.windup > 0 ? clamp(1 - m.timer / at.windup, 0, 1) : 1;
        const b = 0.5 + 0.5 * Math.sin(t * TAU * c.castGlowHz * (1 + k));
        nfl = this.ball(nfl, m.x - Math.sin(m.yaw) * m.radius, hy, m.z - Math.cos(m.yaw) * m.radius,
          c.flashSize * (m.scale ?? 1) * LURE_GLOW_SHARE * (0.5 + 0.5 * b * k));
      }
      if (this.flashT[i] >= 0) {
        const age = t - this.flashT[i];
        if (age > c.flashSeconds) this.flashT[i] = -1;
        else nfl = this.ball(nfl, this.flashX[i], this.flashY[i], this.flashZ[i],
          c.flashSize * (m.scale ?? 1) * (1 - (c.flashSeconds > 0 ? age / c.flashSeconds : 1)));
      }
    }
    this.flush(this.slime, ns); this.flush(this.lava, nl); this.flush(this.balls, nb); this.flush(this.columns, nc);
    this.flush(this.flyers, nf); this.flush(this.beams, nbm); this.flush(this.charges, nch);
    this.flush(this.roars, nr); this.flush(this.flashes, nfl);
    if (nr > 0) this.ringLook.needsUpdate = true;
  }

  /** A beam / charge line (instance n of mesh) from monster m's head along yaw, length L, radius w; returns n + 1 */
  line(mesh, n, m, yaw, hy, L, w) {
    const r = Math.max(1e-3, w);
    _d.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    _q.setFromUnitVectors(UP, _d);
    _v.set(m.x, hy, m.z);
    _s.set(r, L, r);
    _m.compose(_v, _q, _s);
    mesh.setMatrixAt(n, _m);
    return n + 1;
  }

  ball(n, x, y, z, r) {
    _v.set(x, y, z);
    _q.identity();
    _s.setScalar(Math.max(1e-3, r));
    _m.compose(_v, _q, _s);
    this.flashes.setMatrixAt(n, _m);
    return n + 1;
  }

  flush(mesh, n) {
    mesh.count = n;
    if (n) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    this.swarm?.dispose();   // [C163]
    this.swarm = null;
    for (const mesh of this.meshes) { this.scene.remove(mesh); mesh.dispose(); }
    this.meshes.length = 0;
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos.length = 0; this.mats.length = 0;
  }
}
