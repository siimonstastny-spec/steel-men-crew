// STEEL MEN: Crew - shared materials of the big-map pieces (block C28). Copied once from the RTS
// (../steel-mans/src/render/mapObjects/MapObjectMaterials.js, [K11-mapObjects]) and cut down for Crew: no map edge fade,
// no fog of war, no abandoned / shield looks, no instancing fix (Crew merges the static pieces instead of instancing).
// One material per glTF material name (map_tint_<culture>_tex, faction_paint_<culture>_tex, glow_<culture>_tex ... are
// the same in every GLB of a culture), so every piece of a culture shares a handful of materials and the merged world
// needs one draw call per material. Culture atlases (<culture>_detail.png, <culture>_emit.png) are loaded once and shared.
// Shader patch (as the RTS, TEX-pilot.md + TEX-1a.md): the facade / detail half of the atlas and the dark facade of
// damaged modules are coded in V (offset 100 / 200); the patch samples the right half with textureGrad (derivatives from
// the unbroken UV: no mip seams at fract steps) and switches the windows off on dark faces.
import * as THREE from 'three';
import { MAP_ATLAS, MAP_LOD, MODEL_ROOT_URL } from '../../config.js';
import { requestSharedTexture } from './sharedTextures.js';   // [C160]

const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'];   // [C160]

const FRAG_HEAD = '#include <common>\nuniform float moSplit;\nuniform float moOffset;\nuniform float moDarkSplit;\nuniform float moDarkOffset;\nuniform float moGain;';

const FRAG_MAP = [
  '#ifdef USE_MAP',
  '  float moVb = 1.0 - vMapUv.y;',
  '  float moFac = step(moSplit, moVb);',
  '  float moDark = step(moDarkSplit, moVb);',
  '  float moVv = moVb - moFac * moOffset - moDark * (moDarkOffset - moOffset);',
  '  vec2 moA = vec2(vMapUv.x, 1.0 - (fract(moVv) * 0.5 + (1.0 - moFac) * 0.5));',
  '  vec2 moDx = dFdx(vMapUv) * vec2(1.0, 0.5);',
  '  vec2 moDy = dFdy(vMapUv) * vec2(1.0, 0.5);',
  '  diffuseColor.rgb *= textureGrad(map, moA, moDx, moDy).r * moGain;',
  '#endif',
].join('\n');

const FRAG_EMIT = [
  '#ifdef USE_EMISSIVEMAP',
  '  #ifdef USE_MAP',
  '    totalEmissiveRadiance *= textureGrad(emissiveMap, moA, moDx, moDy).rgb * (1.0 - moDark);',
  '  #else',
  '    totalEmissiveRadiance *= texture2D(emissiveMap, vEmissiveMapUv).rgb;',
  '  #endif',
  '#endif',
].join('\n');

/** Emissive "glow" material (lamps, light strips): coloured emission, no atlas */
export const isGlowMaterial = (m) => !!m.emissive && !m.userData?.detailAtlas && !m.emissiveMap && m.emissiveIntensity > 0
  && (m.emissive.r + m.emissive.g + m.emissive.b) > 0;

export class MapAtlasMaterials {
  /**
   * @param {object} opts
   * @param {boolean} opts.windows     lit windows (atlas emission) on
   * @param {number} opts.windowEmit   planet multiplier of the window glow (MAP_PLANETS look.windowEmit)
   * @param {number} opts.anisotropy
   * @param {number} [opts.textureSize]  [C160] px limit of the external textures (GRAPHICS.map.pieceTexture)
   * @param {boolean} [opts.simple]    [C160] materials of MAP_LOD.simpleColors without textures (graphics without detail levels)
   * @param {string} [opts.rootUrl]
   */
  constructor({ windows, windowEmit, anisotropy, textureSize = Infinity, simple = false, rootUrl = MODEL_ROOT_URL }) {
    this.simple = simple;
    this.textureSize = textureSize;
    this.jobs = [];               // [C160] loads of the external textures (loaded())
    this.rootUrl = rootUrl;
    this.windows = windows;
    this.windowEmit = windowEmit;
    this.anisotropy = anisotropy;
    this.materials = new Map();   // glTF material name (or uuid) -> material
    this.textures = new Map();    // url -> texture
    this.emitting = [];           // materials with the atlas emission (window switch)
    this.loader = new THREE.TextureLoader();
  }

  /** Shared material for a glTF source material (extras in userData) */
  get(src) {
    // [C160] with and without vertex colours = two materials (another shader)
    const key = (src.name || src.uuid) + (src.vertexColors ? '|color' : '');
    let m = this.materials.get(key);
    if (!m) {
      m = this.#create(src);
      this.materials.set(key, m);
    }
    return m;
  }

  /** [C160] Resolves when the external textures of the materials made so far are in (a failed one is logged, never rejects) */
  loaded() { return Promise.all(this.jobs); }

  /** Every material made so far */
  all() { return [...this.materials.values()]; }

  /** Lit windows on / off (live: only the emission strength changes) */
  setWindows(on) {
    this.windows = on;
    for (const m of this.emitting) m.emissiveIntensity = on ? MAP_ATLAS.emitStrength * this.windowEmit : 0;
  }

  #texture(name, suffix, colorSpace) {
    const url = new URL(`${MAP_ATLAS.textureDir}${name}_${suffix}.png`, this.rootUrl).href;
    let tex = this.textures.get(url);
    if (!tex) {
      tex = this.loader.load(url, undefined, undefined, () => console.warn(`[map] atlas texture ${url} failed`));
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.flipY = false;
      tex.colorSpace = colorSpace;
      tex.anisotropy = this.anisotropy;
      this.textures.set(url, tex);
    }
    return tex;
  }

  #create(src) {
    const m = src.clone();
    const ex = src.userData ?? {};
    m.userData = { mapPiece: true };
    const atlas = !!ex.detailAtlas && typeof ex.detailTexture === 'string';
    if (!atlas) {
      const plain = this.simple ? MAP_LOD.simpleColors[src.name] : undefined;
      if (plain !== undefined) {   // [C160] no textures: colour x vertex colours, shaded by the model's own normals
        for (const slot of TEXTURE_SLOTS) m[slot] = null;
        m.color.setHex(plain);
      }
      for (const slot of TEXTURE_SLOTS) {   // [C160] finished models: their own colour / normal / ORM / emission textures
        const t = m[slot];
        if (!t) continue;
        t.anisotropy = this.anisotropy;
        this.jobs.push(requestSharedTexture(t, this.textureSize));
      }
      if (m.metalnessMap) m.metalness = Math.min(m.metalness, MAP_LOD.maxMetalness);
      if (m.emissiveMap) {
        m.emissiveIntensity = this.windows ? MAP_ATLAS.emitStrength * this.windowEmit : 0;
        this.emitting.push(m);
      }
      m.customProgramCacheKey = () => 'crewMapPiece';
      return m;
    }
    const A = MAP_ATLAS;
    const uniforms = {
      moSplit: { value: Number(ex.detailAtlas.regionSplit ?? A.regionSplit) },
      moOffset: { value: Number(ex.detailAtlas.regionOffset ?? A.regionOffset) },
      moDarkSplit: { value: Number(ex.detailAtlas.darkSplit ?? A.noDarkSplit) },
      moDarkOffset: { value: Number(ex.detailAtlas.darkOffset ?? ex.detailAtlas.regionOffset ?? A.regionOffset) },
      moGain: { value: A.detailGain },
    };
    m.map = this.#texture(ex.detailTexture, 'detail', THREE.NoColorSpace);
    if (typeof ex.detailEmit === 'string') {
      m.emissiveMap = this.#texture(ex.detailEmit, 'emit', THREE.SRGBColorSpace);
      m.emissive.setRGB(1, 1, 1);
      m.emissiveIntensity = this.windows ? A.emitStrength * this.windowEmit : 0;
      this.emitting.push(m);
    }
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', FRAG_HEAD)
        .replace('#include <map_fragment>', FRAG_MAP)
        .replace('#include <emissivemap_fragment>', FRAG_EMIT);
    };
    m.customProgramCacheKey = () => 'crewMapAtlas';
    return m;
  }

  dispose() {
    for (const m of this.materials.values()) m.dispose();
    for (const t of this.textures.values()) t.dispose();
    this.materials.clear();
    this.textures.clear();
    this.emitting.length = 0;
  }
}
