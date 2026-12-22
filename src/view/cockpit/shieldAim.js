// STEEL MEN: Crew - [C168] the raised arm shield of the own cockpit follows the view pitch (pure maths: no three.js, no DOM,
// no allocation; checked by dev/shield-checks.js).
//
//   turnAboutEye(position, rotation, eye, angle)
//
// The own arms hang on the torso, which only turns left / right; looking up or down pitches the camera alone. The raised
// shield (AnimArms #applyArms, data/animation.json shield.procedural.cockpit) was posed for a level view, so looking up it
// sank out of the picture: Earth Shield.arm 20 % of the view level, 9 % at 20 deg, nothing from ~35 deg (the Flak torso of
// mission Z2 aims up to 45 deg) - while the simulation's cover still held. Turning the arm's group about the eye by the same
// pitch shows the shield at every pitch exactly where the level pose puts it (crosshair free, approved in C108 QA).

/**
 * Turns an arm group about the eye by `angle` (rad, + = up) around the x axis of their common parent frame (-Z = front).
 * @param {{x:number,y:number,z:number}} position  group position, changed
 * @param {{x:number}} rotation                    group Euler angles, order XYZ (x is applied last, in the parent frame), changed
 * @param {{x:number,y:number,z:number}} eye       the eye in the same parent frame
 * @param {number} angle
 */
export function turnAboutEye(position, rotation, eye, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const y = position.y - eye.y, z = position.z - eye.z;
  position.y = eye.y + y * c - z * s;
  position.z = eye.z + y * s + z * c;
  rotation.x += angle;
}
