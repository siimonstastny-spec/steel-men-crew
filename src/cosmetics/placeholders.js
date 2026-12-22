// STEEL MEN: Crew - placeholder cosmetic pieces (block C18), drawn while the GLB of the modeller is missing (or failed to load).
// Same contract as a loaded piece: parts [{ geometry, material, matrix }] around the origin = the base centre on the mount point,
// +Y up, +Z forward (like the RTS models). Sizes are in head units (1 = the head height of the mech type): the piece says
// `relative: true` and MechModel scales it by the head unit. Built once per CosmeticLibrary (load time), never per frame.
// [C175] A piece may also return fire: [{ name, matrix, scale }] = its fire points (fire_L_<n> / fire_R_<n>, +Y of matrix = the
// flame direction, scale = fireScale 0..1), the same as the empty nodes of a GLB with fx flames.
import * as THREE from 'three';
import { COSMETICS_VIEW } from '../config/cosmetics.js';

const DEG = Math.PI / 180;
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/**
 * Big bunny ears: two long flat ears, the left one straight, the right one folded forward half way. Outer side = material body,
 * inner side = material team (x the team paint). Returns { parts, geometries, materials } (the caller owns and disposes them).
 */
function bunnyEars() {
  const P = COSMETICS_VIEW.placeholder;
  const B = P.bunnyEars;
  const body = new THREE.MeshStandardMaterial({ name: 'body', color: P.bodyColor, roughness: P.roughness, metalness: P.metalness });
  const team = new THREE.MeshStandardMaterial({ name: 'team', color: P.teamColor, roughness: P.roughness, metalness: P.metalness });
  // one capsule of length 1 (end to end, radius scaled per part), centred: parts scale it to their length
  const capsule = new THREE.CapsuleGeometry(B.radius, Math.max(0.01, 1 - 2 * B.radius), P.capSegments, P.radialSegments);
  const parts = [];
  // a segment: from the base point `at` along the local +Y turned by (rx, rz) degrees, `length` long
  const segment = (at, length, rx, rz) => {
    _e.set(rx * DEG, 0, rz * DEG);
    _q.setFromEuler(_e);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(_q);
    const tip = at.clone().addScaledVector(up, length);
    for (const inner of [false, true]) {
      const k = inner ? B.innerScale : 1;
      _p.copy(at).addScaledVector(up, length / 2);
      if (inner) _p.z += B.innerForward;   // the inner side sits a little in front of the outer side
      _s.set(k, length * (inner ? (1 + B.innerScale) / 2 : 1), B.depthScale * (inner ? B.innerScale : 1));
      parts.push({ geometry: capsule, material: inner ? team : body, matrix: new THREE.Matrix4().compose(_p, _q, _s) });
    }
    return tip;
  };
  // left ear (+X = the model's left: the RTS models face +Z), straight, splayed outwards
  segment(new THREE.Vector3(B.spacing, 0, 0), B.length, 0, -B.splayDeg);
  // right ear: lower part splayed, upper part folded forward
  const knee = segment(new THREE.Vector3(-B.spacing, 0, 0), B.lowerLength, 0, B.splayDeg);
  segment(knee, B.upperLength, B.foldDeg, B.splayDeg);
  return { parts, geometries: [capsule], materials: [body, team] };
}

/** [C175] Point at share t of a cubic Bezier (4 control points [x, y, z]) into out */
function bezierPoint(c, t, out) {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
  return out.set(
    a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0],
    a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1],
    a * c[0][2] + b * c[1][2] + d * c[2][2] + e * c[3][2],
  );
}

/** [C175] Tangent (not normalised) at share t of a cubic Bezier into out */
function bezierTangent(c, t, out) {
  const u = 1 - t;
  const a = 3 * u * u, b = 6 * u * t, d = 3 * t * t;
  return out.set(
    a * (c[1][0] - c[0][0]) + b * (c[2][0] - c[1][0]) + d * (c[3][0] - c[2][0]),
    a * (c[1][1] - c[0][1]) + b * (c[2][1] - c[1][1]) + d * (c[3][1] - c[2][1]),
    a * (c[1][2] - c[0][2]) + b * (c[2][2] - c[1][2]) + d * (c[3][2] - c[2][2]),
  );
}

/**
 * [C175] Burning demon horns (shape D, user 2026-12-20): two thin horns from the sides of the head top, bowing outwards into
 * a big crescent above the head. One tapering tube per horn (material `horn`: golden bone with an emissive glow, never the
 * team paint) and the fire points fire_L_<n> / fire_R_<n> (same interface as the GLB of block C174: +Y of the point's
 * matrix = the flame direction, scale = extras fireScale). L = the horn at +X (the model's left: the RTS models face +Z).
 */
function demonHorns() {
  const P = COSMETICS_VIEW.placeholder;
  const H = P.demonHorns;
  const horn = new THREE.MeshStandardMaterial({
    name: 'horn', color: H.color, roughness: H.roughness, metalness: H.metalness, emissive: H.emissive, emissiveIntensity: H.emissiveIntensity,
  });
  const parts = [];
  const geometries = [];
  const fire = [];
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  for (const side of [1, -1]) {   // +1 = left horn (+X), -1 = the right one (mirrored curve: own geometry, faces stay outwards)
    const c = H.curve.map((p) => [p[0] * side, p[1], p[2]]);
    const curve = new THREE.CubicBezierCurve3(...c.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const geo = new THREE.TubeGeometry(curve, H.tubularSegments, 1, H.radialSegments, false);
    // taper: every ring of the tube scaled about its centre point (radius 1 -> the radius at its share of the length)
    const pos = geo.attributes.position;
    const ring = H.radialSegments + 1;
    const centre = new THREE.Vector3();
    for (let i = 0; i <= H.tubularSegments; i++) {
      const t = i / H.tubularSegments;
      const r = H.baseRadius + (H.tipRadius - H.baseRadius) * Math.pow(t, H.taperPower);
      curve.getPointAt(t, centre);   // the ring centre (TubeGeometry samples the curve by arc length, getPointAt)
      for (let j = 0; j < ring; j++) {
        const k = i * ring + j;
        _p.fromBufferAttribute(pos, k).sub(centre).multiplyScalar(r).add(centre);
        pos.setXYZ(k, _p.x, _p.y, _p.z);
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geometries.push(geo);
    parts.push({ geometry: geo, material: horn, matrix: new THREE.Matrix4() });
    // fire points along the horn: up and out, the last one along the tip
    H.fire.forEach((f, n) => {
      bezierPoint(c, f.t, _p);
      if (f.t >= 1) bezierTangent(c, f.t, dir).normalize().addScaledVector(up, H.fireTipLift).normalize();
      else dir.set(side * H.fireOutward, 1, 0).normalize();
      _q.setFromUnitVectors(up, dir);
      fire.push({ name: `fire_${side > 0 ? 'L' : 'R'}_${n}`, scale: f.scale, matrix: new THREE.Matrix4().compose(_p, _q, _s.set(1, 1, 1)) });
    });
  }
  return { parts, geometries, materials: [horn], fire };
}

/** Builders by the `placeholder` name of data/cosmetics.json */
export const PLACEHOLDERS = Object.freeze({ bunnyEars, demonHorns });

/** A placeholder piece by name, or null when there is no such builder */
export function buildPlaceholder(name) {
  const build = Object.hasOwn(PLACEHOLDERS, name) ? PLACEHOLDERS[name] : null;
  return build ? build() : null;
}
