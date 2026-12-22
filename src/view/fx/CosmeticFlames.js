// STEEL MEN: Crew - flames of burning cosmetics (block C175: the demon horns). Looks only, the simulation never knows of them.
// One InstancedMesh of camera-facing quads per view (additive blending, a procedural flame texture, shared geometry / material)
// draws the flames of every mech in that view: from each fire point of a worn piece with fx 'flames' (MechModel.cosmeticFire:
// GLB empty nodes fire_L_<n> / fire_R_<n> or the placeholder's points, +Y = the flame direction, fireScale = size) a few
// tongues lick out along the direction and fade, with a spark now and then. Everything is a function of the time the caller
// advances (dt), no Date.now and no state per flame; nothing is allocated per frame (the mesh is made on the first flame).
//
//   const flames = new CosmeticFlames(scene);
//   // each frame, after the mechs are posed:
//   if (flames.begin(dt, camera)) for (const model of models) flames.addModel(model);
//   flames.end();
//   flames.dispose();
//
// Graphics (Graphics.effectDensity(), COSMETICS_VIEW.flames.byDensity): full = flames + sparks, reduced = fewer flames, no
// sparks, minimal = none. A mech farther than maxDistance from the camera, a hidden one (root / any parent invisible) and hidden
// cosmetics (MechModel.setCosmeticsVisible(false): far mechs on low graphics, the own model in the cockpit) burn not at all.
// Capacity: flames.maxInstances quads hold flames.maxMechs burning mechs; with more, end() lets the nearest to the camera burn
// first and skips a farther group that no longer fits whole (quietly, that frame only).
import * as THREE from 'three';
import { effectDensity } from '../../core/Graphics.js';
import { COSMETICS_VIEW } from '../../config/cosmetics.js';   // until config.js re-exports it

const F = COSMETICS_VIEW.flames;
const TAU = Math.PI * 2;
const EPS = 1e-6;
const SEED_POINT = 7.31;     // hash seed steps (any irrational-ish numbers: tongues / points / mechs out of step)
const SEED_TONGUE = 3.17;
const SEED_MECH = 101.7;
const SEED_SWAY = 1.93;
const SEED_SPARK = 5.41;
const SEED_CYCLE = 13.7;

const _pm = new THREE.Matrix4();   // the fire point in the world
const _im = new THREE.Matrix4();   // one instance
const _pos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _view = new THREE.Vector3();
const _right = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _at = new THREE.Vector3();
const _bx = new THREE.Vector3();
const _by = new THREE.Vector3();
const _gs = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _col = new THREE.Color();

/** Deterministic 0..1 of a number (view only: phases of the tongues and sparks; no Math.random) */
function hash01(n) {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Is the node drawn (itself and every parent visible)? */
function shown(node) {
  for (let p = node; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/**
 * Flame texture (RGBA, made once per view): a teardrop, round at the base (v = 0), pointed at the tip (v = 1), white-yellow core
 * fading to warm edges; alpha = the shape. The instance colour tints it (yellow -> orange over a tongue's life).
 */
function flameTexture() {
  const T = F.texture;
  const w = T.width, h = T.height;
  const a = T.profileBase, b = T.profileTip;
  const peak = Math.pow(a / (a + b), a) * Math.pow(b / (a + b), b);   // max of v^a (1 - v)^b: the widest row = full width
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const half = Math.pow(v, a) * Math.pow(1 - v, b) / peak;
    for (let x = 0; x < w; x++) {
      const u = Math.abs(((x + 0.5) / w) * 2 - 1);
      const d = half > EPS ? u / half : 2;
      const alpha = d < 1 ? Math.pow(1 - d, T.edgePower) : 0;
      const core = alpha * alpha;
      const i = (y * w + x) * 4;
      data[i] = 255;
      data[i + 1] = Math.round(255 * (0.7 + 0.3 * core));
      data[i + 2] = Math.round(255 * (0.35 + 0.65 * core));
      data[i + 3] = Math.round(255 * alpha);
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export class CosmeticFlames {
  #scene;
  #mesh = null;
  #geometry = null;
  #material = null;
  #texture = null;
  #time = 0;
  #count = 0;
  #tier = null;      // COSMETICS_VIEW.flames.byDensity entry of this frame (null = no flames)
  #live = false;     // begin() found something to draw with (a tier and a camera)
  // this frame's burning groups (addModel), drawn nearest to the camera first by end(); arrays reused frame to frame
  #cand = [];        // MechModel.cosmeticFire entries
  #candSeed = [];
  #candDist = [];    // squared distance to the camera
  #order = [];       // candidate indices, sorted by distance
  #candCount = 0;
  #maxDist2 = F.maxDistance * F.maxDistance;
  #start = new THREE.Color(F.tongue.startColor);
  #end = new THREE.Color(F.tongue.endColor);
  #spark = new THREE.Color(F.spark.color);
  #disposed = false;

  /** @param {THREE.Object3D} scene  where the flames are drawn (the mesh is added on the first flame) */
  constructor(scene) {
    this.#scene = scene;
  }

  /** Quads drawn by the last end() (tests / debugging) */
  get count() { return this.#mesh ? this.#mesh.count : 0; }

  /** The InstancedMesh or null before the first flame (tests / debugging) */
  get mesh() { return this.#mesh; }

  /**
   * Starts a frame: advances the flame time by dt (seconds; 0 = frozen) and reads the graphics level and the camera.
   * @returns {boolean} false = nothing burns this frame (minimal graphics, no camera, disposed): skip addModel
   */
  begin(dt, camera) {
    if (dt > 0) this.#time += dt;
    this.#count = 0;
    this.#candCount = 0;
    this.#tier = this.#disposed ? null : (F.byDensity[effectDensity()] ?? null);
    this.#live = !!this.#tier && !!camera;
    if (this.#live) {
      _cam.setFromMatrixPosition(camera.matrixWorld);
      _camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    }
    return this.#live;
  }

  /**
   * Adds the flames of a MechModel (nothing when it wears nothing burning or its cosmetics / the mech are hidden). They are
   * drawn by end(), nearest mechs first.
   */
  addModel(model) {
    if (!this.#live || !model) return;
    const fire = model.cosmeticFire;
    if (!fire || fire.length === 0 || !model.cosmeticsVisible || !model.root.visible) return;
    const seed = model.root.id * SEED_MECH;
    for (let g = 0; g < fire.length; g++) this.#addGroup(fire[g], seed + g * SEED_POINT * SEED_POINT);
  }

  /**
   * Ends the frame: writes the flames of the added groups nearest to the camera first; a group that no longer fits whole into
   * maxInstances is skipped (no error), so past COSMETICS_VIEW.flames.maxMechs the farthest mechs do not burn. Then draws.
   */
  end() {
    if (this.#live) this.#emitNearestFirst();
    const mesh = this.#mesh;
    if (!mesh) return;
    const n = this.#count;
    mesh.count = n;
    mesh.visible = n > 0;
    if (n > 0) {   // only the written part goes to the GPU
      mesh.instanceMatrix.clearUpdateRanges();   // (a frame that was not rendered leaves its range behind)
      mesh.instanceMatrix.addUpdateRange(0, n * 16);
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.clearUpdateRanges();
        mesh.instanceColor.addUpdateRange(0, n * 3);
        mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /** Frees the mesh, geometry, material and texture and leaves the scene */
  dispose() {
    this.#disposed = true;
    this.#live = false;
    this.#cand.length = 0;
    this.#candCount = 0;
    if (this.#mesh) {
      this.#mesh.removeFromParent();
      this.#mesh.dispose();
    }
    this.#geometry?.dispose();
    this.#material?.dispose();
    this.#texture?.dispose();
    this.#mesh = null;
    this.#geometry = null;
    this.#material = null;
    this.#texture = null;
  }

  // ---- internals ---------------------------------------------------------------------------------------------------

  /** One worn group: a candidate of this frame when shown and near enough (its world matrix updated to this frame's pose) */
  #addGroup(entry, seed) {
    const group = entry.group;
    if (!shown(group)) return;
    group.updateWorldMatrix(true, false);   // this frame's pose (the renderer would update it only later)
    _at.setFromMatrixPosition(group.matrixWorld);
    const d2 = _at.distanceToSquared(_cam);
    if (d2 > this.#maxDist2) return;
    const i = this.#candCount++;
    this.#cand[i] = entry;   // the arrays grow only up to the most groups ever seen in one frame
    this.#candSeed[i] = seed;
    this.#candDist[i] = d2;
    this.#order[i] = i;
  }

  /** The candidates nearest first (insertion sort: few groups, no allocation); a group that does not fit whole is skipped */
  #emitNearestFirst() {
    const n = this.#candCount;
    const order = this.#order;
    const dist = this.#candDist;
    for (let i = 1; i < n; i++) {
      const k = order[i];
      let j = i - 1;
      while (j >= 0 && dist[order[j]] > dist[k]) { order[j + 1] = order[j]; j--; }
      order[j + 1] = k;
    }
    const tier = this.#tier;
    const perPoint = tier.tongues + (tier.sparkStride > 0 ? 1 : 0);   // upper bound of the quads of one point
    for (let i = 0; i < n; i++) {
      const c = order[i];
      const entry = this.#cand[c];
      if (this.#count + entry.points.length * perPoint > F.maxInstances) continue;   // full: skip this one quietly
      this.#emitGroup(entry, this.#candSeed[c]);
    }
    for (let i = 0; i < n; i++) this.#cand[i] = null;   // keep no models alive
    this.#candCount = 0;
  }

  /** The flames of one group: its fire points in the world (group.matrixWorld x point.matrix) */
  #emitGroup(entry, seed) {
    const gm = entry.group.matrixWorld;
    _gs.setFromMatrixScale(gm);
    const headM = entry.unit * _gs.y;   // the flame unit in metres (piece fireUnit or one head unit, x the fit scale)
    if (!(headM > 0)) return;
    const tier = this.#tier;
    const points = entry.points;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!(p.scale >= F.minFireScale)) continue;
      _pm.multiplyMatrices(gm, p.matrix);
      _pos.setFromMatrixPosition(_pm);
      _dir.setFromMatrixColumn(_pm, 1);
      const len = _dir.length();
      if (len < EPS) continue;
      _dir.multiplyScalar(1 / len);
      this.#basis();
      const size = headM * p.scale;
      const ps = seed + i * SEED_POINT;
      for (let k = 0; k < tier.tongues; k++) this.#tongue(size, ps + k * SEED_TONGUE, k / tier.tongues);
      if (tier.sparkStride > 0 && i % tier.sparkStride === 0) this.#addSpark(size, ps);
    }
  }

  /** _right / _normal: a quad along _dir at _pos, turned to the camera as far as it can (cylindrical billboard) */
  #basis() {
    _view.subVectors(_cam, _pos);
    _right.crossVectors(_dir, _view);
    if (_right.lengthSq() < EPS) _right.copy(_camRight);   // looking straight along the flame
    _right.normalize();
    _normal.crossVectors(_right, _dir).normalize();
  }

  /** One flame tongue: born at the point, rises along the direction, sways, narrows and fades yellow -> orange (looping) */
  #tongue(size, seed, offset) {
    const T = F.tongue;
    const life = (this.#time / T.lifeSeconds + offset + hash01(seed)) % 1;
    const sway = Math.sin((this.#time * T.wobbleHz + hash01(seed + SEED_SWAY)) * TAU) * T.wobble * size * life;
    _at.copy(_pos).addScaledVector(_dir, T.rise * size * life).addScaledVector(_right, sway);
    const h = T.length * size * (1 - T.lengthPulse + T.lengthPulse * Math.sin(Math.PI * life));
    const w = T.width * size * (1 - T.narrow * life);
    const glow = life < T.attack ? life / T.attack : (1 - life) / (1 - T.attack);
    _col.copy(this.#start).lerp(this.#end, life).multiplyScalar(T.brightness * glow);
    this.#write(w, h);
  }

  /**
   * A spark: flies from the point along the direction, drifting to a side that changes every cycle, and fades; it stays within
   * spark.reach tongue lengths of the point (same flame unit as the tongues: around the horn, not above it)
   */
  #addSpark(size, seed) {
    const S = F.spark;
    const run = this.#time / S.lifeSeconds + hash01(seed + SEED_SPARK);
    const life = run % 1;
    const ang = hash01(seed + Math.floor(run) * SEED_CYCLE) * TAU;
    const reach = S.reach * F.tongue.length * size * life;   // never farther than reach tongue lengths from the point
    const drift = S.drift * reach;
    _at.copy(_pos).addScaledVector(_dir, S.along * reach)
      .addScaledVector(_right, Math.cos(ang) * drift).addScaledVector(_normal, Math.sin(ang) * drift);
    const s = S.size * size;
    _col.copy(this.#spark).multiplyScalar(S.brightness * (1 - life));
    this.#write(s, s);
  }

  /** Writes one quad (width w along _right, height h along _dir, at _at, colour _col) */
  #write(w, h) {
    if (this.#count >= F.maxInstances) return;
    const mesh = this.#mesh ?? this.#create();
    _bx.copy(_right).multiplyScalar(w);
    _by.copy(_dir).multiplyScalar(h);
    _im.makeBasis(_bx, _by, _normal).setPosition(_at);
    mesh.setMatrixAt(this.#count, _im);
    mesh.setColorAt(this.#count, _col);
    this.#count++;
  }

  /** The mesh (once, on the first flame of this view) */
  #create() {
    this.#texture = flameTexture();
    this.#geometry = new THREE.PlaneGeometry(1, 1);
    this.#geometry.translate(0, 0.5, 0);   // the base of the quad sits on the fire point, the flame grows along +Y
    this.#material = new THREE.MeshBasicMaterial({
      name: 'cosmeticFlames', map: this.#texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, fog: false, toneMapped: false,
    });
    const mesh = new THREE.InstancedMesh(this.#geometry, this.#material, F.maxInstances);
    mesh.name = 'cosmeticFlames';
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, _col);   // makes the colour attribute now (the shader is compiled with it)
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;   // the quads move every frame (no bounding sphere kept)
    mesh.count = 0;
    this.#mesh = mesh;
    this.#scene.add(mesh);
    return mesh;
  }
}
