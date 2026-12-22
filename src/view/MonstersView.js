// STEEL MEN: Crew - the monsters of the Defense mode (block C25), drawn from the simulation's pool (sim.monsters, read
// only, interpolated between ticks). Shapes come from src/view/assets/monsterShapes.js (family = type view.family);
// sizes always from the data (type height / radius, tier size).
//
// Batching: every piece of every family is an instance of one of a few InstancedMeshes keyed by geometry and lighting
// (box / ball / cone / cyl x lit / glow) - about 8 draw calls for all monsters, plus blob shadows (1) and the boss'
// ground warnings (2 per area-attack type). Each frame the batches are refilled compactly (mesh.count = pieces drawn).
//
// Per monster and frame: bones (pivot + rotation) from the state - walk cycle by its speed, the wind-up pose (limbs up,
// body rearing, claws / glow parts flaring to the warn colour, pulsing: the strike is readable), the strike, the
// recovery, death (falls forward, sinks, darkens, shrinks; particles via EffectsView), spawn (grows out of the portal),
// hit flash (monster.hitTick). Far monsters drop their detail pieces (graphics LOD), monsters off screen are skipped.
// No allocation per frame: scratch matrices / colours of the module, typed arrays per pool slot.
//
// [C80] Model families (monsterShapes.js `model`, GLB from MonsterModels.js): once loaded, every monster of such a
// family is ONE instance of the family's LOD mesh (one draw call per LOD for all of them). The rigid pieces are posed
// in the vertex shader: bone matrices per pool slot in a float data texture (row = slot, 4 texels per bone of
// MONSTER_BONES), per instance the skin colour, death darkening, slot, tier, wind-up warn and hit flash (attributes
// monA / monB); roles and tier colours / growth levels as uniforms - the same colouring rules as the pieces.
// Until the model is loaded (or without it) the procedural shape is drawn.
//
// [C119] Clean Defense models may carry (MonsterModels.js): two bones per vertex (monSkin: the shader blends the two
// bone matrices at the joints; off = rigid pieces, DEFENSE_VIEW.models.smoothJoints per effect density) and fixed part
// colours from the reference image with a tier tint mask (monPaintC / monPaintK: the tier colour only on the mask, at
// most half the model, DEFENSE_VIEW.maskShare; eyes / growths / glow keep the role colours). Shader variants by
// defines MON_SKIN2 / MON_PAINT - models without the attributes (Monster Hunter) compile exactly the old shader.
// Gait 'animal' (monsterShapes.js anim.animal, legs = chains leg -> shin -> paw): animalPose() below; anim.human
// (bipeds): torso twist and steps matched to the leg swing. docs/notes/c119-animal-motion.md.
//
// [C132] (docs/notes/c132-code.md) Textured models (MonsterModels.js model.textures; define MON_TEX, + MON_NMAP with the
// normal map): fragments with UV take the albedo (tier tint on its alpha mask), glow.r as emission (x idle + wind-up
// pulse), glow.g as AO, the normal map by screen-space derivatives (the pose is in the vertex shader); pieces without
// UV keep the vertex colours. Giants whose family has anim.death die over ARENA_DEFENSE.hunter.dyingSeconds: death pose,
// twitches, a tip over the body's edge (anim.deathFall), bounce, sink, a pool of their fluid (data view.fluid), dust /
// a splash and bubbles (DEFENSE_VIEW.death). Hits splash the type's fluid (EffectsView.fluidHit). The hit flash starts at
// most every DEFENSE_VIEW.flashGapSeconds and fades (the fix of "it loses its colour while shot", PLAN 2026-12-15).

//
// [C153] (docs/notes/c153-monster-gait.md) Model families whose anim.animal has `gait` / `legs` walk by monsterGait.js: 4 to
// 8 jointed legs (IK in each leg's plane), feet planted in the world (no sliding, stepping on the spot in a turn), the body
// carried by the legs, necks / second head / tail links. Their leaps, crouches, deaths and hits bend the legs. Families
// without these keys (the Defense, the rigid giants) run exactly the code before.
//
// [C156] (docs/notes/c156-cragback-roll.md) Model families with anim.curl really curl up in the signature 'roll'
// (monsterCurl.js): define MON_CURL, their texture rows get two more bone slots: the root matrix and (k, s = metres per
// unit up / sideways). While curled the bone matrices hold the pose in unit space, the shader curls it up (the plates, the
// crystals, the head and the legs each in one piece: attribute monCurlC), then the root.
//
// [C157] (docs/notes/c157-weak-spots-pose.md) What decides where a weak spot is drawn comes from src/sim/monsterPose.js: the
// pose state m.ps the simulation steps once per tick (walk share and phase, the heads' look, landing dip, curl and rolling
// angle; poseNow: between the last two ticks) and the formulas (bodyMove, limbCarry, gaitBody, attackWeights, ...). Only
// breathing, swaying, trembling, flinching and the legs are made up here. A new pose of the body / head belongs THERE.

import * as THREE from 'three';
import { clamp, lerp, lerpAngle, DEG_TO_RAD } from '../sim/math.js';
import { MONSTER_STATE, pinJitter, dyingSecondsOf } from '../sim/monsters.js';
import { HUNT_ATTACK } from '../sim/defenseWorld.js';   // [C107] which Monster Hunter attack (leap / bite poses)
import { createPoseState, stepPose, stateShare, attackOf, bodyMove, limbCarry, gaitBody, mixGait, mix3, smooth,
  attackWeights, leapWeight, chewShare, playMove, moveBody, chewOf } from '../sim/monsterPose.js';   // [C157]
import { MOVE, MOVE_EXTRA, EX, playing, compileMoves, addMoves, sampleTrack, hasHop } from '../sim/monsterMoves.js';   // [C158] its own moves
import { hopFree } from '../sim/monsterQuad.js';   // [C162]
import { MonsterDeath, compileCorpse } from './monsterDeath.js';   // [C158] lying down on the ground
import { MonsterChains, compileChains } from './monsterChains.js';   // [C162] chains hanging from the fists
import { EV, EV_FLAG } from '../sim/events.js';
import { weakSpotCenter } from '../sim/raycast.js';   // [C61] debug balls of the weak spots (same centre as the hit test)
import { insideWater } from '../sim/barriers.js';     // [C132] a giant dying in the water (splash, bubbles, pool on the surface)
import { DEFENSE_VIEW, GRAPHICS, MAP_WATER } from '../config.js';
import { MAP_PLANETS, MAP_SETTINGS } from '../config.js';           // [C166] the map's ground colour for the burrower's clods
import { resolveMapEnvironment } from './assets/mapLayout.js';
import { FLUID_KIND } from './EffectsView.js';         // [C132] fluid kinds of data view.fluid.kind
import { getRenderSettings } from '../core/Graphics.js';
import { MONSTER_SHAPES, MONSTER_SHAPE_FALLBACK, MONSTER_BONES, MONSTER_ROLES } from './assets/monsterShapes.js';
import { MonsterModels } from './assets/MonsterModels.js';   // [C80]
import { MonsterGait, compileLimbs, isLimbed, FEET, FRAME } from './monsterGait.js';   // [C153] jointed legs, necks, tails
import { MonsterCurl, compileCurl, curlPieces } from './monsterCurl.js';   // [C156] curling up and rolling on the shell
import { SIG } from '../sim/monsterSig.js';
import { HunterSigView } from './HunterSigView.js';           // [C112] signature moves (stand-ins until C111's clips)
import { HunterRangedView } from './HunterRangedView.js';     // [C113] ranged signatures (stand-ins until C111's clips)

const TAU = Math.PI * 2;
const GLOW_ROLES = new Set(['glow', 'claw']);
const ROLE = Object.freeze(Object.fromEntries(MONSTER_ROLES.map((r, i) => [r, i])));   // skin 0, dark 1, bone 2, glow 3, claw 4
const BONE_INDEX = Object.fromEntries(MONSTER_BONES.map((b, i) => [b, i]));
const BONES = MONSTER_BONES.length;
const ROOT = -1;
const TREMBLE_HZ = 13;            // wind-up tremble of the limbs ...
const TREMBLE_DEG = 2.5;          // ... at the end of the wind-up
const TREMBLE_GIANT_DEG = 0.7;     // [C157] ... a giant's: every link of its long necks and arms adds up (the weak spot must not leave its ball)
const IDLE_SWAY_HZ = 0.35;        // standing monsters sway a little (not frozen statues)
const IDLE_SWAY_DEG = 1.5;
const IDLE_SWAY_GIANT_DEG = 1;     // [C158] ... a giant's: its high head must stay within its weak spot's ball

// scratch
const _m = new THREE.Matrix4();
const _t = new THREE.Matrix4();
const _s = new THREE.Matrix4();
const _root = new THREE.Matrix4();
const _unit = new THREE.Matrix4();        // [C156] root of the bones while the shader bends the body (the identity)
const _frames = Array.from({ length: BONES }, () => new THREE.Matrix4());
const _e = new THREE.Euler();
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _sc = new THREE.Vector3();
const _frustum = new THREE.Frustum();
const _pm = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
const _poseX = new Float32Array(BONES);
const _poseZ = new Float32Array(BONES);
const _poseY = new Float32Array(BONES);   // body bob (unit heights)
const _poseR = new Float32Array(BONES);   // [C119] yaw about the bone's Y (spine flex, head / tail turn; rad)
const _ws = { x: 0, y: 0, z: 0, r: 0 };   // [C61] weak spot centre / radius (weakSpotCenter)
const _hp = { lift: 0, tilt: 0, fwd: 0 };  // [C107] huntPose result
const _lim = { mode: 0, low: 0, free: 0, tuck: 0, splay: 0, tilt: 0, leaps: false };   // [C153] limbState result (MonsterGait.solve)
const _wt = { w: 0, a: 0 };                // [C157] attackWeights result
const _ex = new Float64Array(MOVE_EXTRA.length);   // [C158] low, fwd, limp, spread of the moves played
const _hop = new Float64Array(MOVE_EXTRA.length), _hopPose = new Float64Array(BONES);   // [C162] the same, known before its pose
const _jit = { yaw: 0, pitch: 0 };        // [C109] pinJitter result (head nod of a holding monster)
// [C132] bones that twitch in a giant's death (legs, arms, jaw, tail); each its own rhythm
const TWITCH_BONES = ['legL', 'legR', 'legBL', 'legBR', 'shinL', 'shinR', 'shinBL', 'shinBR', 'armL', 'armR', 'jaw', 'tail',
  'legML', 'shinMR', 'legNR', 'shinNL', 'jaw2', 'tail2', 'tail3']   // [C153]
  .map((b) => MONSTER_BONES.indexOf(b)).filter((i) => i >= 0);
const TWITCH_LIFT = 0.25;   // [C158] a lying body's twitch takes this share of the limpness back: neck, tail and arms lift a little
const TAIL_BONES = new Set(['tail', 'tail2', 'tail3'].map((b) => MONSTER_BONES.indexOf(b)));
const TWITCH_TAIL = 0.3;    // [C158] ... and every part of a tail twitches by this share only: they add up along it
const TWITCH_NORM = 1.72; // 1 / max of sin(pi u)(1 - u): the twitch envelope peaks at 1

/** Pose value of a bone in a shape anim pose: number = X deg, [x, z] = X and Z deg; missing = 0 */
const poseXOf = (v) => (Array.isArray(v) ? v[0] : (v ?? 0)) * DEG_TO_RAD;
const poseZOf = (v) => (Array.isArray(v) ? (v[1] ?? 0) : 0) * DEG_TO_RAD;

/** Geometry of a shape piece (unit size 1; the cone points up +Y) */
function makeGeometry(kind, cfg, ballDetail) {
  switch (kind) {
    case 'box': return new THREE.BoxGeometry(1, 1, 1);
    case 'ball': return new THREE.IcosahedronGeometry(0.5, ballDetail);
    case 'cone': return new THREE.ConeGeometry(0.5, 1, cfg.geometry.coneSegments);
    case 'cyl': return new THREE.CylinderGeometry(0.5, 0.5, 1, cfg.geometry.cylSegments);
    default: return null;
  }
}

// [C80] model shader (MeshLambertMaterial + onBeforeCompile): bone matrix from the data texture, colour by role.
// texture2D with texel centres (not texelFetch) so it also compiles on WebGL1 (needs float textures there).
const MODEL_VERTEX_PARS = /* glsl */`
attribute vec3 monInfo;   // bone index, role index, growth tier (0 = always)
attribute vec4 monA;      // instance: skin rgb, death darkening share
attribute vec4 monB;      // instance: pool slot, tier index, wind-up warn share, hit flash share
uniform highp sampler2D monBones;
uniform vec2 monBonesSize;
uniform vec3 monTierBone[MON_TIERS];
uniform vec3 monTierGlow[MON_TIERS];
uniform float monTierGrowth[MON_TIERS];
uniform float monDark;
uniform float monClaw;
uniform vec3 monWarn;
uniform vec3 monFlash;
uniform vec3 monDie;
varying vec3 vMonColor;
varying float vMonGlow;
vec4 monTexel(float col, float row) { return texture2D(monBones, (vec2(col, row) + 0.5) / monBonesSize); }
mat4 monBoneMatrix() {
  float c = floor(monInfo.x + 0.5) * 4.0;
  float r = floor(monB.x + 0.5);
  return mat4(monTexel(c, r), monTexel(c + 1.0, r), monTexel(c + 2.0, r), monTexel(c + 3.0, r));
}
#ifdef MON_SKIN2
attribute vec2 monSkin;   // [C119] second bone index, its weight (two-bone blend at the joints)
uniform float monSkinOn;  // 1 = blend (graphics: DEFENSE_VIEW.models.smoothJoints), 0 = rigid pieces as before
mat4 monBoneMatrix2() {
  float c = floor(monSkin.x + 0.5) * 4.0;
  float r = floor(monB.x + 0.5);
  return mat4(monTexel(c, r), monTexel(c + 1.0, r), monTexel(c + 2.0, r), monTexel(c + 3.0, r));
}
#endif
#ifdef MON_CURL
// [C156] bend + curlPoint of monsterCurl.js (the same formulas); the bones before it in unit space, then the root
attribute vec3 monCurlC;   // middle of the piece (y, z), its kind (monsterCurl.js PIECE: 0 skin, 1 plate, 2 head, 3 leg)
uniform vec4 monCurlRest;  // middle of the belly plane y, z; the shell's height over it, half length
uniform vec4 monCurlBall;  // front, rear (half turns), tuck, belly
uniform vec4 monCurlHead;  // evening share e, radius, head's turn, head's distance
uniform vec3 monCurlLeg;   // size, distance, distance to the side
uniform vec3 monCurlShade; // skin stretched this many times: from, to, how dark
varying float vMonShade;   // 1 = as it is, less = darker
uniform float monCurlCol;  // first column of the two extra slots
vec2 monBend(vec2 q, float k, float s) {   // q = (y, z / s)
  float a = monCurlRest.w / s, z0 = monCurlRest.y / s;
  vec2 vw = vec2((q.x - monCurlRest.x) / monCurlRest.z, (q.y - z0) / a);
  float rho = length(vw);
  float psi = rho > 1e-5 ? atan(abs(vw.y), vw.x) : 0.0;
  float side = vw.y < 0.0 ? -1.0 : 1.0;
  float A = vw.y < 0.0 ? monCurlBall.x : monCurlBall.y;
  float full = psi < 1.5707963 ? A * (2.0 * psi + monCurlHead.x * sin(2.0 * psi)) : A * 3.1415927 + (psi - 1.5707963) * monCurlBall.w;
  float chi = psi + (full - psi) * k;
  float u = clamp((psi - 0.6) / (1.5707963 - 0.6), 0.0, 1.4);
  rho *= vw.y < 0.0 ? 1.0 : 1.0 - monCurlBall.z * u * u * k;
  return vec2(monCurlRest.x + mix(monCurlRest.z, monCurlHead.y, k) * rho * cos(chi),
    z0 * (1.0 - k) + mix(a, monCurlHead.y, k) * rho * side * sin(chi));
}
void monCurlUp(inout vec3 p, inout vec3 n) {
  vMonShade = 1.0;
  float r = floor(monB.x + 0.5);
  vec4 cv = monTexel(monCurlCol + 4.0, r);   // k, s = metres per unit up / sideways
  if (cv.x <= 0.0) return;
  float k = cv.x, s = cv.y;
  vec2 q = vec2(p.y, p.z / s);
  bool skin = monCurlC.z < 0.5;
  bool head = monCurlC.z > 1.5 && monCurlC.z < 2.5;
  bool leg = monCurlC.z > 2.5;
  vec2 c = skin ? q : vec2(monCurlC.x, monCurlC.y / s);
  vec2 dy = monBend(c + vec2(1e-3, 0.0), k, s) - monBend(c - vec2(1e-3, 0.0), k, s);
  vec2 dz = monBend(c + vec2(0.0, 1e-3), k, s) - monBend(c - vec2(0.0, 1e-3), k, s);
  if (skin) {   // the skin inside the ball is stretched out of shape: how many times longer than wide, the more the darker
    float sum = dot(dy, dy) + dot(dz, dz), area = dy.x * dz.y - dy.y * dz.x;
    float dif = sqrt(max(sum * sum - 4.0 * area * area, 0.0));
    float longer = sqrt((sum + dif) / max(sum - dif, 1e-4 * sum + 1e-12));
    vMonShade = 1.0 - monCurlShade.z * k * clamp((longer - monCurlShade.x) / (monCurlShade.y - monCurlShade.x), 0.0, 1.0);
  }
  float ty = dy.y - dz.x, tx = dy.x + dz.y;
  float t = (abs(ty) + abs(tx) > 1e-9 ? atan(ty, tx) : 0.0) * (head ? monCurlHead.z : 1.0);
  float ct = cos(t), st = sin(t);
  vec2 b = monBend(c, k, s);
  if (!skin) {
    vec2 m = vec2(monCurlRest.x, monCurlRest.y / s * (1.0 - k));
    vec2 d = (q - c) * (leg ? mix(1.0, monCurlLeg.x, k) : 1.0);
    b = m + (b - m) * mix(1.0, leg ? monCurlLeg.y : head ? monCurlHead.w : 1.0, k) + vec2(d.x * ct - d.y * st, d.x * st + d.y * ct);
    if (leg) p.x *= mix(1.0, monCurlLeg.z, k);
  }
  p.y = b.x;
  p.z = b.y * s;
  n = vec3(n.x, n.y * ct - n.z * st, n.y * st + n.z * ct);
  mat4 root = mat4(monTexel(monCurlCol, r), monTexel(monCurlCol + 1.0, r), monTexel(monCurlCol + 2.0, r), monTexel(monCurlCol + 3.0, r));
  p = (root * vec4(p, 1.0)).xyz;
  n = mat3(root) * n;
}
#endif
#ifdef MON_PAINT
attribute vec3 monPaintC; // [C119] fixed colour of the part (linear), from the reference image
attribute vec2 monPaintK; // tier tint mask (-1 = role colour as before), baked shade
#endif
#if defined( MON_PAINT ) || defined( MON_TEX )
uniform vec4 monTierTint[MON_TIERS];   // tier tint colour, its share on the mask (DEFENSE_VIEW.maskShare)
uniform float monGlowIdle;              // [C119 QA] painted glow (image colour) x this, like the tier glow
#endif
#ifdef MON_TEX
attribute vec2 monUv;     // [C132] texture UV; (-1, -1) = a piece without texture (fixed / role colour as before)
varying vec2 vMonUv;
varying vec4 vMonTint;    // tier tint colour, its share on the albedo's mask (alpha)
varying vec3 vMonTierGlow;
varying vec3 vMonFx;      // hit flash share, death darkening share, wind-up warn share
#endif
`;
const MODEL_BEGIN_NORMAL = /* glsl */`
mat4 monM = monBoneMatrix();
#ifdef MON_SKIN2
if (monSkinOn > 0.5 && monSkin.y > 0.0) monM = monM * (1.0 - monSkin.y) + monBoneMatrix2() * monSkin.y;
#endif
vec3 objectNormal = mat3(monM) * normal;
#ifdef MON_CURL
vec3 monP = (monM * vec4(position, 1.0)).xyz;
monCurlUp(monP, objectNormal);
#endif
`;
const MODEL_BEGIN_VERTEX = /* glsl */`
#ifdef MON_CURL
vec3 transformed = monP;
#else
vec3 transformed = (monM * vec4(position, 1.0)).xyz;
#endif
int monTier = int(monB.y + 0.5);
if (monInfo.z > monTierGrowth[monTier] + 0.5) transformed = vec3(0.0);   // growth of a higher tier: collapsed
int monRole = int(monInfo.y + 0.5);
vec3 monC = monA.rgb;
vMonGlow = 0.0;
if (monRole == 1) monC *= monDark;
else if (monRole == 2) monC = monTierBone[monTier];
else if (monRole == 3) { monC = monTierGlow[monTier]; vMonGlow = 1.0; }
else if (monRole == 4) { monC = monTierBone[monTier] * monClaw; vMonGlow = 1.0; }
#ifdef MON_PAINT
if (monPaintK.x >= 0.0) {   // [C119] fixed part colour, the tier tint only on the mask, baked shade
  vec4 monTT = monTierTint[monTier];
  if (monRole == 3) monC = mix(monPaintC * monGlowIdle, monC, monTT.a * monPaintK.x);   // painted glow: image colour at
  else {                                                                                 // t1, shifted to the tier glow
    monC = mix(monPaintC, monTT.rgb, monTT.a * monPaintK.x) * monPaintK.y;
    if (monRole == 4) monC *= monClaw;
  }
}
#endif
monC = vMonGlow > 0.5 ? mix(monC, monWarn, monB.z) : mix(monC, monFlash, monB.w);
vMonColor = mix(monC, monDie, monA.w);
#ifdef MON_TEX
vMonUv = monUv;
vMonTint = monTierTint[monTier];
vMonTierGlow = monTierGlow[monTier];
vMonFx = vec3(vMonGlow > 0.5 ? 0.0 : monB.w, monA.w, monB.z);
#endif
`;
const MODEL_FRAGMENT_PARS = /* glsl */`
#ifdef MON_CURL
varying float vMonShade;   // [C156] dark inside the ball
#endif
varying vec3 vMonColor;
varying float vMonGlow;
#ifdef MON_TEX
uniform sampler2D monAlbedo;   // [C132] rgb = colour (sRGB texture), a = tier tint mask
uniform sampler2D monGlowMap;  // r = glow strength, g = baked AO
uniform float monAoDirect;     // share of the AO on the sun light (the sky light takes all of it)
uniform float monGlowIdle;
uniform float monGlowPulse;
uniform vec3 monWarn;
uniform vec3 monFlash;
uniform vec3 monDie;
varying vec2 vMonUv;
varying vec4 vMonTint;
varying vec3 vMonTierGlow;
varying vec3 vMonFx;
#ifdef MON_NMAP
uniform sampler2D monNormal;   // tangent space, OpenGL +Y
uniform float monNormalScale;
// three's perturbNormal2Arb (screen-space derivatives): the tangent frame follows the posed surface (the pose is in the
// vertex shader, the model has no tangents)
vec3 monPerturb(vec3 eyePos, vec3 surfNorm, vec3 mapN, float faceDir, vec2 uv) {
  vec3 q0 = dFdx(eyePos); vec3 q1 = dFdy(eyePos);
  vec2 st0 = dFdx(uv); vec2 st1 = dFdy(uv);
  vec3 N = surfNorm;
  vec3 q1perp = cross(q1, N); vec3 q0perp = cross(N, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x;
  vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float sc = (det == 0.0) ? 0.0 : faceDir * inversesqrt(det);
  return normalize(T * (mapN.x * sc) + B * (mapN.y * sc) + N * mapN.z);
}
#endif
#endif
`;
// [C132] textured fragments (vMonUv.x >= 0): albedo with the tier tint on its mask, the hit flash and the death darkening
// as the vertex colours; the textures are sampled outside any branch (mipmap derivatives), the result picked by step()
const MODEL_FRAG_COLOR = /* glsl */`
#include <color_fragment>
diffuseColor.rgb = vMonColor;
#ifdef MON_TEX
float monTexOn = step(0.0, vMonUv.x);
vec4 monAlb = texture2D(monAlbedo, vMonUv);
vec4 monGl = texture2D(monGlowMap, vMonUv);
vec3 monTc = mix(monAlb.rgb, vMonTint.rgb, vMonTint.a * monAlb.a);
monTc = mix(mix(monTc, monFlash, vMonFx.x), monDie, vMonFx.y);
diffuseColor.rgb = mix(diffuseColor.rgb, monTc, monTexOn);
#endif
`;
const MODEL_FRAG_NORMAL = /* glsl */`
#include <normal_fragment_maps>
#if defined( MON_TEX ) && defined( MON_NMAP )
vec3 monMapN = texture2D(monNormal, vMonUv).xyz * 2.0 - 1.0;
monMapN.xy *= monNormalScale;
vec3 monPN = monPerturb(-vViewPosition, normal, monMapN, faceDirection, vMonUv);
normal = normalize(mix(normal, monPN, monTexOn));
#endif
`;
const MODEL_FRAG_AO = /* glsl */`
#include <aomap_fragment>
#ifdef MON_TEX
float monAo = mix(1.0, monGl.g, monTexOn);
reflectedLight.indirectDiffuse *= monAo;
reflectedLight.directDiffuse *= mix(1.0, monAo, monAoDirect);
#endif
`;
// glow: the role glow parts as before; textured: glow.r x (idle + pulse x warn), colour = albedo shifted to the tier
// glow on the mask, to the warn colour by the wind-up, darkened by death
const MODEL_FRAG_GLOW = /* glsl */`
outgoingLight = mix(outgoingLight, diffuseColor.rgb, vMonGlow);
#ifdef MON_TEX
vec3 monGc = mix(monAlb.rgb, vMonTierGlow, vMonTint.a * monAlb.a);
monGc = mix(mix(monGc, monWarn, vMonFx.z), monDie, vMonFx.y);
float monGw = clamp(monGl.r * (monGlowIdle + monGlowPulse * vMonFx.z), 0.0, 1.0) * monTexOn;
outgoingLight = mix(outgoingLight, monGc, monGw);
#endif
#ifdef MON_CURL
outgoingLight *= vMonShade;   // [C156] light and glow
#endif
#include <opaque_fragment>
`;

/** Defense graphics tier in effect (GRAPHICS.defense by the effect density setting) */
export function defenseGraphics() {
  const d = GRAPHICS.defense;
  return d[getRenderSettings().effectDensity] ?? d.full;
}

export class MonstersView {
  /**
   * @param {THREE.Scene} scene
   * @param {object} sim   ArenaSim with sim.monsters / sim.world.defense (or a stand-in with the same fields: dev page)
   * @param {{ cfg?: object, effects?: object, rng?: object }} [opts]  cfg = DEFENSE_VIEW, effects = EffectsView (death /
   *   hit particles; null = none), rng = the view's PRNG (sim/Rng.js; never the simulation's); [C162] shapes = the families
   *   (a dev page: candidates of monsterShapesNext.js among them)
   */
  constructor(scene, sim, { cfg = DEFENSE_VIEW, effects = null, rng = null, shapes = MONSTER_SHAPES } = {}) {
    this.scene = scene;
    this.sim = sim;
    this.cfg = cfg;
    this.effects = effects;
    this.rng = rng;
    const def = sim.world.defense;
    this.def = def;
    const capacity = sim.monsters.list.length;
    this.capacity = capacity;
    const ballDetail = defenseGraphics().ballDetail;

    // batches: geometry x lit / glow, created on first use by a family
    this.geometries = {};
    this.litMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.batches = [];            // { key, geo, glow, mesh, cap, n }
    this.batchByKey = new Map();
    this.families = new Map();    // family name -> compiled family
    const famCount = new Map();   // compiled family -> per batch piece count (capacity planning)
    this.typeFam = def.types.map((t) => {
      const name = shapes[t.view?.family] ? t.view.family : MONSTER_SHAPE_FALLBACK;
      let fam = this.families.get(name);
      if (!fam) { fam = this.compileFamily(shapes[name], ballDetail); this.families.set(name, fam); famCount.set(fam, fam.batchCount); }
      return fam;
    });
    // per batch: the most pieces any used family puts into it x the pool
    const maxPer = new Int32Array(this.batches.length);
    for (const counts of famCount.values()) for (let b = 0; b < counts.length; b++) maxPer[b] = Math.max(maxPer[b], counts[b]);
    for (let b = 0; b < this.batches.length; b++) {
      const bt = this.batches[b];
      bt.cap = Math.max(1, maxPer[b] * capacity);
      bt.mesh = new THREE.InstancedMesh(bt.geo, bt.glow ? this.glowMat : this.litMat, bt.cap);
      bt.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < bt.cap; i++) bt.mesh.setColorAt(i, _c.setRGB(1, 1, 1));   // creates instanceColor before the first draw
      bt.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      bt.mesh.frustumCulled = false;
      bt.mesh.count = 0;
      scene.add(bt.mesh);
    }

    // colours per type x tier and role; width stretch and effect scale per type
    this.flashColor = new THREE.Color(cfg.flashColor);
    this.warnColor = new THREE.Color(cfg.warnColor);
    this.dieColor = new THREE.Color(cfg.dieDarkColor);
    this.tierCfg = def.tiers.map((tr) => cfg.tiers[tr.view] ?? cfg.tiers[cfg.tierFallback]);
    this.palette = def.types.map((t) => this.tierCfg.map((tc) => {
      const skin = new THREE.Color(t.view?.color ?? 0x888888).lerp(_c.setHex(tc.tint), tc.tintShare);
      const dark = skin.clone().multiplyScalar(cfg.darkShare);
      const bone = new THREE.Color(tc.bone);
      const glow = new THREE.Color(tc.glow).multiplyScalar(cfg.glowIdle);
      const claw = bone.clone().multiplyScalar(cfg.clawIdle);
      return [skin, dark, bone, glow, claw];   // index = ROLE
    }));
    this.ichorColor = def.types.map((t) => new THREE.Color(t.view?.color ?? 0x888888).multiplyScalar(cfg.ichorDarkShare));
    // [C132] fluid of a hit / death per type (data view.fluid { color, kind, glow }; null = the ichor splat as before)
    this.fluid = def.types.map((t) => {
      const f = t.view?.fluid;
      if (!f || typeof f !== 'object' || f.color == null) return null;
      return { color: new THREE.Color(f.color), kind: FLUID_KIND[f.kind] ?? FLUID_KIND.blood,
        glow: clamp(Number(f.glow) || 0, 0, 1) };
    });
    // [C132], [C162] dying time per type: the simulation's
    const R = sim.rules?.defense;
    this.dyingSec = def.types.map((t) => Math.max(1e-3, (R ? dyingSecondsOf(R, t) : 0) || 1));
    this.width = def.types.map((t, i) => {
      const h = Math.max(1e-3, t.height);
      return clamp(t.radius / h / this.typeFam[i].footprint, cfg.widthMin, cfg.widthMax);
    });
    this.fxScale = def.types.map((t) => Math.max(0.5, t.view?.scale ?? 1));   // death particle count
    // death particle size / throw from the real height (C31: view.scale is relative to the thrall, whose size changed)
    // [C115 review] only a fallback now: the effects take the monster's real height (fxSizeOf; Monster Hunter by the wave)
    this.fxSize = def.types.map((t) => Math.max(0.5, t.height / cfg.fxRefHeight));

    // [C80] model families: the GLBs load in the background; until then (or without them) the procedural shape is drawn
    this.models = new MonsterModels();
    this.modelFams = [];                                   // compiled model families (with their LOD meshes)
    this.typeModel = def.types.map(() => null);            // per type: its compiled model family once loaded
    this.widthModel = new Float32Array(def.types.length);  // per type: sideways stretch of the model
    this.disposed = false;
    this.gait = null;                                      // [C153] MonsterGait, made with the first jointed family
    this.curl = null;                                      // [C156] MonsterCurl, made with the first family that curls up
    this.corpse = null;                                    // [C158] MonsterDeath, made with the first family that lies down
    this.chains = null;                                    // [C162] MonsterChains, made with the first family that has some
    const wanted = new Map();                              // family name -> type indices
    def.types.forEach((t, i) => {
      const name = shapes[t.view?.family] ? t.view.family : MONSTER_SHAPE_FALLBACK;
      if (!shapes[name].model) return;
      if (!wanted.has(name)) wanted.set(name, []);
      wanted.get(name).push(i);
    });
    for (const [name, typeIdx] of wanted) {
      const shape = shapes[name];
      this.models.load(shape.model.file).then((model) => {
        if (!model || this.disposed) return;
        const mf = this.compileModelFamily(shape, model);
        if (!mf) return;
        this.modelFams.push(mf);
        for (const i of typeIdx) {
          const t = def.types[i];
          this.widthModel[i] = clamp(t.radius / Math.max(1e-3, t.height) / mf.footprint, cfg.widthMin, cfg.widthMax);
          this.typeModel[i] = mf;
          if (this.sigView && mf.bones.some((b) => b.index === BONE_INDEX.head2)) this.sigView.twoHeads[i] = 1;   // [C158]
        }
      }).catch((err) => console.warn(`[MonstersView] ${shape.model.file}: ${err?.message ?? err} - procedural shape stays`));
    }

    // blob shadows
    const bc = cfg.blob;
    this.blobGeo = new THREE.CircleGeometry(1, bc.segments).rotateX(-Math.PI / 2);
    this.blobMat = new THREE.MeshBasicMaterial({ color: bc.color, transparent: true, opacity: bc.opacity, depthWrite: false });
    this.blobs = new THREE.InstancedMesh(this.blobGeo, this.blobMat, capacity);
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blobs.frustumCulled = false;
    this.blobs.count = 0;
    this.blobs.renderOrder = -1;
    scene.add(this.blobs);

    // ground warnings of area strikes (boss): per area type a sector (fills during the wind-up) and its edge
    const wc = cfg.warn;
    this.warnFillMat = new THREE.MeshBasicMaterial({ color: wc.color, transparent: true, opacity: wc.fillOpacity, depthWrite: false });
    this.warnEdgeMat = new THREE.MeshBasicMaterial({ color: wc.color, transparent: true, opacity: wc.edgeOpacity, depthWrite: false });
    this.warnByType = def.types.map((t) => {
      const a = t.attack;
      if (!a || !a.area || !(a.range > 0)) return null;
      const reach = t.radius + a.range;
      const half = Math.min(Math.PI, a.halfArc ?? Math.PI);
      const start = Math.PI / 2 - half;   // CircleGeometry angle 90 deg = -Z after rotateX(-90 deg) = the front
      const fillGeo = new THREE.CircleGeometry(1, wc.segments, start, half * 2).rotateX(-Math.PI / 2);
      const inner = clamp(1 - wc.edgeWidth / reach, 0, 0.99);
      const edgeGeo = new THREE.RingGeometry(inner, 1, wc.segments, 1, start, half * 2).rotateX(-Math.PI / 2);
      const fill = new THREE.InstancedMesh(fillGeo, this.warnFillMat, wc.max);
      const edge = new THREE.InstancedMesh(edgeGeo, this.warnEdgeMat, wc.max);
      for (const mesh of [fill, edge]) {
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.count = 0;
        mesh.renderOrder = -1;
        scene.add(mesh);
      }
      return { fill, edge, fillGeo, edgeGeo, n: 0 };
    });

    // [C107] Monster Hunter look of the attacks (rules.defense.hunter.view; null in a stand-in without it)
    this.hv = sim.rules?.defense?.hunter?.view ?? null;
    this.hunter = def.hunter ?? null;   // emergeSeconds / emergeDepth (null = Defense)
    this.pin = def.pin ?? null;         // [C109] knock-down rules (head jitter; null = no pin section / Defense)
    this.splashColor = new THREE.Color(this.hv?.splashColor ?? 0xffffff);
    // [C112] signature moves' stand-ins / effects (a type with signature data; null otherwise - nothing changes)
    this.sigView = this.hv?.sig && def.types.some((t) => !!t.sig) ? new HunterSigView(scene, sim, effects, rng) : null;
    // [C113] ranged signatures' effects (a type with rangedSignature data; null otherwise - nothing changes)
    this.rangedView = this.hv?.ranged && sim.monsters?.fx && def.types.some((t) => !!t.rsig)
      ? new HunterRangedView(scene, sim, effects, this) : null;

    // per pool slot animation state
    this.animId = new Int32Array(capacity);
    // [C157] pose states of the monsters the simulation does not step (a type without weak spots, a dev page's stand-in)
    this.ownPose = Array.from({ length: capacity }, createPoseState);
    // ... and the pose at the drawn moment (poseNow); back = s the drawn moment lies before the last tick
    this.now = { walk: 0, pace: 0, go: 0, c: 0, tremble: 0, sway: 0, phase: 0, dip: 0, grow: 1, q: 0, phi: 0, open: false, calm: false, since: -1, y: 0, holdT: -1, freeT: 0,
      back: 0, led: false, look: new Float64Array(4),
      ps: null, sig: 0, g: null, strike: 0 };   // [C158] for pose(): the pose state, the signature's phase and data, strikeSeconds
    // [C132] hit flash: the hitTick last seen and the view time its flash started (a new one at most every flashGapSeconds)
    this.flashTick = new Int32Array(capacity).fill(-1);
    this.flashAt = new Float32Array(capacity).fill(-1e9);
    this.deathK = new Float32Array(capacity);   // [C132] death progress of the last frame (one-shot effects at thresholds)
    this.landed = false;   // [C162] the monster being drawn hits the ground in this frame (lieRoot -> corpseDust)
    this.forceLod = -1;   // [C132] dev page only: 0 / 1 forces the model LOD (-1 = by the camera distance, the game)
    this.time = 0;
    this.drawn = 0;   // monsters drawn last frame (debug / dev page)
  }

  /** Bones in parent-first order, pieces with their batch and local matrix (unit space relative to their bone) */
  compileFamily(shape, ballDetail) {
    const cfg = this.cfg;
    const bones = [];
    const boneIdx = new Int8Array(BONES).fill(-1);
    for (const name of Object.keys(shape.bones)) {
      const b = shape.bones[name];
      const bi = BONE_INDEX[name];
      if (bi === undefined) continue;
      const parent = b.parent === 'root' || !b.parent ? ROOT : BONE_INDEX[b.parent];
      const pAt = parent === ROOT ? [0, 0, 0] : shape.bones[b.parent].at;
      bones.push({ index: bi, parent, rel: [b.at[0] - pAt[0], b.at[1] - pAt[1], b.at[2] - pAt[2]], at: b.at });
      boneIdx[bi] = bones.length - 1;
    }
    const a = shape.anim;
    const windX = new Float32Array(BONES), windZ = new Float32Array(BONES);
    const attX = new Float32Array(BONES), attZ = new Float32Array(BONES);
    for (const name of MONSTER_BONES) {
      const i = BONE_INDEX[name];
      windX[i] = poseXOf(a.windup?.[name]); windZ[i] = poseZOf(a.windup?.[name]);
      attX[i] = poseXOf(a.attack?.[name]); attZ[i] = poseZOf(a.attack?.[name]);
    }
    // [C111] Monster Hunter: pose in a leap (anim.leap, null = none: Defense families stay as they were)
    let leapX = null, leapZ = null;
    if (a.leap) {
      leapX = new Float32Array(BONES); leapZ = new Float32Array(BONES);
      for (const name of MONSTER_BONES) {
        const i = BONE_INDEX[name];
        leapX[i] = poseXOf(a.leap[name]); leapZ[i] = poseZOf(a.leap[name]);
      }
    }
    // [C132] Monster Hunter: death pose (anim.death, same format as windup) + the body's fall (anim.deathFall { roll,
    // pitch (deg), sink (share of the height) }); null = none: the family dies as before
    let deathX = null, deathZ = null, deathFall = null;
    const moves = compileMoves(a, (name) => (BONE_INDEX[name] !== undefined && boneIdx[BONE_INDEX[name]] >= 0 ? BONE_INDEX[name] : -1));   // [C158]
    if (a.death && !Array.isArray(a.death)) {
      deathX = new Float32Array(BONES); deathZ = new Float32Array(BONES);
      for (const name of MONSTER_BONES) {
        const i = BONE_INDEX[name];
        deathX[i] = poseXOf(a.death[name]); deathZ[i] = poseZOf(a.death[name]);
      }
      const df = a.deathFall ?? {};
      deathFall = { roll: (Number(df.roll) || 0) * DEG_TO_RAD, pitch: (Number(df.pitch) || 0) * DEG_TO_RAD,
        sink: Math.max(0, Number(df.sink) || 0) };
    }
    // [C156] pose of the curled body (anim.curl: the bones' part of it; the body itself stays at rest, the shell is bent)
    let curlX = null, curlZ = null;
    if (a.curl) {
      curlX = new Float32Array(BONES); curlZ = new Float32Array(BONES);
      for (const name of MONSTER_BONES) {
        if (name === 'body') continue;
        curlX[BONE_INDEX[name]] = poseXOf(a.curl[name]); curlZ[BONE_INDEX[name]] = poseZOf(a.curl[name]);
      }
    }
    const parts = [];
    const batchCount = [];
    for (const p of shape.parts) {
      const bi = BONE_INDEX[p.b];
      if (bi === undefined || boneIdx[bi] < 0) continue;
      const glow = GLOW_ROLES.has(p.m);
      const key = `${p.g}:${glow ? 'glow' : 'lit'}`;
      let batch = this.batchByKey.get(key);
      if (batch === undefined) {
        let geo = this.geometries[p.g];
        if (!geo) { geo = makeGeometry(p.g, cfg, ballDetail); if (!geo) continue; this.geometries[p.g] = geo; }
        batch = this.batches.length;
        this.batches.push({ key, geo, glow, mesh: null, cap: 0, n: 0 });
        this.batchByKey.set(key, batch);
      }
      while (batchCount.length <= batch) batchCount.push(0);
      batchCount[batch]++;
      const at = shape.bones[p.b].at;
      const r = p.r ?? [0, 0, 0];
      _e.set(r[0] * DEG_TO_RAD, r[1] * DEG_TO_RAD, r[2] * DEG_TO_RAD);
      const local = new THREE.Matrix4().compose(
        _v.set(p.p[0] - at[0], p.p[1] - at[1], p.p[2] - at[2]), _q.setFromEuler(_e), _sc.set(p.s[0], p.s[1], p.s[2]));
      const flags = p.f ?? '';
      parts.push({
        bone: bi, batch, local, role: ROLE[p.m] ?? ROLE.skin, glow, tier: p.t ?? 0,
        detail: flags.includes('d') || (p.t ?? 0) > 0, grow: flags.includes('g'),
        color: p.c != null ? new THREE.Color(p.c).multiplyScalar(cfg.glowIdle) : null,
      });
    }
    // [C119] gait 'animal' without leg chains (procedural fallback) moves like 'quad'; anim.human (bipeds): torso twist
    // and a step length that follows the leg swing (hipY = leg pivot height, unit)
    const hu = a.human ?? null;
    const legAt = shape.bones.legL?.at ?? shape.bones.legR?.at;
    return {
      footprint: shape.footprint, quad: shape.gait === 'quad' || shape.gait === 'animal', bones, parts, batchCount,
      animal: null,   // [C119] leg chains of a model family (compileModelFamily)
      limbs: null,    // [C153] jointed legs of a model family (monsterGait.js)
      human: hu ? { twist: (hu.twist ?? 0) * DEG_TO_RAD, headYaw: hu.headYaw ?? 0, matchStride: !!hu.matchStride,
        hipY: legAt ? legAt[1] : 0 } : null,
      anim: a, windX, windZ, attX, attZ,
      width: 1,   // [C157] sideways stretch of the monster whose pose is being stepped (poseNow)
      legSwing: a.legSwing * DEG_TO_RAD, armSwing: a.armSwing * DEG_TO_RAD, sway: a.sway * DEG_TO_RAD,
      lean: a.lean * DEG_TO_RAD, tailSway: (a.tailSway ?? 0) * DEG_TO_RAD,
      leapX, leapZ,
      deathX, deathZ, deathFall,   // [C132]
      hops: hasHop(moves),         // [C162]
      hasSac: boneIdx[BONE_INDEX.sac] >= 0,   // [C162] a sac that can swell (MOVE_EXTRA 'swell')
      chains: null,                // [C162] anim.chains of a model family (monsterChains.js)
      moves, corpse: null,       // [C158] key poses of its own moves; corpse = compileCorpse of a model family with a death track
      curlX, curlZ, curl: null,    // [C156] curl = compileCurl of a model family
      // [C111] wing beat (anim.flap { deg, hz }: z roll of armL / armR, opposite; 0 = none)
      flapDeg: (a.flap?.deg ?? 0) * DEG_TO_RAD, flapHz: a.flap?.hz ?? 0,
    };
  }

  /**
   * [C80] A model family: bones (pivots + parents) from the GLB in parent-first order, anim / gait from the shape
   * (+ shape.model.anim), no procedural parts; one InstancedMesh per LOD sharing one material and one bone texture.
   * cap = rows (bodies drawn at most): one per pool slot; [C163] HunterFlyers makes its own family with a row per flyer
   * @returns compiled family (as compileFamily) + .model { tex, data, mat, lods: [{ mesh, a, b, n }] }, or null
   */
  compileModelFamily(shape, model, cap = this.capacity) {
    const bonesDef = {};
    let left = Object.keys(model.bones);
    while (left.length) {
      const next = left.filter((n) => { const p = model.bones[n].parent; return p === 'root' || p in bonesDef; });
      if (!next.length) { console.warn(`[MonstersView] ${model.file}: bone parents ${left.join(', ')} unresolved`); return null; }
      for (const n of next) bonesDef[n] = model.bones[n];
      left = left.filter((n) => !(n in bonesDef));
    }
    const anim = { ...shape.anim, ...(shape.model.anim ?? {}) };
    const fam = this.compileFamily({ footprint: shape.model.footprint, gait: shape.gait, bones: bonesDef, anim, parts: [] }, 0);
    for (const bn of fam.bones) bn.inv = new THREE.Matrix4().makeTranslation(-bn.at[0], -bn.at[1], -bn.at[2]);
    if (shape.gait === 'animal' && isLimbed(anim.animal)) {   // [C153]
      fam.limbs = compileLimbs(anim.animal, bonesDef, this.cfg.animalGait, model.tips);
      if (!fam.limbs) console.warn(`[MonstersView] ${model.file}: fewer than 4 jointed legs - 'quad' gait`);
      else {
        this.gait ??= new MonsterGait(this.capacity, this.cfg.animalGait);
        const ik = new Set([BONE_INDEX.body]);
        for (const l of fam.limbs.legs) { ik.add(l.leg); ik.add(l.shin); if (l.paw) ik.add(l.pawBone); if (l.toe >= 0) ik.add(l.toe); }
        for (const bn of fam.bones) bn.ik = ik.has(bn.index);   // frames from MonsterGait.solve, not from the pose
      }
    } else if (shape.gait === 'animal' && anim.animal) fam.animal = this.compileAnimal(anim.animal, bonesDef);   // [C119]
    if (fam.moves?.[MOVE.DEATH]) {   // [C158]
      const g = model.lods[0].attributes;
      fam.corpse = compileCorpse({ position: g.position, monInfo: g.monInfo }, bonesDef, fam.limbs, anim.death);
      this.corpse ??= new MonsterDeath(this.capacity);
    }
    fam.chains = compileChains(anim.chains, bonesDef, (n) => BONE_INDEX[n]);   // [C162]
    if (fam.chains) this.chains ??= new MonsterChains(this.capacity);
    if (anim.curl) {   // [C156]
      const cc = this.cfg.animalGait.curl, geo = model.lods[0].attributes;
      fam.curl = compileCurl(anim.curl, cc, { position: geo.position, monInfo: geo.monInfo, index: model.lods[0].index }, bonesDef);
      if (!fam.curl) console.warn(`[MonstersView] ${model.file}: anim.curl needs center: [y, z] and radius - the stand-in stays`);
      else {
        this.curl ??= new MonsterCurl(this.capacity, cc);
        model.lods.forEach((g, i) => {   // which piece a vertex belongs to (the plates, crystals, head, legs keep their shape)
          const at = i === 0 ? fam.curl.pieces
            : curlPieces(fam.curl, { position: g.attributes.position, monInfo: g.attributes.monInfo, index: g.index });
          g.setAttribute('monCurlC', new THREE.BufferAttribute(at, 3));
        });
      }
    }
    // 4 texels (matrix columns) per bone, one row per pool slot; [C153] only up to the family's last bone of
    // MONSTER_BONES (a model without the C153 bones keeps the 19 of C119: the Defense textures did not grow)
    let last = 0;
    for (const bn of fam.bones) last = Math.max(last, bn.index);
    const curlSlot = last + 1;                        // [C156] two more slots behind the bones: root, bend
    const texBones = last + 1 + (fam.curl ? 2 : 0);
    const texW = texBones * 4;
    const data = new Float32Array(texW * cap * 4);
    const tex = new THREE.DataTexture(data, texW, cap, THREE.RGBAFormat, THREE.FloatType);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    const mat = this.makeModelMaterial(tex, texW, cap, model, fam.curl, curlSlot);
    const lods = model.lods.map((geo) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      const b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      b.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('monA', a);
      geo.setAttribute('monB', b);
      const mesh = new THREE.InstancedMesh(geo, mat, cap);   // instance matrices stay identity (pose in the shader)
      mesh.frustumCulled = false;
      mesh.count = 0;
      // in the scene right away with count 0: three 0.160 builds the program in setProgram() before it looks at the
      // instance count, so the shader compiles on the next frame after loading (before a model monster is drawn),
      // not in the middle of a wave. The program is shared by every model family (customProgramCacheKey).
      this.scene.add(mesh);
      return { mesh, a, b, n: 0 };
    });
    fam.model = { tex, data, mat, lods, texBones, curlSlot };
    return fam;
  }

  /**
   * [C119] Gait 'animal' of a model family: per leg with a chain leg -> shin -> paw in the model, the rest geometry in
   * the side plane (y, z of the unit space; x stays): lengths hip -> knee -> paw pivot, rest angles, the knee's bend
   * side, the toe point on the ground (paw pivot - anim.animal.toe ahead) and the paw vector to it. Angles a: the
   * direction (-cos a, -sin a) in (y, z) - 0 = straight down, + = forward, the same sense as a pose rotation about X.
   * @returns { cfg, legs: [...], sac } or null (no chain in the model: moves like 'quad')
   */
  compileAnimal(an, bonesDef) {
    const B = BONE_INDEX;
    const ang = (dy, dz) => Math.atan2(-dz, -dy);
    const legs = [];
    for (const [leg, shin, paw, fore] of [['legL', 'shinL', 'pawL', true], ['legR', 'shinR', 'pawR', true],
      ['legBL', 'shinBL', 'pawBL', false], ['legBR', 'shinBR', 'pawBR', false]]) {
      const P = bonesDef[leg]?.at, K = bonesDef[shin]?.at, W = bonesDef[paw]?.at;
      if (!P || !K || !W || bonesDef[shin].parent !== leg || bonesDef[paw].parent !== shin) continue;
      const L1 = Math.hypot(K[1] - P[1], K[2] - P[2]);
      const L2 = Math.hypot(W[1] - K[1], W[2] - K[2]);
      if (L1 < 1e-4 || L2 < 1e-4) { console.warn(`[MonstersView] ${leg}: degenerate leg chain - 'quad' gait`); continue; }
      const a1r = ang(K[1] - P[1], K[2] - P[2]);
      const a2r = ang(W[1] - K[1], W[2] - K[2]);
      const phr = ang(W[1] - P[1], W[2] - P[2]);
      const toe = an.toe?.[fore ? 0 : 1] ?? 0;
      const fz = W[2] - toe;   // toe point on the ground (y 0)
      legs.push({
        leg: B[leg], shin: B[shin], paw: B[paw], name: leg, fore,
        py: P[1], pz: P[2], L1, L2, a1r, a2r, bend: a1r - phr >= 0 ? 1 : -1,
        fz, oy: -W[1], oz: fz - W[2],   // paw vector: paw pivot -> toe point
        fold: (an.fold?.[fore ? 0 : 1] ?? 0) * DEG_TO_RAD,
        off: this.cfg.animalGait.offsets[leg],
      });
    }
    if (legs.length < 4) return null;
    const ar3 = (v, d) => (Array.isArray(v) ? [v[0] ?? d, v[1] ?? v[0] ?? d, v[2] ?? v[1] ?? v[0] ?? d] : [v ?? d, v ?? d, v ?? d]);
    return {
      legs,
      stride: ar3(an.stride, 0.5), duty: ar3(an.duty, 0.65), lift: ar3(an.lift, 0.05),
      gaitAt: Array.isArray(an.gaitAt) ? an.gaitAt : null,
      bob: an.bob ?? 0, roll: (an.roll ?? 0) * DEG_TO_RAD, yaw: (an.yaw ?? 0) * DEG_TO_RAD,
      pitch: (an.pitch ?? 0) * DEG_TO_RAD, headNod: (an.headNod ?? 0) * DEG_TO_RAD, headYaw: an.headYaw ?? 0,
      tailYaw: (an.tailYaw ?? 0) * DEG_TO_RAD, tailLift: (an.tailLift ?? 0) * DEG_TO_RAD,
      armSwing: (an.armSwing ?? 0) * DEG_TO_RAD,
      sac: bonesDef.sac && an.sac ? { bob: an.sac.bob ?? 0, roll: (an.sac.roll ?? 0) * DEG_TO_RAD, lag: an.sac.lag ?? 0 } : null,
      g1: 0, g2: 0,   // scratch: trot / gallop share of the monster being posed
    };
  }

  /** [C80] Lambert material of a model family: the model shader chunks + its uniforms (tier colours from the config) */
  makeModelMaterial(tex, texW, rows, model = null, curl = null, curlSlot = 0) {
    const cfg = this.cfg;
    const tiers = this.tierCfg;
    const skin2 = !!model?.skin;    // [C119] two-bone weights in the model (monSkin)
    const paint = !!model?.paint;   // [C119] fixed part colours + tint mask (monPaintC / monPaintK)
    const uniforms = {
      monBones: { value: tex },
      monBonesSize: { value: new THREE.Vector2(texW, rows) },
      monTierBone: { value: tiers.map((tc) => new THREE.Color(tc.bone)) },
      monTierGlow: { value: tiers.map((tc) => new THREE.Color(tc.glow).multiplyScalar(cfg.glowIdle)) },
      monTierGrowth: { value: tiers.map((tc) => tc.growth ?? 0) },
      monDark: { value: cfg.darkShare },
      monClaw: { value: cfg.clawIdle },
      monWarn: { value: this.warnColor },
      monFlash: { value: this.flashColor },
      monDie: { value: this.dieColor },
    };
    if (skin2) uniforms.monSkinOn = { value: 1 };
    if (curl) {   // [C156]
      uniforms.monCurlRest = { value: new THREE.Vector4(curl.y, curl.z, curl.h, curl.a) };
      uniforms.monCurlBall = { value: new THREE.Vector4(curl.front, curl.rear, curl.tuck, curl.belly) };
      uniforms.monCurlHead = { value: new THREE.Vector4(curl.e, curl.r, curl.headTurn, curl.headIn) };
      uniforms.monCurlLeg = { value: new THREE.Vector3(curl.legScale, curl.legIn, curl.legSide) };
      uniforms.monCurlShade = { value: new THREE.Vector3(curl.shadeFrom, curl.shadeTo, curl.shade) };
      uniforms.monCurlCol = { value: curlSlot * 4 };
    }
    const tx = model?.uv ? model.textures : null;   // [C132] { albedo, glow, normal | null } or null
    if (paint || tx) {
      const ms = cfg.maskShare ?? {};
      uniforms.monTierTint = {
        value: this.def.tiers.map((tr, i) => {
          const c = new THREE.Color(tiers[i].tint);
          return new THREE.Vector4(c.r, c.g, c.b, ms[tr.view] ?? ms[cfg.tierFallback] ?? 0);
        }),
      };
      uniforms.monGlowIdle = { value: cfg.glowIdle };   // painted glow parts at rest (as the tier glow)
    }
    const nmap = !!tx?.normal;
    if (tx) {   // [C132] textures of the model (MonsterModels.js; size / normal map by the graphics at load time)
      const tc = cfg.models.textures;
      uniforms.monAlbedo = { value: tx.albedo };
      uniforms.monGlowMap = { value: tx.glow };
      uniforms.monAoDirect = { value: tc.aoDirect };
      uniforms.monGlowPulse = { value: tc.glowPulse };
      if (nmap) {
        uniforms.monNormal = { value: tx.normal };
        uniforms.monNormalScale = { value: tc.normalScale };
      }
    }
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    mat.defines = { MON_TIERS: tiers.length };
    if (skin2) mat.defines.MON_SKIN2 = 1;
    if (paint) mat.defines.MON_PAINT = 1;
    if (tx) mat.defines.MON_TEX = 1;      // [C132]
    if (curl) mat.defines.MON_CURL = 1;   // [C156]
    if (nmap) {
      mat.defines.MON_NMAP = 1;
      mat.extensions = { derivatives: true };   // WebGL1: dFdx / dFdy of the normal map's tangent frame
    }
    mat.userData.monUniforms = uniforms;   // [C119] monSkinOn follows the graphics setting (update)
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${MODEL_VERTEX_PARS}`)
        .replace('#include <beginnormal_vertex>', MODEL_BEGIN_NORMAL)
        .replace('#include <begin_vertex>', MODEL_BEGIN_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${MODEL_FRAGMENT_PARS}`)
        .replace('#include <color_fragment>', MODEL_FRAG_COLOR)
        .replace('#include <normal_fragment_maps>', MODEL_FRAG_NORMAL)
        .replace('#include <aomap_fragment>', MODEL_FRAG_AO)
        .replace('#include <opaque_fragment>', MODEL_FRAG_GLOW);
    };
    mat.customProgramCacheKey = () => `smc-monster-model-${tiers.length}${skin2 ? '-skin2' : ''}${paint ? '-paint' : ''}`
      + `${tx ? '-tex' : ''}${nmap ? '-nmap' : ''}${curl ? '-curl' : ''}`;
    return mat;
  }

  /**
   * [C166] The ground of a big map (its data as loaded: planet / setting / ground) for the burrower's clods: the colour of
   * the surface where they fly off - the last ground rect containing the point, else the base, as MapGround surfaceAt
   * (roads and the split aside) - colorA / colorB of the planet's surface recipe mixed by view.sig.clodGroundMix.
   * null or a map without ground = clodColor everywhere. ArenaView calls it once its map is built. Built once here, the
   * callback allocates nothing.
   */
  setMapGround(arena) {
    const sv = this.sigView;
    if (!sv) return;
    const g = arena?.ground;
    if (!arena?.planet || !g) { sv.setGroundColor(null); return; }
    const pal = resolveMapEnvironment(MAP_PLANETS, MAP_SETTINGS, arena).ground.surfaces;
    const mix = sv.cfg.clodGroundMix;
    const tone = (name) => {
      const s = pal?.[name];
      return s ? new THREE.Color(s.colorA).lerp(new THREE.Color(s.colorB), mix) : null;
    };
    const base = tone(g.base);
    const rects = (g.rects ?? []).map((r) => ({ x0: r.x - r.w / 2, x1: r.x + r.w / 2, z0: r.z - r.d / 2, z1: r.z + r.d / 2, c: tone(r.surface) }))
      .filter((r) => r.c !== null);
    sv.setGroundColor((x, z, out) => {
      for (let i = rects.length - 1; i >= 0; i--) {
        const r = rects[i];
        if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) { out.copy(r.c); return true; }
      }
      if (!base) return false;
      out.copy(base);
      return true;
    });
  }

  /** New round: forget animation state */
  reset() {
    this.animId.fill(0);
    for (const ps of this.ownPose) ps.id = 0;   // [C157]
    this.flashTick.fill(-1);   // [C132]
    this.flashAt.fill(-1e9);
    this.deathK.fill(0);
    this.gait?.reset();   // [C153]
    this.curl?.reset();   // [C156]
    for (const b of this.batches) b.mesh.count = 0;
    for (const mf of this.modelFams) for (const L of mf.model.lods) { L.mesh.count = 0; L.n = 0; }   // [C80]
    this.blobs.count = 0;
    for (const w of this.warnByType) if (w) { w.fill.count = 0; w.edge.count = 0; }
    this.sigView?.reset();   // [C112]
    this.rangedView?.reset();   // [C113]
  }

  /** One simulation event (ArenaView forwards every event of the tick): particles of hits and deaths */
  onEvent(e) {
    this.sigView?.onEvent(e);   // [C112] signature phases (warn circles, crash sparks, tentacle shots)
    this.rangedView?.onEvent(e);   // [C113] roar / flash shows, impact / flyer particles
    const fx = this.effects;
    if (!fx) return;
    const cfg = this.cfg;
    switch (e.type) {
      case EV.HIT_MONSTER: {
        if ((e.f & EV_FLAG.BEAM) && this.rng && this.rng.next() > cfg.beamIchorShare) break;   // beams hit every tick
        const fl = this.fluid[e.b];
        if (fl) { this.fluidHit(e, fl); break; }   // [C132] the type's fluid (data view.fluid)
        const col = this.ichorColor[e.b];
        if (col) fx.splat(e.x, e.y, e.z, cfg.hitIchor, col);
        break;
      }
      case EV.MONSTER_KILLED: {
        const t = this.def.types[e.b];
        if (!t) break;
        const mk = this.sim.monsters.list[e.a];   // [C115] its real height (Monster Hunter: by the wave) while it is in its slot
        const y = (mk && mk.id === e.u ? mk.height : t.height) * 0.5;
        const k = this.fxScale[e.b];
        const boss = e.v === 1;
        const fl = this.fluid[e.b];
        if (fl) this.fluidDeath(e, fl, t, mk && mk.id === e.u ? mk : null, y);   // [C132] burst + pool of its fluid
        else {
          const s = this.fxSizeOf(e.a, e.u, e.b);
          fx.splat(e.x, y, e.z, (boss ? cfg.bossDeathIchor : cfg.deathIchor) * k, this.ichorColor[e.b],
            t.hunt ? s : Math.min(s, cfg.deathIchorSizeMax), s);   // [C162] a boss flies apart in pieces, not in giant boxes
        }
        fx.burst(e.x, y, e.z, (boss ? cfg.bossDeathSparks : cfg.deathSparks) * k);
        break;
      }
      case EV.MONSTER_FIRE: {
        const m = this.sim.monsters.list[e.a];
        const t = m ? this.def.types[m.type] : null;
        if (t) fx.splat(e.x, e.y, e.z, cfg.fireIchor, this.palette[m.type][m.tier][ROLE.glow]);
        break;
      }
      case EV.MONSTER_SPAWN: {   // [C107] the wave's monster breaks the sea's surface (Monster Hunter rise)
        const t = this.def.types[e.b];
        if (!t?.hunt || !this.hv || !(this.hunter?.emergeSeconds > 0)) break;
        fx.splat(e.x, this.hv.fxHeight, e.z, this.hv.emergeSplash * this.fxScale[e.b], this.splashColor,
          this.fxSizeOf(e.a, e.u, e.b));   // [C115 review] its real size
        break;
      }
      default: break;
    }
  }

  /**
   * [C115 review] Particle size of the monster in `slot` with id `id`: from its real height (Monster Hunter: by the wave),
   * the type's (this.fxSize) when the slot holds another monster / none yet (a network client before its record)
   */
  fxSizeOf(slot, id, type) {
    const m = this.sim.monsters.list[slot];
    return m && m.id === id ? Math.max(0.5, m.height / this.cfg.fxRefHeight) : this.fxSize[type];
  }

  /** [C132] Height of the surface at (x, z): the water's (MAP_WATER.level) on an island map's water, else the ground (0) */
  surfaceY(x, z) {
    return insideWater(this.sim.world.arena, x, z) ? MAP_WATER.level : 0;
  }

  /** [C132] Spray of the type's fluid at a hit (HIT_MONSTER e): out of the body, more and bigger at a weak spot */
  fluidHit(e, fl) {
    const cfg = this.cfg;
    const F = cfg.fluid;
    const weak = (e.f & EV_FLAG.WEAK) !== 0;
    let dx = 0, dz = 0;
    const m = this.sim.monsters.list[e.a];
    if (m && m.id === e.u) {   // out from its centre line towards the hit point
      const ox = e.x - m.x, oz = e.z - m.z;
      const l = Math.hypot(ox, oz);
      if (l > 1e-3) { dx = ox / l; dz = oz / l; }
    }
    const size = this.fxSizeOf(e.a, e.u, e.b) * F.sizeShare * (weak ? F.weakSize : 1);
    const lava = fl.kind === FLUID_KIND.lava;
    this.effects.fluidHit(e.x, e.y, e.z, weak ? F.weakDrops : F.hitDrops, fl, size, dx, dz, this.surfaceY(e.x, e.z),
      lava ? F.lavaSparks : 0, lava ? F.lavaSmoke : 0, F.glowFrom);
  }

  /**
   * [C132] A death with the type's fluid (MONSTER_KILLED e): a burst all round at half its height; a giant (type.hunt)
   * also leaves a pool under it (on the ground / the water), growing while it dies and staying a while after
   */
  fluidDeath(e, fl, t, m, y) {
    const cfg = this.cfg;
    const F = cfg.fluid;
    const D = cfg.death;
    const size = this.fxSizeOf(e.a, e.u, e.b) * F.sizeShare;
    const sy = this.surfaceY(e.x, e.z);
    const lava = fl.kind === FLUID_KIND.lava;
    this.effects.fluidHit(e.x, y, e.z, F.deathDrops, fl, size, 0, 0, sy, lava ? F.lavaSparks * 2 : 0, lava ? F.lavaSmoke * 3 : 0,
      F.glowFrom);
    if (!t.hunt) return;
    const sec = this.dyingSec[e.b];
    const r = (m ? m.radius : t.radius) * D.pool;
    this.effects.fluidPool(e.x, sy + D.lift, e.z, r, fl.color, fl.glow, sec * D.poolGrowShare, sec + D.poolHoldSeconds);
  }

  /**
   * [C157] The pose state of monster m at the drawn moment into this.now: between the last two ticks of the simulation's m.ps
   * (alpha), or - a monster the simulation does not step - this.ownPose, stepped here by the frame's dt with the same code.
   * width = its sideways stretch; tierSize x m.height = its height (m).
   */
  poseNow(m, type, fam, slot, tierSize, width, x, z, yaw, dt, alpha, frozen) {
    const n = this.now;
    let ps = m.ps, a = alpha;
    n.led = !!type.pose && !!ps && ps.id === m.id && ps.tick >= 0;
    if (!n.led) {
      ps = this.ownPose[slot]; a = 1;
      fam.width = width;
      stepPose(ps, fam, this.sim, m, type, tierSize, x, z, yaw, frozen ? 0 : dt);
    }
    n.ps = ps;   // [C158]
    n.back = n.led && ps.exact ? 0 : (1 - alpha) * this.sim.dt;   // [C157] a client's timers belong to the frame itself
    n.walk = frozen ? 0 : lerp(ps.pWalk, ps.walk, a);
    n.pace = lerp(ps.pPace, ps.pace, a);   // [C162]
    n.tremble = type.hunt ? TREMBLE_GIANT_DEG : TREMBLE_DEG;
    n.sway = type.hunt ? IDLE_SWAY_GIANT_DEG : IDLE_SWAY_DEG;   // [C158]
    n.go = ps.go;
    n.c = lerp(ps.pC, ps.c, a);
    n.phase = lerp(ps.pPhase, ps.phase, a);
    n.dip = lerp(ps.pDip, ps.dip, a);
    n.grow = lerp(ps.pGrow, ps.grow, a);
    n.y = lerp(ps.pY, ps.y, a);
    n.q = lerp(ps.pQ, ps.q, a);
    n.phi = ps.q > 0 ? lerp(ps.pPhi, ps.phi, a) : ps.pPhi;   // open again: the state's angle is back at 0
    n.open = ps.open; n.calm = ps.calm;
    const own = n.led ? n.back : 0;
    n.since = ps.since < 0 ? -1 : Math.max(0, ps.since - own);
    n.holdT = ps.holdT < 0 ? -1 : Math.max(0, ps.holdT - own);
    n.freeT = Math.max(0, ps.freeT - own);   // [C158]
    for (let i = 0; i < 4; i++) n.look[i] = lerp(ps.pLook[i], ps.look[i], a);
    return n;
  }

  /** [C107] Monster Hunter: height of the drawn body over the ground, its pitch (rad) and forward thrust (m) this frame */
  huntPose(m, type, st, k, out, curls = false, casts = false) {
    out.sy = 1; out.sw = 1; out.hide = false;   // [C112] height / width factors, hidden (signature moves)
    bodyMove(m, type, st, k, this.hv, out, this.now.holdT, this.now.freeT);     // [C157] the simulation's formula
    if (!this.hv || !type.hunt) return out;
    if (st !== MONSTER_STATE.LEAP) out.lift += this.now.y;   // rising out of the sea, sinking, killed in the air
    if (m.sig > 0 && this.sigView) this.sigView.pose(m, type, out, curls);   // [C112] ball / hidden (stand-ins)
    if (m.atk >= 0 && this.rangedView && !casts) this.rangedView.pose(m, type, st, k, out);   // [C113] a ranged signature's wind-up swell ([C158] casts = it has its own pose)
    return out;
  }

  /**
   * [C132] Root of a dying giant with a death pose (family deathFall) into _root (before the size scale): it tips over
   * the edge of its body on the falling side (roll about its z, + = the top towards -x; pitch forward +), accelerating,
   * bounces back a little, sinks by deathFall.sink of its height and goes under by the end (DEFENSE_VIEW.death).
   * One-shot effects at the thresholds of k (this.deathK = last frame's): dust / a water splash when it hits the ground,
   * bubbles while it sinks in the water. lift = the simulation's y (killed in the air / rising). low = [C153] how far the
   * body already went down on its giving knees (unit): the sinking has that much less to do.
   */
  deathRoot(m, fall, k, x, z, yaw, lift, slot, frozen, dt, low = 0) {
    const D = this.cfg.death;
    const u = clamp((k - D.fall[0]) / Math.max(1e-3, D.fall[1] - D.fall[0]), 0, 1);
    let a = u * u;   // falls: accelerating
    const b = (k - D.fall[1]) / Math.max(1e-3, D.bounceShare);
    if (b > 0 && b < 1) a -= Math.sin(b * Math.PI) * D.bounce;
    const s1 = smooth(clamp((k - D.sink[0]) / Math.max(1e-3, D.sink[1] - D.sink[0]), 0, 1)) * Math.max(0, fall.sink - low);
    const g = clamp((k - D.goneFrom) / Math.max(1e-3, 1 - D.goneFrom), 0, 1);
    const sink = s1 + (Math.max(s1, D.goneShare) - s1) * g * g;
    const piv = m.radius * D.pivotShare;
    const px = fall.roll > 0 ? -piv : fall.roll < 0 ? piv : 0;
    const pz = fall.pitch > 0 ? -piv : fall.pitch < 0 ? piv : 0;
    _root.makeTranslation(x, -sink * m.height + lift, z);
    _root.multiply(_t.makeRotationY(yaw));
    _root.multiply(_t.makeTranslation(px, 0, pz));
    if (fall.roll !== 0) _root.multiply(_t.makeRotationZ(fall.roll * a));
    if (fall.pitch !== 0) _root.multiply(_t.makeRotationX(-fall.pitch * a));
    _root.multiply(_t.makeTranslation(-px, 0, -pz));
    // landing point: the body's centre after the fall (pivot + the turned half height), roughly
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const ox = px * 2 * Math.abs(Math.sin(fall.roll)), oz = pz * 2 * Math.abs(Math.sin(fall.pitch));
    this.deathFx(m, k, D.fall[1], x, z, x + ox * cy + oz * sy, z - ox * sy + oz * cy, slot, frozen, dt);
  }

  /**
   * [C158] Root of a dying monster with a death track (the body lies down by MonsterDeath.solve): its place and facing; from
   * death.goneFrom it goes under as the others do. T = the track: T.hit = the share of dying at which the body hits the ground
   */
  lieRoot(m, T, k, x, z, yaw, lift, slot, frozen, dt) {
    const D = this.cfg.death;
    const g = clamp((k - D.goneFrom) / Math.max(1e-3, 1 - D.goneFrom), 0, 1);
    const fwd = this.corpse.fwdOf(slot, m.id) * (1 - smooth(clamp(k / Math.max(1e-3, D.poseIn), 0, 1)));   // out of a lunge
    _root.setPosition(x - Math.sin(yaw) * fwd, lift - D.goneShare * m.height * g * g, z - Math.cos(yaw) * fwd);
    const hit = T.hit >= 0 ? T.hit : D.fall[1];
    if (this.def.types[m.type].hunt) { this.deathFx(m, k, hit, x, z, x, z, slot, frozen, dt); return; }
    this.landed = !frozen && this.deathK[slot] < hit && k >= hit;   // [C162] Defense: corpseDust, once it is known where it lies
    this.deathK[slot] = k;
  }

  /**
   * [C162] A Defense monster has hit the ground: dust out from under the edge of the lying body (its bones are in _frames), not over
   * it - low small puffs all round, so the corpse stays in sight
   */
  corpseDust(m) {
    const fx = this.effects;
    if (!fx || !this.rng) return;
    const D = this.cfg.death;
    const a = _frames[BONE_INDEX.body].elements, b = _frames[BONE_INDEX.head].elements;
    const size = D.lieDustSize * Math.max(0.5, m.height / this.cfg.fxRefHeight), r = m.radius * D.lieDustRing;
    const turn = this.rng.next() * TAU;
    for (let i = 0; i < D.lieDustPuffs; i++) {
      const ang = turn + (i / D.lieDustPuffs) * TAU, c = Math.cos(ang), s = Math.sin(ang);
      const u = c * (b[12] - a[12]) + s * (b[14] - a[14]) > 0 ? 1 : 0;   // round the head on its side, round the body on the other
      fx.smoke(lerp(a[12], b[12], u) + c * r, D.lieDustLift, lerp(a[14], b[14], u) + s * r, 1, size);
    }
  }

  /** [C132] One-shot effects of a death by the share k: hit = it lands at (lx, lz) (dust / a splash), later bubbles in the water */
  deathFx(m, k, hit, x, z, lx, lz, slot, frozen, dt) {
    const D = this.cfg.death;
    const prev = this.deathK[slot];
    this.deathK[slot] = k;
    const fx = this.effects;
    if (frozen || !fx || !this.rng) return;
    const wet = insideWater(this.sim.world.arena, x, z);
    const fxSize = Math.max(0.5, m.height / this.cfg.fxRefHeight);
    if (prev < hit && k >= hit) {   // hits the ground / the water
      if (wet) {
        fx.splat(lx, MAP_WATER.level, lz, D.landSplash, this.splashColor, fxSize);
        fx.fluidBubbles?.(lx, MAP_WATER.level, lz, D.landSplash * 0.5, m.radius, fxSize * 0.5);
      } else {
        const n = D.landDust / 4;
        for (let i = 0; i < 4; i++) {
          const ang = this.rng.next() * TAU, rr = this.rng.next() * m.radius;
          fx.smoke(lx + Math.cos(ang) * rr, 0.5, lz + Math.sin(ang) * rr, n, D.landDustSize * fxSize * 0.25);
        }
      }
    }
    if (wet && k >= D.sink[0] && this.rng.next() < D.bubblesPerSec * (getRenderSettings().effectScale ?? 1) * dt) {
      fx.fluidBubbles?.(lx, MAP_WATER.level, lz, 1, m.radius, fxSize * 0.5);
    }
  }

  /**
   * @param {number} dt       frame seconds
   * @param {number} alpha    interpolation between the previous and the current tick (1 when frozen)
   * @param {THREE.Camera} [camera]  for the frustum test and the detail LOD (null = draw everything in full detail)
   * @param {boolean} [frozen]  round over: the state is drawn as it is, no walk cycle / sway / tremble
   */
  update(dt, alpha, camera = null, frozen = false) {
    const sim = this.sim;
    const cfg = this.cfg;
    const pool = sim.monsters;
    const list = pool.list;
    const types = this.def.types;
    const tickDt = sim.dt;
    const rules = sim.rules.defense;
    const g = defenseGraphics();
    const lod2 = g.lodDistance * g.lodDistance;
    const blobsOn = g.blobShadows;
    if (!frozen) this.time += dt;
    const time = this.time;
    const pulse = cfg.warnPulseMin + (1 - cfg.warnPulseMin) * (0.5 + 0.5 * Math.sin(time * TAU * cfg.warnPulseHz));
    let camX = 0, camZ = 0, camY = 0;
    if (camera) {
      _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_pm);
      camX = camera.position.x; camY = camera.position.y; camZ = camera.position.z;
    }
    for (let b = 0; b < this.batches.length; b++) this.batches[b].n = 0;
    this.gait?.beginFrame();   // [C153]
    const skinOn = (cfg.models.smoothJoints?.[getRenderSettings().effectDensity] ?? true) ? 1 : 0;   // [C119]
    for (let f = 0; f < this.modelFams.length; f++) {   // [C80]
      const md = this.modelFams[f].model;
      const lods = md.lods;
      for (let l = 0; l < lods.length; l++) lods[l].n = 0;
      const su = md.mat.userData.monUniforms?.monSkinOn;
      if (su) su.value = skinOn;
    }
    for (let w = 0; w < this.warnByType.length; w++) if (this.warnByType[w]) this.warnByType[w].n = 0;
    let nb = 0;
    let drawn = 0;
    const bc = cfg.blob;

    for (let slot = 0; slot < list.length; slot++) {
      const m = list[slot];
      if (!m.active) { this.animId[slot] = 0; continue; }
      const x = lerp(m.prevX, m.x, alpha);
      const z = lerp(m.prevZ, m.z, alpha);
      if (this.animId[slot] !== m.id) {
        this.animId[slot] = m.id;
        this.deathK[slot] = 0;   // [C132]
        this.curl?.clear(slot);  // [C156]
      }
      const type = types[m.type];
      if (!type) continue;
      const mf = this.typeModel[m.type];   // [C80] loaded model family, else the procedural one
      const fam = mf ?? this.typeFam[m.type];
      const tier = this.tierCfg[m.tier] ?? this.tierCfg[0];
      const yaw = lerpAngle(m.prevYaw, m.yaw, alpha);

      // [C157] walk share, gait phase, growth, look, curl ... at the drawn moment (the simulation's pose state)
      const width = mf ? this.widthModel[m.type] : this.width[m.type];
      const now = this.poseNow(m, type, fam, slot, tier.size, width, x, z, yaw, dt, alpha, frozen);
      const walk = now.walk, phase = now.phase;

      // size: data height x tier size; spawn growth; death shrink
      let size = m.height * tier.size * now.grow;
      const growing = now.grow < 1;   // [C153]
      // state progress (0..1) at this frame. [C107] Monster Hunter: the times of its current attack (wind-up / recovery /
      // flight; [C157] a ranged signature's own), the rise out of the sea; [C132] the giants their own dying time
      const st = m.state;
      const k = stateShare(st, m.timer + now.back, attackOf(m, type, this.def), type.attack, rules.strikeSeconds,
        this.hunter?.emergeSeconds ?? 1, this.dyingSec[m.type]);
      const dying = st === MONSTER_STATE.DYING;
      const fall = dying ? fam.deathFall : null;   // [C132] a family with a death pose (the giants): no shrinking
      const lies = dying && fam.corpse !== null;   // [C158] a death track: the body ends on the ground (MonsterDeath)
      if (dying && !fall && !lies && k > cfg.shrinkFrom) size *= 1 - smooth((k - cfg.shrinkFrom) / (1 - cfg.shrinkFrom));
      if (size <= 1e-3) continue;
      const hp = this.huntPose(m, type, st, k, _hp, !!fam.curl, !!fam.moves?.[MOVE.RANGED]);   // [C107] lift / pitch / thrust (all 0 in Defense)
      if (hp.hide) continue;   // [C112] under the ground / the sea (signature move)
      // [C156] curling up, rolling, opening (this.curl: a / k / angle / lift; null = on its legs)
      const cu = fam.curl !== null && this.curlState(fam, m, slot, x, z, size, frozen ? 0 : dt, dying) ? this.curl : null;
      if (cu) hp.fwd = hp.fwd * (1 - cu.a) + cu.fwd;
      const bent = cu !== null && cu.k > 0;
      _hop[EX.HOP] = 0; _hop[EX.AHEAD] = 0;
      if (fam.hops && !dying) {   // [C162] a move that leaves the ground: where the whole monster is in it, as spotAt
        _hop.fill(0);
        playMove(fam, m, type, attackOf(m, type, this.def), st, k, now.calm, now.holdT, chewOf(this.hv), now.since, rules.strikeSeconds);
        addMoves(fam, now.ps, m.sig | 0, now.since, type.sig, rules.strikeSeconds, -now.back, _hopPose, _hopPose, _hopPose, _hop);
        hp.lift += Math.max(0, _hop[EX.HOP]) * size; hp.fwd += _hop[EX.AHEAD] * size * width;
      }
      // [C153] jointed legs: the feet step also while the monster is off screen; crouch / lean / thrust go to the body
      if (fam.limbs) this.limbState(fam, m, type, st, k, hp, growing, slot, x, z, yaw, size, frozen ? 0 : dt);

      // off screen: skip (bounding sphere around the body)
      if (camera) {
        _sphere.center.set(x, size * 0.5 + hp.lift, z);
        _sphere.radius = size * cfg.frustumMargin;
        if (!_frustum.intersectsSphere(_sphere)) continue;
      }
      drawn++;
      const dx = x - camX, dy = size * 0.5 - camY, dz = z - camZ;
      // [C132] forceLod (dev page): 0 = always the detailed LOD, 1 = always the far one, -1 = by distance (the game)
      const detail = this.forceLod >= 0 ? this.forceLod === 0 : !camera || dx * dx + dy * dy + dz * dz <= lod2;

      // pose per bone
      _ex.fill(0);
      if (fam.moves) {   // [C158] which of its own moves it is in (pose() adds it)
        playMove(fam, m, type, attackOf(m, type, this.def), st, k, now.calm, now.holdT, chewOf(this.hv), now.since, rules.strikeSeconds);
        now.sig = m.sig | 0; now.g = type.sig; now.strike = rules.strikeSeconds;
      }
      if (st === MONSTER_STATE.BITE_HOLD) {
        // [C109] chewing: the attack pose swings between chewMin and 1 at chewHz; the head twitches (pinJitter's pitch;
        // the turn is the simulation's yaw) rising over the time the mech has been held (its downed seconds)
        // [C157] the simulation chews in the same beat (m.ps.holdT) and has the twitch's pitch (m.ps.holdPitch)
        this.pose(fam, MONSTER_STATE.ATTACK, chewShare(this.hv?.pin, slot, now.holdT), 0, phase, slot, frozen);
        if (now.led && !m.ps.exact) _poseX[BONE_INDEX.head] += m.ps.holdPitch;
        else if (this.pin && !frozen) {
          const o = m.strikeTarget >= 0 ? sim.mechs[m.strikeTarget] : null;
          const held = o && o.downed > 0 ? o.downed : 0;
          _poseX[BONE_INDEX.head] += pinJitter(this.pin.jitter, m.id, (sim.tick + alpha) * tickDt, held, _jit).pitch;
        }
      } else if (fam.curl && now.calm) {
        this.pose(fam, MONSTER_STATE.WALK, 0, walk, phase, slot, frozen);   // [C156]
      } else this.pose(fam, st, k, st === MONSTER_STATE.LEAP ? 0 : walk, phase, slot, frozen);
      if (cu) {   // [C156] whatever it did before fades into the curled pose
        const a = cu.a, b = 1 - a;
        for (let i = 0; i < BONES; i++) {
          _poseX[i] = _poseX[i] * b + fam.curlX[i] * a;
          _poseZ[i] = _poseZ[i] * b + fam.curlZ[i] * a;
          _poseY[i] *= b; _poseR[i] *= b;
        }
      }

      // root: position, facing, death fall (forward) and sink, size (stretched sideways to the type radius)
      // [C107] + the Monster Hunter lift (leap arc, crouch, rise), pitch in a leap and the bite's thrust
      _root.makeRotationY(yaw);
      if (fall) {   // [C132] the giant tips over its edge (deathFall roll / pitch), bounces, sinks, goes under
        this.deathRoot(m, fall, k, x, z, yaw, hp.lift, slot, frozen, dt, fam.limbs ? _lim.low : 0);   // [C153] kneeling
      } else if (lies) {
        this.lieRoot(m, fam.moves[MOVE.DEATH], k, x, z, yaw, hp.lift, slot, frozen, dt);
      } else if (dying) {
        const f = smooth(k);
        _root.multiply(_t.makeRotationX(-cfg.collapseDeg * DEG_TO_RAD * f));
        _root.setPosition(x, -cfg.sinkShare * m.height * f * f + hp.lift, z);
      } else {
        if (hp.tilt !== 0) _root.multiply(_t.makeRotationX(hp.tilt));
        _root.setPosition(x - Math.sin(yaw) * hp.fwd, hp.lift, z - Math.cos(yaw) * hp.fwd);
      }
      if (st === MONSTER_STATE.EMERGE && !frozen && this.effects && this.rng && this.hv
        && this.rng.next() < this.hv.emergeDrops * (getRenderSettings().effectScale ?? 1) * dt) {   // [C107] drops while
        // it rises (x the effect density scale)
        const rr = m.radius;
        this.effects.splat(x + (this.rng.next() - 0.5) * 2 * rr, this.hv.fxHeight, z + (this.rng.next() - 0.5) * 2 * rr, 1,
          this.splashColor, Math.max(0.5, m.height / cfg.fxRefHeight));   // [C115 review] its real size
      }
      const w = size * width;
      if (cu) {   // [C156] on the ground with its lowest point, turned about the middle of the ball
        _root.multiply(_t.makeTranslation(0, cu.lift, 0));
        if (cu.angle !== 0) {
          const cy = cu.midY * size, cz = cu.midZ * w;
          _root.multiply(_t.makeTranslation(0, cy, cz));
          _root.multiply(_t.makeRotationX(-cu.angle));
          _root.multiply(_t.makeTranslation(0, -cy, -cz));
        }
      }
      _root.multiply(_s.makeScale(w * hp.sw, size * hp.sy, w * hp.sw));   // [C112] sw / sy: a rolling ball (1 otherwise)
      if (lies) {   // [C158] every bone from MonsterDeath
        const low = _ex[EX.LOW], cape = !!fam.limbs && fam.limbs.cape !== null && fam.limbs.cape !== undefined;
        if (cape) this.gait.hang(fam.limbs, slot, frozen ? 0 : dt, time, x, z, yaw, w, 0, low, _poseX, _poseZ, _poseR);   // [C162]
        const F = this.corpse.solve(fam, slot, m.id, frozen ? 0 : dt, low, _ex[EX.LIMP], _ex[EX.SPREAD], this.gait,
          _root.elements[12], _root.elements[14], yaw, w, _poseX, _poseY, _poseZ, _poseR);
        if (cape) { const o = BONE_INDEX.body * FRAME; this.gait.bodyAt[slot * 2] = F[o + 10]; this.gait.bodyAt[slot * 2 + 1] = F[o + 11]; }   // [C162]
        for (let i = 0; i < fam.bones.length; i++) {
          const o = fam.bones[i].index * FRAME;
          _t.set(F[o], F[o + 1], F[o + 2], F[o + 9], F[o + 3], F[o + 4], F[o + 5], F[o + 10],
            F[o + 6], F[o + 7], F[o + 8], F[o + 11], 0, 0, 0, 1);
          _frames[fam.bones[i].index].multiplyMatrices(_root, _t);
        }
        if (this.landed) { this.landed = false; this.corpseDust(m); }   // [C162]
      } else if (fam.limbs) {   // [C153] body and legs from the IK
        if (fam.moves) moveBody(fam.limbs, _ex, _lim);   // [C158] as spotAt
        if (fam.limbs.cape) this.gait.hang(fam.limbs, slot, frozen ? 0 : dt, time, x, z, yaw, w, walk, 0, _poseX, _poseZ, _poseR);   // [C162]
        this.gait.fwd = _ex[EX.FWD];
        this.gait.thrust = m.state === MONSTER_STATE.BITE_HOLD ? 0 : hp.fwd / (w * hp.sw) - _hop[EX.AHEAD];   // [C157] as spotAt
        this.gait.solve(fam.limbs, slot, x - Math.sin(yaw) * hp.fwd, z - Math.cos(yaw) * hp.fwd, yaw, w * hp.sw, size * hp.sy,
          hp.lift + (cu ? cu.lift : 0), _lim.low, _lim.free, _lim.tuck, _lim.splay, _poseX, _poseY, _poseZ, _poseR);
      }
      const root = bent ? _unit : _root;   // [C156] bent: the bones stay in unit space, the shader applies the root
      if (fam.corpse && !dying) {   // [C158] where the death has to start from
        const F = this.gait?.out, o = BONE_INDEX.body * FRAME;
        if (fam.limbs) this.corpse.remember(slot, m.id, F[o + 9], F[o + 10] + Math.max(0, _hop[EX.HOP]), F[o + 11], hp.tilt, hp.fwd);
        else this.corpse.remember(slot, m.id, 0, 0, 0, hp.tilt, hp.fwd);
      }
      for (let i = 0; i < (lies ? 0 : fam.bones.length); i++) {
        const bn = fam.bones[i];
        const bi = bn.index;
        if (bn.ik === true) {   // [C153]
          const F = this.gait.out, o = bi * FRAME;
          _t.set(F[o], F[o + 1], F[o + 2], F[o + 9], F[o + 3], F[o + 4], F[o + 5], F[o + 10],
            F[o + 6], F[o + 7], F[o + 8], F[o + 11], 0, 0, 0, 1);
          _frames[bi].multiplyMatrices(root, _t);
          continue;
        }
        _e.set(_poseX[bi], _poseR[bi], _poseZ[bi]);   // [C119] _poseR = yaw (0 for every gait but animal / human)
        _t.makeRotationFromEuler(_e);
        _t.setPosition(bn.rel[0], bn.rel[1] + _poseY[bi], bn.rel[2]);
        _frames[bi].multiplyMatrices(bn.parent === ROOT ? root : _frames[bn.parent], _t);
      }
      if (mf && fam.curl) this.curlData(fam, slot, cu, bent, size / w);   // [C156]

      // colours of this monster
      const pal = this.palette[m.type][m.tier] ?? this.palette[m.type][0];
      // [C132] hit flash: a new one starts on a new hitTick at most every flashGapSeconds and fades out over flashSeconds
      // (before: every hit restarted a full flashShare - beams / rapid fire kept the monster white, PLAN 2026-12-15)
      if (m.hitTick >= 0 && m.hitTick !== this.flashTick[slot]) {
        this.flashTick[slot] = m.hitTick;
        if (time - this.flashAt[slot] >= cfg.flashGapSeconds) this.flashAt[slot] = time;
      }
      const fAge = time - this.flashAt[slot];
      const flash = !dying && !frozen && fAge < cfg.flashSeconds ? cfg.flashShare * (1 - fAge / cfg.flashSeconds) : 0;
      const warnK = st === MONSTER_STATE.WINDUP ? smooth(k) * pulse
        : st === MONSTER_STATE.ATTACK ? 1 : st === MONSTER_STATE.RECOVER ? 1 - smooth(k) : 0;
      const grow = 1 + cfg.growShare * (st === MONSTER_STATE.WINDUP ? smooth(k) : st === MONSTER_STATE.ATTACK ? 1 - k : 0);
      const dieK = dying ? smooth(k) * (fall || lies ? cfg.death.darkShare : cfg.dieDarkShare) : 0;
      const growth = tier.growth;

      if (fam.chains) this.chains.hang(fam.chains, slot, m.id, frozen ? 0 : dt, _frames, yaw, lies ? Math.min(0, _root.elements[13]) : 0, _ex[EX.WHIP]);   // [C162]
      if (_ex[EX.SWELL] !== 0 && fam.hasSac) _frames[BONE_INDEX.sac].multiply(_s.makeScale(1 + _ex[EX.SWELL], 1 + _ex[EX.SWELL], 1 + _ex[EX.SWELL]));   // [C162]
      if (mf) this.drawModel(mf, slot, this.palette[m.type][m.tier] ? m.tier : 0, pal, detail, warnK, flash, dieK);
      for (let i = 0; i < fam.parts.length; i++) {   // procedural pieces (none on a model family)
        const p = fam.parts[i];
        if (p.tier > growth || (p.detail && !detail)) continue;
        const bt = this.batches[p.batch];
        if (bt.n >= bt.cap) continue;
        _m.multiplyMatrices(_frames[p.bone], p.local);
        if (p.grow && grow !== 1) _m.multiply(_s.makeScale(grow, grow, grow));
        bt.mesh.setMatrixAt(bt.n, _m);
        _c.copy(p.color ?? pal[p.role]);
        if (p.glow) { if (warnK > 0) _c.lerp(this.warnColor, warnK); }
        else if (flash > 0) _c.lerp(this.flashColor, flash);   // [C132] share (fading), not a flag
        if (dieK > 0) _c.lerp(this.dieColor, dieK);
        bt.mesh.setColorAt(bt.n, _c);
        bt.n++;
      }

      if (blobsOn && nb < this.capacity) {
        const r = m.radius * bc.share * (size / Math.max(1e-3, m.height));
        _m.makeScale(r, 1, r);
        _m.setPosition(x, bc.lift, z);
        this.blobs.setMatrixAt(nb++, _m);
      }

      // area strike warning (boss): sector of the reach, filling during the wind-up
      const warn = this.warnByType[m.type];
      if (warn && !dying && (st === MONSTER_STATE.WINDUP || st === MONSTER_STATE.ATTACK) && warn.n < cfg.warn.max) {
        const reach = m.radius + type.attack.range;
        const fill = st === MONSTER_STATE.WINDUP ? Math.max(0.02, k) : 1;
        _t.makeRotationY(yaw);
        _m.makeScale(reach * fill, 1, reach * fill).premultiply(_t);
        _m.setPosition(x, cfg.warn.lift, z);
        warn.fill.setMatrixAt(warn.n, _m);
        _m.makeScale(reach, 1, reach).premultiply(_t);
        _m.setPosition(x, cfg.warn.lift * 1.5, z);
        warn.edge.setMatrixAt(warn.n, _m);
        warn.n++;
      }
    }

    for (let b = 0; b < this.batches.length; b++) {
      const bt = this.batches[b];
      bt.mesh.count = bt.n;
      if (bt.n) { bt.mesh.instanceMatrix.needsUpdate = true; bt.mesh.instanceColor.needsUpdate = true; }
    }
    for (let f = 0; f < this.modelFams.length; f++) {   // [C80]
      const md = this.modelFams[f].model;
      let any = false;
      for (let l = 0; l < md.lods.length; l++) {
        const L = md.lods[l];
        L.mesh.count = L.n;
        if (L.n) { L.a.needsUpdate = true; L.b.needsUpdate = true; any = true; }
      }
      if (any) md.tex.needsUpdate = true;
    }
    this.blobs.count = nb;
    if (nb) this.blobs.instanceMatrix.needsUpdate = true;
    const wp = 0.6 + 0.4 * Math.sin(time * TAU * cfg.warn.pulseHz);
    this.warnFillMat.opacity = cfg.warn.fillOpacity * wp;
    for (let w = 0; w < this.warnByType.length; w++) {
      const warn = this.warnByType[w];
      if (!warn) continue;
      warn.fill.count = warn.n;
      warn.edge.count = warn.n;
      if (warn.n) { warn.fill.instanceMatrix.needsUpdate = true; warn.edge.instanceMatrix.needsUpdate = true; }
    }
    this.drawn = drawn;
    if (this.weakMesh?.visible) this.updateWeakSpots();
    this.sigView?.update(dt, alpha, frozen);   // [C112] tentacles, second heads, cracks, trails
    this.rangedView?.update(dt, alpha, frozen, camera);   // [C113] pools, balls, columns, flyers, beams, roar, flash
  }

  /**
   * [C61] Debug / QA (console: steelMenCrew.arena.view.monsters.showWeakSpots(true)): draws every living monster's weak
   * spots as see-through balls straight from the simulation state ([C157] on the posed body - exactly what raycast.js
   * tests at the last tick, up to one tick ahead of the drawn body). One InstancedMesh, made on first use, freed by dispose().
   */
  showWeakSpots(on = true) {
    if (on && !this.weakMesh) {
      const c = this.cfg.weakSpotDebug;
      let most = 0;
      for (const t of this.def.types) most = Math.max(most, t.weakSpots?.length ?? 0);
      this.weakGeo = new THREE.SphereGeometry(1, c.segments, Math.max(2, c.segments >> 1));
      this.weakMat = new THREE.MeshBasicMaterial({ color: c.color, transparent: true, opacity: c.opacity, depthWrite: false, depthTest: false });
      this.weakCap = Math.max(1, most * this.capacity);
      this.weakMesh = new THREE.InstancedMesh(this.weakGeo, this.weakMat, this.weakCap);
      this.weakMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.weakMesh.frustumCulled = false;
      this.weakMesh.count = 0;
      this.weakMesh.renderOrder = c.renderOrder;
      this.scene.add(this.weakMesh);
    }
    if (this.weakMesh) this.weakMesh.visible = !!on;
    return !!on;
  }

  /** [C61] Refills the debug balls (only while shown) */
  updateWeakSpots() {
    const mesh = this.weakMesh;
    const def = this.def;
    const list = this.sim.monsters.list;
    let n = 0;
    for (let slot = 0; slot < list.length; slot++) {
      const m = list[slot];
      if (!m.alive) continue;
      const type = def.types[m.type];
      const spots = type?.weakSpots;
      if (!spots) continue;
      const tier = def.tiers[m.tier];
      for (let k = 0; k < spots.length && n < this.weakCap; k++) {
        weakSpotCenter(m, type, tier, k, _ws);
        _m.makeScale(_ws.r, _ws.r, _ws.r);
        _m.setPosition(_ws.x, _ws.y, _ws.z);
        mesh.setMatrixAt(n++, _m);
      }
    }
    mesh.count = n;
    if (n) mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * [C80] One monster of a model family: its bone matrices (_frames x the inverse pivot) into its texture row, one
   * instance in the LOD mesh (LOD0 near, the last LOD beyond the graphics LOD distance)
   */
  drawModel(mf, slot, tierIdx, pal, detail, warnK, flash, dieK) {
    const md = mf.model;
    const off = slot * md.texBones * 16;   // [C153]
    for (let i = 0; i < mf.bones.length; i++) {
      const bn = mf.bones[i];
      _m.multiplyMatrices(_frames[bn.index], bn.inv);
      _m.toArray(md.data, off + bn.index * 16);
    }
    const L = md.lods[detail ? 0 : md.lods.length - 1];
    if (L.n >= this.capacity) return;
    const skin = pal[ROLE.skin];
    L.a.setXYZW(L.n, skin.r, skin.g, skin.b, dieK);
    L.b.setXYZW(L.n, slot, tierIdx, warnK, flash);   // [C132] flash = its share (fading)
    L.n++;
  }

  /**
   * [C156] A family with anim.curl: how it lies (MonsterCurl.pose -> this.curl; [C157] how far it is curled up and its rolling
   * angle are the simulation's), the dust when it drops into the ball, a crystal bites the ground, it opens. Returns false
   * when it stands on its legs.
   */
  curlState(fam, m, slot, x, z, size, dt, dying) {
    const cu = this.curl, now = this.now;
    const on = cu.pose(fam.curl, slot, now.q, now.phi, now.open, dying ? 0 : m.sig, now.since, size, size * this.widthModel[m.type]);
    const fx = this.effects;
    if (!on || !fx || !this.sigView || !(dt > 0)) return on;
    const cc = cu.cfg;
    const n = (cu.landed ? cc.dropDust : 0) + (cu.dug ? cc.digDust : 0) + (cu.opened ? cc.openDust : 0);
    if (n > 0) fx.splat(x, this.hv.fxHeight, z, n * (getRenderSettings().effectScale ?? 1), this.sigView.dustColor, this.sigView.sizeOf(m));
    return on;
  }

  /** [C156] The two extra slots of a curling family's texture row (ratio = metres per unit up / sideways) */
  curlData(fam, slot, cu, bent, ratio) {
    const md = fam.model;
    const off = (slot * md.texBones + md.curlSlot) * 16;
    const d = md.data;
    d[off + 16] = bent ? cu.k : 0;
    if (!bent) return;
    d[off + 17] = ratio;
    _root.toArray(d, off);
  }

  /**
   * [C153] A family with jointed legs, before its pose: where the feet are (MonsterGait.step), the heads' target, and into
   * _lim how the legs carry the body (low = the body lowered, free / tuck / splay = the feet off their ground points).
   * hp (huntPose) is changed: on the ground the crouch becomes bent knees, the lean a pitch of the body - the root stays.
   */
  limbState(fam, m, type, st, k, hp, growing, slot, x, z, yaw, size, dt) {
    const L = fam.limbs;
    const g = this.gait;
    const gc = this.cfg.animalGait;
    const S = MONSTER_STATE;
    const rolling = m.sig >= SIG.ROLL_CURL && m.sig <= SIG.ROLL_UNCURL;
    const a = fam.curl ? this.curl.a : 0;                // [C156]
    _lim.splay = 0;
    if (st === S.DYING) {
      const e = smooth(clamp(k / Math.max(1e-3, this.cfg.death.poseIn), 0, 1));
      _lim.mode = FEET.DEATH;
      _lim.low = Math.min(gc.deathKnee * L.hipY * e, L.lowMost) * (1 - a);
      _lim.splay = gc.deathSplay * e * (1 - a);
      _lim.free = Math.max(g.air[slot] ? 1 : e, a);      // killed in a leap: the feet are off the ground already
      _lim.tuck = a > 0 ? fam.curl.legs * a : 0;
      _lim.tilt = 0;
    } else {   // [C157] the simulation's formula; [C112] the ball stand-in: legs drawn in as it curls
      const sq = this.sigView ? this.sigView.cfg.ballSquash : 1;
      const ball = rolling ? (sq < 1 ? clamp((1 - hp.sy) / (1 - sq), 0, 1) : 1) : -1;
      // [C166 QA] still under the ground by the DRAWN height (now.y, as hp.lift), not the tick's m.y: on the last tick of a
      // rise m.y is 0 but half way it is still below, and a lift < 0 on standing feet would read as a leap's wind-up crouch
      limbCarry(L, st, k, growing || st === S.EMERGE || this.now.y < 0, m.sig === SIG.ROLL_CURL, a, fam.curl ? fam.curl.legs : 0, ball, hp, _lim);
    }
    _lim.leaps = m.atk >= 0 && !!type.attacks && type.attacks[m.atk].hunt === HUNT_ATTACK.LEAP;
    const w = size * this.widthModel[m.type];
    g.ahead = _hop[EX.AHEAD] * w;   // [C162]
    if (fam.hops && _lim.mode === FEET.GROUND) _lim.mode = g.hopMode(slot, hopFree(_hop[EX.HOP]));
    g.follow(slot, this.now.c, this.now.go, this.now.dip, this.now.look, this.now.pace);   // [C157]
    g.step(L, slot, dt, x, z, yaw, w, (m.speed || type.speed) * this.cfg.speedRefShare, _lim.mode, this.cfg.jumpMeters, this.time);
  }

  /** Bone rotations (_poseX / _poseZ, rad) and the body bob (_poseY, unit heights) for one monster */
  pose(fam, st, k, walk, phase, slot, frozen) {
    _poseX.fill(0); _poseZ.fill(0); _poseY.fill(0); _poseR.fill(0);
    const B = BONE_INDEX;
    // walk cycle
    if (fam.limbs) {   // [C153] the body on its stepping legs (the legs themselves: MonsterGait.solve)
      const dead = st === MONSTER_STATE.DYING;
      this.gait.bodyPose(fam.limbs, slot, walk, fam.lean, frozen || (dead && !fam.corpse) ? 0 : 1, this.time, _poseX, _poseY, _poseZ, _poseR);
      _poseX[B.body] += _lim.tilt;
      const gc = this.cfg.animalGait;
      const hit = (this.time - this.flashAt[slot]) / gc.flinchSeconds;
      if (!dead && !frozen && hit < 1) {   // a hit: a short jerk, the side by the slot and the hit
        const e = Math.sin(Math.PI * Math.max(0, hit));
        _poseX[B.body] += gc.flinchDeg * DEG_TO_RAD * e;
        _poseZ[B.body] += gc.flinchDeg * DEG_TO_RAD * e * (this.flashTick[slot] % 2 === 0 ? 1 : -1);
        _poseY[B.body] -= gc.flinchDip * fam.limbs.hipY * e;
      }
    } else if (fam.animal) {
      if (walk > 0) this.animalPose(fam, walk, phase);   // [C119] gait 'animal' with leg chains
    } else if (walk > 0) {
      const leg = Math.sin(phase) * fam.legSwing * walk;
      _poseX[B.legL] = leg; _poseX[B.legR] = -leg;
      _poseX[B.legBL] = -leg; _poseX[B.legBR] = leg;      // quad: diagonal pairs (legL + legBR, legR + legBL)
      if (!fam.quad) { _poseX[B.legBL] = 0; _poseX[B.legBR] = 0; }
    }
    if (!fam.limbs) gaitBody(fam, phase, walk, B, _poseX, _poseY, _poseZ, _poseR);   // [C157] body, head, arms, tail: shared
    if (!frozen) {   // a standing monster sways a little; the tail never stops
      _poseZ[B.body] += Math.sin(this.time * TAU * IDLE_SWAY_HZ + slot) * this.now.sway * DEG_TO_RAD * (1 - walk);
      _poseZ[B.tail] += Math.sin(this.time * TAU * IDLE_SWAY_HZ * 2 + slot) * fam.tailSway * 0.5;
      if (fam.flapDeg > 0) {   // [C111] wings beat all the time (a flyer), left and right opposite
        const fl = Math.sin(this.time * TAU * fam.flapHz + slot) * fam.flapDeg;
        _poseZ[B.armL] -= fl; _poseZ[B.armR] += fl;
      }
    }
    // [C111] leap pose: k = share of the flight; eases in over leapInShare, out over the last leapOutShare
    if (st === MONSTER_STATE.LEAP && fam.leapX) {
      const w = leapWeight(k);
      if (w > 0) {
        for (let i = 0; i < BONES; i++) { _poseX[i] += fam.leapX[i] * w; _poseZ[i] += fam.leapZ[i] * w; }
      }
    }
    const now = this.now;
    const own = fam.moves !== null && playing.own;
    // [C158] its own move (bite, shot, hold, signature), and what it was cut out of fading
    if (fam.moves) addMoves(fam, now.ps, now.sig, now.since, now.g, now.strike, -now.back, _poseX, _poseZ, _poseR, _ex);
    if (st === MONSTER_STATE.DYING && fam.corpse) { this.lyingPose(fam, slot, k, frozen); return; }
    // [C132] death pose of a giant (anim.death): blends in while the legs give way, then the last twitches
    if (st === MONSTER_STATE.DYING && fam.deathX) {
      const D = this.cfg.death;
      const w = smooth(clamp(k / Math.max(1e-3, D.poseIn), 0, 1));
      for (let i = 0; i < BONES; i++) {
        _poseX[i] = _poseX[i] * (1 - w) + fam.deathX[i] * w;
        _poseZ[i] = _poseZ[i] * (1 - w) + fam.deathZ[i] * w;
        _poseY[i] *= 1 - w;
        _poseR[i] *= 1 - w;
      }
      if (!frozen && k > D.twitch[0] && k < D.twitch[1]) {
        const u = (k - D.twitch[0]) / (D.twitch[1] - D.twitch[0]);
        const amp = D.twitchDeg * DEG_TO_RAD * Math.sin(Math.PI * u) * (1 - u) * TWITCH_NORM;   // early peak, fading
        for (let j = 0; j < TWITCH_BONES.length; j++) {
          const s = Math.sin(this.time * TAU * D.twitchHz * (0.7 + 0.13 * j) + j * 2.3 + slot);
          _poseX[TWITCH_BONES[j]] += amp * s * s * s;   // cubed: short jerks, not a smooth swing
        }
      }
      return;
    }
    // attack poses on top
    attackWeights(st, k, fam.limbs !== null && _lim.leaps, _wt);   // [C157] weights of the windup / attack pose: shared
    const wX = _wt.w, aX = _wt.a;
    if (wX === 0 && aX === 0) return;
    const trem = st === MONSTER_STATE.WINDUP && !frozen
      ? Math.sin(this.time * TAU * TREMBLE_HZ + slot) * this.now.tremble * DEG_TO_RAD * wX : 0;
    if (own) { _poseX[B.head] += trem; return; }   // [C158] its key poses instead
    for (let i = 0; i < BONES; i++) {
      const px = fam.windX[i] * wX + fam.attX[i] * aX;
      const pz = fam.windZ[i] * wX + fam.attZ[i] * aX;
      if (px === 0 && pz === 0) continue;
      _poseX[i] += px + trem;
      _poseZ[i] += pz;
    }
  }

  /**
   * [C158] The pose of a body with a death track at the share k of its dying: what it did fades out, the track comes in, the
   * last twitches (its limp parts lift a little and fall back). _ex = low, limp, spread for MonsterDeath.solve
   */
  lyingPose(fam, slot, k, frozen) {
    const D = this.cfg.death;
    const b = 1 - smooth(clamp(k / Math.max(1e-3, D.poseIn), 0, 1));
    for (let i = 0; i < BONES; i++) { _poseX[i] *= b; _poseZ[i] *= b; _poseY[i] *= b; _poseR[i] *= b; }
    _poseX[BONE_INDEX.body] += this.corpse.tiltOf(slot, this.now.ps.id) * b;
    _ex.fill(0);
    sampleTrack(fam.moves[MOVE.DEATH], k, 1, _poseX, _poseZ, _poseR, _ex);
    this.corpse.tailLimp = _ex[EX.LIMP];   // a tail keeps lying: lifted by the twitches it would whip about
    if (frozen || k <= D.twitch[0] || k >= D.twitch[1]) return;
    const u = (k - D.twitch[0]) / (D.twitch[1] - D.twitch[0]);
    const amp = Math.sin(Math.PI * u) * (1 - u) * TWITCH_NORM;
    const s = Math.sin(this.time * TAU * D.twitchHz * 0.5 + slot);
    _ex[EX.LIMP] *= 1 - TWITCH_LIFT * amp * Math.abs(s * s * s);
    for (let j = 0; j < TWITCH_BONES.length; j++) {
      const q = Math.sin(this.time * TAU * D.twitchHz * (0.7 + 0.13 * j) + j * 2.3 + slot);
      const share = TAIL_BONES.has(TWITCH_BONES[j]) ? TWITCH_TAIL : 1;
      _poseX[TWITCH_BONES[j]] += D.twitchDeg * DEG_TO_RAD * share * amp * q * q * q;
    }
  }

  /**
   * [C119] Gait 'animal' (adds to _poseX / _poseY / _poseZ / _poseR): every paw has its own phase in the cycle
   * (DEFENSE_VIEW.animalGait.offsets, walk -> trot -> gallop by the walk share); in stance the toe point slides back
   * on the ground by duty x stride (= the ground the body covers meanwhile: no sliding) with the paw flat, behind the
   * hip the heel lifts when the leg would be too short; in the swing the paw lifts on an arc and folds. A two-bone IK
   * (hip -> knee -> paw pivot, in the side plane) turns leg and shin; the paw bone gets the rest. The body bob, spine roll /
   * side flex, gallop rock, head nod, tail sway, sac wobble: monsterPose.js gaitBody ([C157] shared with the simulation).
   * Scalars only (no allocation). Copy for the review frames: monster_common.animal_review_pose (Python).
   */
  animalPose(fam, walk, phase) {
    const an = mixGait(fam.animal, walk);
    const gc = this.cfg.animalGait;
    const g1 = an.g1, g2 = an.g2;
    const fade = smooth(clamp(walk / gc.fadeWalk, 0, 1));
    const c = phase / TAU;
    const duty = mix3(an.duty, g1, g2);
    const stride = mix3(an.stride, g1, g2) * lerp(gc.strideMin, 1, walk);
    const amp = duty * stride * 0.5 * fade;
    const lift = mix3(an.lift, g1, g2) * fade;
    const heel = gc.heelLiftDeg * DEG_TO_RAD;
    for (let i = 0; i < an.legs.length; i++) {
      const L = an.legs[i];
      const off = mix3(L.off, g1, g2);
      const s = c - off - Math.floor(c - off);
      let fy, fz, rho;
      if (s < duty) {   // stance: toe point on the ground, forward -> back
        fy = 0; fz = L.fz - amp + 2 * amp * (s / duty); rho = 0;
      } else {          // swing: up on an arc, back -> forward, paw folded
        const v = (s - duty) / (1 - duty);
        const sv = Math.sin(Math.PI * v);
        fy = lift * sv; fz = L.fz + amp - 2 * amp * smooth(v); rho = L.fold * sv * fade;
      }
      // paw pivot = toe point - the paw vector turned by rho (the paw rolls over its toe)
      let cr = Math.cos(rho), sr = Math.sin(rho);
      let hy = fy - (L.oy * cr - L.oz * sr), hz = fz - (L.oy * sr + L.oz * cr);
      const lmax = (L.L1 + L.L2) * gc.reach;
      if (fz > L.pz && Math.hypot(hy - L.py, hz - L.pz) > lmax) {   // behind the hip, out of reach: lift the heel
        let lo = heel, hi = 0;
        for (let it = 0; it < gc.heelSteps; it++) {
          const mid = 0.5 * (lo + hi);
          const cm = Math.cos(rho + mid), sm = Math.sin(rho + mid);
          const ty = fy - (L.oy * cm - L.oz * sm), tz = fz - (L.oy * sm + L.oz * cm);
          if (Math.hypot(ty - L.py, tz - L.pz) > lmax) hi = mid; else lo = mid;
        }
        rho += lo;
        cr = Math.cos(rho); sr = Math.sin(rho);
        hy = fy - (L.oy * cr - L.oz * sr); hz = fz - (L.oy * sr + L.oz * cr);
      }
      // two-bone IK hip -> paw pivot (knee on its rest side)
      const dy = hy - L.py, dz = hz - L.pz;
      const d = clamp(Math.hypot(dy, dz), Math.abs(L.L1 - L.L2) + 1e-4, lmax);
      const ph = Math.atan2(-dz, -dy);
      const a1 = ph + L.bend * Math.acos(clamp((L.L1 * L.L1 + d * d - L.L2 * L.L2) / (2 * L.L1 * d), -1, 1));
      const ky = L.py - L.L1 * Math.cos(a1), kz = L.pz - L.L1 * Math.sin(a1);
      const a2 = Math.atan2(-(hz - kz), -(hy - ky));
      const d1 = a1 - L.a1r, d2 = a2 - L.a2r;
      _poseX[L.leg] += d1;
      _poseX[L.shin] += d2 - d1;
      _poseX[L.paw] += rho - d2;
    }
  }

  dispose() {
    this.disposed = true;   // [C80] model families: a model still loading is dropped when it arrives
    this.sigView?.dispose();   // [C112]
    this.sigView = null;
    this.rangedView?.dispose();   // [C113]
    this.rangedView = null;
    for (const mf of this.modelFams) {
      for (const L of mf.model.lods) { this.scene.remove(L.mesh); L.mesh.dispose(); }
      mf.model.mat.dispose();
      mf.model.tex.dispose();
    }
    this.modelFams.length = 0;
    this.typeModel.fill(null);
    this.models.dispose();   // the merged LOD geometries (with their instance attributes)
    for (const b of this.batches) { this.scene.remove(b.mesh); b.mesh.dispose(); }
    this.batches.length = 0;
    for (const key of Object.keys(this.geometries)) this.geometries[key].dispose();
    this.geometries = {};
    this.litMat.dispose();
    this.glowMat.dispose();
    this.scene.remove(this.blobs);
    this.blobs.dispose();
    this.blobGeo.dispose();
    this.blobMat.dispose();
    for (const w of this.warnByType) {
      if (!w) continue;
      this.scene.remove(w.fill, w.edge);
      w.fill.dispose(); w.edge.dispose();
      w.fillGeo.dispose(); w.edgeGeo.dispose();
    }
    this.warnFillMat.dispose();
    this.warnEdgeMat.dispose();
    if (this.weakMesh) {   // [C61] debug balls
      this.scene.remove(this.weakMesh);
      this.weakMesh.dispose(); this.weakGeo.dispose(); this.weakMat.dispose();
      this.weakMesh = null;
    }
  }
}
