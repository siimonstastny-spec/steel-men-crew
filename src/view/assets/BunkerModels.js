// STEEL MEN: Crew - [C160] the finished models of the team bunkers (BUNKER_MODELS: floor, ramps, ceiling, berm, barrier
// frames, lift shafts with moving platforms). Owned by BunkerView, which draws its code-made parts until these are in and
// keeps them for good without detail levels (GRAPHICS.map.pieceLod null: phones) or when a file is missing. Visual only.
//
//   const models = await BunkerModels.load({ library, dir, bunkers });   // raw arena data `bunkers`; null = keep the old look
//   scene.add(models.group);
//   const slot = models.platformSlot(team, bay);  models.placePlatform(slot, y);  models.flush();
//   models.update(cameraPosition, dt);   // detail levels, no allocation
//   models.dispose();
import * as THREE from 'three';
import { BUNKER_MODELS } from '../../config.js';
import { mapGraphics, onGraphicsChange } from '../../core/Graphics.js';
import { MapAtlasMaterials } from './MapAtlasMaterials.js';
import { MapPieceLods, lodFile, lodLevels } from './MapPieceLods.js';
import { mergeTransformed } from './mapMerge.js';

const DEG = Math.PI / 180;
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _m = new THREE.Matrix4();

const matrixAt = (x, y, z, deg) => new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromAxisAngle(Y_AXIS, deg * DEG), _one);

/**
 * Parts of one bunker in bunker space: [{ part (key of BUNKER_MODELS.parts), x, y, z, rot }]: the fixed layout + one shaft
 * per bay on the floor. Pure data (dev/map-test.js).
 */
export function bunkerParts(bunker) {
  const y = bunker.floor?.y ?? 0;
  return [...BUNKER_MODELS.layout, ...(bunker.bays ?? []).map((b) => ({ part: 'shaft', x: b.x, y, z: b.z, rot: 0 }))];
}

export class BunkerModels {
  static async load({ library, dir, bunkers }) {
    const graphics = mapGraphics();
    const levels = lodLevels(graphics.pieceLod);
    if (!levels.length || !bunkers?.length) return null;
    const defs = Object.values(BUNKER_MODELS.parts);
    const need = [];
    for (const d of defs) {
      need.push({ file: d.file, root: d.root });
      for (const l of levels) if (d.lod.includes(l.id)) need.push({ file: lodFile(d.file, l.id), root: d.root });
    }
    const models = await library.loadMapPieces(dir, need);
    if (defs.some((d) => !models.get(`${d.file}|${d.root}`))) return null;   // the library logged the missing file
    const out = new BunkerModels({ models, bunkers, graphics, levels });
    await out.materials.loaded();
    return out;
  }

  constructor({ models, bunkers, graphics, levels }) {
    this.group = new THREE.Group();
    this.group.name = 'bunkerModels';
    this.materials = new MapAtlasMaterials({ windows: graphics.windows, windowEmit: 1, anisotropy: graphics.anisotropy,
      textureSize: graphics.pieceTexture });
    this.lods = new MapPieceLods({ models, materials: this.materials, glow: graphics.glow, levels });
    this.slots = [];       // platforms: { team, bay, x, y, z }
    this.platforms = [];   // InstancedMesh per material
    for (const b of bunkers) {
      const turned = matrixAt(b.x, 0, b.z, b.yawDeg ?? 0);
      for (const q of bunkerParts(b)) this.lods.add(BUNKER_MODELS.parts[q.part], matrixAt(q.x, q.y, q.z, q.rot).premultiply(turned));
      (b.bays ?? []).forEach((bay, i) => {
        _p.set(bay.x, b.floor?.y ?? 0, bay.z).applyMatrix4(turned);
        this.slots.push({ team: b.team, bay: i, x: _p.x, y: _p.y, z: _p.z });
      });
    }
    this.lods.build(this.group);
    this.#buildPlatforms(models, graphics.glow);
    this.offGraphics = onGraphicsChange(() => this.materials.setWindows(mapGraphics().windows));
  }

  /** The moving slabs: one level for every distance, instanced per material; up at the floor until placed */
  #buildPlatforms(models, glow) {
    const def = BUNKER_MODELS.parts.shaft, n = this.slots.length;
    if (!n) return;
    const model = models.get(`${lodFile(def.file, BUNKER_MODELS.platformLevel)}|${def.root}`) ?? models.get(`${def.file}|${def.root}`);
    const batches = new Map();
    for (const part of model.parts) {
      if (!part.path?.includes(BUNKER_MODELS.platformNode) || (part.glow && !glow)) continue;
      const material = this.materials.get(part.material);
      if (!batches.has(material)) batches.set(material, []);
      batches.get(material).push(part);
    }
    for (const [material, parts] of batches) {
      const mesh = new THREE.InstancedMesh(mergeTransformed(parts), material, n);
      mesh.name = 'bunkerPlatforms';
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      this.platforms.push(mesh);
      this.group.add(mesh);
    }
    for (let i = 0; i < n; i++) this.placePlatform(i, this.slots[i].y);
    this.flush();
  }

  /** Index of a team's bay for placePlatform, -1 = none */
  platformSlot(team, bay) { return this.slots.findIndex((s) => s.team === team && s.bay === bay); }

  /** Top of platform `slot` at world height y (flush() after the last one) */
  placePlatform(slot, y) {
    if (slot < 0) return;
    const s = this.slots[slot];
    _m.makeTranslation(s.x, y, s.z);
    for (let i = 0; i < this.platforms.length; i++) this.platforms[i].setMatrixAt(slot, _m);
  }

  flush() { for (let i = 0; i < this.platforms.length; i++) this.platforms[i].instanceMatrix.needsUpdate = true; }

  update(eye, dt) { this.lods.update(eye, dt); }

  dispose() {
    this.offGraphics();
    this.group.removeFromParent();
    this.lods.dispose();
    for (const m of this.platforms) { m.geometry.dispose(); m.dispose(); }
    this.platforms.length = 0;
    this.materials.dispose();
  }
}
