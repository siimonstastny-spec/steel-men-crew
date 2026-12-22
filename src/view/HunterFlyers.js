// STEEL MEN: Crew - [C163] the swarm flyers of Monster Hunter (ranged signature 'swarm') as real models: they always FLY,
// they never walk (docs/notes/c163-hive-flyers.md). HunterRangedView owns one; until the model has arrived (ready) it draws
// its flat diamonds. Only the look: the simulation (src/sim/monsterRanged.js) leads the flyers, nothing here goes back to it.
//
//   flight   wings beat all the time (anim.flap), each flyer in its own beat; the body banks into a turn, follows the climb,
//            bobs; the legs hang drawn in (pose anim.fly); the abdomen lags behind the way it flies
//   strike   in the last strikeSeconds before the mech: anim.windup, then anim.sting (legs and sting forward), eyes flare
//   end      shot down, it stung, its life is over or it hit a wall: the wings stop, it tumbles to the ground (pose
//            anim.death), lies for a while and goes under; over water it splashes and sinks
//
// Everything in one draw call per LOD: the model, its material and its bone texture are those of MonstersView (a model
// family with one row per flyer). Rows 0 .. slots-1 = the pool slots of the simulation, the rest = flyers falling / lying.
// Numbers: rules.defense.hunter.view.ranged.swarm (src/config/arena.js). No allocation per frame.

import * as THREE from 'three';
import { clamp, lerp } from '../sim/math.js';
import { RSIG, RFX } from '../sim/monsterSig.js';
import { insideWater } from '../sim/barriers.js';
import { MAP_WATER } from '../config.js';
import { getRenderSettings } from '../core/Graphics.js';
import { MONSTER_SHAPES, MONSTER_BONES } from './assets/monsterShapes.js';
import { MonsterModels } from './assets/MonsterModels.js';
import { compileCorpse } from './monsterDeath.js';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const BONES = MONSTER_BONES.length;
const BONE = Object.fromEntries(MONSTER_BONES.map((b, i) => [b, i]));
const OFF = 0, FLY = 1, FALL = 2;
const GOLDEN = 0.618034;       // spreads the beats of the flyers evenly
const GONE_WAIT = 0.5;         // s: a flyer gone from the pool waits this long for its event (a network client), unseen
const SNAPSHOT_MAX = 0.25;     // s: a client's flyer goes on along its way at most this long without news

const _m = new THREE.Matrix4();
const _t = new THREE.Matrix4();
const _root = new THREE.Matrix4();
const _frames = Array.from({ length: BONES }, () => new THREE.Matrix4());
const _e = new THREE.Euler();
const _er = new THREE.Euler(0, 0, 0, 'YXZ');   // root: turn, then climb, then bank
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _frustum = new THREE.Frustum();
const _sphere = new THREE.Sphere();
const _x = new Float32Array(BONES);
const _y = new Float32Array(BONES);
const _z = new Float32Array(BONES);

const smooth = (k) => k * k * (3 - 2 * k);
const turnTo = (from, to) => { const d = (to - from) % TAU; return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d; };

/** A pose of monsterShapes.js (bone: X deg | [X, Z] deg) as arrays; missing = at rest */
function poseOf(p) {
  const x = new Float32Array(BONES), z = new Float32Array(BONES);
  for (const n of Object.keys(p ?? {})) {
    if (BONE[n] === undefined) continue;
    const v = p[n];
    x[BONE[n]] = (Array.isArray(v) ? v[0] : v) * RAD;
    z[BONE[n]] = (Array.isArray(v) ? v[1] ?? 0 : 0) * RAD;
  }
  return { x, z };
}

export class HunterFlyers {
  /**
   * @param {THREE.Scene} scene
   * @param {object} sim  ArenaSim / the network mirror's sim
   * @param {object|null} effects  EffectsView (null = no particles)
   * @param {object} view  MonstersView: makes the model family (material, bone texture), its tier colours
   */
  constructor(scene, sim, effects, view) {
    this.scene = scene;
    this.sim = sim;
    this.effects = effects;
    this.view = view;
    const hv = sim.rules.defense.hunter.view;
    this.cfg = hv.ranged.swarm;
    this.splashColor = new THREE.Color(hv.splashColor ?? 0xffffff);
    this.height = this.cfg.height;   // m (a dev page may enlarge them)
    this.forceLod = -1;              // dev page: this LOD always (-1 = by the distance)
    const types = sim.world.defense.types;
    this.type = types.findIndex((t) => t.rsig?.kind === RSIG.SWARM);
    this.slots = sim.monsters.fx.flyers.length;
    const n = this.slots * 2;
    this.rows = n;
    this.next = 0;                   // next row for a falling one (the oldest goes first)
    this.live = 0;                   // rows in use after the last frame (0 = nothing to do)
    this.time = 0;
    this.mode = new Uint8Array(n);
    this.id = new Float64Array(n);
    for (const k of ['px', 'py', 'pz', 'vx', 'vy', 'vz', 'yaw', 'rate', 'pitch', 'roll', 'strike', 'tailX', 'tailY', 'age', 'beat',
      'hp', 'flashAt', 'spinX', 'spinZ', 'tier', 'since', 'sx', 'sy', 'sz', 'down', 'wet', 'wing']) this[k] = new Float32Array(n);
    this.models = null;
    this.fam = null;
    this.corpse = null;
    this.disposed = false;
    if (types[this.type]?.rsig.enabled) this.load();   // off in the data: only when one really flies (a dev switch)
  }

  /** The model is there: this class draws the flyers */
  get ready() { return this.fam !== null; }

  load() {
    if (this.models || this.disposed) return;
    const shape = MONSTER_SHAPES[this.cfg.family];
    if (!shape?.model) return;
    this.models = new MonsterModels();
    this.models.load(shape.model.file).then((model) => {
      if (!model || this.disposed) return;
      const fam = this.view.compileModelFamily(shape, model, this.rows);
      if (!fam) return;
      const a = fam.anim, g = model.lods[0].attributes;
      this.poses = { fly: poseOf(a.fly), wind: poseOf(a.windup), hit: poseOf(a.sting ?? a.attack), dead: poseOf(a.death) };
      this.flap = fam.flapDeg; this.flapHz = fam.flapHz;
      this.corpse = compileCorpse({ position: g.position, monInfo: g.monInfo }, model.bones, null, [a.death ?? {}]);   // outermost points
      this.fam = fam;
    }).catch((err) => console.warn(`[HunterFlyers] ${shape.model.file}: ${err?.message ?? err} - diamonds stay`));
  }

  reset() {
    this.mode.fill(OFF);
    this.id.fill(0);
    this.live = 0;
    if (this.fam) for (const L of this.fam.model.lods) { L.mesh.count = 0; L.n = 0; }
  }

  /** A flyer's end (event MONSTER_FX, e.d = its pool slot): it goes on as a falling body */
  onEvent(e) {
    if (!this.fam || (e.b !== RFX.FLYER_DOWN && e.b !== RFX.FLYER_HIT && e.b !== RFX.FLYER_GONE)) return;
    const k = e.d;
    if (!(k >= 0 && k < this.slots) || this.mode[k] !== FLY) return;
    const c = this.cfg, j = this.slots + this.next;
    this.next = (this.next + 1) % this.slots;
    for (const a of [this.yaw, this.pitch, this.roll, this.tailX, this.tailY, this.beat, this.tier, this.strike, this.flashAt, this.wing]) a[j] = a[k];
    const push = e.b === RFX.FLYER_HIT ? -c.fall.bounceOff : c.fall.keepSpeed;
    this.mode[j] = FALL; this.id[j] = this.id[k]; this.age[j] = 0; this.down[j] = -1; this.wet[j] = 0;
    this.px[j] = e.x; this.py[j] = e.y; this.pz[j] = e.z;
    this.vx[j] = this.vx[k] * push; this.vy[j] = this.vy[k] * push; this.vz[j] = this.vz[k] * push;
    const u = (this.id[k] * GOLDEN) % 1, r = c.fall.spinDeg * RAD;
    this.spinX[j] = (u - 0.7) * r; this.spinZ[j] = (u < 0.5 ? -1 : 1) * r * (0.6 + 0.4 * u);
    this.mode[k] = OFF;
    this.live++;
  }

  /**
   * Per frame. host: the flyers move by ticks here (drawn between two of them); a network client gets a place per snapshot
   * and goes on along the way it flew.
   */
  update(dt, alpha, camera, frozen) {
    const fx = this.sim.monsters.fx;
    if (!this.fam) { if (fx.flyerCount > 0) this.load(); return; }
    if (fx.flyerCount === 0 && this.live === 0) return;
    const step = frozen ? 0 : dt;
    this.time += step;
    const lods = this.fam.model.lods;
    for (let l = 0; l < lods.length; l++) lods[l].n = 0;
    if (camera) _frustum.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const dens = getRenderSettings().effectDensity, c = this.cfg;
    this.lodAt = c.lod[dens] ?? c.lod.full;
    this.near = c.detailMax[dens] ?? c.detailMax.full;
    const su = this.fam.model.mat.userData.monUniforms?.monSkinOn;
    if (su) su.value = (this.view.cfg.models.smoothJoints?.[dens] ?? true) ? 1 : 0;
    let live = 0;
    for (let i = 0; i < this.slots; i++) {
      const f = fx.flyers[i];
      if (!f.active) {
        if (this.mode[i] === FLY && (this.since[i] += dt) > GONE_WAIT) this.mode[i] = OFF;
        if (this.mode[i] !== OFF) live++;
        continue;
      }
      live++;
      if (this.mode[i] !== FLY || this.id[i] !== f.id) this.begin(i, f);
      this.fly(i, f, step, alpha, fx.hitFlyer !== null);
      this.draw(i, camera);
    }
    for (let i = this.slots; i < this.rows; i++) {
      if (this.mode[i] !== FALL) continue;
      this.fall(i, step);
      if (this.mode[i] !== FALL) continue;
      live++;
      this.draw(i, camera);
    }
    this.live = live;
    let any = false;
    for (let l = 0; l < lods.length; l++) {
      const L = lods[l];
      L.mesh.count = L.n;
      if (L.n) { L.a.needsUpdate = true; L.b.needsUpdate = true; any = true; }
    }
    if (any) this.fam.model.tex.needsUpdate = true;
  }

  begin(i, f) {
    this.mode[i] = FLY; this.id[i] = f.id; this.age[i] = 0;
    this.px[i] = this.sx[i] = f.x; this.py[i] = this.sy[i] = f.y; this.pz[i] = this.sz[i] = f.z;
    this.vx[i] = f.vx || 0; this.vy[i] = f.vy || 0; this.vz[i] = f.vz || 0;
    this.yaw[i] = Math.atan2(-this.vx[i], -this.vz[i]);
    this.rate[i] = 0; this.pitch[i] = 0; this.roll[i] = 0; this.strike[i] = 0; this.tailX[i] = 0; this.tailY[i] = 0;
    this.beat[i] = (f.id * GOLDEN) % 1;
    this.hp[i] = f.hp; this.flashAt[i] = -1e9; this.since[i] = 0; this.wing[i] = 1;
    const m = this.sim.monsters.list[f.slot];   // the tier colour of its hive (a client does not know it: the first)
    this.tier[i] = m && m.id === f.mid ? m.tier : 0;
  }

  /** Place, way and body angles of a flying one */
  fly(i, f, dt, alpha, host) {
    const c = this.cfg;
    this.age[i] += dt;
    if (host) {
      this.px[i] = lerp(f.px, f.x, alpha); this.py[i] = lerp(f.py, f.y, alpha); this.pz[i] = lerp(f.pz, f.z, alpha);
      this.vx[i] = f.vx; this.vy[i] = f.vy; this.vz[i] = f.vz;
      this.since[i] = 0;
    } else {
      this.since[i] += dt;
      if (f.x !== this.sx[i] || f.y !== this.sy[i] || f.z !== this.sz[i]) {   // a snapshot: its speed since the last one
        const s = Math.max(this.since[i], 1e-3), known = this.vx[i] !== 0 || this.vz[i] !== 0, w = known ? c.clientTurn : 1;
        this.vx[i] += ((f.x - this.sx[i]) / s - this.vx[i]) * w;
        this.vy[i] += ((f.y - this.sy[i]) / s - this.vy[i]) * w;
        this.vz[i] += ((f.z - this.sz[i]) / s - this.vz[i]) * w;
        if (!known) this.yaw[i] = Math.atan2(-this.vx[i], -this.vz[i]);
        this.sx[i] = f.x; this.sy[i] = f.y; this.sz[i] = f.z; this.since[i] = 0;
      }
      const s = Math.min(this.since[i], SNAPSHOT_MAX), w = 1 - Math.exp(-c.clientFollow * dt);
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      this.px[i] += (f.x + this.vx[i] * s - this.px[i]) * w;
      this.py[i] += (f.y + this.vy[i] * s - this.py[i]) * w;
      this.pz[i] += (f.z + this.vz[i] * s - this.pz[i]) * w;
    }
    if (f.hp < this.hp[i]) this.flashAt[i] = this.time;
    this.hp[i] = f.hp;
    if (!(dt > 0)) return;
    const flat = Math.sqrt(this.vx[i] * this.vx[i] + this.vz[i] * this.vz[i]);
    const w = 1 - Math.exp(-c.turnFollow * dt);
    const turn = flat > 1e-3 ? turnTo(this.yaw[i], Math.atan2(-this.vx[i], -this.vz[i])) * w : 0;
    this.yaw[i] += turn;
    this.rate[i] += (turn / dt - this.rate[i]) * w;
    const bank = clamp(this.rate[i] * c.bankShare, -c.bankMaxDeg * RAD, c.bankMaxDeg * RAD);
    this.roll[i] += (bank - this.roll[i]) * w;
    const climb = (flat > 1e-3 || this.vy[i] !== 0 ? Math.atan2(this.vy[i], flat) : 0) * c.climbShare;
    const rise = (climb - this.pitch[i]) * w;
    this.pitch[i] += rise;
    const lag = 1 - Math.exp(-c.tailFollow * dt), most = c.tailMaxDeg * RAD;
    this.tailY[i] += (clamp(-this.rate[i] * c.tailLag, -most, most) - this.tailY[i]) * lag;
    this.tailX[i] += (clamp((-rise / dt) * c.tailLag, -most, most) - this.tailX[i]) * lag;
    this.strike[i] += (this.strikeOf(f, i) - this.strike[i]) * (1 - Math.exp(-c.strikeFollow * dt));
  }

  /** How far its strike is (0 = far from the mech .. 1 = it stings) */
  strikeOf(f, i) {
    const o = f.target >= 0 ? this.sim.mechs[f.target] : null;
    if (!o || !o.alive) return 0;
    const c = this.cfg;
    const dx = o.x - this.px[i], dy = (o.def?.aimY ?? 0) + (o.alt ?? 0) - this.py[i], dz = o.z - this.pz[i];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz), v = (dx * this.vx[i] + dy * this.vy[i] + dz * this.vz[i]) / Math.max(d, 1e-3);
    return v > 0 ? clamp(1 - (d - c.strikeReach) / (v * c.strikeSeconds), 0, 1) : 0;
  }

  /** A falling / lying one: gravity, tumbling, contact with the ground, the water */
  fall(i, dt) {
    const c = this.cfg.fall, size = this.height;
    if (!(dt > 0)) { this.pose(i); return; }
    this.age[i] += dt;
    this.wing[i] *= Math.exp(-c.wingStop * dt);
    this.strike[i] *= Math.exp(-c.wingStop * dt);
    const water = this.sim.world.arena.water && insideWater(this.sim.world.arena, this.px[i], this.pz[i]);
    if (water && this.py[i] - c.touch * size < MAP_WATER.level && this.wet[i] === 0) {
      this.wet[i] = 1;
      if (this.effects) this.effects.splat(this.px[i], MAP_WATER.level, this.pz[i], Math.round(c.splash * (getRenderSettings().effectScale ?? 1)), this.splashColor, size / this.view.cfg.fxRefHeight);
    }
    if (this.wet[i] > 0) {   // it sinks
      const drag = Math.exp(-c.waterDrag * dt);
      this.vx[i] *= drag; this.vz[i] *= drag; this.vy[i] = -c.sinkSpeed + (this.vy[i] + c.sinkSpeed) * drag;
      this.spinX[i] *= drag; this.spinZ[i] *= drag;
    } else if (this.down[i] < 0) this.vy[i] -= c.gravity * dt;
    if (this.down[i] < 0) { this.pitch[i] += this.spinX[i] * dt; this.roll[i] += this.spinZ[i] * dt; }
    this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
    if (this.wet[i] > 0) {
      if (this.py[i] < MAP_WATER.level - size) this.mode[i] = OFF;
      this.pose(i);
      return;
    }
    if (this.down[i] >= 0) {   // it lies: level along the ground, on its side or on its back
      this.down[i] += dt;
      const w = 1 - Math.exp(-c.settle * dt), slide = Math.exp(-c.friction * dt);
      this.vx[i] *= slide; this.vz[i] *= slide; this.vy[i] = 0;
      const roll = turnTo(0, this.roll[i]), back = Math.abs(roll) > Math.PI / 2;
      this.pitch[i] += turnTo(this.pitch[i], 0) * w;
      this.roll[i] = roll + turnTo(roll, Math.sign(roll || 1) * (back ? c.backDeg : c.sideDeg) * RAD) * w;
    }
    this.pose(i);
    if (this.py[i] > size * this.cfg.reach) return;   // still high
    const low = this.lowest();
    if (this.down[i] < 0 && low > 0) return;
    if (this.down[i] < 0) {
      this.py[i] -= low;
      if (this.vy[i] < -c.bounceFrom) { this.vy[i] *= -c.bounce; this.spinX[i] *= c.bounce; this.spinZ[i] *= c.bounce; } else this.down[i] = 0;
      this.vx[i] *= c.bounceSlide; this.vz[i] *= c.bounceSlide;
      if (this.effects) this.effects.smoke(this.px[i], 0, this.pz[i], c.dust, c.dustSize);
    } else {
      this.py[i] -= low;
      const g = clamp((this.down[i] - c.lieSeconds) / c.goneSeconds, 0, 1);
      if (g >= 1) { this.mode[i] = OFF; return; }
      if (g > 0) { this.pose(i, smooth(g) * size); return; }
    }
    this.pose(i);
  }

  /** Lowest point of the posed body over the ground (m; _frames of pose()) */
  lowest() {
    const pts = this.corpse.pts;
    let low = Infinity;
    for (let b = 0; b < BONES; b++) {
      const p = pts[b];
      if (!p) continue;
      const M = _frames[b].elements;
      for (let k = 0; k < p.length; k += 3) low = Math.min(low, M[1] * p[k] + M[5] * p[k + 1] + M[9] * p[k + 2] + M[13]);
    }
    return low;
  }

  /** The bones of row i into _frames (under = m it has gone into the ground) */
  pose(i, under = 0) {
    const c = this.cfg, P = this.poses, t = this.time, beat = this.beat[i];
    const flying = this.mode[i] === FLY;
    const k = this.strike[i];   // the first half rears up (windup), the second strikes (sting)
    const hit = smooth(clamp(k * 2 - 1, 0, 1)), wind = smooth(clamp(k * 2, 0, 1)) * (1 - hit);
    const dead = flying ? 0 : smooth(clamp(this.age[i] / c.fall.poseSeconds, 0, 1));
    const calm = (1 - wind - hit) * (1 - dead), W = wind * (1 - dead), H = hit * (1 - dead);
    for (let b = 0; b < BONES; b++) {
      _x[b] = P.fly.x[b] * calm + P.wind.x[b] * W + P.hit.x[b] * H + P.dead.x[b] * dead;
      _z[b] = P.fly.z[b] * calm + P.wind.z[b] * W + P.hit.z[b] * H + P.dead.z[b] * dead;
      _y[b] = 0;
    }
    const live = this.wing[i];
    const w = t * TAU * this.flapHz * (1 + c.beatSpread * (beat - 0.5)) + beat * TAU;
    const fl = Math.sin(w) * this.flap * live, tw = Math.cos(w) * c.twistDeg * RAD * live;
    _z[BONE.armL] -= fl; _z[BONE.armR] += fl;
    _x[BONE.armL] += tw; _x[BONE.armR] += tw;
    _x[BONE.tail] += this.tailX[i]; _x[BONE.tail2] += this.tailX[i];
    _y[BONE.tail] += this.tailY[i]; _y[BONE.tail2] += this.tailY[i];
    _y[BONE.head] -= this.tailY[i] * c.headLook;   // it looks where it turns
    let up = 0, side = 0;
    if (flying) {
      const h = t * TAU * c.bobHz + beat * TAU * 3;
      up = Math.sin(h) * c.bob * this.height; side = Math.sin(h * GOLDEN + 1) * c.bob * this.height;
      const dangle = Math.sin(h * 1.7) * c.dangleDeg * RAD * calm;   // the legs swing a little
      for (let n = 0; n < LEGS.length; n++) _x[LEGS[n]] += dangle;
    }
    const size = this.height * (flying ? lerp(c.bornSize, 1, smooth(clamp(this.age[i] / c.bornSeconds, 0, 1))) : 1);
    _er.set(this.pitch[i], this.yaw[i], this.roll[i]);
    _q.setFromEuler(_er);
    _v.set(this.px[i] + Math.cos(this.yaw[i]) * side, this.py[i] + up - under, this.pz[i] - Math.sin(this.yaw[i]) * side);
    _root.compose(_v, _q, _s.setScalar(size));
    _root.multiply(_m.makeTranslation(0, -c.middle, 0));
    for (let n = 0; n < this.fam.bones.length; n++) {
      const bn = this.fam.bones[n], b = bn.index;
      _t.makeRotationFromEuler(_e.set(_x[b], _y[b], _z[b]));
      _t.setPosition(bn.rel[0], bn.rel[1], bn.rel[2]);
      _frames[b].multiplyMatrices(bn.parent < 0 ? _root : _frames[bn.parent], _t);
    }
  }

  /** One instance in the mesh of its LOD */
  draw(i, camera) {
    const c = this.cfg, md = this.fam.model, lods = md.lods, last = lods.length - 1;
    let lod = Math.min(1, last);   // no camera (a rear view draws too): the middle one
    if (camera) {
      _sphere.center.set(this.px[i], this.py[i], this.pz[i]);
      _sphere.radius = this.height * c.reach;
      if (!_frustum.intersectsSphere(_sphere)) return;
      const d = _sphere.center.distanceTo(camera.position) * (c.height / this.height);   // an enlarged one counts as nearer
      lod = d <= this.lodAt[0] ? 0 : d <= this.lodAt[1] ? Math.min(1, last) : last;
    }
    if (lod === 0 && lods[0].n >= this.near) lod = Math.min(1, last);
    if (this.forceLod >= 0) lod = Math.min(this.forceLod, last);
    if (this.mode[i] === FLY) this.pose(i);   // a falling one is posed already
    const L = lods[lod];
    if (L.n >= this.rows) return;
    const off = i * md.texBones * 16;
    for (let n = 0; n < this.fam.bones.length; n++) {
      const bn = this.fam.bones[n];
      _m.multiplyMatrices(_frames[bn.index], bn.inv).toArray(md.data, off + bn.index * 16);
    }
    const vc = this.view.cfg, skin = (this.view.palette[this.type]?.[this.tier[i]] ?? this.view.palette[0][0])[0];
    const age = this.time - this.flashAt[i];
    const flash = age < vc.flashSeconds ? vc.flashShare * (1 - age / vc.flashSeconds) : 0;
    const dark = this.mode[i] === FALL ? smooth(clamp(this.age[i] / c.fall.darkSeconds, 0, 1)) * vc.death.darkShare : 0;
    L.a.setXYZW(L.n, skin.r, skin.g, skin.b, dark);
    L.b.setXYZW(L.n, i, this.tier[i], this.mode[i] === FLY ? this.strike[i] : 0, flash);
    L.n++;
  }

  dispose() {
    this.disposed = true;
    if (this.fam) {
      for (const L of this.fam.model.lods) { this.scene.remove(L.mesh); L.mesh.dispose(); }
      this.fam.model.mat.dispose();
      this.fam.model.tex.dispose();
      this.fam = null;
    }
    this.models?.dispose();
    this.models = null;
  }
}

const LEGS = ['legL', 'legR', 'legBL', 'legBR'].map((b) => BONE[b]);
