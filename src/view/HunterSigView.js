// STEEL MEN: Crew - [C112] Monster Hunter signature moves: the TEMPORARY look (stand-ins) until block C111 delivers the
// models and clips (docs/notes/c112-hunter-signatures.md, docs/monster-hunter/GUIDE.md "Podpisy"). MonstersView owns one
// and calls: pose() from huntPose (the body: ball squash / spin, sinking, hidden), onEvent(), update() after its own
// drawing, dispose(). Works the same on the host and on a network client (m.sig travels in the snapshot, protocol v27;
// the phase points come with the MONSTER_SIG events).
//
// Anim hooks (data monsters.<id>.signature.anim -> type.sig.anim): clipOf(m, type) names the clip of the current phase
// (roll / burrow / surface / dive / pull / heads); a model family with that clip plays it (C111), else the stand-ins here.
//   roll       - [C156] a model family with anim.curl really curls up and rolls (monsterCurl.js, MonstersView.curlState; from
//                here only the phase's time and the dust); the others: the body squashed into a ball
//                (ballSquash / ballWiden / ballSink), spinning by the rolled metres; dust trail; sparks at a crash
//   burrow     - sinks nose down (the sim's y), dust while digging / surfacing, hidden underground; the warn circle
//                (LeapMarkers) with dust and crack marks (InstancedMesh) growing as the burst nears. [C166] clods of earth
//                (one InstancedMesh ring) fly off while it digs in / comes up and off the mound (a squashed half ball,
//                InstancedMesh) that moves over it underground; their colour from setGroundColor (the map), else clodColor
//   dive       - sinks into the sea (sim y), splash drops; hidden; splash drops in its warn circle
//   pull       - tentacle cylinders (InstancedMesh) from the mouth: short while aiming, flying to the aim's end, to the
//                dragged mech
//   twin heads - the second head (a ball, InstancedMesh) beside the first: pulled back while winding up, lunging at
//                its mech when it bites
// Every count / size from rules.defense.hunter.view.sig (src/config/arena.js); particles x the effect density setting.
// No allocation per frame; every mesh / geometry / material freed by dispose().

import * as THREE from 'three';
import { lerp, clamp } from '../sim/math.js';
import { EV } from '../sim/events.js';
import { SIG, sigHidden } from '../sim/monsterSig.js';   // [C112 round 3] the import-free part
import { SIG_KIND } from '../sim/defenseWorld.js';
import { insideWater } from '../sim/barriers.js';   // [C166] clods on land, a splash in the water
import { getRenderSettings } from '../core/Graphics.js';
import { DEFENSE_VIEW } from '../config.js';

const CRACK_LEN_STEPS = 5;     // crack lengths vary in this many steps round the star (a fixed pattern per slot) ...
const CRACK_LEN_MIN = 0.6;     // ... from this share of the full length
const TENTACLE_SEGMENTS = 6;   // stand-in cylinder sides
const CLOD_DETAIL = 0;         // [C166] a clod = an icosahedron of this detail (20 faces)
const MOUND_SEGMENTS = [12, 5]; // [C166] the mound's half ball (around, up)
const CLOD_FRONT_SHARE = 0.7;  // [C166] digging in: the clods fly from this share of its radius ahead of it ...
const CLOD_SPREAD_SHARE = 0.5; // ... within this share of its radius
const CLOD_REST_LIFT = 0.5;    // [C166] a lying clod's middle is this share of its size over the ground
const CLOD_AXES = 7;           // [C166] spin axes cycle through this many fixed directions (no per-clod vector)
const HEAD_SEGMENTS = [12, 8]; // stand-in ball (width, height segments)
const TIP_SPREAD_SHARE = 0.3;  // the tentacles' tips lie this share of their root spread apart
const HEAD_BASE_COLOR = 0xffffff;   // the heads' material is white: the per-instance colour is the type's

const TAU = Math.PI * 2;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _s = new THREE.Vector3();
const _col = new THREE.Color();   // [C166] a clod's colour
const UP = new THREE.Vector3(0, 1, 0);

/** Clip hook of each phase (type.sig.anim key), '' = none */
const HOOK = new Array(SIG.TAIL_BACK + 1).fill('');
HOOK[SIG.ROLL_CURL] = 'roll'; HOOK[SIG.ROLL] = 'roll'; HOOK[SIG.ROLL_CRASH] = 'roll'; HOOK[SIG.ROLL_UNCURL] = 'roll';
HOOK[SIG.BURROW_DIG] = 'burrow'; HOOK[SIG.BURROW_SURFACE] = 'surface';
HOOK[SIG.DIVE_RUN] = 'dive'; HOOK[SIG.DIVE_SINK] = 'dive';
HOOK[SIG.PULL_AIM] = 'pull'; HOOK[SIG.PULL_SHOT] = 'pull'; HOOK[SIG.PULL_DRAG] = 'pull'; HOOK[SIG.PULL_BITE] = 'pull';
HOOK[SIG.HEADS_WIND] = 'heads'; HOOK[SIG.HEADS_BITE] = 'heads';
HOOK[SIG.TAIL_WIND] = 'tail'; HOOK[SIG.TAIL_SWING] = 'tail'; HOOK[SIG.TAIL_BACK] = 'tail';   // [C158]

export class HunterSigView {
  /**
   * @param {THREE.Scene} scene
   * @param {object} sim  ArenaSim / the network mirror's sim
   * @param {object|null} effects  EffectsView (splat / burst), null = no particles
   * @param {object|null} rng  the view's own PRNG (never the simulation's)
   */
  constructor(scene, sim, effects = null, rng = null) {
    this.scene = scene;
    this.sim = sim;
    this.effects = effects;
    this.rng = rng;
    this.def = sim.world.defense;
    const cfg = sim.rules.defense.hunter.view.sig;
    this.cfg = cfg;
    this.fxHeight = sim.rules.defense.hunter.view.fxHeight;
    const cap = sim.monsters.list.length;
    this.capacity = cap;
    this.time = 0;
    // per pool slot: id of the monster the state below belongs to, the rolled metres (spin), last drawn position,
    // the tentacles' shot (start time, aim end, flight s), the warn circle (centre, radius)
    this.id = new Float64Array(cap);
    this.roll = new Float32Array(cap);
    this.lastX = new Float32Array(cap);
    this.lastZ = new Float32Array(cap);
    this.shotT = new Float32Array(cap);
    this.shotX = new Float32Array(cap);
    this.shotZ = new Float32Array(cap);
    this.shotS = new Float32Array(cap);
    this.warnX = new Float32Array(cap);
    this.warnZ = new Float32Array(cap);
    this.warnR = new Float32Array(cap);
    this.warnS = new Float32Array(cap);
    this.warnT = new Float32Array(cap);
    // [C112 review] the phase of the last MONSTER_SIG event and its start (view time) - host and client alike (the
    // snapshot carries no phase timer); the second head's mech (event d: the snapshot's target is the body's)
    this.phase = new Int8Array(cap);
    this.phaseT = new Float32Array(cap);
    this.headTarget = new Int16Array(cap).fill(-1);
    this.twoHeads = new Uint8Array(this.def.types.length);   // [C158] types whose model has a second head: no stand-in (MonstersView)
    this.dustColor = new THREE.Color(cfg.dustColor);
    this.fxRef = DEFENSE_VIEW.fxRefHeight;   // particle size: the monster's height / this (as MonstersView.fxSizeOf)
    this.waterColor = new THREE.Color(sim.rules.defense.hunter.view.splashColor);
    this.meshes = [];
    // tentacles: unit cylinder along +Y (0..1), scaled to the length
    const nt = Math.max(0, cfg.tentacles | 0);
    this.tentacleGeo = new THREE.CylinderGeometry(1, 1, 1, TENTACLE_SEGMENTS, 1, true).translate(0, 0.5, 0);
    this.tentacleMat = new THREE.MeshLambertMaterial({ color: cfg.tentacleColor });
    this.tentacles = this.instanced(this.tentacleGeo, this.tentacleMat, Math.max(1, cap * nt));
    // second heads
    this.headGeo = new THREE.SphereGeometry(1, HEAD_SEGMENTS[0], HEAD_SEGMENTS[1]);
    this.headMat = new THREE.MeshLambertMaterial({ color: HEAD_BASE_COLOR });
    this.heads = this.instanced(this.headGeo, this.headMat, cap);
    this.headColor = new THREE.Color();
    // crack marks in a burrow warn circle (flat dark strips from the centre out)
    const ncr = Math.max(0, cfg.warnCracks | 0);
    this.crackGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    this.crackMat = new THREE.MeshBasicMaterial({ color: cfg.crackColor, transparent: true, opacity: cfg.crackOpacity,
      depthWrite: false });
    this.cracks = this.instanced(this.crackGeo, this.crackMat, Math.max(1, cap * ncr));
    this.cracks.renderOrder = -1;
    // [C166] clods of earth (a ring of particles: position, velocity, size, spin, s lying; one InstancedMesh) and the
    // mound over a burrower underground (a squashed half ball per pool slot)
    const ncl = Math.max(1, cfg.clodMax | 0);
    this.clodCap = ncl;
    this.clodNext = 0;
    this.clodP = new Float32Array(ncl * 3);
    this.clodV = new Float32Array(ncl * 3);
    this.clodS = new Float32Array(ncl);       // size m, 0 = free
    this.clodA = new Float32Array(ncl);       // spin angle rad
    this.clodW = new Float32Array(ncl);       // spin rad/s
    this.clodRest = new Float32Array(ncl);    // s lying on the ground, -1 = in flight
    this.clodAcc = new Float32Array(cap);     // per pool slot: clods owed by a rate (fractions carry over)
    this.clodGeo = new THREE.IcosahedronGeometry(1, CLOD_DETAIL);
    this.clodMat = new THREE.MeshLambertMaterial({ color: HEAD_BASE_COLOR });
    this.clods = this.instanced(this.clodGeo, this.clodMat, ncl);
    this.clodColor = new THREE.Color(cfg.clodColor);
    this.clodTint = new THREE.Color();
    this.groundColorAt = null;   // setGroundColor: (x, z, color) => true when the map knows its ground there
    this.moundGeo = new THREE.SphereGeometry(1, MOUND_SEGMENTS[0], MOUND_SEGMENTS[1], 0, TAU, 0, Math.PI / 2);
    this.moundMat = new THREE.MeshLambertMaterial({ color: cfg.moundColor });
    this.mounds = this.instanced(this.moundGeo, this.moundMat, cap);
    this.axes = [];
    for (let j = 0; j < CLOD_AXES; j++) {   // fixed spin axes (once, here)
      const a = (j / CLOD_AXES) * TAU;
      this.axes.push(new THREE.Vector3(Math.sin(a), 0.6 + 0.4 * Math.cos(a * 2), Math.cos(a)).normalize());
    }
  }

  /**
   * [C166] The clods take the colour of the ground where they fly off: fn(x, z, color) sets the THREE.Color and returns true
   * where the map knows its ground (MapGround's surface there), false = clodColor. null = always clodColor.
   */
  setGroundColor(fn) {
    this.groundColorAt = typeof fn === 'function' ? fn : null;
  }

  instanced(geo, mat, n) {
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.scene.add(mesh);
    this.meshes.push(mesh);
    return mesh;
  }

  reset() {
    this.id.fill(0);
    this.roll.fill(0);
    this.warnS.fill(0);
    this.shotS.fill(0);
    this.phase.fill(0);
    this.headTarget.fill(-1);
    this.clodS.fill(0); this.clodAcc.fill(0); this.clodNext = 0;   // [C166]
    for (const mesh of this.meshes) mesh.count = 0;
  }

  /** The clip hook of monster m's current phase (type.sig.anim[hook]: C111's clip name), '' = none */
  clipOf(m, type) {
    const s = m.sig | 0;
    const hook = s > 0 && s < HOOK.length ? HOOK[s] : '';
    return hook && type.sig?.anim ? (type.sig.anim[hook] ?? '') : '';
  }

  /** [C156] s since the current signature phase of monster m began (its event), -1 = no event seen for it */
  since(m) {
    return this.id[m.slot] === m.id && this.phase[m.slot] === m.sig ? this.time - this.phaseT[m.slot] : -1;
  }

  /** Slot state belongs to monster m (a new monster in the slot starts it anew) */
  own(m) {
    const s = m.slot;
    if (this.id[s] === m.id) return;
    this.id[s] = m.id; this.roll[s] = 0; this.lastX[s] = m.x; this.lastZ[s] = m.z;
    this.shotS[s] = 0; this.warnS[s] = 0; this.phase[s] = 0; this.headTarget[s] = -1;
  }

  /**
   * The body of monster m in a signature phase (MonstersView.huntPose, after its own): out.lift / tilt / sy (height x) /
   * sw (width x) / hide. The second head's phases leave the body alone.
   * curls = [C156] the model curls up by itself (MonsterCurl): no squashed ball
   */
  pose(m, type, out, curls = false) {
    const s = m.sig;
    const c = this.cfg;
    if (sigHidden(m)) { out.hide = true; return out; }
    if (s === SIG.ROLL_CURL || s === SIG.ROLL || s === SIG.ROLL_CRASH || s === SIG.ROLL_UNCURL) {
      if (curls) return out;
      const g = type.sig;
      // curl in / uncurl out over its phase, timed from the phase's event (no event seen for this phase: fully curled)
      const since = this.phase[m.slot] === s ? this.time - this.phaseT[m.slot] : -1;
      let k = 1;
      if (since >= 0 && s === SIG.ROLL_CURL && g?.curlSeconds > 0) k = clamp(since / g.curlSeconds, 0, 1);
      else if (since >= 0 && s === SIG.ROLL_UNCURL && g?.uncurlSeconds > 0) k = clamp(1 - since / g.uncurlSeconds, 0, 1);
      k = k * k * (3 - 2 * k);
      out.sy = lerp(1, c.ballSquash, k);
      out.sw = lerp(1, c.ballWiden, k);
      out.lift -= c.ballSink * m.height * k;
      out.tilt += this.roll[m.slot] / Math.max(1e-3, m.radius * c.spinShare) * k;   // rolls forward
    }
    return out;   // [C157] digging in, diving, surfacing (depth, nose down): monsterPose.js bodyMove - its weak spot goes with it
  }

  /** A simulation event (MonstersView forwards them): the particles of the phase changes */
  onEvent(e) {
    if (e.type !== EV.MONSTER_SIG) return;
    const s = e.a;
    if (s < 0 || s >= this.capacity) return;
    const m = this.sim.monsters.list[s];
    if (!m || m.id !== e.u) return;
    this.own(m);
    const fx = this.effects;
    const c = this.cfg;
    const k = getRenderSettings().effectScale ?? 1;
    const y = this.fxHeight;
    const size = this.sizeOf(m);
    if (e.b === SIG.HEADS_WIND || e.b === SIG.HEADS_BITE) this.headTarget[s] = e.d;
    else if (e.b === SIG.NONE) this.headTarget[s] = -1;
    if (e.b > 0) { this.phase[s] = e.b; this.phaseT[s] = this.time; }   // NONE keeps the body's phase (heads end too)
    switch (e.b) {
      case SIG.ROLL_CRASH:
        if (fx) fx.burst(e.x, m.height * c.crashSparkHeightShare, e.z, c.crashSparks * k);
        break;
      case SIG.BURROW_WARN: case SIG.DIVE_WARN:
        this.warnX[s] = e.x; this.warnZ[s] = e.z; this.warnR[s] = e.v > 0 ? e.v : m.radius;
        this.warnS[s] = e.c > 0 ? e.c : 1; this.warnT[s] = 0;
        break;
      case SIG.BURROW_SURFACE:
        this.warnS[s] = 0;
        if (fx) fx.splat(e.x, y, e.z, c.digDust * k, this.dustColor, size);
        this.throwClods(m, e.x, e.z, Math.round(c.clodBurst * k), m.radius, 0, 0);   // [C166] the ground bursts open
        break;
      case SIG.DIVE_SINK:
        if (fx) fx.splat(e.x, y, e.z, c.bubbles * k, this.waterColor, size);
        break;
      case SIG.PULL_SHOT:
        this.shotT[s] = this.time; this.shotX[s] = e.x; this.shotZ[s] = e.z; this.shotS[s] = e.c > 0 ? e.c : 0.01;
        break;
      case SIG.NONE:
        this.warnS[s] = 0; this.shotS[s] = 0;
        break;
      default: break;
    }
  }

  /**
   * Per frame after MonstersView drew the bodies: spin bookkeeping, particles, tentacles, second heads, cracks
   * @param {number} dt frame seconds; alpha = interpolation; frozen = round over (nothing moves / emits)
   */
  update(dt, alpha, frozen = false) {
    const sim = this.sim;
    const list = sim.monsters.list;
    const types = this.def.types;
    const c = this.cfg;
    if (!frozen) this.time += dt;
    const eff = getRenderSettings().effectScale ?? 1;
    const fx = frozen ? null : this.effects;
    const rng = this.rng;
    let nt = 0, nh = 0, nc = 0, nm = 0;
    const tPer = Math.max(0, c.tentacles | 0);
    const crPer = Math.max(0, c.warnCracks | 0);
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m.active || !m.alive) continue;
      const type = types[m.type];
      if (!type?.sig) continue;
      this.own(m);
      const x = lerp(m.prevX, m.x, alpha), z = lerp(m.prevZ, m.z, alpha);
      const moved = Math.hypot(x - this.lastX[i], z - this.lastZ[i]);
      this.lastX[i] = x; this.lastZ[i] = z;
      const s = m.sig | 0;
      const size = this.sizeOf(m);
      if (s === SIG.ROLL) {
        if (!frozen) this.roll[i] += moved;
        if (fx && rng && rng.next() < c.trailPerSecond * eff * dt) fx.splat(x, this.fxHeight, z, 1, this.dustColor, size);
      } else if (s !== SIG.ROLL_CURL && s !== SIG.ROLL_CRASH && s !== SIG.ROLL_UNCURL) this.roll[i] = 0;
      if ((s === SIG.BURROW_DIG || s === SIG.BURROW_SURFACE) && fx && rng && rng.next() < c.digDust * eff * dt) {
        fx.splat(x + (rng.next() - 0.5) * m.radius * 2, this.fxHeight, z + (rng.next() - 0.5) * m.radius * 2, 1,
          this.dustColor, size);
      }
      // [C166] clods: from its front while it digs in (thrown back over it), round it while it comes up, off the mound
      // while it moves underground; the mound over it there
      if (!frozen && (s === SIG.BURROW_DIG || s === SIG.BURROW_SURFACE || s === SIG.BURROW_UNDER)) {
        const dig = s === SIG.BURROW_DIG, under = s === SIG.BURROW_UNDER;
        const rate = dig ? c.clodDigRate : under ? (moved > 0 ? c.clodUnderRate : 0) : c.clodRiseRate;
        this.clodAcc[i] += rate * eff * dt;
        const n = Math.floor(this.clodAcc[i]);
        if (n > 0) {
          this.clodAcc[i] -= n;
          const fs = Math.sin(m.yaw), fc = Math.cos(m.yaw);
          const ahead = dig ? m.radius * CLOD_FRONT_SHARE : 0;
          const r = m.radius * (dig ? CLOD_SPREAD_SHARE : under ? c.moundWidthShare : 1);
          this.throwClods(m, x - fs * ahead, z - fc * ahead, n, r, dig ? fs * CLOD_SPREAD_SHARE : 0, dig ? fc * CLOD_SPREAD_SHARE : 0);
        }
      } else this.clodAcc[i] = 0;
      if ((s === SIG.BURROW_UNDER || s === SIG.BURROW_WARN) && nm < this.capacity && !insideWater(sim.world.arena, x, z)) {
        const grow = s === SIG.BURROW_WARN && this.warnS[i] > 0 ? clamp(this.warnT[i] / this.warnS[i], 0, 1) : 0;
        _q.setFromAxisAngle(UP, m.yaw);
        _s.set(m.radius * c.moundWidthShare, m.height * c.moundHeight * (1 + c.moundGrowShare * grow), m.radius * c.moundLengthShare);
        _v.set(x, 0, z);
        _m.compose(_v, _q, _s);
        this.mounds.setMatrixAt(nm++, _m);
      }
      // warn circle: dust (burrow) / drops (dive) inside, cracks growing as the burst nears
      if ((s === SIG.BURROW_WARN || s === SIG.DIVE_WARN) && this.warnS[i] > 0) {
        if (!frozen) this.warnT[i] += dt;
        const k = clamp(this.warnT[i] / this.warnS[i], 0, 1);
        const r = this.warnR[i];
        const burrow = s === SIG.BURROW_WARN;
        const rate = (burrow ? c.warnDust : c.bubbles) * eff * dt;
        if (fx && rng && rng.next() < rate) {
          const a = rng.next() * TAU, d = Math.sqrt(rng.next()) * r;
          fx.splat(this.warnX[i] + Math.sin(a) * d, this.fxHeight, this.warnZ[i] + Math.cos(a) * d, 1,
            burrow ? this.dustColor : this.waterColor, size);
        }
        if (burrow) {
          for (let j = 0; j < crPer && nc < this.cracks.instanceMatrix.count; j++) {
            const a = (j / crPer) * TAU + i;   // a fixed star per slot
            const vary = CRACK_LEN_MIN + (1 - CRACK_LEN_MIN) * (((j * 7 + i) % CRACK_LEN_STEPS) / (CRACK_LEN_STEPS - 1));
            const len = r * (c.crackStartShare + (1 - c.crackStartShare) * k) * vary;
            _q.setFromAxisAngle(UP, a);
            _s.set(c.crackWidth, 1, len);
            _v.set(this.warnX[i], c.crackLift, this.warnZ[i]);
            _m.compose(_v, _q, _s);
            this.cracks.setMatrixAt(nc++, _m);
          }
        }
      }
      // tentacles
      if (tPer > 0 && s >= SIG.PULL_AIM && s <= SIG.PULL_BITE) nt = this.drawTentacles(m, type, x, z, s, nt, tPer);
      // second head (always shown on a twin head type in use: a stand-in until the model has two heads)
      if (type.sig.kind === SIG_KIND.TWIN_HEADS && !this.twoHeads[m.type] && (type.sig.enabled || this.def.sigForce || s >= SIG.HEADS_WIND)
        && nh < this.capacity) {
        nh = this.drawHead(m, type, x, z, s, nh);
      }
    }
    this.finish(this.tentacles, nt);
    this.finish(this.heads, nh);
    this.finish(this.cracks, nc);
    this.finish(this.mounds, nm);
    this.stepClods(frozen ? 0 : dt);
  }

  /**
   * [C166] n clods from a disc of radius r round (x, z): up at clodUp, out from the middle at clodOut (+ that x (bx, bz):
   * digging throws them back over it), sizes x its height (more small than large), earth of the ground there a little
   * darker each. In the water a splash instead. Needs the view's rng (no particles without it).
   */
  throwClods(m, x, z, n, r, bx, bz) {
    const rng = this.rng;
    if (!rng || !(n > 0)) return;
    const c = this.cfg;
    if (insideWater(this.sim.world.arena, x, z)) {
      if (this.effects) this.effects.splat(x, this.fxHeight, z, n, this.waterColor, this.sizeOf(m));
      return;
    }
    const base = this.groundColorAt !== null && this.groundColorAt(x, z, this.clodTint) ? this.clodTint : this.clodColor;
    const P = this.clodP, V = this.clodV;
    for (let k = 0; k < n; k++) {
      const i = this.clodNext;
      this.clodNext = i + 1 < this.clodCap ? i + 1 : 0;
      if (i >= this.clods.count) this.clods.count = i + 1;   // instances up to the highest slot ever used are drawn
      const a = rng.next() * TAU, d = Math.sqrt(rng.next()) * r;
      const sa = Math.sin(a), ca = Math.cos(a);
      const out = lerp(c.clodOut[0], c.clodOut[1], rng.next());
      const big = rng.next();
      P[i * 3] = x + sa * d; P[i * 3 + 1] = this.fxHeight; P[i * 3 + 2] = z + ca * d;
      V[i * 3] = (sa + bx) * out; V[i * 3 + 1] = lerp(c.clodUp[0], c.clodUp[1], rng.next()); V[i * 3 + 2] = (ca + bz) * out;
      this.clodS[i] = m.height * lerp(c.clodSize[0], c.clodSize[1], big * big);
      this.clodA[i] = rng.next() * TAU;
      this.clodW[i] = (rng.next() * 2 - 1) * c.clodSpin;
      this.clodRest[i] = -1;
      _col.copy(base).multiplyScalar(1 - c.clodShade * rng.next());
      this.clods.setColorAt(i, _col);
    }
    if (this.clods.instanceColor) this.clods.instanceColor.needsUpdate = true;
  }

  /** [C166] The clods fly (gravity), land, lie clodRest s and shrink away over clodShrink; dt 0 = frozen (drawn only) */
  stepClods(dt) {
    const mesh = this.clods;
    const used = mesh.count;
    if (used === 0) return;
    const c = this.cfg;
    const P = this.clodP, V = this.clodV;
    const gone = c.clodRest + c.clodShrink;
    for (let i = 0; i < used; i++) {
      let s = this.clodS[i];
      if (s > 0 && dt > 0) {
        if (this.clodRest[i] < 0) {
          V[i * 3 + 1] -= c.clodGravity * dt;
          P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
          this.clodA[i] += this.clodW[i] * dt;
          const floor = s * 0.5 * CLOD_REST_LIFT;
          if (P[i * 3 + 1] <= floor && V[i * 3 + 1] < 0) { P[i * 3 + 1] = floor; this.clodRest[i] = 0; }
        } else {
          this.clodRest[i] += dt;
          if (this.clodRest[i] >= gone) { this.clodS[i] = 0; s = 0; }
        }
      }
      const rest = this.clodRest[i];
      const k = s > 0 && rest > c.clodRest && c.clodShrink > 0 ? 1 - (rest - c.clodRest) / c.clodShrink : 1;
      _q.setFromAxisAngle(this.axes[i % CLOD_AXES], this.clodA[i]);
      _s.setScalar(s > 0 ? s * 0.5 * k : 0);
      _v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      _m.compose(_v, _q, _s);
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Particle size of monster m (its height / DEFENSE_VIEW.fxRefHeight, at least half) */
  sizeOf(m) {
    return Math.max(0.5, m.height / this.fxRef);
  }

  finish(mesh, n) {
    mesh.count = n;
    if (n) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Mouth point of monster m drawn at (x, z) -> _a */
  mouth(m, x, z) {
    const c = this.cfg;
    const f = m.radius * c.mouthForwardShare;
    _a.set(x - Math.sin(m.yaw) * f, m.height * c.mouthHeightShare + Math.min(0, m.y), z - Math.cos(m.yaw) * f);
  }

  drawTentacles(m, type, x, z, s, n, per) {
    const c = this.cfg;
    this.mouth(m, x, z);
    // the tip: aiming = a short reach ahead; shot = along the flight to the aim's end; drag / bite = the caught mech
    let tx, ty, tz;
    const mechs = this.sim.mechs;
    let held = null;
    if (s === SIG.PULL_DRAG || s === SIG.PULL_BITE) {
      for (let j = 0; j < mechs.length; j++) if (mechs[j].pulledBy === m.slot) { held = mechs[j]; break; }
      if (!held && m.sigTarget >= 0 && m.sigTarget < mechs.length) held = mechs[m.sigTarget];
    }
    if (held) { tx = held.x; ty = held.def?.aimY ?? c.tentacleHoldHeight; tz = held.z; } else if (s === SIG.PULL_SHOT && this.shotS[m.slot] > 0) {
      const k = clamp((this.time - this.shotT[m.slot]) / this.shotS[m.slot], 0, 1);
      tx = lerp(_a.x, this.shotX[m.slot], k); ty = lerp(_a.y, c.tentacleTipHeight, k); tz = lerp(_a.z, this.shotZ[m.slot], k);
    } else {
      const reach = m.radius * c.tentacleAimShare;
      tx = _a.x - Math.sin(m.yaw) * reach; ty = _a.y; tz = _a.z - Math.cos(m.yaw) * reach;
    }
    const sideX = Math.cos(m.yaw), sideZ = -Math.sin(m.yaw);
    for (let j = 0; j < per && n < this.tentacles.instanceMatrix.count; j++) {
      const off = per > 1 ? (j / (per - 1) - 0.5) * c.tentacleSpread : 0;
      _b.set(_a.x + sideX * off, _a.y, _a.z + sideZ * off);   // root
      _v.set(tx + sideX * off * TIP_SPREAD_SHARE - _b.x, ty - _b.y, tz + sideZ * off * TIP_SPREAD_SHARE - _b.z);
      const len = _v.length();
      if (len < 1e-3) continue;
      _q.setFromUnitVectors(UP, _v.multiplyScalar(1 / len));
      _s.set(c.tentacleRadius, len, c.tentacleRadius);
      _m.compose(_b, _q, _s);
      this.tentacles.setMatrixAt(n++, _m);
    }
    return n;
  }

  drawHead(m, type, x, z, s, n) {
    const c = this.cfg;
    const r = m.radius * c.headShare;
    const side = m.radius * c.headSideShare;
    let fwd = m.radius * c.headFwdShare;
    if (s === SIG.HEADS_WIND) fwd -= m.radius * c.headLungeShare * c.headWindBackShare;
    else if (s === SIG.HEADS_BITE) fwd += m.radius * c.headLungeShare;
    const sy = Math.sin(m.yaw), cy = Math.cos(m.yaw);
    let hx = x - sy * fwd + cy * side, hz = z - cy * fwd - sy * side;
    const ht = this.headTarget[m.slot];   // the second head's mech from its event (not the body's snapshot target)
    if (s === SIG.HEADS_BITE && ht >= 0 && ht < this.sim.mechs.length) {   // towards its mech
      const o = this.sim.mechs[ht];
      hx = lerp(hx, o.x, c.headToTargetShare); hz = lerp(hz, o.z, c.headToTargetShare);
    }
    _v.set(hx, m.height * c.headUpShare + Math.min(0, m.y), hz);
    _q.identity();
    _s.set(r, r, r);
    _m.compose(_v, _q, _s);
    this.heads.setMatrixAt(n, _m);
    this.headColor.set(type.view?.color ?? c.headColor);
    this.heads.setColorAt(n, this.headColor);
    if (this.heads.instanceColor) this.heads.instanceColor.needsUpdate = true;
    return n + 1;
  }

  dispose() {
    for (const mesh of this.meshes) { this.scene.remove(mesh); mesh.dispose(); }
    this.meshes.length = 0;
    this.tentacleGeo.dispose(); this.tentacleMat.dispose();
    this.headGeo.dispose(); this.headMat.dispose();
    this.crackGeo.dispose(); this.crackMat.dispose();
    this.clodGeo.dispose(); this.clodMat.dispose();     // [C166]
    this.moundGeo.dispose(); this.moundMat.dispose();
    this.groundColorAt = null;
  }
}
