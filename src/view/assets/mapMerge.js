// STEEL MEN: Crew - merging of static map geometry (split off MapPieceWorld.js in block C159 / C160): one indexed
// geometry out of many transformed ones, shared by MapPieceWorld (the whole map per material) and MapPieceLods (one
// model level per material).
import * as THREE from 'three';

const _normal = new THREE.Matrix3();
const _v = new THREE.Vector3();

/**
 * One indexed geometry (position, normal, uv, [C160] color when any source has vertex colours - the others get white) of
 * transformed source geometries [{ geometry, matrix }]; null for an empty list. Load time only.
 */
export function mergeTransformed(list) {
  let vertices = 0, indices = 0, colored = false;
  for (const { geometry } of list) {
    const n = geometry.attributes.position.count;
    vertices += n;
    indices += geometry.index ? geometry.index.count : n;
    if (geometry.attributes.color) colored = true;
  }
  if (!vertices) return null;
  const pos = new Float32Array(vertices * 3);
  const nor = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const col = colored ? new Float32Array(vertices * 3).fill(1) : null;
  const idx = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  let vo = 0, io = 0;
  for (const { geometry, matrix } of list) {
    const p = geometry.attributes.position, n = geometry.attributes.normal, t = geometry.attributes.uv;
    const c = geometry.attributes.color;
    _normal.getNormalMatrix(matrix);
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i).applyMatrix4(matrix);
      pos[(vo + i) * 3] = _v.x; pos[(vo + i) * 3 + 1] = _v.y; pos[(vo + i) * 3 + 2] = _v.z;
      if (n) {
        _v.fromBufferAttribute(n, i).applyMatrix3(_normal).normalize();
        nor[(vo + i) * 3] = _v.x; nor[(vo + i) * 3 + 1] = _v.y; nor[(vo + i) * 3 + 2] = _v.z;
      }
      if (t) { uv[(vo + i) * 2] = t.getX(i); uv[(vo + i) * 2 + 1] = t.getY(i); }
      if (c) { col[(vo + i) * 3] = c.getX(i); col[(vo + i) * 3 + 1] = c.getY(i); col[(vo + i) * 3 + 2] = c.getZ(i); }
    }
    if (geometry.index) {
      const gi = geometry.index;
      for (let i = 0; i < gi.count; i++) idx[io + i] = gi.getX(i) + vo;
      io += gi.count;
    } else {
      for (let i = 0; i < p.count; i++) idx[io + i] = vo + i;
      io += p.count;
    }
    vo += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}
