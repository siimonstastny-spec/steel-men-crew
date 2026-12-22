// STEEL MEN: Crew - cosmetic pieces for drawing (block C18): loads data/cosmetics.json and the GLB of each item on demand, keeps
// one shared copy of every geometry / material / texture and hands out pieces that MechModel.setCosmetics attaches to a mech.
// A missing or broken GLB falls back to the item's built-in placeholder (src/cosmetics/placeholders.js) without an error.
//
//   const lib = new CosmeticLibrary();
//   lib.request('bunny_ears').then((piece) => ...);   // piece or null; never rejects
//   lib.piece('bunny_ears')                           // the loaded piece or null (no allocation)
//   lib.request('skull', 'mars') / lib.piece('skull', 'mars')   // [C63] the mars variant of an item with variants
//   lib.teamMaterial(material, 0x3ea6ff)              // team* materials x the team paint (shared per material and colour)
//   lib.dispose();                                    // frees everything (mechs wearing its pieces must be gone first)
//
// piece = { id, slot, relative, kind, replaces, parts: [{ geometry, material, matrix }] }: matrix = place of the part relative
// to the piece's origin (the base centre on the mount point, +Y up, +Z forward like the RTS models). relative = sizes in head
// units (placeholders), else RTS model units (GLB modelled on the RTS heads).
// [C63] An item with variants per mech model type (catalog cosmeticVariant) is loaded per type: request(id, modelType) /
// piece(id, modelType); items without variants are shared by every type. kind 'shell' / 'replace' = parts in the coordinates
// of the torso file (MechModel puts them on the head group as they are); replaces = torso meshes hidden while worn.
// Low graphics (effectScale < MODEL_QUALITY.noGlowBelowEffectScale): the pieces' materials lose their emission (glow).
// [C175] Except an item with fx (the burning horns): its glow stays, it is all that is left of the fire on minimal graphics.
// [C175] piece.fx = the item's effect (null | { type: 'flames' }), piece.fire = [{ name, matrix, scale }]: its fire points
// (GLB empty nodes fire_L_<n> / fire_R_<n> with extras fireScale, or the placeholder's points), matrix relative to the piece's
// origin like parts, +Y = the flame direction. MechModel keeps them per worn group, src/view/fx/CosmeticFlames.js draws them.
// piece.fireUnit = extras fireUnit of a GLB node (the first one in the tree that has it: C174 puts it on the root node) = the
// flame size unit in the piece's own units, or null (placeholder / no extras: the head unit is used).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { effectScale } from '../core/Graphics.js';
import { COSMETICS_ROOT_URL, COSMETIC_FIRE_MAX_POINTS, COSMETIC_FIRE_NODE } from '../config/cosmetics.js';   // until config.js re-exports it
import { MODEL_QUALITY, MODEL_TEAM_PAINT } from '../config.js';
import { cosmeticFit, cosmeticVariant, emptyCosmeticCatalog, getCosmetic } from './catalog.js';
import { loadCosmeticCatalog } from './data.js';
import { buildPlaceholder } from './placeholders.js';

const TEAM_PREFIX = /^team/i;   // material slots by name prefix, as the cockpit models of block C12 (body*, team*)
const WHITE = new THREE.Color(1, 1, 1);
const _color = new THREE.Color();
const _paint = new THREE.Color();
const _inv = new THREE.Matrix4();

/** Team paint like the RTS (ModelLibrary paintColor): the team colour with its luminance kept in minLum..maxLum */
function paintColor(color, out) {
  const p = MODEL_TEAM_PAINT;
  out.copy(color);
  const lum = p.lumaR * out.r + p.lumaG * out.g + p.lumaB * out.b;
  if (lum < p.minLum) out.lerp(WHITE, (p.minLum - lum) / (1 - lum));
  else if (lum > p.maxLum) out.multiplyScalar(p.maxLum / lum);
  return out;
}

const isTeamMaterial = (m) => TEAM_PREFIX.test(m?.name ?? '') || m?.userData?.runtimeColor === MODEL_TEAM_PAINT.tag;

export class CosmeticLibrary {
  #loader = new GLTFLoader();
  #catalog = null;          // cleaned data/cosmetics.json (null until loaded)
  #catalogJob = null;
  #jobs = new Map();        // piece key -> promise of the piece (or null)
  #asks = new Map();        // [C63] `${id}@${modelType}` -> promise (before the catalog says whether the item has variants)
  #pieces = new Map();      // piece key -> piece; key = id, or `${id}@${modelType}` for an item with variants
  #failed = new Set();      // piece keys without any piece (unknown item, no variant for the type, no GLB and no placeholder)
  #geometries = new Set();
  #materials = new Set();
  #textures = new Set();
  #team = new Map();        // `${material.uuid}|${hex}` -> team-painted clone
  #disposed = false;

  /**
   * @param {object} [options]
   * @param {object} [options.catalog]  cleaned cosmetics catalog (buildCosmeticCatalog) instead of loading data/cosmetics.json
   * @param {string} [options.rootUrl]  project root as a URL (default: derived from the config file location)
   * @param {boolean} [options.simple]  cheaper materials (default from the graphics settings, like ModelLibrary)
   * @param {boolean} [options.placeholdersOnly]  never load a GLB (tests)
   * @param {boolean} [options.glow]  [C63] keep the emission of the pieces (default from the graphics settings, like the
   *   glow of ModelLibrary map objects)
   */
  constructor({ catalog = null, rootUrl = COSMETICS_ROOT_URL, simple = null, placeholdersOnly = false, glow = null } = {}) {
    this.rootUrl = rootUrl;
    this.simple = simple ?? effectScale() < MODEL_QUALITY.simpleBelowEffectScale;
    this.glow = glow ?? effectScale() >= MODEL_QUALITY.noGlowBelowEffectScale;   // [C63]
    this.placeholdersOnly = placeholdersOnly;
    if (catalog) this.#catalog = catalog;
  }

  /** The catalog (loads data/cosmetics.json once; an empty catalog when it cannot be read) */
  loadCatalog() {
    if (this.#catalog) return Promise.resolve(this.#catalog);
    this.#catalogJob ??= loadCosmeticCatalog().then((cat) => {
      this.#catalog = cat ?? emptyCosmeticCatalog();
      return this.#catalog;
    });
    return this.#catalogJob;
  }

  /** The loaded catalog or null */
  get catalog() { return this.#catalog; }

  /**
   * The loaded piece of an item or null (no allocation for an item without variants: safe in a frame).
   * [C63] modelType = the mech model type (catalog id): the type's variant of an item with variants.
   */
  piece(id, modelType = null) {
    const key = this.#catalog ? this.#variantKey(id, modelType) : null;
    return this.#pieces.get(key ?? id) ?? null;
  }

  /** Has the item no piece at all for the type (unknown, no variant, neither a GLB nor a placeholder)? Do not request it again */
  isFailed(id, modelType = null) {
    if (!this.#catalog) return false;
    return this.#failed.has(this.#variantKey(id, modelType) ?? id);
  }

  /**
   * Fit of a slot on a mech model type ({ offset, scale, rotation }; defaults until the catalog is loaded).
   * [C175] id = the worn item: its own fit (data item.fit.<type>) wins over the slot's.
   */
  fit(modelType, slot, id = null) { return cosmeticFit(this.#catalog, modelType, slot, id); }

  /**
   * Loads the piece of an item (GLB, else its placeholder); resolves to the piece or null, never rejects.
   * [C63] modelType: the type's variant of an item with variants (null when the type has none).
   */
  request(id, modelType = null) {
    const ask = `${id}@${modelType ?? ''}`;
    let job = this.#asks.get(ask);
    if (job) return job;
    job = this.loadCatalog().then(() => this.#requestKey(id, this.#variantKey(id, modelType), modelType));
    this.#asks.set(ask, job);
    return job;
  }

  /** [C63] Piece key of an item with variants (`${id}@${type}`), null for an item without (key = id) or before the catalog */
  #variantKey(id, modelType) {
    const item = getCosmetic(this.#catalog, id);
    return item?.variants ? `${id}@${modelType ?? ''}` : null;
  }

  #requestKey(id, variantKey, modelType) {
    const key = variantKey ?? id;
    let job = this.#jobs.get(key);
    if (job) return job;
    job = this.#load(id, modelType).catch((err) => {
      console.warn(`[cosmetics] ${key}:`, err);
      return null;
    }).then((piece) => {
      if (this.#disposed) return null;
      if (piece) this.#pieces.set(key, piece); else this.#failed.add(key);
      return piece;
    });
    this.#jobs.set(key, job);
    return job;
  }

  /** team* material x the team paint (shared per source material and colour); any other material is returned as it is */
  teamMaterial(material, color) {
    if (!isTeamMaterial(material)) return material;
    _color.set(color);
    const key = `${material.uuid}|${_color.getHexString()}`;
    let m = this.#team.get(key);
    if (!m) {
      m = material.clone();
      if (m.color) m.color.multiply(paintColor(_color, _paint));
      this.#team.set(key, m);
      this.#materials.add(m);
    }
    return m;
  }

  /** Frees every geometry, material and texture (the mechs wearing pieces of this library must be disposed first) */
  dispose() {
    this.#disposed = true;
    for (const g of this.#geometries) g.dispose();
    for (const m of this.#materials) m.dispose();
    for (const t of this.#textures) t.dispose();
    this.#geometries.clear();
    this.#materials.clear();
    this.#textures.clear();
    this.#team.clear();
    this.#pieces.clear();
    this.#jobs.clear();
    this.#asks.clear();   // [C63]
  }

  // ---- internals ---------------------------------------------------------------------------------------------------

  async #load(id, modelType = null) {
    const cat = await this.loadCatalog();
    const item = getCosmetic(cat, id);
    if (!item || this.#disposed) return null;
    const variant = cosmeticVariant(item, modelType);   // [C63] the type's model (an item without variants: its own)
    if (!variant) return null;
    if (variant.model && !this.placeholdersOnly) {
      try {
        const gltf = await this.#loader.loadAsync(new URL(variant.model, this.rootUrl).href);
        if (this.#disposed) { this.#freeScene(gltf.scene); return null; }
        const piece = this.#fromScene(item, gltf.scene.children.length ? gltf.scene : (gltf.scenes.find((s) => s.children.length) ?? gltf.scene), variant);
        if (piece) return piece;
      } catch (err) {
        // the GLB of the modeller may not exist yet: the placeholder stands in (one line in the console, no error)
        console.info(`[cosmetics] ${id}: model not loaded (${err?.message ?? err}), placeholder used`);
      }
    }
    // a placeholder sits on a mount point: never for a shell (a missing skin shell draws nothing, the head stays as it is)
    const ph = item.placeholder && variant.kind === 'mount' ? buildPlaceholder(item.placeholder) : null;
    if (!ph) return null;
    for (const g of ph.geometries) this.#geometries.add(g);
    for (const m of ph.materials) this.#materials.add(m);   // MeshStandardMaterial already (nothing to simplify); [C175] glow kept, as below
    const fire = item.fx ? (ph.fire ?? []).slice(0, COSMETIC_FIRE_MAX_POINTS) : [];   // [C175]
    return { id, slot: item.slot, relative: true, kind: 'mount', replaces: [], modelSet: variant.modelSet, parts: ph.parts, fx: item.fx ?? null, fire, fireUnit: null };
  }

  /** [C175] Fire point of a GLB node (empty fire_L_<n> / fire_R_<n>; extras fireScale 0..1, default 1) or null */
  #firePoint(o) {
    if (o.isMesh || !COSMETIC_FIRE_NODE.test(o.name)) return null;
    const s = Number(o.userData?.fireScale);
    const scale = Number.isFinite(s) ? Math.min(Math.max(s, 0), 1) : 1;
    return { name: o.name, scale, matrix: new THREE.Matrix4().multiplyMatrices(_inv, o.matrixWorld) };
  }

  /** Meshes of a loaded GLB scene with matrices relative to the scene root; geometries / materials registered for dispose */
  #fromScene(item, scene, variant) {
    scene.updateMatrixWorld(true);
    _inv.copy(scene.matrixWorld).invert();
    const parts = [];
    const fire = [];   // [C175]
    let fireUnit = null;   // [C175] extras fireUnit of a node (C174: the root node demon_horns; GLTFLoader puts node extras into its userData)
    const swapped = new Map();
    scene.traverse((o) => {
      if (item.fx && fireUnit === null) {
        const u = Number(o.userData?.fireUnit);
        if (Number.isFinite(u) && u > 0) fireUnit = u;
      }
      if (item.fx && fire.length < COSMETIC_FIRE_MAX_POINTS) {
        const point = this.#firePoint(o);
        if (point) { fire.push(point); return; }
      }
      if (!o.isMesh || Array.isArray(o.material) || !o.material) return;
      this.#geometries.add(o.geometry);
      let m = swapped.get(o.material);
      if (!m) {
        m = this.#simplify(o.material);
        swapped.set(o.material, m);
        this.#materials.add(m);
        for (const v of Object.values(m)) if (v && v.isTexture) this.#textures.add(v);   // before #noGlow drops the emissive map
        if (!item.fx) this.#noGlow(m);   // [C175] an item with fx keeps its glow: on low graphics it burns without flames (coordinator 2026-12-20)
      }
      parts.push({ geometry: o.geometry, material: m, matrix: new THREE.Matrix4().multiplyMatrices(_inv, o.matrixWorld) });
    });
    if (item.fx && fire.length === 0 && parts.length > 0) console.info(`[cosmetics] ${item.id}: fx ${item.fx.type} but the model has no fire_* nodes (no flames)`);
    return parts.length > 0 ? {
      id: item.id, slot: item.slot, relative: false, kind: variant.kind, replaces: variant.replaces, modelSet: variant.modelSet, parts,
      fx: item.fx ?? null, fire, fireUnit,   // [C175]
    } : null;
  }

  /** [C63] Low graphics: no emission (the glowing lines / lenses of the skin shells); the material is the library's own */
  #noGlow(material) {
    if (this.glow || !material.emissive) return material;
    material.emissiveMap = null;
    material.emissive.setRGB(0, 0, 0);
    material.emissiveIntensity = 0;
    material.needsUpdate = true;
    return material;
  }

  /** Low graphics: MeshPhysicalMaterial -> MeshStandardMaterial (as ModelLibrary) */
  #simplify(material) {
    if (!this.simple || !material.isMeshPhysicalMaterial) return material;
    const out = new THREE.MeshStandardMaterial();
    out.copy(material);
    out.name = material.name;
    material.dispose();
    return out;
  }

  #freeScene(scene) {
    scene.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose();
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of list) m?.dispose();
    });
  }
}
