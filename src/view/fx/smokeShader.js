// STEEL MEN: Crew - [C25] soft smoke puff, shared by EffectsView (smoke of the Defense mode) and PartFx ([C181] stomp dust).
// One InstancedMesh of a unit quad: the quad is built in view space around the instance position (always faces the camera),
// size = the instance scale; instanceColor r = opacity share (fade in / out), g = the puff's own pattern seed (0..1).
// Uniforms: uColor, uOpacity, uSoft (radius share where the edge starts to fade), uLumps (depth of the pattern).
export const SMOKE_VERT = /* glsl */ `
varying vec2 vUv;
varying float vFade;
varying float vSeed;
void main() {
  vUv = uv;
  vFade = instanceColor.r;
  vSeed = instanceColor.g * 6.2831853;
  vec4 mv = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
  float s = length(instanceMatrix[0].xyz);
  float c = cos(vSeed), n = sin(vSeed);
  vec2 p = position.xy * s;
  mv.xy += vec2(p.x * c - p.y * n, p.x * n + p.y * c);
  gl_Position = projectionMatrix * mv;
}`;
export const SMOKE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uSoft;
uniform float uLumps;
varying vec2 vUv;
varying float vFade;
varying float vSeed;
void main() {
  vec2 d = vUv - 0.5;
  float r = length(d) * 2.0;
  float a = 1.0 - smoothstep(uSoft, 1.0, r);
  a *= a;
  float lump = sin(d.x * 9.0 + vSeed) * sin(d.y * 8.0 - vSeed * 1.7) * 0.5 + 0.5;
  a *= 1.0 - uLumps * lump;
  a *= uOpacity * vFade;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}`;
