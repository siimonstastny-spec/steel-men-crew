// STEEL MEN: Crew - [C160] map pieces with detail levels (data/mapPieces.json `lod`: ["fps", "mid"] next to the RTS
// `file`): one set of InstancedMeshes per model, level and material; each placement is drawn in one level, chosen by its
// distance from the camera (GRAPHICS.map.pieceLod; hysteresis MAP_LOD). Levels nobody uses are not drawn. With pieceLod
// null (minimal graphics, phones) MapPieceWorld merges the RTS level with the rest of the map and this class is not used.
// The placements are split into square cells (MAP_LOD.cell) with bounding spheres of their own, so every camera (world,
// rear view, shadows) skips what it does not see. A cell in which nothing is near draws ONE merged mesh per material.
// `omit` = [node names] left out (the bunker lift's moving platform, BunkerModels).
// `spin` = { "<GLB node>": degrees per second }: a node turning about its own vertical axis (the lighthouse lamp).
//
//   const lods = new MapPieceLods({ models, materials, glow, levels });   // levels = [{ id: 'fps', to: 60 }, ...] near first
//   lods.add(def, matrix);  ...  lods.build(group);
//   lods.update(camera.position, dt);   // every frame, no allocation
//   lods.setShadows(on);  lods.dispose();
import * as THREE from 'three';
import { MAP_LOD } from '../../config.js';
import { mergeTransformed } from './mapMerge.js';

const IDENTITY = new THREE.Matrix4();
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();
const _spin = new THREE.Matrix4();
const _box = new THREE.Box3();
const _centre = new THREE.Vector3();
const _size = new THREE.Vector3();

/** File of a detail level of a catalog piece ("crew/X.glb" -> "crew/fps/X.glb") */
export const lodFile = (file, level) => {
  const cut = file.lastIndexOf('/') + 1;
  return `${file.slice(0, cut)}${MAP_LOD.dirs[level]}${file.slice(cut)}`;
};

/** [{ id, to }] near first from GRAPHICS.map.pieceLod ({ fps: 60, mid: 140 } | null) */
export function lodLevels(pieceLod) {
  if (!pieceLod) return [];
  return MAP_LOD.order.filter((id) => pieceLod[id] > 0).map((id) => ({ id, to: pieceLod[id] }));
}

export class MapPieceLods {
  constructor({ models, materials, glow, levels }) {
    this.models = models;
    this.materials = materials;
    this.glow = glow;
    this.levels = levels;
    this.types = new Map();  // "file|root" -> { def, levels: [{ id, to, model, parts }], instances, spins } | null
    this.list = [];          // sets = the placements of one type in one cell: { type, cell, instances, levels, spins }
    this.cells = new Map();  // "x|z" -> { near, far: [mesh], list: [set] }
    this.cellList = [];
    this.meshes = [];
    this.geometries = [];
    this.frame = 0;
    this.time = 0;
  }

  /** One placement of a catalog piece; false = no detail model is loaded (the caller merges the RTS level) */
  add(def, matrix) {
    const key = `${def.file}|${def.root}`;
    let type = this.types.get(key);
    if (type === undefined) {
      const levels = [];
      for (const l of this.levels) {
        const model = def.lod.includes(l.id) ? this.models.get(`${lodFile(def.file, l.id)}|${def.root}`) : null;
        if (model) levels.push({ id: l.id, to: l.to, model, parts: null });
      }
      const base = this.models.get(key);
      type = levels.length && base ? { def, levels, instances: [], spins: false } : null;
      if (type) levels.push({ id: 'rts', to: Infinity, model: base, parts: null });
      this.types.set(key, type);
    }
    if (!type) return false;
    type.instances.push({ matrix: matrix.clone(), x: 0, y: 0, z: 0, r: 0, level: type.levels.length - 1 });
    return true;
  }

  /** Builds the meshes into the group (every placement starts in its RTS level; update() picks the real one) */
  build(group) {
    for (const type of this.types.values()) {
      if (!type) continue;
      _box.makeEmpty();
      for (const part of type.levels[type.levels.length - 1].model.parts) {
        if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
        _box.union(_tmpBox.copy(part.geometry.boundingBox).applyMatrix4(part.matrix));
      }
      for (const level of type.levels) level.parts = this.#levelParts(type, level);
      const sets = new Map();   // cell -> set
      for (const inst of type.instances) {
        _tmpBox.copy(_box).applyMatrix4(inst.matrix);
        _tmpBox.getCenter(_centre);
        inst.x = _centre.x; inst.y = _centre.y; inst.z = _centre.z;
        inst.r = _tmpBox.getSize(_size).length() / 2;
        const cell = this.#cellAt(inst.x, inst.z);
        let set = sets.get(cell);
        if (!set) {
          sets.set(cell, set = { type, cell, instances: [], levels: [], spins: type.spins });
          this.list.push(set);
          cell.list.push(set);
        }
        set.instances.push(inst);
      }
      for (const set of sets.values()) this.#buildSet(set, group);
    }
    for (const cell of this.cellList) this.#buildFar(cell, group);
    for (const set of this.list) this.#fill(set);
  }

  #cellAt(x, z) {
    const key = `${Math.floor(x / MAP_LOD.cell)}|${Math.floor(z / MAP_LOD.cell)}`;
    let cell = this.cells.get(key);
    if (!cell) {
      this.cells.set(key, cell = { near: false, far: [], list: [] });
      this.cellList.push(cell);
    }
    return cell;
  }

  /** Sphere round the placements of `list`; a turning piece may reach as far as its own size round its centre */
  #sphere(list, spins) {
    const out = new THREE.Sphere().makeEmpty();
    for (const inst of list) {
      _sphere.center.set(inst.x, inst.y, inst.z);
      _sphere.radius = inst.r * (spins ? 2 : 1) + MAP_LOD.boundsMargin;
      out.union(_sphere);
    }
    return out;
  }

  #mesh(geometry, material, count, sphere, name, group) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    mesh.boundingSphere = sphere;   // of the whole set, whatever instances are in the mesh now
    mesh.visible = false;
    this.meshes.push(mesh);
    group.add(mesh);
    return mesh;
  }

  #buildSet(set, group) {
    const sphere = this.#sphere(set.instances, set.spins);
    for (const level of set.type.levels) {
      const meshes = level.parts.map((b) => {
        const mesh = this.#mesh(b.geometry, b.material, set.instances.length, sphere, `mapLod:${set.type.def.root}:${level.id}`, group);
        if (b.spin) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        return { mesh, spin: b.spin, local: b.local };
      });
      set.levels.push({ to: level.to, meshes, count: 0 });
    }
  }

  /** The cell seen from afar: the RTS level of all its pieces (but the turning ones) merged per material */
  #buildFar(cell, group) {
    const batches = new Map(), all = [];
    for (const set of cell.list) {
      if (set.spins) continue;
      all.push(...set.instances);
      for (const part of set.type.levels[set.type.levels.length - 1].parts) {
        if (!batches.has(part.material)) batches.set(part.material, []);
        for (const inst of set.instances) batches.get(part.material).push({ geometry: part.geometry, matrix: inst.matrix });
      }
    }
    const sphere = this.#sphere(all, false);
    for (const [material, list] of batches) {
      const geometry = mergeTransformed(list);
      if (!geometry) continue;
      this.geometries.push(geometry);
      // instanced like the near meshes: the shared material keeps one shader program
      const mesh = this.#mesh(geometry, material, 1, sphere, 'mapLod:far', group);
      mesh.setMatrixAt(0, IDENTITY);
      mesh.visible = true;
      cell.far.push(mesh);
    }
  }

  /** One level of a type: [{ geometry, material, spin, local }], merged per material */
  #levelParts(type, level) {
    const { def } = type, out = [];
    const batches = new Map();   // material -> { list, spin, local }
    for (const part of level.model.parts) {
      if (part.glow && !this.glow) continue;
      if (def.omit && part.path?.some((name) => def.omit.includes(name))) continue;
      const material = this.materials.get(part.material);
      let spin = 0;
      if (def.spin && part.path) for (const name of part.path) if (Object.hasOwn(def.spin, name)) spin = def.spin[name];
      const key = spin ? `${material.uuid}|${part.path.join('/')}` : material.uuid;
      let b = batches.get(key);
      if (!b) batches.set(key, b = { material, list: [], spin: spin * Math.PI / 180, local: spin ? part.matrix.clone() : null });
      // a turning part keeps its node's frame: placement x node x turn (the mesh lies in the node without an offset)
      b.list.push({ geometry: part.geometry, matrix: spin ? IDENTITY : part.matrix });
    }
    for (const b of batches.values()) {
      const geometry = mergeTransformed(b.list);
      if (!geometry) continue;
      this.geometries.push(geometry);
      if (b.spin) type.spins = true;
      out.push({ geometry, material: b.material, spin: b.spin, local: b.local });
    }
    return out;
  }

  /** Writes every instance of a set into the meshes of its level; hidden while the cell draws its far meshes */
  #fill(set) {
    const shown = set.spins || set.cell.near;
    for (const level of set.levels) level.count = 0;
    for (const inst of set.instances) {
      const level = set.levels[inst.level];
      const i = level.count++;
      for (const part of level.meshes) {
        if (part.spin) this.#spinMatrix(inst, part); else _m.copy(inst.matrix);
        part.mesh.setMatrixAt(i, _m);
      }
    }
    for (const level of set.levels) {
      for (const part of level.meshes) {
        part.mesh.count = level.count;
        part.mesh.visible = shown && level.count > 0;
        part.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  #spinMatrix(inst, part) {
    _spin.makeRotationAxis(Y_AXIS, part.spin * this.time);
    _m.multiplyMatrices(inst.matrix, part.local).multiply(_spin);
  }

  /** Levels by the distance from `eye` (every MAP_LOD.everyFrames frames) and the turning parts (every frame) */
  update(eye, dt) {
    this.time += dt;
    if (this.frame++ % MAP_LOD.everyFrames === 0) for (let c = 0; c < this.cellList.length; c++) this.#pick(this.cellList[c], eye);
    for (let s = 0; s < this.list.length; s++) if (this.list[s].spins) this.#turn(this.list[s]);
  }

  /** Levels of a cell's pieces; near = one of them (but the turning ones) needs a finer level than the RTS one */
  #pick(cell, eye) {
    let near = false, changed = false;
    for (let s = 0; s < cell.list.length; s++) {
      const set = cell.list[s], last = set.levels.length - 1;
      set.changed = false;
      for (let i = 0; i < set.instances.length; i++) {
        const inst = set.instances[i];
        const dx = inst.x - eye.x, dy = inst.y - eye.y, dz = inst.z - eye.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - inst.r;
        let k = 0;
        // the current level and the finer ones hold a little farther (no flicker at the border)
        while (d > set.levels[k].to * (k >= inst.level ? MAP_LOD.hysteresis : 1)) k++;
        if (k !== inst.level) { inst.level = k; set.changed = true; }
        if (k < last && !set.spins) near = true;
      }
    }
    if (near !== cell.near) {
      cell.near = near;
      changed = true;
      for (let i = 0; i < cell.far.length; i++) cell.far[i].visible = !near;
    }
    for (let s = 0; s < cell.list.length; s++) if (changed || cell.list[s].changed) this.#fill(cell.list[s]);
  }

  #turn(set) {
    for (let l = 0; l < set.levels.length; l++) {
      const level = set.levels[l];
      if (!level.count) continue;
      for (let p = 0; p < level.meshes.length; p++) {
        const part = level.meshes[p];
        if (!part.spin) continue;
        let n = 0;
        for (let i = 0; i < set.instances.length; i++) {
          if (set.instances[i].level !== l) continue;
          this.#spinMatrix(set.instances[i], part);
          part.mesh.setMatrixAt(n++, _m);
        }
        part.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  /** The shadow map is drawn once (MapWorld): turning parts cast none */
  setShadows(on) {
    for (const set of this.list) {
      for (const level of set.levels) {
        for (const part of level.meshes) { part.mesh.castShadow = on && !part.spin; part.mesh.receiveShadow = on; }
      }
    }
    for (const cell of this.cellList) for (const mesh of cell.far) { mesh.castShadow = on; mesh.receiveShadow = on; }
  }

  /** Triangles and draw calls of the levels chosen now, all cells (a camera draws only the cells it sees) */
  get stats() {
    let triangles = 0, calls = 0;
    for (const m of this.meshes) if (m.visible) { triangles += m.count * m.geometry.index.count / 3; calls++; }
    return { triangles, calls, instances: this.list.reduce((n, s) => n + s.instances.length, 0) };
  }

  dispose() {
    for (const m of this.meshes) { m.removeFromParent(); m.dispose(); }
    for (const g of this.geometries) g.dispose();   // shared by the cells
    this.meshes.length = this.geometries.length = this.list.length = this.cellList.length = 0;
    this.types.clear();
    this.cells.clear();
  }
}

const _tmpBox = new THREE.Box3();
const _sphere = new THREE.Sphere();
