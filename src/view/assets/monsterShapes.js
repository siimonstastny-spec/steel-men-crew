// STEEL MEN: Crew - procedural shapes of the Defense monsters (block C25): THE one place that says what a monster
// family looks like. data/defense.json monsters.<id>.view.family picks a family here; size always comes from the data
// (height / radius of the type, the tier's size), so a shape is authored in a unit space:
//   y 0..1 = the monster's height, x / z in the same unit, front = -Z (yaw 0 faces -Z, as the simulation).
// When real models come (free / own GLB), a family gets a model instead of `parts` - MonstersView only needs bones
// (pivots + animation) and a list of instanced pieces per bone, so the swap stays inside this file and the loader.
// [C80] A family with `model: { file, footprint }` is drawn from models/monsters/<file>.glb (MonsterModels.js; made by
// blender/monsters/build_monster.py, docs/monsters/GUIDE.md) once it has loaded: the GLB brings its own bone pivots
// and parents (they may differ from `bones` below), its pieces and growths; `anim` / `gait` stay from here (an
// optional `model.anim` overrides single keys). Until the model loads, or when it is missing / broken, the procedural
// `bones` + `parts` below are drawn (the fallback). model.footprint = the model's authored radius (as `footprint`),
// set to type radius / height so the model is not stretched sideways (width 1).
//
// Family = {
//   footprint   authored radius in unit space: the shape is stretched sideways by (type radius / height) / footprint
//               (clamped, DEFENSE_VIEW.widthMin / widthMax)
//   gait        'biped' (legL / legR swing opposite) | 'quad' (legL + legBR against legR + legBL)
//               | [C119] 'animal' (Defense quadrupeds with a model whose legs are chains leg -> shin -> paw: a 4-beat
//               walk, trot / gallop by speed, IK legs with the paw flat on the ground, heel lift, paw fold, spine /
//               head / tail motion, steps matched to the real speed; without the chain bones - the procedural
//               fallback - it moves like 'quad'). Keys in anim.animal (below). 'quad' / 'biped' are unchanged.
//   anim.animal [C119] stride [walk, trot, gallop] = ground covered per gait cycle (unit lengths), duty [..] = share of
//               the cycle a paw is on the ground, lift [..] = paw lift (unit heights), gaitAt [trot, gallop] = walk
//               share (speed / type speed) where trot / gallop take over (null = walk only), fold [fore, hind] = paw
//               fold in the swing (deg, - = toes back), toe [fore, hind] = toe front ahead of the paw pivot (unit; the
//               paw rolls over it), bob (height share), roll / yaw / pitch (deg: spine roll, side flex, gallop rock),
//               headNod (deg), headYaw (share of the spine yaw the head turns back), tailYaw / tailLift (deg),
//               armSwing (deg, upright torso on four legs: Colossus), sac { bob, roll, lag } (spitter: the sac bone
//               wobbles behind the steps; lag in rad)
//               [C153] with `gait` or `legs` the model walks on 4-8 jointed legs (src/view/monsterGait.js: feet planted in
//               the world, turning on the spot, necks, tail links); without both keys nothing changes. Extra keys:
//               gait 'walk4' | 'tripod' | 'wave8' | 'wave5' (five legs, one of them behind, legBR or legBL: one foot up at
//               a time, duty at least 0.8); legs { F, M, N, B } = the pairs from the front (legL/R, legML/MR,
//               legNL/NR, legBL/BR), each { style 'mammal' (knee as in the rest pose) | 'sprawl' | 'spider' (the leg's
//               plane turns with the foot, knee up), toe = ahead or [outwards, ahead] of the paw pivot to the point it
//               stands on (unit), fold (deg), lift (unit), tip [x, y, z] (a leg without a paw; default = measured) };
//               weight 0..1 (how much the body dips at a footfall), shift (unit, sideways to the standing legs), look 0..1
//               (the heads follow the target), breath (unit). stride / duty / lift may be one number. Leg bones in
//               windup / attack / leap / death poses are ADDED to the solved legs: leave them out of leap and death.
//   anim.human  [C119] (bipeds, optional): twist = torso yaw with the arm swing (deg), headYaw = share the head turns
//               back, matchStride = the step length follows the leg swing (no sliding feet at any speed)
//   bones       { name: { at: [x, y, z] pivot, parent } } - parent 'root' (ground frame) or another bone, listed after it
//   anim        stepShare = step length in heights (walk cycle), legSwing / armSwing deg at full speed, bob = body bounce
//               (height share), sway = roll deg, lean = forward lean deg at full speed, tailSway deg,
//               windup / attack = pose per bone, deg about X (+ = arm forward / up, body / head top backwards, jaw closed
//               -> open is negative) or [x, z] (z = roll, + = to the left). WINDUP eases into `windup`, ATTACK snaps to
//               `attack`, RECOVER eases back to rest. Ranged families: windup = charging, attack = the shot.
//   parts       { g: geometry 'box' | 'ball' | 'cone' | 'cyl' (unit size 1, cone tip +Y), m: role, b: bone,
//                 p: centre [x, y, z] in the rest pose, s: size [x, y, z], r: rotation [x, y, z] deg (optional),
//                 t: growth level 1..4 (drawn from that tier's DEFENSE_VIEW.tiers.*.growth; optional),
//                 f: flags - 'd' detail (dropped beyond the graphics LOD distance), 'g' grows during the wind-up,
//                 c: own colour (hex) of a glow part (acid sac, plasma orb) instead of the tier glow }
//   roles: 'skin' (type colour x tier tint), 'dark' (skin x darkShare), 'bone' (tier bone colour) - lit;
//          'glow' (tier glow, unlit, flares to the warn colour in the wind-up), 'claw' (tier bone, unlit, turns to the
//          warn colour in the wind-up: the strike is readable)
// Monsters are enslaved, twisted races (docs/lore.md): organic, asymmetric, nothing like the robots. The boss is a Tyrant.

import { DEFENSE_MOTION } from './monsterShapesDefense.js';

// [C162] The eight Defense families (crawler, hound, ogre, spitter, caster, tyrant, overseer, colossus): their `gait`, `model` and
// `anim` below are the ones of the old models and are NOT used; monsterShapesDefense.js replaces them (MONSTER_SHAPES below)
const SHAPES = {
  // thrall: a hunched knuckle-walker, one swollen claw arm, one withered arm, head sunk forward
  crawler: {
    footprint: 0.42,
    gait: 'biped',
    // [C80] Thrall model (Hunyuan3D shape, no jaw bone - the jaw keys of anim do nothing on it); footprint = 3.8 / 8.5
    model: { file: 'thrall', footprint: 0.447 },
    bones: {
      body: { at: [0, 0.42, 0.06], parent: 'root' },
      head: { at: [0.04, 0.70, -0.2], parent: 'body' },
      jaw: { at: [0.05, 0.665, -0.27], parent: 'head' },
      armL: { at: [-0.27, 0.70, -0.04], parent: 'body' },
      armR: { at: [0.24, 0.65, -0.02], parent: 'body' },
      legL: { at: [-0.13, 0.40, 0.08], parent: 'root' },
      legR: { at: [0.13, 0.40, 0.08], parent: 'root' },
    },
    anim: {
      stepShare: 0.45, legSwing: 28, armSwing: 22, bob: 0.03, sway: 5, lean: 10, tailSway: 0,
      human: { twist: 7, headYaw: 0.7, matchStride: true },   // [C119]
      windup: { body: 14, head: 22, jaw: -30, armL: [150, -15], armR: [100, 10] },
      attack: { body: -22, head: -10, jaw: -20, armL: [40, 0], armR: [30, 0] },
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.58, -0.04], s: [0.52, 0.40, 0.46], r: [-25, 0, 8] },
      { g: 'ball', m: 'dark', b: 'body', p: [0.02, 0.45, -0.06], s: [0.36, 0.26, 0.34] },
      { g: 'ball', m: 'skin', b: 'body', p: [-0.1, 0.72, 0.1], s: [0.3, 0.24, 0.28], r: [0, 0, -15] },
      { g: 'box', m: 'dark', b: 'body', p: [0, 0.4, 0.06], s: [0.3, 0.12, 0.22] },
      { g: 'ball', m: 'skin', b: 'head', p: [0.05, 0.71, -0.3], s: [0.2, 0.17, 0.22] },
      { g: 'ball', m: 'glow', b: 'head', p: [-0.01, 0.73, -0.4], s: [0.045, 0.045, 0.04] },
      { g: 'ball', m: 'glow', b: 'head', p: [0.1, 0.74, -0.39], s: [0.03, 0.03, 0.03] },
      { g: 'box', m: 'dark', b: 'jaw', p: [0.05, 0.645, -0.33], s: [0.14, 0.05, 0.14] },
      { g: 'cone', m: 'claw', b: 'jaw', p: [0.05, 0.672, -0.39], s: [0.1, 0.04, 0.03], r: [180, 0, 0], f: 'd' },
      // swollen left arm with two claws
      { g: 'cyl', m: 'skin', b: 'armL', p: [-0.3, 0.56, -0.08], s: [0.13, 0.3, 0.13], r: [15, 0, -8] },
      { g: 'ball', m: 'skin', b: 'armL', p: [-0.32, 0.33, -0.14], s: [0.17, 0.24, 0.17] },
      { g: 'cone', m: 'claw', b: 'armL', p: [-0.34, 0.17, -0.2], s: [0.05, 0.12, 0.05], r: [160, 0, 0] },
      { g: 'cone', m: 'claw', b: 'armL', p: [-0.27, 0.17, -0.18], s: [0.04, 0.1, 0.04], r: [160, 0, 10], f: 'd' },
      // withered right arm
      { g: 'cyl', m: 'skin', b: 'armR', p: [0.26, 0.53, -0.06], s: [0.08, 0.24, 0.08], r: [10, 0, 10] },
      { g: 'ball', m: 'dark', b: 'armR', p: [0.28, 0.38, -0.1], s: [0.1, 0.12, 0.1] },
      { g: 'cone', m: 'claw', b: 'armR', p: [0.28, 0.3, -0.12], s: [0.03, 0.08, 0.03], r: [170, 0, 0], f: 'd' },
      { g: 'ball', m: 'skin', b: 'legL', p: [-0.14, 0.28, 0.08], s: [0.15, 0.26, 0.16] },
      { g: 'box', m: 'dark', b: 'legL', p: [-0.15, 0.06, 0.02], s: [0.14, 0.12, 0.22] },
      { g: 'ball', m: 'skin', b: 'legR', p: [0.14, 0.28, 0.08], s: [0.13, 0.24, 0.14] },
      { g: 'box', m: 'dark', b: 'legR', p: [0.15, 0.06, 0.03], s: [0.12, 0.12, 0.2] },
      // growths by tier
      { g: 'cone', m: 'bone', b: 'body', p: [-0.12, 0.86, 0.12], s: [0.05, 0.12, 0.05], r: [-20, 0, 10], t: 1 },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.02, 0.84, 0.16], s: [0.05, 0.12, 0.05], r: [-30, 0, -10], t: 1 },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.02, 0.8, -0.28], s: [0.04, 0.12, 0.04], r: [-35, 0, 20], t: 2 },
      { g: 'cone', m: 'bone', b: 'head', p: [0.12, 0.8, -0.27], s: [0.04, 0.12, 0.04], r: [-35, 0, -25], t: 2 },
      { g: 'cone', m: 'bone', b: 'armL', p: [-0.33, 0.76, -0.04], s: [0.06, 0.14, 0.06], r: [0, 0, 30], t: 3 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.1, 0.78, 0.06], s: [0.05, 0.14, 0.05], r: [-25, 0, -20], t: 3 },
      { g: 'ball', m: 'glow', b: 'body', p: [-0.18, 0.62, 0.15], s: [0.06, 0.06, 0.05], t: 4 },
      { g: 'ball', m: 'glow', b: 'body', p: [0.13, 0.55, 0.13], s: [0.05, 0.05, 0.04], t: 4 },
    ],
  },

  // runner: a long, low hound with an uneven gait, open jaw and a whip tail
  hound: {
    footprint: 0.5,
    gait: 'animal',   // [C119] was 'quad'
    // [C80] Runner model (its left hind leg = the right one mirrored, the Hunyuan stub cut away); footprint = 3.4 / 7
    model: { file: 'runner', footprint: 0.486 },
    bones: {
      body: { at: [0, 0.55, 0], parent: 'root' },
      head: { at: [0, 0.62, -0.42], parent: 'body' },
      jaw: { at: [0, 0.57, -0.5], parent: 'head' },
      tail: { at: [0, 0.6, 0.42], parent: 'body' },
      legL: { at: [-0.14, 0.5, -0.28], parent: 'root' },
      legR: { at: [0.14, 0.5, -0.28], parent: 'root' },
      legBL: { at: [-0.14, 0.5, 0.28], parent: 'root' },
      legBR: { at: [0.14, 0.5, 0.3], parent: 'root' },
    },
    anim: {
      stepShare: 0.35, legSwing: 34, armSwing: 0, bob: 0.04, sway: 3, lean: 6, tailSway: 18,
      // [C119] the raptor-hound walks slowly, trots and gallops at its full speed (review_gait in build_monster.py
      // copies the walk values for the review frames)
      animal: {
        stride: [0.6, 0.9, 1.3], duty: [0.68, 0.5, 0.36], lift: [0.07, 0.09, 0.12], gaitAt: [0.45, 0.8],
        fold: [-70, -35], toe: [0.15, 0.12], bob: 0.012, roll: 2, yaw: 3, pitch: 4, headNod: 4, headYaw: 0.6,
        tailYaw: 12, tailLift: 8,
      },
      windup: { body: 12, head: 15, jaw: -40, legL: 60, legR: 55, tail: 20 },
      attack: { body: -18, head: -15, jaw: -10, legL: -20, legR: -20, tail: -10 },
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.58, -0.18], s: [0.34, 0.32, 0.42], r: [-8, 0, 0] },
      { g: 'ball', m: 'skin', b: 'body', p: [0.02, 0.55, 0.18], s: [0.28, 0.26, 0.4] },
      { g: 'box', m: 'dark', b: 'body', p: [0, 0.48, 0], s: [0.22, 0.12, 0.5] },
      { g: 'ball', m: 'dark', b: 'body', p: [0.1, 0.66, 0.12], s: [0.14, 0.12, 0.16] },
      { g: 'cone', m: 'bone', b: 'body', p: [0, 0.74, -0.1], s: [0.05, 0.1, 0.05], r: [-20, 0, 0], f: 'd' },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.64, -0.56], s: [0.2, 0.17, 0.3] },
      { g: 'ball', m: 'glow', b: 'head', p: [-0.06, 0.68, -0.66], s: [0.04, 0.04, 0.04] },
      { g: 'ball', m: 'glow', b: 'head', p: [0.07, 0.67, -0.65], s: [0.03, 0.03, 0.03] },
      { g: 'box', m: 'dark', b: 'jaw', p: [0, 0.56, -0.6], s: [0.14, 0.05, 0.24] },
      { g: 'cone', m: 'claw', b: 'jaw', p: [0, 0.585, -0.7], s: [0.11, 0.05, 0.04], r: [180, 0, 0], f: 'd' },
      { g: 'cone', m: 'skin', b: 'tail', p: [0, 0.66, 0.58], s: [0.06, 0.36, 0.06], r: [70, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.15, 0.32, -0.28], s: [0.09, 0.34, 0.09] },
      { g: 'cone', m: 'claw', b: 'legL', p: [-0.15, 0.08, -0.31], s: [0.07, 0.15, 0.07], r: [180, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.15, 0.32, -0.28], s: [0.07, 0.34, 0.07] },
      { g: 'cone', m: 'claw', b: 'legR', p: [0.15, 0.08, -0.31], s: [0.06, 0.15, 0.06], r: [180, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.15, 0.32, 0.28], s: [0.07, 0.34, 0.07] },
      { g: 'cone', m: 'dark', b: 'legBL', p: [-0.15, 0.08, 0.26], s: [0.06, 0.15, 0.06], r: [180, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.15, 0.32, 0.3], s: [0.08, 0.34, 0.08] },
      { g: 'cone', m: 'dark', b: 'legBR', p: [0.15, 0.08, 0.28], s: [0.06, 0.15, 0.06], r: [180, 0, 0] },
      { g: 'cone', m: 'bone', b: 'body', p: [0, 0.75, 0.08], s: [0.05, 0.11, 0.05], r: [-15, 0, 0], t: 1 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.02, 0.72, 0.26], s: [0.04, 0.1, 0.04], r: [-10, 0, 0], t: 1 },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.07, 0.74, -0.52], s: [0.04, 0.12, 0.04], r: [-40, 0, 15], t: 2 },
      { g: 'cone', m: 'bone', b: 'head', p: [0.07, 0.73, -0.52], s: [0.03, 0.1, 0.03], r: [-40, 0, -15], t: 2 },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.14, 0.66, -0.12], s: [0.05, 0.13, 0.05], r: [0, 0, 35], t: 3 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.14, 0.64, 0.14], s: [0.05, 0.13, 0.05], r: [0, 0, -35], t: 3 },
      { g: 'ball', m: 'glow', b: 'body', p: [-0.1, 0.62, 0.2], s: [0.05, 0.05, 0.05], t: 4 },
      { g: 'ball', m: 'glow', b: 'body', p: [0.12, 0.6, -0.2], s: [0.04, 0.04, 0.04], t: 4 },
    ],
  },

  // brute: a mountain of muscle with a tiny head, uneven shoulders and fists that drag
  ogre: {
    footprint: 0.5,
    gait: 'biped',
    // [C89] Brute model (shoulder plates turn with the arms, no jaw bone - the jaw keys of anim do nothing on it);
    // footprint = 5.2 / 10.5
    model: { file: 'brute', footprint: 0.495 },
    bones: {
      body: { at: [0, 0.4, 0.04], parent: 'root' },
      head: { at: [0, 0.8, -0.12], parent: 'body' },
      jaw: { at: [0, 0.765, -0.18], parent: 'head' },
      armL: { at: [-0.36, 0.74, -0.02], parent: 'body' },
      armR: { at: [0.33, 0.72, 0], parent: 'body' },
      legL: { at: [-0.16, 0.36, 0.06], parent: 'root' },
      legR: { at: [0.16, 0.36, 0.06], parent: 'root' },
    },
    anim: {
      stepShare: 0.4, legSwing: 20, armSwing: 14, bob: 0.025, sway: 6, lean: 6, tailSway: 0,
      human: { twist: 6, headYaw: 0.7, matchStride: true },   // [C119]
      windup: { body: 18, head: 10, jaw: -20, armL: [165, -20], armR: [165, 20] },
      attack: { body: -25, head: -5, jaw: -10, armL: [55, 0], armR: [55, 0] },
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.6, -0.02], s: [0.7, 0.42, 0.5], r: [-12, 0, 4] },
      { g: 'ball', m: 'dark', b: 'body', p: [0, 0.44, -0.08], s: [0.46, 0.26, 0.36] },
      { g: 'ball', m: 'skin', b: 'body', p: [-0.26, 0.78, 0.02], s: [0.3, 0.22, 0.3] },
      { g: 'ball', m: 'skin', b: 'body', p: [0.24, 0.75, 0.04], s: [0.22, 0.18, 0.24] },
      { g: 'box', m: 'bone', b: 'body', p: [-0.22, 0.86, 0.04], s: [0.22, 0.06, 0.2], r: [0, 0, -15] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.82, -0.2], s: [0.16, 0.14, 0.18] },
      { g: 'ball', m: 'glow', b: 'head', p: [-0.035, 0.84, -0.29], s: [0.03, 0.03, 0.03] },
      { g: 'ball', m: 'glow', b: 'head', p: [0.04, 0.835, -0.285], s: [0.025, 0.025, 0.025] },
      { g: 'box', m: 'dark', b: 'jaw', p: [0, 0.77, -0.24], s: [0.14, 0.05, 0.12] },
      { g: 'cone', m: 'claw', b: 'jaw', p: [-0.05, 0.8, -0.3], s: [0.03, 0.08, 0.03], r: [-20, 0, 0], f: 'd' },
      { g: 'cone', m: 'claw', b: 'jaw', p: [0.05, 0.8, -0.3], s: [0.03, 0.08, 0.03], r: [-20, 0, 0], f: 'd' },
      { g: 'cyl', m: 'skin', b: 'armL', p: [-0.4, 0.58, -0.04], s: [0.16, 0.3, 0.16], r: [10, 0, -6] },
      { g: 'ball', m: 'skin', b: 'armL', p: [-0.42, 0.34, -0.08], s: [0.2, 0.26, 0.2] },
      { g: 'ball', m: 'dark', b: 'armL', p: [-0.43, 0.16, -0.1], s: [0.22, 0.16, 0.22] },
      { g: 'cone', m: 'claw', b: 'armL', p: [-0.43, 0.13, -0.22], s: [0.05, 0.1, 0.05], r: [100, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'armR', p: [0.36, 0.57, -0.02], s: [0.13, 0.28, 0.13], r: [10, 0, 6] },
      { g: 'ball', m: 'skin', b: 'armR', p: [0.38, 0.35, -0.06], s: [0.17, 0.24, 0.17] },
      { g: 'ball', m: 'dark', b: 'armR', p: [0.39, 0.18, -0.08], s: [0.19, 0.14, 0.19] },
      { g: 'cone', m: 'claw', b: 'armR', p: [0.39, 0.15, -0.19], s: [0.04, 0.09, 0.04], r: [100, 0, 0], f: 'd' },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.17, 0.22, 0.06], s: [0.16, 0.3, 0.16] },
      { g: 'box', m: 'dark', b: 'legL', p: [-0.17, 0.05, 0], s: [0.18, 0.1, 0.26] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.17, 0.22, 0.06], s: [0.15, 0.28, 0.15] },
      { g: 'box', m: 'dark', b: 'legR', p: [0.17, 0.05, 0.01], s: [0.17, 0.1, 0.24] },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.06, 0.86, 0.18], s: [0.06, 0.16, 0.06], r: [30, 0, 10], t: 1 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.1, 0.83, 0.18], s: [0.06, 0.14, 0.06], r: [35, 0, -10], t: 1 },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.06, 0.9, -0.18], s: [0.04, 0.12, 0.04], r: [-20, 0, 30], t: 2 },
      { g: 'cone', m: 'bone', b: 'head', p: [0.06, 0.9, -0.18], s: [0.04, 0.12, 0.04], r: [-20, 0, -30], t: 2 },
      { g: 'box', m: 'bone', b: 'armL', p: [-0.47, 0.36, -0.08], s: [0.06, 0.2, 0.16], t: 3 },
      { g: 'box', m: 'bone', b: 'armR', p: [0.43, 0.36, -0.06], s: [0.05, 0.18, 0.14], t: 3 },
      { g: 'box', m: 'glow', b: 'body', p: [-0.12, 0.62, -0.26], s: [0.04, 0.2, 0.02], r: [0, 0, 20], t: 4 },
      { g: 'box', m: 'glow', b: 'body', p: [0.14, 0.56, -0.25], s: [0.03, 0.16, 0.02], r: [0, 0, -30], t: 4 },
    ],
  },

  // spitter: an insect-like crawler under a bloated, glowing acid sac; the mouth swells before it spits
  spitter: {
    footprint: 0.45,
    gait: 'animal',   // [C119] was 'quad'
    // [C89] Spitter model: the top of the sac glows (role glow = tier glow, not the green `c` of the part below; it
    // flares to the warn colour in the wind-up) and is the weak spot. The model has a tail bone (the fallback none):
    // it sways a little and in the wind-up turns against the body so it stays on the ground. footprint = 3.4 / 7.5
    model: {
      file: 'spitter', footprint: 0.453,
      anim: { tailSway: 6, windup: { body: 10, head: 30, jaw: -45, tail: -10 } },
    },
    bones: {
      body: { at: [0, 0.45, 0.05], parent: 'root' },
      head: { at: [0, 0.6, -0.22], parent: 'body' },
      jaw: { at: [0, 0.61, -0.38], parent: 'head' },
      legL: { at: [-0.18, 0.42, -0.15], parent: 'root' },
      legR: { at: [0.18, 0.42, -0.15], parent: 'root' },
      legBL: { at: [-0.2, 0.42, 0.22], parent: 'root' },
      legBR: { at: [0.19, 0.42, 0.22], parent: 'root' },
    },
    anim: {
      stepShare: 0.35, legSwing: 26, armSwing: 0, bob: 0.02, sway: 3, lean: 4, tailSway: 0,
      // [C119] a careful insect-like walk only; the sac wobbles behind the steps
      animal: {
        stride: [0.45, 0.45, 0.45], duty: [0.7, 0.7, 0.7], lift: [0.05, 0.05, 0.05], gaitAt: null,
        fold: [-35, -25], toe: [0.06, -0.04], bob: 0.008, roll: 2, yaw: 2, pitch: 0, headNod: 3, headYaw: 0.5,
        tailYaw: 6, tailLift: 0, sac: { bob: 0.012, roll: 2, lag: 0.9 },
      },
      windup: { body: 10, head: 30, jaw: -45 },
      attack: { body: -8, head: -25, jaw: -50 },
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.5, -0.08], s: [0.36, 0.28, 0.36] },
      { g: 'ball', m: 'glow', b: 'body', p: [0.03, 0.68, 0.18], s: [0.42, 0.36, 0.44], f: 'g', c: 0x9cff3a },
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.46, 0.24], s: [0.3, 0.24, 0.32] },
      { g: 'box', m: 'dark', b: 'body', p: [-0.06, 0.6, 0.18], s: [0.03, 0.3, 0.4], r: [0, 0, 15], f: 'd' },
      { g: 'cyl', m: 'skin', b: 'head', p: [0, 0.6, -0.26], s: [0.1, 0.18, 0.1], r: [-50, 0, 0] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.66, -0.36], s: [0.18, 0.16, 0.2] },
      { g: 'ball', m: 'glow', b: 'head', p: [-0.05, 0.71, -0.43], s: [0.035, 0.035, 0.03] },
      { g: 'ball', m: 'glow', b: 'head', p: [0.04, 0.72, -0.44], s: [0.03, 0.03, 0.03] },
      { g: 'ball', m: 'glow', b: 'head', p: [0.0, 0.74, -0.41], s: [0.02, 0.02, 0.02], f: 'd' },
      { g: 'ball', m: 'glow', b: 'jaw', p: [0, 0.62, -0.45], s: [0.08, 0.07, 0.06], f: 'g', c: 0x9cff3a },
      { g: 'box', m: 'dark', b: 'jaw', p: [0, 0.595, -0.41], s: [0.12, 0.04, 0.12] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.25, 0.37, -0.17], s: [0.05, 0.2, 0.05], r: [0, 0, 35] },
      { g: 'cone', m: 'claw', b: 'legL', p: [-0.3, 0.14, -0.19], s: [0.05, 0.28, 0.05], r: [180, 0, -10] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.25, 0.37, -0.17], s: [0.05, 0.2, 0.05], r: [0, 0, -35] },
      { g: 'cone', m: 'claw', b: 'legR', p: [0.3, 0.14, -0.19], s: [0.05, 0.28, 0.05], r: [180, 0, 10] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.27, 0.37, 0.24], s: [0.05, 0.2, 0.05], r: [0, 0, 35] },
      { g: 'cone', m: 'dark', b: 'legBL', p: [-0.32, 0.14, 0.26], s: [0.05, 0.28, 0.05], r: [180, 0, -10] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.26, 0.37, 0.24], s: [0.06, 0.2, 0.06], r: [0, 0, -35] },
      { g: 'cone', m: 'dark', b: 'legBR', p: [0.31, 0.14, 0.26], s: [0.05, 0.28, 0.05], r: [180, 0, 10] },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.1, 0.62, -0.12], s: [0.04, 0.1, 0.04], r: [-20, 0, 25], t: 1 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.1, 0.62, -0.12], s: [0.04, 0.1, 0.04], r: [-20, 0, -25], t: 1 },
      { g: 'cone', m: 'bone', b: 'head', p: [0, 0.76, -0.34], s: [0.04, 0.12, 0.04], r: [-30, 0, 0], t: 2 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.1, 0.86, 0.2], s: [0.05, 0.12, 0.05], r: [10, 0, -20], t: 3 },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.06, 0.86, 0.12], s: [0.05, 0.12, 0.05], r: [-10, 0, 20], t: 3 },
      { g: 'ball', m: 'glow', b: 'body', p: [-0.15, 0.48, 0.28], s: [0.05, 0.05, 0.05], t: 4 },
    ],
  },

  // plasma caster: tall and thin, an elongated skull with a glowing third eye, plasma gathered between its hands
  caster: {
    footprint: 0.38,
    gait: 'biped',
    // [C89] Plasma caster model: stands in an A-pose (arms out, glowing plasma in the palms), third eye on the forehead,
    // no jaw bone (the jaw keys of anim do nothing on it); footprint = 3.2 / 8.5
    model: { file: 'plasma', footprint: 0.376 },
    bones: {
      body: { at: [0, 0.5, 0.02], parent: 'root' },
      head: { at: [0, 0.84, -0.04], parent: 'body' },
      jaw: { at: [0, 0.81, -0.08], parent: 'head' },
      armL: { at: [-0.17, 0.78, 0], parent: 'body' },
      armR: { at: [0.19, 0.77, 0.01], parent: 'body' },
      legL: { at: [-0.08, 0.48, 0.03], parent: 'root' },
      legR: { at: [0.08, 0.48, 0.03], parent: 'root' },
    },
    anim: {
      stepShare: 0.35, legSwing: 20, armSwing: 8, bob: 0.02, sway: 3, lean: 4, tailSway: 0,
      human: { twist: 5, headYaw: 0.7, matchStride: true },   // [C119]
      windup: { body: 8, head: 15, jaw: -20, armL: [90, -25], armR: [90, 25] },
      attack: { body: -10, head: -5, jaw: -30, armL: [100, -10], armR: [100, 10] },
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.66, 0], s: [0.26, 0.3, 0.2], r: [0, 0, -4] },
      { g: 'cone', m: 'dark', b: 'body', p: [0, 0.5, 0.02], s: [0.2, 0.2, 0.18], r: [180, 0, 0] },
      { g: 'ball', m: 'glow', b: 'body', p: [0, 0.62, -0.22], s: [0.1, 0.1, 0.1], f: 'g', c: 0x8a6cff },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.08, 0.8, 0.1], s: [0.04, 0.2, 0.04], r: [30, 0, 15] },
      { g: 'cone', m: 'bone', b: 'body', p: [0.07, 0.82, 0.1], s: [0.04, 0.18, 0.04], r: [25, 0, -20] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.9, -0.04], s: [0.13, 0.18, 0.15], r: [-20, 0, 0] },
      { g: 'cone', m: 'skin', b: 'head', p: [0, 0.95, 0.06], s: [0.08, 0.18, 0.08], r: [70, 0, 0] },
      { g: 'ball', m: 'glow', b: 'head', p: [0, 0.955, -0.11], s: [0.05, 0.05, 0.04], f: 'g' },
      { g: 'ball', m: 'glow', b: 'head', p: [-0.04, 0.89, -0.11], s: [0.025, 0.02, 0.02], f: 'd' },
      { g: 'ball', m: 'glow', b: 'head', p: [0.035, 0.885, -0.11], s: [0.02, 0.02, 0.02], f: 'd' },
      { g: 'box', m: 'dark', b: 'jaw', p: [0, 0.82, -0.09], s: [0.07, 0.04, 0.07] },
      { g: 'cyl', m: 'skin', b: 'armL', p: [-0.2, 0.66, -0.04], s: [0.06, 0.24, 0.06], r: [20, 0, -10] },
      { g: 'cone', m: 'claw', b: 'armL', p: [-0.18, 0.53, -0.12], s: [0.05, 0.1, 0.05], r: [160, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'armR', p: [0.21, 0.65, -0.03], s: [0.055, 0.26, 0.055], r: [25, 0, 12] },
      { g: 'cone', m: 'claw', b: 'armR', p: [0.19, 0.51, -0.12], s: [0.05, 0.11, 0.05], r: [160, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.08, 0.26, 0.03], s: [0.06, 0.46, 0.06] },
      { g: 'box', m: 'dark', b: 'legL', p: [-0.08, 0.03, -0.03], s: [0.08, 0.06, 0.16] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.08, 0.26, 0.03], s: [0.065, 0.46, 0.065] },
      { g: 'box', m: 'dark', b: 'legR', p: [0.08, 0.03, -0.03], s: [0.08, 0.06, 0.16] },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.14, 0.8, 0], s: [0.04, 0.1, 0.04], r: [0, 0, 40], t: 1 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.15, 0.79, 0], s: [0.04, 0.1, 0.04], r: [0, 0, -40], t: 1 },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.05, 1.0, -0.02], s: [0.025, 0.09, 0.025], r: [-10, 0, 25], t: 2 },
      { g: 'cone', m: 'bone', b: 'head', p: [0.05, 1.0, -0.02], s: [0.025, 0.09, 0.025], r: [-10, 0, -25], t: 2 },
      { g: 'cone', m: 'bone', b: 'body', p: [0, 0.78, 0.12], s: [0.05, 0.26, 0.05], r: [35, 0, 0], t: 3 },
      { g: 'box', m: 'glow', b: 'body', p: [0, 0.7, -0.1], s: [0.02, 0.16, 0.02], t: 4 },
      { g: 'box', m: 'glow', b: 'body', p: [-0.06, 0.64, -0.09], s: [0.02, 0.1, 0.02], r: [0, 0, 30], t: 4 },
    ],
  },

  // Tyrant (boss): upright and regal - crowned helm, bone pauldrons, a burning heart in the armoured chest, a talon
  // blade on one arm, a fist on the other, a cape of plates behind
  tyrant: {
    footprint: 0.35,
    gait: 'biped',
    // [C104] Warden model (ground plate cut away; the cape = tail bone, the bone sword in the right hand = armR, the
    // pauldrons sit on the body so they stay on in the 170 deg wind-up; no jaw bone); footprint = 7.6 / 22
    model: { file: 'warden', footprint: 0.345 },
    bones: {
      body: { at: [0, 0.48, 0.02], parent: 'root' },
      head: { at: [0, 0.84, -0.04], parent: 'body' },
      jaw: { at: [0, 0.82, -0.08], parent: 'head' },
      tail: { at: [0, 0.6, 0.14], parent: 'body' },
      armL: { at: [-0.22, 0.78, 0], parent: 'body' },
      armR: { at: [0.22, 0.78, 0], parent: 'body' },
      legL: { at: [-0.1, 0.46, 0.02], parent: 'root' },
      legR: { at: [0.1, 0.46, 0.02], parent: 'root' },
    },
    anim: {
      stepShare: 0.3, legSwing: 16, armSwing: 8, bob: 0.012, sway: 2, lean: 3, tailSway: 4,
      human: { twist: 4, headYaw: 0.7, matchStride: true },   // [C119]
      windup: { body: 16, head: 18, jaw: -25, armL: [170, -25], armR: [170, 25], tail: -10 },
      attack: { body: -24, head: -12, jaw: -15, armL: [60, 0], armR: [60, 0], tail: 15 },
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.68, 0], s: [0.42, 0.3, 0.28] },
      { g: 'ball', m: 'dark', b: 'body', p: [0, 0.54, 0.01], s: [0.28, 0.18, 0.22] },
      { g: 'box', m: 'dark', b: 'body', p: [0, 0.47, 0.02], s: [0.26, 0.08, 0.18] },
      { g: 'box', m: 'bone', b: 'body', p: [0, 0.7, -0.12], s: [0.3, 0.18, 0.04], r: [-8, 0, 0] },
      { g: 'ball', m: 'glow', b: 'body', p: [0, 0.69, -0.145], s: [0.07, 0.07, 0.03], f: 'g' },
      { g: 'ball', m: 'bone', b: 'body', p: [-0.22, 0.8, 0], s: [0.18, 0.12, 0.18] },
      { g: 'ball', m: 'bone', b: 'body', p: [0.22, 0.8, 0], s: [0.18, 0.12, 0.18] },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.27, 0.88, 0], s: [0.04, 0.12, 0.04], r: [0, 0, 25] },
      { g: 'cone', m: 'bone', b: 'body', p: [0.27, 0.88, 0], s: [0.04, 0.12, 0.04], r: [0, 0, -25] },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.08, 0.8, 0.15], s: [0.05, 0.22, 0.05], r: [25, 0, 10], f: 'd' },
      { g: 'cone', m: 'bone', b: 'body', p: [0.08, 0.8, 0.15], s: [0.05, 0.22, 0.05], r: [25, 0, -10], f: 'd' },
      { g: 'cone', m: 'bone', b: 'body', p: [0, 0.84, 0.16], s: [0.05, 0.26, 0.05], r: [20, 0, 0] },
      { g: 'box', m: 'dark', b: 'tail', p: [0, 0.4, 0.17], s: [0.3, 0.4, 0.03], r: [12, 0, 0] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.88, -0.03], s: [0.14, 0.13, 0.15] },
      { g: 'box', m: 'bone', b: 'head', p: [0, 0.87, -0.1], s: [0.1, 0.08, 0.03] },
      { g: 'box', m: 'glow', b: 'head', p: [-0.03, 0.885, -0.117], s: [0.03, 0.012, 0.01] },
      { g: 'box', m: 'glow', b: 'head', p: [0.03, 0.885, -0.117], s: [0.03, 0.012, 0.01] },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.06, 0.96, -0.02], s: [0.025, 0.1, 0.025], r: [-10, 0, 20] },
      { g: 'cone', m: 'bone', b: 'head', p: [0.06, 0.96, -0.02], s: [0.025, 0.1, 0.025], r: [-10, 0, -20] },
      { g: 'cone', m: 'bone', b: 'head', p: [0, 0.985, -0.03], s: [0.025, 0.12, 0.025] },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.1, 0.93, 0], s: [0.02, 0.08, 0.02], r: [0, 0, 45], f: 'd' },
      { g: 'cone', m: 'bone', b: 'head', p: [0.1, 0.93, 0], s: [0.02, 0.08, 0.02], r: [0, 0, -45], f: 'd' },
      { g: 'box', m: 'dark', b: 'jaw', p: [0, 0.82, -0.085], s: [0.08, 0.03, 0.06] },
      { g: 'cyl', m: 'skin', b: 'armL', p: [-0.25, 0.66, 0], s: [0.09, 0.24, 0.09], r: [0, 0, -6] },
      { g: 'cyl', m: 'bone', b: 'armL', p: [-0.26, 0.45, -0.02], s: [0.1, 0.2, 0.1] },
      { g: 'cone', m: 'claw', b: 'armL', p: [-0.26, 0.26, -0.05], s: [0.05, 0.22, 0.05], r: [180, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'armR', p: [0.25, 0.66, 0], s: [0.09, 0.24, 0.09], r: [0, 0, 6] },
      { g: 'cyl', m: 'bone', b: 'armR', p: [0.26, 0.46, -0.02], s: [0.1, 0.18, 0.1] },
      { g: 'ball', m: 'dark', b: 'armR', p: [0.26, 0.34, -0.02], s: [0.11, 0.1, 0.11] },
      { g: 'cone', m: 'claw', b: 'armR', p: [0.26, 0.3, -0.09], s: [0.03, 0.07, 0.03], r: [110, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.1, 0.33, 0.02], s: [0.11, 0.26, 0.11] },
      { g: 'cyl', m: 'bone', b: 'legL', p: [-0.1, 0.14, 0], s: [0.1, 0.18, 0.1] },
      { g: 'box', m: 'dark', b: 'legL', p: [-0.1, 0.03, -0.04], s: [0.11, 0.06, 0.18] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.1, 0.33, 0.02], s: [0.11, 0.26, 0.11] },
      { g: 'cyl', m: 'bone', b: 'legR', p: [0.1, 0.14, 0], s: [0.1, 0.18, 0.1] },
      { g: 'box', m: 'dark', b: 'legR', p: [0.1, 0.03, -0.04], s: [0.11, 0.06, 0.18] },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.04, 0.97, 0.04], s: [0.02, 0.1, 0.02], r: [30, 0, 15], t: 2 },
      { g: 'cone', m: 'bone', b: 'head', p: [0.04, 0.97, 0.04], s: [0.02, 0.1, 0.02], r: [30, 0, -15], t: 2 },
      { g: 'box', m: 'glow', b: 'body', p: [-0.1, 0.62, -0.13], s: [0.02, 0.12, 0.01], r: [0, 0, 20], t: 4 },
      { g: 'box', m: 'glow', b: 'body', p: [0.1, 0.62, -0.13], s: [0.02, 0.12, 0.01], r: [0, 0, -20], t: 4 },
    ],
  },

  // [C104] Overseer (boss of wave 20): tall and gaunt, a spiked crown, long arms ending in chains with hooks. The wind-up
  // throws the right chain up and back, the strike whips it down in front (reach 18 m, narrow arc). The model has no
  // jaw or tail bone; footprint = 6.4 / 24. Bones below = the model's pivots (build_monster.py FAMILIES['overseer']).
  overseer: {
    footprint: 0.27,
    gait: 'biped',
    model: { file: 'overseer', footprint: 0.267 },
    bones: {
      body: { at: [0, 0.5, 0.015], parent: 'root' },
      head: { at: [0, 0.8, 0.025], parent: 'body' },
      armL: { at: [-0.11, 0.71, 0.045], parent: 'body' },
      armR: { at: [0.11, 0.71, 0.045], parent: 'body' },
      legL: { at: [-0.065, 0.48, 0.015], parent: 'root' },
      legR: { at: [0.065, 0.48, 0.015], parent: 'root' },
    },
    anim: {
      stepShare: 0.32, legSwing: 18, armSwing: 10, bob: 0.012, sway: 2, lean: 3, tailSway: 0,
      human: { twist: 5, headYaw: 0.7, matchStride: true },   // [C119]
      windup: { body: 10, head: 10, armL: [-20, -10], armR: [150, 30] },
      attack: { body: -15, head: -5, armL: [10, 0], armR: [40, -10] },
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.66, 0.025], s: [0.22, 0.24, 0.14] },
      { g: 'cone', m: 'dark', b: 'body', p: [0, 0.52, 0.025], s: [0.14, 0.14, 0.11], r: [180, 0, 0] },
      { g: 'ball', m: 'glow', b: 'body', p: [0, 0.66, -0.05], s: [0.04, 0.04, 0.02], f: 'g' },
      { g: 'ball', m: 'dark', b: 'body', p: [-0.12, 0.76, 0.045], s: [0.08, 0.06, 0.08] },
      { g: 'ball', m: 'dark', b: 'body', p: [0.12, 0.76, 0.045], s: [0.08, 0.06, 0.08] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.86, 0.025], s: [0.09, 0.12, 0.1] },
      { g: 'box', m: 'glow', b: 'head', p: [-0.018, 0.885, -0.025], s: [0.02, 0.01, 0.01] },
      { g: 'box', m: 'glow', b: 'head', p: [0.018, 0.885, -0.025], s: [0.02, 0.01, 0.01] },
      { g: 'cone', m: 'bone', b: 'head', p: [0, 0.96, 0.025], s: [0.025, 0.1, 0.025] },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.04, 0.94, 0.025], s: [0.02, 0.08, 0.02], r: [0, 0, 30], f: 'd' },
      { g: 'cone', m: 'bone', b: 'head', p: [0.04, 0.94, 0.025], s: [0.02, 0.08, 0.02], r: [0, 0, -30], f: 'd' },
      { g: 'cyl', m: 'skin', b: 'armL', p: [-0.15, 0.56, 0.035], s: [0.045, 0.3, 0.045], r: [0, 0, -6] },
      { g: 'cyl', m: 'claw', b: 'armL', p: [-0.17, 0.33, 0.035], s: [0.02, 0.18, 0.02] },
      { g: 'cone', m: 'claw', b: 'armL', p: [-0.17, 0.22, 0.035], s: [0.04, 0.06, 0.04], r: [180, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'armR', p: [0.15, 0.56, 0.035], s: [0.045, 0.3, 0.045], r: [0, 0, 6] },
      { g: 'cyl', m: 'claw', b: 'armR', p: [0.17, 0.33, 0.035], s: [0.02, 0.18, 0.02] },
      { g: 'cone', m: 'claw', b: 'armR', p: [0.17, 0.22, 0.035], s: [0.04, 0.06, 0.04], r: [180, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.065, 0.26, 0.015], s: [0.05, 0.46, 0.05] },
      { g: 'box', m: 'bone', b: 'legL', p: [-0.065, 0.02, -0.015], s: [0.06, 0.04, 0.12] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.065, 0.26, 0.015], s: [0.05, 0.46, 0.05] },
      { g: 'box', m: 'bone', b: 'legR', p: [0.065, 0.02, -0.015], s: [0.06, 0.04, 0.12] },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.13, 0.81, 0.045], s: [0.03, 0.08, 0.03], r: [0, 0, 30], t: 1 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.13, 0.81, 0.045], s: [0.03, 0.08, 0.03], r: [0, 0, -30], t: 1 },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.05, 0.98, 0.035], s: [0.02, 0.08, 0.02], r: [-10, 0, 25], t: 2 },
      { g: 'cone', m: 'bone', b: 'head', p: [0.05, 0.98, 0.035], s: [0.02, 0.08, 0.02], r: [-10, 0, -25], t: 2 },
      { g: 'cone', m: 'bone', b: 'body', p: [0, 0.74, 0.115], s: [0.04, 0.14, 0.04], r: [35, 0, 0], t: 3 },
      { g: 'box', m: 'glow', b: 'body', p: [0, 0.58, -0.045], s: [0.015, 0.1, 0.01], t: 4 },
    ],
  },

  // [C104] Colossus (boss of wave 30): a centaur - a round spiked belly on four legs, a horned upper body with a hammer
  // in the right hand and a short tail. The wind-up lifts the hammer high over the head, the strike brings it down in
  // front (area blow, 180 deg arc). The model has no jaw bone; footprint = 8.6 / 21. Bones below = the model's pivots
  // (build_monster.py FAMILIES['colossus']).
  colossus: {
    footprint: 0.41,
    gait: 'animal',   // [C119] was 'quad'
    model: { file: 'colossus', footprint: 0.41 },
    bones: {
      body: { at: [0, 0.4, 0], parent: 'root' },
      head: { at: [0, 0.82, -0.1], parent: 'body' },
      tail: { at: [0, 0.4, 0.5], parent: 'body' },
      armL: { at: [-0.21, 0.76, -0.11], parent: 'body' },
      armR: { at: [0.21, 0.76, -0.11], parent: 'body' },
      legL: { at: [-0.3, 0.26, -0.17], parent: 'root' },
      legR: { at: [0.3, 0.26, -0.17], parent: 'root' },
      legBL: { at: [-0.26, 0.22, 0.25], parent: 'root' },
      legBR: { at: [0.23, 0.22, 0.24], parent: 'root' },
    },
    anim: {
      stepShare: 0.3, legSwing: 14, armSwing: 6, bob: 0.015, sway: 3, lean: 2, tailSway: 6,
      // [C119] reference 30_colossus_chatgpt.png: an upright orc-like torso on four short, thick elephant legs under
      // a huge belly -> a heavy elephant walk: short steps, long ground contact, nearly straight legs (small fold),
      // a rolling belly, the upright torso swings its arms. Re-check on the gait review once the new mesh is built.
      animal: {
        stride: [0.36, 0.36, 0.36], duty: [0.72, 0.72, 0.72], lift: [0.04, 0.04, 0.04], gaitAt: null,
        fold: [-10, -8], toe: [0.04, 0.03], bob: 0.01, roll: 2, yaw: 2, pitch: 0, headNod: 2, headYaw: 0.5,
        tailYaw: 10, tailLift: 0, armSwing: 8,
      },
      windup: { body: 10, head: 10, armL: [40, -20], armR: [160, 15], tail: -10 },
      attack: { body: -18, head: -10, armL: [20, 0], armR: [50, 0], tail: 15 },
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.4, 0.08], s: [0.7, 0.42, 0.72] },
      { g: 'ball', m: 'dark', b: 'body', p: [0, 0.68, -0.1], s: [0.4, 0.3, 0.3] },
      { g: 'ball', m: 'glow', b: 'body', p: [0, 0.7, -0.25], s: [0.05, 0.05, 0.03], f: 'g' },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.3, 0.5, 0.1], s: [0.04, 0.1, 0.04], r: [0, 0, 70], f: 'd' },
      { g: 'cone', m: 'bone', b: 'body', p: [0.3, 0.5, 0.1], s: [0.04, 0.1, 0.04], r: [0, 0, -70], f: 'd' },
      { g: 'cone', m: 'bone', b: 'body', p: [0, 0.6, 0.3], s: [0.04, 0.1, 0.04], r: [40, 0, 0], f: 'd' },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.87, -0.15], s: [0.16, 0.14, 0.16] },
      { g: 'box', m: 'glow', b: 'head', p: [-0.03, 0.87, -0.235], s: [0.03, 0.012, 0.01] },
      { g: 'box', m: 'glow', b: 'head', p: [0.03, 0.87, -0.235], s: [0.03, 0.012, 0.01] },
      { g: 'cone', m: 'bone', b: 'head', p: [-0.08, 0.95, -0.12], s: [0.03, 0.12, 0.03], r: [-10, 0, 35] },
      { g: 'cone', m: 'bone', b: 'head', p: [0.08, 0.95, -0.12], s: [0.03, 0.12, 0.03], r: [-10, 0, -35] },
      { g: 'cone', m: 'skin', b: 'tail', p: [0, 0.42, 0.62], s: [0.06, 0.24, 0.06], r: [70, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'armL', p: [-0.28, 0.66, -0.15], s: [0.09, 0.22, 0.09], r: [0, 0, -15] },
      { g: 'cone', m: 'claw', b: 'armL', p: [-0.33, 0.53, -0.18], s: [0.06, 0.1, 0.06], r: [180, 0, 0] },
      { g: 'cyl', m: 'skin', b: 'armR', p: [0.28, 0.66, -0.15], s: [0.09, 0.22, 0.09], r: [0, 0, 15] },
      { g: 'cyl', m: 'dark', b: 'armR', p: [0.32, 0.62, -0.22], s: [0.025, 0.3, 0.025], r: [-60, 0, 0] },
      { g: 'box', m: 'claw', b: 'armR', p: [0.32, 0.55, -0.36], s: [0.16, 0.12, 0.12] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.3, 0.14, -0.17], s: [0.1, 0.24, 0.1] },
      { g: 'box', m: 'bone', b: 'legL', p: [-0.3, 0.02, -0.19], s: [0.12, 0.04, 0.14] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.3, 0.14, -0.17], s: [0.1, 0.24, 0.1] },
      { g: 'box', m: 'bone', b: 'legR', p: [0.3, 0.02, -0.19], s: [0.12, 0.04, 0.14] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.26, 0.12, 0.25], s: [0.1, 0.22, 0.1] },
      { g: 'box', m: 'bone', b: 'legBL', p: [-0.26, 0.02, 0.23], s: [0.12, 0.04, 0.14] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.23, 0.12, 0.24], s: [0.1, 0.22, 0.1] },
      { g: 'box', m: 'bone', b: 'legBR', p: [0.23, 0.02, 0.22], s: [0.12, 0.04, 0.14] },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.2, 0.8, -0.08], s: [0.04, 0.1, 0.04], r: [0, 0, 30], t: 1 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.2, 0.8, -0.08], s: [0.04, 0.1, 0.04], r: [0, 0, -30], t: 1 },
      { g: 'cone', m: 'bone', b: 'head', p: [0, 0.98, -0.14], s: [0.03, 0.1, 0.03], t: 2 },
      { g: 'cone', m: 'bone', b: 'body', p: [-0.15, 0.6, 0.3], s: [0.05, 0.14, 0.05], r: [30, 0, 20], t: 3 },
      { g: 'cone', m: 'bone', b: 'body', p: [0.15, 0.6, 0.3], s: [0.05, 0.14, 0.05], r: [30, 0, -20], t: 3 },
      { g: 'ball', m: 'glow', b: 'body', p: [-0.2, 0.42, -0.2], s: [0.05, 0.05, 0.04], t: 4 },
      { g: 'ball', m: 'glow', b: 'body', p: [0.2, 0.42, -0.2], s: [0.05, 0.05, 0.04], t: 4 },
    ],
  },

  // ==================================================================================================================
  // [C111] Monster Hunter giants (data/hunter.json monsters.<id>.view.family = the type id). Models from the TripoSR
  // shapes (blender/monsters/hunter_families.py, docs/monster-concepts/hunter/triposr/README.md). Many legs on the 10
  // bones: the legs of a side are grouped into two leg bones (legL / legBL, legR / legBR), gait 'quad' = an alternating
  // insect walk. bones = the model's pivots (models/monsters/<id>.json bones), windup / attack = the build's
  // review_poses (the same poses as blender/monsters/review/<id>_pose_*.png). attack.jaw is open: BITE_HOLD chews by
  // swinging the attack pose (C109), so every Hunter jaw opens over the knocked-down mech. model.footprint = type
  // radius / height (data/hunter.json; the flat skimmer / cragback / hive got a radius ~0.8 x their drawn half-width,
  // user 2026-12-13). anim.leap = the pose in a leap (MonstersView: weight by the flight share, DEFENSE_VIEW.leapInShare
  // / leapOutShare), anim.flap = the drone's wing beat. parts = a crude fallback from the model's part boxes
  // (models/monsters/<id>.json parts; drawn only until the GLB loads). Regenerate all of it after a rebuild:
  // blender/monsters/hunter_wiring.py (docs/notes/c111-hunter-models-1.md).
  // ==================================================================================================================
  // Scythe: the two scythe arms = armL / armR (raised high in the wind-up, slashing down in the attack)
  // [C155] eight jointed legs (docs/notes/c155-scythe.md); bones / parts / animal from blender/monsters/hunter_wiring.py
  scythe: {
    footprint: 0.371,
    gait: 'animal',   // [C155] was 'quad'
    model: { file: 'scythe', footprint: 0.371 },
    bones: {
      body: { at: [0, 0.66, 0.15], parent: 'root' },
      head: { at: [0, 0.8, -0.24], parent: 'body' },
      jaw: { at: [0, 0.84, -0.4], parent: 'head' },
      armL: { at: [-0.14, 0.7, -0.26], parent: 'body' },
      armR: { at: [0.14, 0.7, -0.26], parent: 'body' },
      legL: { at: [-0.18, 0.61, -0.12], parent: 'root' },
      legR: { at: [0.18, 0.61, -0.12], parent: 'root' },
      legML: { at: [-0.18, 0.59, 0.12], parent: 'root' },
      legMR: { at: [0.18, 0.59, 0.12], parent: 'root' },
      legNL: { at: [-0.17, 0.58, 0.39], parent: 'root' },
      legNR: { at: [0.17, 0.58, 0.39], parent: 'root' },
      legBL: { at: [-0.15, 0.58, 0.65], parent: 'root' },
      legBR: { at: [0.15, 0.58, 0.65], parent: 'root' },
      shinL: { at: [-0.35, 0.44, -0.17], parent: 'legL' },
      shinR: { at: [0.35, 0.44, -0.17], parent: 'legR' },
      shinML: { at: [-0.37, 0.44, 0.11], parent: 'legML' },
      shinMR: { at: [0.37, 0.44, 0.11], parent: 'legMR' },
      shinNL: { at: [-0.33, 0.42, 0.41], parent: 'legNL' },
      shinNR: { at: [0.33, 0.42, 0.41], parent: 'legNR' },
      shinBL: { at: [-0.32, 0.44, 0.69], parent: 'legBL' },
      shinBR: { at: [0.32, 0.44, 0.69], parent: 'legBR' },
    },
    anim: {
      stepShare: 0.26, legSwing: 16, armSwing: 10, bob: 0.01, sway: 2, lean: 4, tailSway: 0,
      animal: {   // = the family's 'animal' in blender/monsters/hunter_families.py
        gait: 'wave8', stride: 0.4, duty: 0.75, lift: 0.09,
        legs: { F: { style: 'spider' }, M: { style: 'spider' }, N: { style: 'spider' }, B: { style: 'spider' } },
        bob: 0.006, roll: 1.2, yaw: 2, headNod: 0, headYaw: -0.5, armSwing: 5, weight: 0.6,
      },
      windup: { body: 12, head: 14, jaw: -22, armL: [85, -12], armR: [85, 12] },
      attack: { body: -8, head: -14, jaw: 10, armL: [22, 12], armR: [22, -12] },
      leap: { head: 8, jaw: -20, armL: [55, -6], armR: [55, 6] },
      // [C158] key poses of its own moves (docs/notes/c158-monster-moves.md), tuned to the C155 jaws (wide open at rest: -26 .. +12)
      bite: [{ at: 0.6, low: 0.1, body: 10, head: 12, jaw: -16, armL: [70, -14], armR: [70, 14] }, { at: 1, low: 0.15, body: 12, head: 15, jaw: -26, armL: [88, -16], armR: [88, 16] },
        { at: 1.5, fwd: 0.05, body: -8, head: -16, jaw: -26, armL: [28, 8], armR: [28, -8] }, { at: 1.9, fwd: 0.07, body: -9, head: -16, jaw: 11, armL: [22, 14], armR: [22, -14], hard: true },
        { at: 2.3, fwd: 0.04, body: -6, head: [-10, 0, 8], jaw: 10, armL: [20, 12], armR: [20, -12] }],
      hold: [{ at: 0, body: -8, head: -15, jaw: -22, armL: [36, 8], armR: [36, -8] }, { at: 0.35, body: -9, head: [-14, 0, 5], jaw: 7, armL: [28, 13], armR: [28, -13] },
        { at: 0.6, body: -8, head: [-12, 0, -5], jaw: 4, armL: [31, 11], armR: [31, -11] }],
      ranged: [{ at: 0.5, body: 10, head: 10, jaw: -10, armL: [50, -16], armR: [50, 16] }, { at: 1, body: 16, head: 13, jaw: -18, armL: [72, -22], armR: [72, 22] },
        { at: 1.4, body: -7, head: -8, jaw: -26, armL: [40, -24], armR: [40, 24], hard: true }, { at: 2, body: -4, head: -4, jaw: -16, armL: [34, -18], armR: [34, 18] }],
      death: [{ at: 0.08, body: [8, -4], head: 14, jaw: -26, armL: [60, -12], armR: [45, 12] },
        { at: 0.2, low: 0.3, limp: 0.1, body: [-10, 5], head: 6, jaw: -22, armL: [70, -8], armR: [60, 8] },
        { at: 0.31, low: 0.62, limp: 0.3, spread: 0.4, body: [4, -7], head: -8, jaw: -18, armL: [40, 10], armR: [62, -4] },
        { at: 0.42, low: 1, limp: 0.8, spread: 1, body: [-2, 10], head: [-12, 8], jaw: -14, armL: [6, 14], armR: [10, -12], hard: true },
        { at: 0.47, low: 0.94, limp: 0.85, spread: 1, body: [-1, 8], head: [-9, 7], jaw: -20, armL: [8, 14], armR: [12, -12] },
        { at: 0.55, low: 1, limp: 1, spread: 1, body: [-2, 10], head: [-12, 10], jaw: -16, armL: [4, 14], armR: [8, -12] }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.76, 0.25], s: [0.44, 0.52, 1.32] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.87, -0.44], s: [0.29, 0.35, 0.58] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.71, -0.58], s: [0.3, 0.37, 0.35] },
      { g: 'ball', m: 'skin', b: 'armL', p: [-0.24, 0.42, -0.49], s: [0.32, 0.68, 0.55] },
      { g: 'ball', m: 'skin', b: 'armR', p: [0.24, 0.42, -0.49], s: [0.32, 0.68, 0.55] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.26, 0.53, -0.14], s: [0.3, 0.3, 0.14] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.26, 0.53, -0.14], s: [0.3, 0.3, 0.14] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.26, 0.52, 0.11], s: [0.32, 0.28, 0.1] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.26, 0.52, 0.11], s: [0.32, 0.28, 0.1] },
      { g: 'cyl', m: 'skin', b: 'legNL', p: [-0.24, 0.5, 0.4], s: [0.29, 0.28, 0.11] },
      { g: 'cyl', m: 'skin', b: 'legNR', p: [0.24, 0.5, 0.4], s: [0.29, 0.28, 0.11] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.23, 0.51, 0.67], s: [0.29, 0.27, 0.13] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.23, 0.51, 0.67], s: [0.29, 0.27, 0.13] },
      { g: 'ball', m: 'skin', b: 'shinL', p: [-0.41, 0.24, -0.19], s: [0.15, 0.47, 0.13] },
      { g: 'ball', m: 'skin', b: 'shinR', p: [0.41, 0.24, -0.19], s: [0.15, 0.47, 0.13] },
      { g: 'ball', m: 'skin', b: 'shinML', p: [-0.44, 0.24, 0.1], s: [0.18, 0.47, 0.12] },
      { g: 'ball', m: 'skin', b: 'shinMR', p: [0.44, 0.24, 0.1], s: [0.18, 0.47, 0.12] },
      { g: 'ball', m: 'skin', b: 'shinNL', p: [-0.39, 0.23, 0.42], s: [0.14, 0.45, 0.12] },
      { g: 'ball', m: 'skin', b: 'shinNR', p: [0.39, 0.23, 0.42], s: [0.14, 0.45, 0.12] },
      { g: 'ball', m: 'skin', b: 'shinBL', p: [-0.38, 0.24, 0.71], s: [0.15, 0.46, 0.11] },
      { g: 'ball', m: 'skin', b: 'shinBR', p: [0.38, 0.24, 0.71], s: [0.15, 0.46, 0.11] },
      { g: 'ball', m: 'glow', b: 'head', p: [0, 0.82, -0.59], s: [0.2, 0.21, 0.23], f: 'g' },
    ],
  },

  // Twinmaw [C154] (docs/notes/c154-twinmaw.md): head A (tusks) = neck + head + jaw, head B (round maw, no jaw) = neck2 +
  // head2; six jointed legs (tripod). C112 (each head holds a mech) builds on it.
  twinmaw: {
    footprint: 0.375,
    gait: 'animal',   // [C154] was 'quad'
    model: { file: 'twinmaw', footprint: 0.375 },
    bones: {
      body: { at: [0, 0.42, 0.05], parent: 'root' },
      neck: { at: [0.08, 0.6, -0.34], parent: 'body' },
      head: { at: [0.17, 0.88, -0.42], parent: 'neck' },
      jaw: { at: [0.2, 0.8, -0.58], parent: 'head' },
      neck2: { at: [-0.08, 0.6, -0.34], parent: 'body' },
      head2: { at: [-0.21, 0.87, -0.37], parent: 'neck2' },
      tail: { at: [0, 0.41, 0.42], parent: 'body' },
      tail2: { at: [0, 0.36, 0.72], parent: 'tail' },
      tail3: { at: [0, 0.34, 1], parent: 'tail2' },
      legL: { at: [-0.15, 0.42, -0.28], parent: 'root' },
      legR: { at: [0.15, 0.42, -0.28], parent: 'root' },
      legML: { at: [-0.15, 0.42, -0.01], parent: 'root' },
      legMR: { at: [0.15, 0.42, -0.01], parent: 'root' },
      legBL: { at: [-0.14, 0.41, 0.18], parent: 'root' },
      legBR: { at: [0.14, 0.41, 0.18], parent: 'root' },
      shinL: { at: [-0.2, 0.24, -0.34], parent: 'legL' },
      shinR: { at: [0.2, 0.24, -0.34], parent: 'legR' },
      shinML: { at: [-0.21, 0.26, -0.03], parent: 'legML' },
      shinMR: { at: [0.21, 0.26, -0.03], parent: 'legMR' },
      shinBL: { at: [-0.2, 0.27, 0.28], parent: 'legBL' },
      shinBR: { at: [0.2, 0.27, 0.28], parent: 'legBR' },
      pawL: { at: [-0.23, 0.1, -0.45], parent: 'shinL' },
      pawR: { at: [0.23, 0.1, -0.45], parent: 'shinR' },
      pawML: { at: [-0.26, 0.1, 0.02], parent: 'shinML' },
      pawMR: { at: [0.26, 0.1, 0.02], parent: 'shinMR' },
      pawBL: { at: [-0.25, 0.11, 0.47], parent: 'shinBL' },
      pawBR: { at: [0.25, 0.11, 0.47], parent: 'shinBR' },
    },
    anim: {
      stepShare: 0.28, legSwing: 20, armSwing: 0, bob: 0.012, sway: 3, lean: 3, tailSway: 8,
      animal: {   // = the family's 'animal' in blender/monsters/hunter_families.py
        gait: 'tripod', stride: 0.2, duty: 0.62, lift: 0.05, fold: [-38, -30], toe: [0.07, 0.07],
        legs: { F: { style: 'mammal' }, M: { style: 'mammal' }, B: { style: 'mammal' } },
        bob: 0.01, roll: 2, yaw: 2.5, headNod: 3, headYaw: 0.5, tailYaw: 9,
        breath: 0.008,   // [C158] two thirds of the usual: the long neck carries the head's weak spot up and down with it (C157)
      },
      windup: { body: 6, neck: 14, head: 14, jaw: -28, neck2: 14, head2: 10, tail: 8 },
      attack: { body: -6, neck: -22, head: -10, jaw: -10, neck2: -22, head2: -8, tail: -6 },
      leap: { neck: 6, head: 6, jaw: -26, neck2: 6, tail: 10 },
      death: { body: -8, neck: [-72, -8], head: [-9, 14], jaw: -20, neck2: [-112, 12], head2: [0, 15], tail: 26, tail2: -6, tail3: -5 },   // [X, Z] deg: both heads and the tail tip on the ground
      deathFall: { roll: 12, pitch: 4, sink: 0.04 },
      // [C158] key poses of its own moves, trial values (docs/notes/c158-monster-moves.md); sig = the second head's bite
      bite: [{ at: 0.6, body: 5, neck: 14, head: 12, jaw: -22, neck2: 6, head2: 6, tail: -3 }, { at: 1, body: 6, neck: 18, head: 16, jaw: -32, neck2: 10, head2: 10, tail: -4 },
        { at: 1.5, body: -5, neck: -22, head: -8, jaw: -30, neck2: 12, head2: 10, tail: -4 }, { at: 1.85, body: -6, neck: -24, head: -10, jaw: -3, neck2: 4, head2: 6, tail: -6, hard: true },
        { at: 2.25, body: -4, neck: [-12, 0, 12], head: [-4, 6], jaw: -4, neck2: -18, head2: -8 }, { at: 2.55, body: -2, neck: [-8, 0, -8], head: [-2, -4], jaw: -6, neck2: -10, head2: -4 }],
      hold: [{ at: 0, body: -6, neck: -22, head: -10, jaw: -26, neck2: -8, head2: -2 }, { at: 0.25, body: -6, neck: [-22, 0, 5], head: [-10, 4], jaw: -6, neck2: -14, head2: -6 },
        { at: 0.5, body: -5, neck: [-20, 0, -4], head: [-8, -3], jaw: -10, neck2: -24, head2: -10 }, { at: 0.75, body: -6, neck: -20, head: -8, jaw: -18, neck2: [-22, 0, 6], head2: -8 }],
      ranged: [{ at: 0.6, body: 6, neck: 14, head: 12, jaw: -8, neck2: 14, head2: 10, tail: -5 }, { at: 1, body: 10, neck: 22, head: 18, jaw: -14, neck2: 22, head2: 14, tail: -8 },
        { at: 1.4, body: -4, neck: -16, head: 4, jaw: -36, neck2: -18, head2: 4, tail: -4, hard: true }, { at: 2, body: -4, neck: [-14, 0, 4], head: 2, jaw: -32, neck2: [-16, 0, -4], head2: 2 },
        { at: 2.4, body: -2, neck: [-9, 0, -3], head: 1, jaw: -20, neck2: [-10, 0, 3], head2: 1 }],
      sig: [{ at: 1, neck2: [16, 0, 4], head2: 14 }, { at: 1.6, neck2: -26, head2: -12, hard: true }, { at: 2, neck2: -22, head2: -10 }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.45, 0.03], s: [0.41, 0.43, 0.97] },
      { g: 'ball', m: 'skin', b: 'neck', p: [0.11, 0.72, -0.37], s: [0.27, 0.46, 0.22] },
      { g: 'ball', m: 'skin', b: 'head', p: [0.2, 0.81, -0.55], s: [0.23, 0.4, 0.36] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0.22, 0.77, -0.63], s: [0.15, 0.1, 0.15] },
      { g: 'ball', m: 'skin', b: 'neck2', p: [-0.12, 0.72, -0.36], s: [0.28, 0.45, 0.19] },
      { g: 'ball', m: 'skin', b: 'head2', p: [-0.28, 0.88, -0.39], s: [0.19, 0.15, 0.17] },
      { g: 'ball', m: 'skin', b: 'tail', p: [0, 0.38, 0.83], s: [0.21, 0.26, 0.97] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.2, 0.25, -0.39], s: [0.3, 0.5, 0.4] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.2, 0.25, -0.39], s: [0.3, 0.5, 0.4] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.21, 0.25, -0.02], s: [0.31, 0.49, 0.24] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.21, 0.25, -0.02], s: [0.31, 0.49, 0.24] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.19, 0.24, 0.32], s: [0.3, 0.48, 0.43] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.19, 0.24, 0.32], s: [0.3, 0.48, 0.43] },
      { g: 'ball', m: 'glow', b: 'head', p: [0.2, 0.92, -0.62], s: [0.17, 0.13, 0.17], f: 'g' },
      { g: 'ball', m: 'glow', b: 'body', p: [0, 0.56, -0.41], s: [0.14, 0.14, 0.08], f: 'g' },
    ],
  },

  // [C154] Skimmer: a flat armoured ray on eight crab legs, each with its own shin; head = eye stalks + upper teeth, jaw = the
  // shovel of the lower jaw, tail in three links. From blender/monsters/hunter_families.py (hunter_wiring.py)
  skimmer: {
    footprint: 0.794,
    gait: 'animal',
    model: { file: 'skimmer', footprint: 0.794 },
    bones: {
      body: { at: [0, 0.45, 0], parent: 'root' },
      head: { at: [0, 0.5, -0.38], parent: 'body' },
      jaw: { at: [0, 0.33, -0.36], parent: 'head' },
      tail: { at: [0, 0.8, 0.41], parent: 'body' },
      tail2: { at: [0, 0.96, 0.82], parent: 'tail' },
      tail3: { at: [0, 0.88, 1.46], parent: 'tail2' },
      legL: { at: [-0.44, 0.29, -0.3], parent: 'root' },
      legR: { at: [0.44, 0.29, -0.3], parent: 'root' },
      legML: { at: [-0.44, 0.29, -0.12], parent: 'root' },
      legMR: { at: [0.44, 0.29, -0.12], parent: 'root' },
      legNL: { at: [-0.44, 0.29, 0.29], parent: 'root' },
      legNR: { at: [0.44, 0.29, 0.29], parent: 'root' },
      legBL: { at: [-0.38, 0.29, 0.46], parent: 'root' },
      legBR: { at: [0.38, 0.29, 0.46], parent: 'root' },
      shinL: { at: [-0.72, 0.3, -0.51], parent: 'legL' },
      shinR: { at: [0.72, 0.3, -0.51], parent: 'legR' },
      shinML: { at: [-0.76, 0.29, -0.13], parent: 'legML' },
      shinMR: { at: [0.76, 0.29, -0.13], parent: 'legMR' },
      shinNL: { at: [-0.72, 0.29, 0.38], parent: 'legNL' },
      shinNR: { at: [0.72, 0.29, 0.38], parent: 'legNR' },
      shinBL: { at: [-0.61, 0.29, 0.62], parent: 'legBL' },
      shinBR: { at: [0.61, 0.29, 0.62], parent: 'legBR' },
    },
    anim: {
      stepShare: 0.24, legSwing: 18, armSwing: 0, bob: 0.008, sway: 2, lean: 2, tailSway: 10,
      animal: {
        gait: 'wave8',
        stride: 0.22,
        duty: 0.7,
        lift: 0.06,
        legs: { F: { style: 'sprawl' }, M: { style: 'sprawl' }, N: { style: 'sprawl' }, B: { style: 'sprawl' } },
        bob: 0.008,
        roll: 1.4,
        yaw: 1.6,
        headNod: 0,
        headYaw: 0,
        tailYaw: 10,
        weight: 0.7,
      },
      windup: { body: 6, jaw: -24, tail: -10, tail2: -10, tail3: -8 },
      attack: { body: -4, jaw: -10, tail: 10, tail2: 8, tail3: 8 },
      leap: { body: 2, jaw: -20, tail: 14, tail2: -8, tail3: -8 },
      // [C158] key poses of its own moves, trial values (docs/notes/c158-monster-moves.md); sig = the tail strike, from its right to its left
      bite: [{ at: 0.6, low: 0.1, body: 5, head: 6, jaw: -22, tail: -8, tail2: -6 }, { at: 1, low: 0.16, body: 7, head: 10, jaw: -32, tail: -12, tail2: -10, tail3: -8 },
        { at: 1.5, body: -4, head: 8, jaw: -30, tail: 8, tail2: 6, tail3: 6 }, { at: 1.8, body: -5, head: -4, jaw: 2, tail: 10, tail2: 8, tail3: 8, hard: true }, { at: 2.3, body: [-3, 3], head: -2, jaw: 0, tail: 5 }],
      hold: [{ at: 0, body: -4, jaw: -22, tail: 8 }, { at: 0.35, body: [-5, 2], jaw: -3, tail: [10, 0, 6] }, { at: 0.65, body: [-4, -2], jaw: -8, tail: [9, 0, -6] }],
      ranged: [{ at: 0.5, low: 0.14, body: 3, jaw: -6, tail: [-14, 0, 5], tail2: -10, tail3: -12 }, { at: 1, low: 0.3, body: 6, jaw: -18, tail: [-24, 0, -4], tail2: -18, tail3: -20 },
        { at: 1.4, low: 0.02, body: -4, jaw: -28, tail: 10, tail2: 12, tail3: 14, hard: true }, { at: 2, body: -3, jaw: -20, tail: 6, tail2: 6, tail3: 6 }],
      sig: [{ at: 0.55, low: 0.08, body: [2, -3, -4], jaw: -10, tail: [-16, 0, 22], tail2: [-12, 0, 18], tail3: [-10, 0, 14] },
        { at: 1, low: 0.12, body: [3, -5, -6], jaw: -14, tail: [-20, 0, 36], tail2: [-12, 0, 32], tail3: [-10, 0, 28] },
        { at: 1.5, low: 0.04, body: [0, 0, 0], jaw: -10, tail: [6, 0, 0], tail2: [6, 0, 2], tail3: [4, 0, 6] },
        { at: 2, body: [-2, 5, 6], jaw: -6, tail: [8, 0, -36], tail2: [4, 0, -32], tail3: [4, 0, -28] },
        { at: 2.35, body: [-1, 2, 2], tail: [2, 0, -22], tail2: [0, 0, -22], tail3: [0, 0, -22] }, { at: 3 }],
      death: [{ at: 0.08, body: [5, 3], head: -4, jaw: -24, tail: [-18, 0, 10], tail2: -14, tail3: -10 }, { at: 0.2, low: 0.3, spread: 0.4, body: [3, -5], head: 4, jaw: -18, tail: [-14, 0, -8], tail2: -10, tail3: -14 },
        { at: 0.34, low: 1, limp: 0.35, spread: 1.2, body: [0, 4], head: -6, jaw: 8, tail: [16, 0, 4], tail2: 0, hard: true }, { at: 0.39, low: 0.8, limp: 0.45, spread: 1.2, body: [1, 2], head: -2, jaw: 0, tail: [28, 0, 4] },
        { at: 0.46, low: 1, limp: 0.9, spread: 1.3, body: [0, 9], head: -6, jaw: 10, tail: [56, 0, 4], tail2: [0, 0, 4] },
        // firm: the head does not sink by limp (its eyes on stalks would go through the lip into the mouth); tail: down over the edge of the back
        { at: 0.56, low: 1, limp: 1, spread: 1.35, body: [0, 10], head: -6, jaw: 10, tail: [72, 0, 4], tail2: [0, 0, 6], tail3: [0, 0, 8], firm: ['head'] }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.49, 0.04], s: [2.17, 0.63, 1.63] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.6, -0.63], s: [1.32, 0.44, 0.23] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.35, -0.53], s: [1.49, 0.29, 0.45] },
      { g: 'ball', m: 'skin', b: 'tail', p: [0, 0.76, 1.13], s: [0.26, 0.48, 1.77] },
      { g: 'ball', m: 'skin', b: 'tail2', p: [0, 0.88, 1.34], s: [0.07, 0.24, 0.47] },
      { g: 'ball', m: 'skin', b: 'tail3', p: [0, 0.77, 1.72], s: [0.07, 0.38, 0.51] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.62, 0.2, -0.41], s: [0.52, 0.4, 0.41] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.62, 0.2, -0.41], s: [0.52, 0.4, 0.41] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.64, 0.2, -0.13], s: [0.54, 0.39, 0.16] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.64, 0.2, -0.13], s: [0.54, 0.39, 0.16] },
      { g: 'cyl', m: 'skin', b: 'legNL', p: [-0.63, 0.2, 0.33], s: [0.52, 0.39, 0.22] },
      { g: 'cyl', m: 'skin', b: 'legNR', p: [0.63, 0.2, 0.33], s: [0.52, 0.39, 0.22] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.53, 0.2, 0.54], s: [0.5, 0.39, 0.38] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.53, 0.2, 0.54], s: [0.5, 0.39, 0.38] },
      { g: 'ball', m: 'glow', b: 'jaw', p: [0, 0.39, -0.65], s: [0.4, 0.18, 0.17], f: 'g' },
    ],
  },

  // Cragback: a rock shell with crystals on top; head / jaw = the front lump with the mouth, no tail
  cragback: {   // [C154] eight jointed legs, stone plates, crystals (docs/notes/c154-cragback.md)
    footprint: 0.705,
    gait: 'animal',   // [C154] was 'quad'
    model: { file: 'cragback', footprint: 0.705 },
    bones: {
      body: { at: [0, 0.3, 0.02], parent: 'root' },
      head: { at: [0, 0.31, -0.66], parent: 'body' },
      jaw: { at: [0, 0.24, -0.68], parent: 'head' },
      legL: { at: [-0.38, 0.27, -0.74], parent: 'root' },
      legR: { at: [0.38, 0.27, -0.74], parent: 'root' },
      legML: { at: [-0.55, 0.27, -0.3], parent: 'root' },
      legMR: { at: [0.55, 0.27, -0.3], parent: 'root' },
      legNL: { at: [-0.55, 0.27, 0.29], parent: 'root' },
      legNR: { at: [0.55, 0.27, 0.29], parent: 'root' },
      legBL: { at: [-0.38, 0.27, 0.79], parent: 'root' },
      legBR: { at: [0.38, 0.27, 0.79], parent: 'root' },
      shinL: { at: [-0.41, 0.17, -0.74], parent: 'legL' },
      shinR: { at: [0.41, 0.17, -0.74], parent: 'legR' },
      shinML: { at: [-0.61, 0.17, -0.34], parent: 'legML' },
      shinMR: { at: [0.61, 0.17, -0.34], parent: 'legMR' },
      shinNL: { at: [-0.6, 0.17, 0.26], parent: 'legNL' },
      shinNR: { at: [0.6, 0.17, 0.26], parent: 'legNR' },
      shinBL: { at: [-0.42, 0.17, 0.79], parent: 'legBL' },
      shinBR: { at: [0.42, 0.17, 0.79], parent: 'legBR' },
      pawL: { at: [-0.42, 0.07, -0.81], parent: 'shinL' },
      pawR: { at: [0.42, 0.07, -0.81], parent: 'shinR' },
      pawML: { at: [-0.63, 0.07, -0.32], parent: 'shinML' },
      pawMR: { at: [0.63, 0.07, -0.32], parent: 'shinMR' },
      pawNL: { at: [-0.63, 0.07, 0.3], parent: 'shinNL' },
      pawNR: { at: [0.63, 0.07, 0.3], parent: 'shinNR' },
      pawBL: { at: [-0.43, 0.07, 0.85], parent: 'shinBL' },
      pawBR: { at: [0.43, 0.07, 0.85], parent: 'shinBR' },
    },
    anim: {
      stepShare: 0.22, legSwing: 16, armSwing: 0, bob: 0.006, sway: 2, lean: 2, tailSway: 0,
      animal: {   // = the family's 'animal' in blender/monsters/hunter_families.py
        gait: 'wave8', stride: 0.14, duty: 0.75, lift: 0.032, fold: [-16, -14], toe: [0.02, 0.02],
        legs: { F: { style: 'mammal' }, M: { style: 'mammal' }, N: { style: 'mammal' }, B: { style: 'mammal' } },
        // headNod 0: it runs at the beat of the footfalls (8 a cycle) and looked like pecking; the head sways once a cycle instead
        bob: 0.003, roll: 1.8, yaw: 2.2, headNod: 0, headYaw: -0.6, weight: 1,
      },
      // [C156] the ball of the signature 'roll' (monsterCurl.js), measured on cragback.glb; shell = half length and height WITHOUT the crystals
      curl: { center: [0.3, 0.085], radius: 0.55, shell: [0.95, 0.56], legs: 1, head: 0, jaw: 0 },
      windup: { body: 5, head: 12, jaw: -24 },
      attack: { body: -2, head: -3, jaw: -5 },   // deeper = the chin goes into the ground
      leap: { head: 8, jaw: -22 },
      death: { body: 2, head: [3, 9], jaw: [-5, 4] },   // [X, Z] deg; the body sinks by deathKnee, the chin must not go under
      deathFall: { roll: 9, pitch: 2, sink: 0.02 },
      // [C158] key poses of its own moves, trial values (docs/notes/c158-monster-moves.md); the roll has its own code (C156)
      bite: [{ at: 0.6, body: 2, head: 11, jaw: -16 }, { at: 1, body: 3, head: 17, jaw: -28 }, { at: 1.5, body: 1, head: 12, jaw: -20 }, { at: 1.95, body: 0, head: 4, jaw: -2, hard: true },
        { at: 2.3, body: [1, 1], head: [5, 4, 4], jaw: -1 }, { at: 2.6, head: [5, -3, -3], jaw: -2 }],
      hold: [{ at: 0, body: 0, head: 15, jaw: -14 }, { at: 0.45, body: 0, head: [11, 3], jaw: -2 }, { at: 0.75, body: 0, head: [13, -3], jaw: -6 }],
      ranged: [{ at: 0.5, body: [0, 1, 5], head: 9, jaw: -6 }, { at: 1, body: [0, 1, 8], head: 14, jaw: -10 },
        { at: 1.4, body: [2, -1, -7], head: 7, jaw: -22, hard: true }, { at: 2, body: [1, -1, -4], head: 5, jaw: -14 }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.52, 0.09], s: [1.41, 0.96, 1.97] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.3, -0.81], s: [0.54, 0.31, 0.49] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.15, -0.78], s: [0.51, 0.22, 0.45] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.42, 0.15, -0.81], s: [0.27, 0.3, 0.32] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.42, 0.15, -0.81], s: [0.27, 0.3, 0.32] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.61, 0.17, -0.33], s: [0.32, 0.33, 0.27] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.61, 0.17, -0.33], s: [0.32, 0.33, 0.27] },
      { g: 'cyl', m: 'skin', b: 'legNL', p: [-0.6, 0.18, 0.29], s: [0.31, 0.35, 0.3] },
      { g: 'cyl', m: 'skin', b: 'legNR', p: [0.6, 0.18, 0.29], s: [0.31, 0.35, 0.3] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.43, 0.15, 0.85], s: [0.27, 0.31, 0.3] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.43, 0.15, 0.85], s: [0.27, 0.31, 0.3] },
      { g: 'ball', m: 'skin', b: 'pawL', p: [-0.43, 0.04, -0.88], s: [0.24, 0.07, 0.21] },
      { g: 'ball', m: 'skin', b: 'pawR', p: [0.43, 0.04, -0.88], s: [0.24, 0.07, 0.21] },
      { g: 'ball', m: 'skin', b: 'pawML', p: [-0.65, 0.04, -0.35], s: [0.24, 0.07, 0.24] },
      { g: 'ball', m: 'skin', b: 'pawMR', p: [0.65, 0.04, -0.35], s: [0.24, 0.07, 0.24] },
      { g: 'ball', m: 'skin', b: 'pawNL', p: [-0.69, 0.04, 0.26], s: [0.16, 0.07, 0.25] },
      { g: 'ball', m: 'skin', b: 'pawNR', p: [0.69, 0.04, 0.26], s: [0.16, 0.07, 0.25] },
      { g: 'ball', m: 'skin', b: 'pawBL', p: [-0.46, 0.04, 0.9], s: [0.23, 0.07, 0.22] },
      { g: 'ball', m: 'skin', b: 'pawBR', p: [0.46, 0.04, 0.9], s: [0.23, 0.07, 0.22] },
      { g: 'ball', m: 'glow', b: 'body', p: [0.04, 0.92, 0.09], s: [0.28, 0.13, 0.35], f: 'g' },
    ],
  },

  // [C154] Hive: a glowing comb on eight jointed spider legs, head = the bone hood with the fangs over it, no jaw and no eyes
  // (docs/notes/c154-hive.md). From blender/monsters/hunter_families.py (hunter_wiring.py)
  hive: {
    footprint: 0.65,
    gait: 'animal',
    model: { file: 'hive', footprint: 0.65 },
    bones: {
      body: { at: [0, 0.45, 0.03], parent: 'root' },
      head: { at: [0, 0.84, -0.13], parent: 'body' },
      legL: { at: [-0.24, 0.33, -0.43], parent: 'root' },
      legR: { at: [0.24, 0.33, -0.43], parent: 'root' },
      legML: { at: [-0.43, 0.31, -0.15], parent: 'root' },
      legMR: { at: [0.43, 0.31, -0.15], parent: 'root' },
      legNL: { at: [-0.43, 0.3, 0.14], parent: 'root' },
      legNR: { at: [0.43, 0.3, 0.14], parent: 'root' },
      legBL: { at: [-0.24, 0.33, 0.45], parent: 'root' },
      legBR: { at: [0.24, 0.33, 0.45], parent: 'root' },
      shinL: { at: [-0.29, 0.37, -0.59], parent: 'legL' },
      shinR: { at: [0.29, 0.37, -0.59], parent: 'legR' },
      shinML: { at: [-0.59, 0.36, -0.2], parent: 'legML' },
      shinMR: { at: [0.59, 0.36, -0.2], parent: 'legMR' },
      shinNL: { at: [-0.6, 0.36, 0.15], parent: 'legNL' },
      shinNR: { at: [0.6, 0.36, 0.15], parent: 'legNR' },
      shinBL: { at: [-0.29, 0.36, 0.6], parent: 'legBL' },
      shinBR: { at: [0.29, 0.36, 0.6], parent: 'legBR' },
    },
    anim: {
      stepShare: 0.22, legSwing: 16, armSwing: 0, bob: 0.008, sway: 2, lean: 2, tailSway: 0,
      animal: {
        gait: 'wave8',
        stride: 0.2,
        duty: 0.72,
        lift: 0.06,
        legs: { F: { style: 'sprawl' }, M: { style: 'sprawl' }, N: { style: 'sprawl' }, B: { style: 'sprawl' } },
        bob: 0.008,
        roll: 2,
        yaw: 1.6,
        headNod: 0,
        headYaw: 0,
        weight: 0.8,
      },
      windup: { body: 5, head: 12 },
      attack: { body: -4, head: -13 },
      leap: { body: -3, head: 9 },
      // [C158] key poses of its own moves (docs/notes/c158-monster-moves.md); no jaw: the hood (head) lifts and its fangs stab down
      bite: [{ at: 0.6, low: 0.08, body: 6, head: [12, 3] }, { at: 1, low: 0.12, body: 9, head: [18, 4] }, { at: 1.5, fwd: 0.04, body: -6, head: [-2, -2] },
        { at: 1.8, fwd: 0.05, body: -8, head: -13, hard: true }, { at: 2.2, fwd: 0.03, body: [-5, 2], head: [-8, 4] }, { at: 2.5, fwd: 0.01, body: -3, head: [-4, -3] }],
      hold: [{ at: 0, body: -7, head: -4 }, { at: 0.3, body: -8, head: [-12, 2] }, { at: 0.5, body: -7, head: [-6, -2] }, { at: 0.8, body: -8, head: -11 }],
      ranged: [{ at: 0.4, low: 0.06, body: [6, 3], head: 12 }, { at: 0.7, low: 0.12, body: [5, -3], head: 17 }, { at: 1, low: 0.16, body: [9, 1], head: 24 },
        { at: 1.4, low: 0.04, body: -5, head: 28, hard: true }, { at: 2, low: 0.03, body: [-3, 2], head: 18 }, { at: 2.4, body: [-2, -2], head: 8 }],
      death: [{ at: 0.08, body: [8, 4], head: 16 }, { at: 0.22, low: 0.35, spread: 0.3, body: [-4, -6], head: 24 },
        { at: 0.38, low: 1, limp: 0.3, spread: 1, body: [-2, 7], head: 12, hard: true }, { at: 0.43, low: 0.92, limp: 0.4, spread: 1, body: [0, 4], head: 16 },
        { at: 0.52, low: 1, limp: 0.8, spread: 1, body: [-2, 7], head: 2 }, { at: 0.66, low: 1, limp: 1, spread: 1, body: [-2, 7], head: -8 }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.54, 0.14], s: [0.84, 0.95, 1.03] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.65, -0.27], s: [0.82, 0.69, 0.79] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.27, 0.23, -0.57], s: [0.31, 0.45, 0.68] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.27, 0.23, -0.57], s: [0.31, 0.45, 0.68] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.61, 0.22, -0.16], s: [0.63, 0.43, 0.21] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.61, 0.22, -0.16], s: [0.63, 0.43, 0.21] },
      { g: 'cyl', m: 'skin', b: 'legNL', p: [-0.61, 0.22, 0.14], s: [0.63, 0.44, 0.16] },
      { g: 'cyl', m: 'skin', b: 'legNR', p: [0.61, 0.22, 0.14], s: [0.63, 0.44, 0.16] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.26, 0.22, 0.58], s: [0.34, 0.44, 0.66] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.26, 0.22, 0.58], s: [0.34, 0.44, 0.66] },
      { g: 'ball', m: 'glow', b: 'body', p: [0, 0.58, -0.32], s: [0.35, 0.26, 0.09], f: 'g' },
    ],
  },

  // [C154] Hive drone (the hive's swarm, no type of its own in data/hunter.json): wings = armL / armR (roll, anim.flap), abdomen =
  // tail + tail2 (sting), jointed legs parented to the body (it flies). footprint = the model's half-width (wings).
  // From blender/monsters/hunter_families.py (hunter_wiring.py)
  hive_drone: {
    footprint: 1.157,
    gait: 'quad',
    model: { file: 'hive_drone', footprint: 1.157 },
    bones: {
      body: { at: [0, 0.6, 0], parent: 'root' },
      head: { at: [0, 0.62, -0.26], parent: 'body' },
      jaw: { at: [0, 0.47, -0.33], parent: 'head' },
      tail: { at: [0, 0.53, 0.3], parent: 'body' },
      tail2: { at: [0, 0.32, 0.43], parent: 'tail' },
      armL: { at: [-0.13, 0.64, 0], parent: 'body' },
      armR: { at: [0.13, 0.64, 0], parent: 'body' },
      legL: { at: [-0.13, 0.5, -0.01], parent: 'body' },
      legR: { at: [0.13, 0.5, -0.01], parent: 'body' },
      legBL: { at: [-0.11, 0.46, 0.18], parent: 'body' },
      legBR: { at: [0.11, 0.46, 0.18], parent: 'body' },
      shinL: { at: [-0.28, 0.45, -0.15], parent: 'legL' },
      shinR: { at: [0.28, 0.45, -0.15], parent: 'legR' },
      shinBL: { at: [-0.28, 0.46, 0.29], parent: 'legBL' },
      shinBR: { at: [0.28, 0.46, 0.29], parent: 'legBR' },
    },
    anim: {
      stepShare: 0.24, legSwing: 18, armSwing: 0, bob: 0.02, sway: 4, lean: 6, tailSway: 8,
      windup: { body: 15, head: 10, jaw: -18, tail: -14, tail2: -16, armL: [0, -35], armR: [0, 35] },
      attack: { body: -22, head: -8, jaw: -24, tail: 22, tail2: 26, armL: [0, 20], armR: [0, -20] },
      death: { body: [-12, 14], head: [-16, 6], jaw: -14, tail: 20, tail2: 24, armL: [0, 48], armR: [0, -38], legL: [-14, 12], legR: [-14, -12], legBL: [12, 12], legBR: [12, -12], shinL: [-30, 10], shinR: [-30, -10], shinBL: [30, 10], shinBR: [30, -10] },
      flap: { deg: 30, hz: 8 },
      // [C163] the pose in flight (HunterFlyers.js, JS only): nose a little down, the legs drawn in under the body, never walking
      fly: { body: -6, head: 5, tail: 4, tail2: 6, legL: [-30, 6], legR: [-30, -6], shinL: -20, shinR: -20, legBL: [-12, 8], legBR: [-12, -8], shinBL: 12, shinBR: 12 },
      // ... and its strike out of the air: it rears up, the sting and all legs ahead
      sting: { body: 46, head: -34, jaw: -24, tail: 24, tail2: 14, armL: [-20, 10], armR: [-20, -10], legL: [34, -8], legR: [34, 8], shinL: 22, shinR: 22, legBL: [46, -6], legBR: [46, 6], shinBL: 16, shinBR: 16 },
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.64, 0.03], s: [0.38, 0.42, 0.72] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.6, -0.32], s: [0.3, 0.51, 0.5] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.38, -0.36], s: [0.18, 0.21, 0.13] },
      { g: 'ball', m: 'skin', b: 'tail', p: [0, 0.53, 0.34], s: [0.34, 0.38, 0.52] },
      { g: 'ball', m: 'skin', b: 'tail2', p: [0, 0.21, 0.41], s: [0.27, 0.41, 0.37] },
      { g: 'ball', m: 'skin', b: 'armL', p: [-0.63, 0.74, 0], s: [1.06, 0.51, 0.15] },
      { g: 'ball', m: 'skin', b: 'armR', p: [0.63, 0.74, 0], s: [1.06, 0.51, 0.15] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.21, 0.31, -0.2], s: [0.25, 0.47, 0.44] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.21, 0.31, -0.2], s: [0.25, 0.47, 0.44] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.28, 0.27, 0.24], s: [0.39, 0.47, 0.2] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.28, 0.27, 0.24], s: [0.39, 0.47, 0.2] },
      { g: 'ball', m: 'glow', b: 'head', p: [0, 0.6, -0.32], s: [0.24, 0.41, 0.4], f: 'g' },
    ],
  },

  // [C154] Beakmaw: a round body on five jointed legs (the fifth = legBL, behind), one big eye; head / jaw = the upper /
  // lower beak, armL / armR = both face tentacles of a side. From blender/monsters/hunter_families.py (hunter_wiring.py)
  beakmaw: {
    footprint: 0.357,
    gait: 'animal',
    model: { file: 'beakmaw', footprint: 0.357 },
    bones: {
      body: { at: [0, 0.62, 0], parent: 'root' },
      head: { at: [0, 0.7, -0.26], parent: 'body' },
      jaw: { at: [0, 0.69, -0.34], parent: 'head' },
      armL: { at: [-0.1, 0.66, -0.3], parent: 'head' },
      armR: { at: [0.09, 0.67, -0.3], parent: 'head' },
      legL: { at: [-0.24, 0.43, -0.17], parent: 'root' },
      legR: { at: [0.24, 0.43, -0.17], parent: 'root' },
      legML: { at: [-0.29, 0.5, 0.18], parent: 'root' },
      legMR: { at: [0.29, 0.5, 0.19], parent: 'root' },
      legBL: { at: [-0.1, 0.44, 0.25], parent: 'root' },
      shinL: { at: [-0.3, 0.31, -0.37], parent: 'legL' },
      shinR: { at: [0.3, 0.31, -0.37], parent: 'legR' },
      shinML: { at: [-0.4, 0.34, 0.21], parent: 'legML' },
      shinMR: { at: [0.4, 0.33, 0.21], parent: 'legMR' },
      shinBL: { at: [-0.13, 0.34, 0.42], parent: 'legBL' },
    },
    anim: {
      stepShare: 0.24, legSwing: 18, armSwing: 10, bob: 0.012, sway: 3, lean: 2, tailSway: 0,
      animal: {
        gait: 'wave5', stride: 0.3, duty: 0.8, lift: 0.09,   // one foot in the air at a time
        legs: { F: { style: 'spider' }, M: { style: 'spider' }, B: { style: 'spider' } },
        bob: 0.008, roll: 2, yaw: 2, headNod: 0, headYaw: -0.5, armSwing: 5, weight: 0.7,   // (no nod: 5 footfalls a cycle)
      },
      windup: { body: 9, head: 8, jaw: -24, armL: [16, -20], armR: [16, 20] },
      attack: { body: -9, head: -8, jaw: -10, armL: [-18, 16], armR: [-18, -16] },
      leap: { body: -6, head: 6, jaw: -28, armL: [-12, -24], armR: [-12, 24] },
      // [C158] key poses of its own moves, trial values (docs/notes/c158-monster-moves.md); sig = the pull: aim, shot, drag, bite
      bite: [{ at: 0.6, body: 8, head: 10, jaw: -20, armL: [14, -18], armR: [14, 18] }, { at: 1, body: 11, head: 14, jaw: -30, armL: [18, -24], armR: [18, 24] },
        { at: 1.45, body: -9, head: -10, jaw: -22, armL: [-14, 4], armR: [-14, -4] }, { at: 1.7, body: -11, head: -13, jaw: 0, armL: [-18, 18], armR: [-18, -18], hard: true },
        { at: 2.1, body: -5, head: -3, jaw: -16, armL: [-14, 16], armR: [-14, -16] }, { at: 2.35, body: -8, head: -9, jaw: 0, armL: [-14, 16], armR: [-14, -16] }],
      hold: [{ at: 0, body: -7, head: -4, jaw: -20, armL: [-16, 15], armR: [-16, -15] }, { at: 0.3, body: -9, head: -9, jaw: -3, armL: [-18, 17], armR: [-18, -17] }, { at: 0.6, body: -7, head: -5, jaw: -14, armL: [-15, 18], armR: [-15, -18] }],
      ranged: [{ at: 0.5, low: 0.04, body: 7, head: 8, jaw: -10, armL: [8, -14], armR: [8, 14] }, { at: 1, low: 0.08, body: 13, head: 14, jaw: -22, armL: [14, -24], armR: [14, 24] },
        { at: 1.4, body: -7, head: -4, jaw: -32, armL: [-8, -20], armR: [-8, 20], hard: true }, { at: 2, body: -5, head: -3, jaw: -24, armL: [-6, -14], armR: [-6, 14] }],
      sig: [{ at: 0.6, body: 7, head: 6, jaw: -12, armL: [18, -12], armR: [18, 12] }, { at: 1, body: 10, head: 8, jaw: -18, armL: [26, -16], armR: [26, 16] },
        { at: 1.4, body: -8, head: -4, jaw: -16, armL: [-26, 4], armR: [-26, -4], hard: true }, { at: 2, body: -6, head: -3, jaw: -18, armL: [-24, 4], armR: [-24, -4] },
        { at: 2.4, body: [7, 2], head: 4, jaw: -22, armL: [-14, 6], armR: [-14, -6] }, { at: 3, body: 8, head: 6, jaw: -28, armL: [-8, 8], armR: [-8, -8] },
        { at: 3.6, body: -10, head: -11, jaw: 0, armL: [-16, 16], armR: [-16, -16], hard: true }, { at: 4, body: -7, head: -7, jaw: -3, armL: [-12, 12], armR: [-12, -12] }],
      death: [{ at: 0.08, body: [10, -3], head: 8, jaw: -28, armL: [16, -18], armR: [10, 16] }, { at: 0.22, low: 0.25, limp: 0.1, spread: 0.3, body: [-8, 6], head: 2, jaw: -24, armL: [6, -6], armR: [2, 8] },
        { at: 0.4, low: 1, limp: 0.6, spread: 1, body: [-4, 9], head: -4, jaw: -14, armL: [-8, 12], armR: [-10, -4], hard: true }, { at: 0.45, low: 0.93, limp: 0.7, spread: 1, body: [-2, 6], head: -2, jaw: -22, armL: [-4, 12], armR: [-6, -4] },
        { at: 0.53, low: 1, limp: 1, spread: 1, body: [-4, 10], head: -4, jaw: -16, armL: [-8, 14], armR: [-10, -6] }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.67, -0.06], s: [0.62, 0.66, 0.7] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.72, -0.36], s: [0.27, 0.4, 0.24] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.59, -0.33], s: [0.16, 0.17, 0.17] },
      { g: 'ball', m: 'skin', b: 'armL', p: [-0.2, 0.59, -0.34], s: [0.34, 0.38, 0.18] },
      { g: 'ball', m: 'skin', b: 'armR', p: [0.2, 0.61, -0.36], s: [0.33, 0.37, 0.2] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.28, 0.25, -0.31], s: [0.2, 0.49, 0.46] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.27, 0.25, -0.31], s: [0.21, 0.48, 0.46] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.35, 0.28, 0.19], s: [0.27, 0.56, 0.15] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.35, 0.28, 0.23], s: [0.28, 0.56, 0.21] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.12, 0.26, 0.36], s: [0.13, 0.5, 0.37] },
      { g: 'ball', m: 'glow', b: 'head', p: [0, 0.84, -0.34], s: [0.12, 0.12, 0.11], f: 'g' },
    ],
  },

  // [C154] Sailback: eight thin sprawling legs, a neck, a tail of three links; the glowing sail = armL (tilts back in the
  // wind-up, snaps forward in the attack; no armR). From blender/monsters/hunter_families.py (hunter_wiring.py)
  sailback: {
    footprint: 0.358,
    gait: 'animal',
    model: { file: 'sailback', footprint: 0.358 },
    bones: {
      body: { at: [0, 0.42, -0.03], parent: 'root' },
      neck: { at: [0, 0.52, -0.4], parent: 'body' },
      head: { at: [0, 0.54, -0.54], parent: 'neck' },
      jaw: { at: [0, 0.51, -0.55], parent: 'head' },
      tail: { at: [0, 0.34, 0.36], parent: 'body' },
      tail2: { at: [0, 0.17, 0.65], parent: 'tail' },
      tail3: { at: [0, 0.14, 0.99], parent: 'tail2' },
      armL: { at: [0, 0.57, -0.03], parent: 'body' },
      legL: { at: [-0.14, 0.32, -0.27], parent: 'root' },
      legR: { at: [0.14, 0.32, -0.27], parent: 'root' },
      legML: { at: [-0.14, 0.31, -0.13], parent: 'root' },
      legMR: { at: [0.14, 0.31, -0.13], parent: 'root' },
      legNL: { at: [-0.14, 0.32, -0.01], parent: 'root' },
      legNR: { at: [0.14, 0.32, -0.01], parent: 'root' },
      legBL: { at: [-0.14, 0.32, 0.14], parent: 'root' },
      legBR: { at: [0.14, 0.32, 0.14], parent: 'root' },
      shinL: { at: [-0.27, 0.29, -0.34], parent: 'legL' },
      shinR: { at: [0.27, 0.29, -0.34], parent: 'legR' },
      shinML: { at: [-0.27, 0.29, -0.15], parent: 'legML' },
      shinMR: { at: [0.27, 0.29, -0.15], parent: 'legMR' },
      shinNL: { at: [-0.31, 0.29, -0.03], parent: 'legNL' },
      shinNR: { at: [0.31, 0.29, -0.03], parent: 'legNR' },
      shinBL: { at: [-0.33, 0.29, 0.18], parent: 'legBL' },
      shinBR: { at: [0.33, 0.29, 0.18], parent: 'legBR' },
    },
    anim: {
      stepShare: 0.26, legSwing: 16, armSwing: 0, bob: 0.01, sway: 2, lean: 3, tailSway: 10,
      animal: {
        gait: 'wave8', stride: 0.2, duty: 0.72, lift: 0.055,
        legs: { F: { style: 'sprawl' }, M: { style: 'sprawl' }, N: { style: 'sprawl' }, B: { style: 'sprawl' } },
        bob: 0.006, roll: 2, yaw: 4, headNod: 0, headYaw: 0.9, tailYaw: 13, weight: 0.6,
      },
      windup: { body: 6, neck: 14, head: 8, jaw: -26, tail: 8, tail2: 8, armL: -8 },
      attack: { body: -5, neck: -14, head: -6, jaw: -12, tail: -6, armL: 8 },
      leap: { neck: 6, head: 4, jaw: -28, tail: 10, tail2: 6, armL: -10 },
      // [C158] key poses of its own moves, trial values (docs/notes/c158-monster-moves.md; armL = the sail)
      bite: [{ at: 0.6, low: 0.14, body: 4, neck: 10, head: 8, jaw: -22, tail: -8, tail2: -4, armL: -6 }, { at: 1, low: 0.24, body: 5, neck: 14, head: 10, jaw: -32, tail: -13, tail2: -7, armL: -10 },
        { at: 1.5, low: 0.16, fwd: 0.05, body: -5, neck: -14, head: -2, jaw: -30, tail: -6, armL: 6 }, { at: 1.8, low: 0.14, fwd: 0.06, body: -5, neck: -16, head: -5, jaw: -2, tail: -8, armL: 8, hard: true },
        { at: 2.2, low: 0.08, fwd: 0.03, body: -3, neck: [-9, 8], head: [-3, 26], jaw: -3, armL: 4 }, { at: 2.5, low: 0.04, body: -2, neck: [-5, -5], head: [-2, -18], jaw: -4, armL: 2 }],
      hold: [{ at: 0, body: -5, neck: -13, head: -4, jaw: -24, armL: 6 }, { at: 0.35, body: -5, neck: [-14, 4], head: [-6, 12], jaw: -5, armL: 8 }, { at: 0.65, body: -4, neck: [-13, -3], head: [-5, -10], jaw: -10, armL: 5 }],
      ranged: [{ at: 0.35, low: 0.06, body: 2, neck: -4, tail: -12, tail2: -8, tail3: -6, armL: -12 }, { at: 0.7, low: 0.12, body: 4, neck: 4, head: 6, jaw: -10, tail: -8, tail2: -6, tail3: -4, armL: -4 },
        { at: 1, low: 0.16, body: 5, neck: 10, head: 10, jaw: -22, tail: -4, tail2: -4, armL: 4 }, { at: 1.3, low: 0.18, body: -3, neck: -10, head: 0, jaw: -30, tail: 4, armL: 7, hard: true },
        { at: 2, low: 0.16, body: [-3, 1], neck: -9, head: 0, jaw: -28, tail: 4, armL: 6 }],
      death: [{ at: 0.08, body: [5, -3], neck: 16, head: 10, jaw: -34, tail: -12, armL: -10 }, { at: 0.22, low: 0.35, limp: 0.1, spread: 0.3, body: [-5, 6], neck: 8, head: [4, 6], jaw: -26, tail: -6, tail2: -8, armL: [-4, 4] },
        { at: 0.38, low: 1, limp: 0.6, spread: 1, body: [-1, 20], neck: [-4, 8], head: [-4, 10], jaw: -16, tail: -4, armL: [2, 14], hard: true }, { at: 0.43, low: 0.93, limp: 0.7, spread: 1, body: [0, 15], neck: [0, 8], head: [0, 10], jaw: -22, tail: -4, armL: [2, 18] },
        { at: 0.51, low: 1, limp: 0.95, spread: 1, body: [-1, 22], neck: [-4, 10], head: [-4, 12], jaw: -16, tail: [-3, 0, 8], armL: [3, 30] }, { at: 0.62, low: 1, limp: 1, spread: 1, body: [-1, 22], neck: [-4, 10], head: [-4, 14], jaw: -14, tail: [-2, 0, 10], tail2: [0, 0, 8], armL: [3, 34] }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.45, 0], s: [0.31, 0.39, 0.69] },
      { g: 'ball', m: 'skin', b: 'neck', p: [0, 0.51, -0.51], s: [0.18, 0.28, 0.45] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.53, -0.62], s: [0.13, 0.08, 0.2] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.49, -0.62], s: [0.11, 0.06, 0.21] },
      { g: 'ball', m: 'skin', b: 'tail', p: [0, 0.26, 0.8], s: [0.23, 0.45, 1.19] },
      { g: 'ball', m: 'skin', b: 'armL', p: [0, 0.74, -0.01], s: [0.05, 0.51, 0.63] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.24, 0.19, -0.32], s: [0.29, 0.37, 0.17] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.24, 0.19, -0.32], s: [0.29, 0.37, 0.17] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.23, 0.19, -0.15], s: [0.26, 0.36, 0.12] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.23, 0.19, -0.15], s: [0.26, 0.36, 0.12] },
      { g: 'cyl', m: 'skin', b: 'legNL', p: [-0.27, 0.19, -0.01], s: [0.37, 0.37, 0.13] },
      { g: 'cyl', m: 'skin', b: 'legNR', p: [0.27, 0.19, -0.01], s: [0.37, 0.37, 0.13] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.27, 0.19, 0.2], s: [0.35, 0.37, 0.25] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.27, 0.19, 0.2], s: [0.35, 0.37, 0.25] },
      { g: 'ball', m: 'glow', b: 'armL', p: [0, 0.85, -0.02], s: [0.03, 0.24, 0.37], f: 'g' },
    ],
  },
  // [C122] Leaper (Skokoun): clean mesh from the Hunyuan template (blender/monsters/hunter_families.py LEAPER,
  // docs/notes/c122-leaper.md); printed by hunter_wiring.py. [C155] rebuilt with six jointed legs (docs/notes/c155-leaper.md):
  // front = leg*, middle = legM*, the huge folded hind legs = legB*; jaw = the lower jaw with the glowing throat sac.
  leaper: {
    footprint: 0.383,
    gait: 'animal',
    model: { file: 'leaper', footprint: 0.383 },
    // [C155] model blender/monsters/retopo/leaper_mesh.py; bones = hunter_families.py LEAPER (hunter_wiring.py prints both)
    bones: {
      body: { at: [0, 0.55, 0.05], parent: 'root' },
      head: { at: [0, 0.6, -0.3], parent: 'body' },
      jaw: { at: [0, 0.53, -0.36], parent: 'head' },
      legL: { at: [-0.24, 0.44, -0.45], parent: 'root' },
      legR: { at: [0.24, 0.44, -0.45], parent: 'root' },
      legML: { at: [-0.26, 0.43, -0.17], parent: 'root' },
      legMR: { at: [0.26, 0.43, -0.17], parent: 'root' },
      legBL: { at: [-0.27, 0.65, 0.12], parent: 'root' },
      legBR: { at: [0.27, 0.65, 0.12], parent: 'root' },
      shinL: { at: [-0.39, 0.26, -0.48], parent: 'legL' },
      shinR: { at: [0.39, 0.26, -0.48], parent: 'legR' },
      shinML: { at: [-0.41, 0.26, -0.18], parent: 'legML' },
      shinMR: { at: [0.41, 0.26, -0.18], parent: 'legMR' },
      shinBL: { at: [-0.37, 0.87, 0.28], parent: 'legBL' },
      shinBR: { at: [0.37, 0.87, 0.28], parent: 'legBR' },
      pawL: { at: [-0.38, 0.1, -0.49], parent: 'shinL' },
      pawR: { at: [0.38, 0.1, -0.49], parent: 'shinR' },
      pawML: { at: [-0.43, 0.1, -0.2], parent: 'shinML' },
      pawMR: { at: [0.43, 0.1, -0.2], parent: 'shinMR' },
      pawBL: { at: [-0.5, 0.14, 0.41], parent: 'shinBL' },
      pawBR: { at: [0.5, 0.14, 0.41], parent: 'shinBR' },
    },
    anim: {
      stepShare: 0.26, legSwing: 18, armSwing: 0, bob: 0.012, sway: 2, lean: 3, tailSway: 0,
      animal: {   // = the family's 'animal' in blender/monsters/hunter_families.py
        gait: 'tripod', stride: [0.36, 0.42, 0.48], duty: [0.6, 0.56, 0.52], lift: [0.07, 0.065, 0.06],   // faster = longer steps and swings (the hind shin jerked)
        legs: { F: { style: 'sprawl', fold: -25 }, M: { style: 'sprawl', fold: -25 }, B: { style: 'mammal', fold: -22 } },
        bob: 0.013, roll: 1.6, yaw: 1.6, headNod: 1, headYaw: -0.5, weight: 1, breath: 0.01,   // small: the weak spot sits on the head far ahead
      },
      windup: { body: 7, head: -5, jaw: -10 },
      attack: { body: -6, head: -10, jaw: -34 },
      leap: { head: 8, jaw: -26 },
      // [C158] key poses of its own moves (docs/notes/c158-monster-moves.md); the lips rest a little apart: jaw +4 = shut.
      // bite: it ducks, snaps from below, shakes the prey; ranged: the throat fills, the head goes back, it spits; death: over onto its left side
      bite: [{ at: 0.6, low: 0.12, body: -3, head: -8, jaw: -22 }, { at: 1, low: 0.2, body: -5, head: -11, jaw: -34 }, { at: 1.5, fwd: 0.05, body: 4, head: 8, jaw: -40 }, { at: 1.75, fwd: 0.06, body: 6, head: 12, jaw: 3, hard: true },
        { at: 2.1, fwd: 0.04, body: 3, head: [8, 0, 13], jaw: 2 }, { at: 2.35, fwd: 0.03, body: 2, head: [6, 0, -12], jaw: 2 }, { at: 2.65, head: [3, 0, 7], jaw: 0 }],
      hold: [{ at: 0, body: -6, head: -10, jaw: -30 }, { at: 0.3, body: -7, head: [-11, 0, 6], jaw: -6 }, { at: 0.6, body: -6, head: [-10, 0, -6], jaw: -12 }],
      ranged: [{ at: 0.5, low: 0.08, body: 6, head: 7, jaw: 3 }, { at: 1, low: 0.12, body: 11, head: 13, jaw: 1 },
        { at: 1.35, body: -5, head: -9, jaw: -38, hard: true }, { at: 2, body: -3, head: -5, jaw: -24 }],
      death: [{ at: 0.08, body: [7, -5], head: 10, jaw: -30 }, { at: 0.22, low: 0.4, limp: 0.15, spread: 0.2, body: [2, 18], head: 2, jaw: -24 },
        // spread 1: the long hind legs lie stretched out (without it they stay folded = stand in an arch)
        // the mouth falls shut with the impact: the lower fore leg lies across the jaw, its toes showed between the teeth
        { at: 0.4, low: 1, limp: 0.6, spread: 0.8, body: [0, 78], head: [-5, 0, 5], jaw: 2, hard: true }, { at: 0.45, low: 0.95, limp: 0.7, spread: 0.9, body: [0, 70], head: [-3, 0, 4], jaw: -2 },
        { at: 0.54, low: 1, limp: 1, spread: 1, body: [0, 78], head: [-7, 0, 5], jaw: 4 }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.53, 0.11], s: [0.85, 0.59, 0.71] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.64, -0.5], s: [0.74, 0.34, 0.53] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.4, -0.47], s: [0.71, 0.27, 0.54] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.31, 0.28, -0.46], s: [0.24, 0.5, 0.24] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.31, 0.28, -0.46], s: [0.24, 0.5, 0.24] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.34, 0.28, -0.18], s: [0.24, 0.5, 0.24] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.34, 0.28, -0.18], s: [0.24, 0.5, 0.24] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.38, 0.55, 0.32], s: [0.36, 0.86, 0.5] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.38, 0.55, 0.32], s: [0.36, 0.86, 0.5] },
      { g: 'ball', m: 'skin', b: 'pawL', p: [-0.38, 0.06, -0.54], s: [0.26, 0.12, 0.28] },
      { g: 'ball', m: 'skin', b: 'pawR', p: [0.38, 0.06, -0.54], s: [0.26, 0.12, 0.28] },
      { g: 'ball', m: 'skin', b: 'pawML', p: [-0.45, 0.06, -0.24], s: [0.26, 0.12, 0.28] },
      { g: 'ball', m: 'skin', b: 'pawMR', p: [0.45, 0.06, -0.24], s: [0.26, 0.12, 0.28] },
      { g: 'ball', m: 'skin', b: 'pawBL', p: [-0.53, 0.09, 0.31], s: [0.36, 0.18, 0.42] },
      { g: 'ball', m: 'skin', b: 'pawBR', p: [0.53, 0.09, 0.31], s: [0.36, 0.18, 0.42] },
      { g: 'ball', m: 'glow', b: 'head', p: [0, 0.77, -0.46], s: [0.21, 0.05, 0.16], f: 'g' },
    ],
  },
  // [C122] Burrower (Rypák): clean mesh from the Hunyuan template (blender/monsters/hunter_families.py BURROWER,
  // docs/notes/c122-burrower.md); printed by hunter_wiring.py. head = upper petals, jaw = lower petals (parent body).
  // [C155] a new model with six jointed legs, docs/notes/c155-burrower.md: leg* = the digging fore legs (were arm*), legM*,
  // legB*. It is modelled with the mouth open: head +14 / jaw -14 = wide open, head -20 / jaw +24 = shut.
  burrower: {
    footprint: 0.329,
    gait: 'animal',
    model: { file: 'burrower', footprint: 0.329 },
    bones: {
      body: { at: [0, 0.5, 0.1], parent: 'root' },
      head: { at: [0, 0.72, -0.38], parent: 'body' },
      jaw: { at: [0, 0.44, -0.38], parent: 'body' },
      legL: { at: [-0.33, 0.46, -0.1], parent: 'root' },
      legR: { at: [0.33, 0.46, -0.1], parent: 'root' },
      legML: { at: [-0.36, 0.44, 0.24], parent: 'root' },
      legMR: { at: [0.36, 0.44, 0.24], parent: 'root' },
      legBL: { at: [-0.34, 0.41, 0.67], parent: 'root' },
      legBR: { at: [0.34, 0.41, 0.67], parent: 'root' },
      shinL: { at: [-0.56, 0.43, -0.31], parent: 'legL' },
      shinR: { at: [0.56, 0.43, -0.31], parent: 'legR' },
      shinML: { at: [-0.6, 0.42, 0.26], parent: 'legML' },
      shinMR: { at: [0.6, 0.42, 0.26], parent: 'legMR' },
      shinBL: { at: [-0.56, 0.39, 0.7], parent: 'legBL' },
      shinBR: { at: [0.56, 0.39, 0.7], parent: 'legBR' },
      pawL: { at: [-0.56, 0.23, -0.51], parent: 'shinL' },
      pawR: { at: [0.56, 0.23, -0.51], parent: 'shinR' },
      pawML: { at: [-0.7, 0.15, 0.28], parent: 'shinML' },
      pawMR: { at: [0.7, 0.15, 0.28], parent: 'shinMR' },
      pawBL: { at: [-0.68, 0.14, 0.73], parent: 'shinBL' },
      pawBR: { at: [0.68, 0.14, 0.73], parent: 'shinBR' },
    },
    anim: {
      stepShare: 0.22, legSwing: 14, armSwing: 0, bob: 0.006, sway: 2, lean: 2, tailSway: 0,
      animal: {   // = the family's 'animal' in blender/monsters/hunter_families.py
        gait: 'tripod', stride: 0.3, duty: 0.68, lift: 0.075,
        legs: { F: { style: 'sprawl', fold: -32 }, M: { style: 'sprawl', fold: -22 }, B: { style: 'sprawl', fold: -22 } },
        bob: 0.01, roll: 2.4, yaw: 2.2, headNod: 1, headYaw: -0.5, weight: 1.6, breath: 0.012,
      },
      windup: { body: 5, head: 14, jaw: -14 },
      attack: { body: -6, head: -20, jaw: 24 },
      leap: { head: 12, jaw: -14 },
      // [C158] key poses of its own moves (docs/notes/c158-monster-moves.md): bite = the flower snaps shut; ranged = it leans
      // back and throws lava up; sig = the burrow: dig in with the fore legs (added to the gait's) | burst out; death = the
      // jaws go slack, it rolls over a little and lies
      bite: [{ at: 0.6, body: 4, head: 9, jaw: -9 }, { at: 1, body: 6, head: 14, jaw: -14 }, { at: 1.5, fwd: 0.04, body: -4, head: 13, jaw: -13 },
        { at: 1.8, fwd: 0.05, body: -5, head: -20, jaw: 24, hard: true }, { at: 2.2, fwd: 0.03, body: [-3, 2], head: -15, jaw: 18 }, { at: 2.45, body: [-2, -1], head: -19, jaw: 22 }],
      hold: [{ at: 0, body: -5, head: 6, jaw: -6 }, { at: 0.35, body: -6, head: -17, jaw: 20 }, { at: 0.65, body: [-5, 1], head: -8, jaw: 10 }],
      ranged: [{ at: 0.5, body: 4, head: -10, jaw: 12 }, { at: 1, body: 8, head: -4, jaw: 4 },
        { at: 1.4, body: -3, head: 14, jaw: -14, hard: true }, { at: 2, body: -2, head: 10, jaw: -10 }],
      // [C166] sig = the burrow (docs/notes/c166-burrower.md; 0..1 digging in, 1.02..2 coming up, data digCrouch 0.3): it
      // crouches and the fore legs scrape in turn (0..0.3), then mouth shut like a spade and both fore legs reach ahead into
      // the hole while the hind legs push (the whole body tips nose down and sinks: monsterPose.js burrowTilt); out of the
      // ground mouth wide open, fore legs up and over the edge, they pull it out (1.6) and it stands (1.8, hard)
      sig: [{ at: 0.06, low: 0.15, body: 3, head: -10, jaw: 12, legL: [48, -6], legR: [-12, 0] },
        { at: 0.12, low: 0.25, body: -4, head: -14, jaw: 16, legL: [-14, 0], legR: [50, 6] },
        { at: 0.18, low: 0.28, body: [-5, 2], head: -16, jaw: 18, legL: [50, -6], legR: [-14, 0] },
        { at: 0.24, low: 0.3, body: [-6, -2], head: -18, jaw: 20, legL: [-14, 0], legR: [50, 6] },
        { at: 0.32, low: 0.3, body: -8, head: -20, jaw: 22, legL: [30, -4], legR: [30, 4] },
        { at: 0.55, body: -12, head: -20, jaw: 22, legL: [40, -8], legR: [40, 8] },
        { at: 0.8, body: -14, head: -20, jaw: 22, legL: [42, -10], legR: [42, 10], legBL: [-18, 0], legBR: [-18, 0] },
        { at: 1, body: -10, head: -20, jaw: 22, legL: [40, -10], legR: [40, 10], legBL: [-24, 0], legBR: [-24, 0] },
        // [C166 QA] coming up starts from the dig's last pose and opens into the burst by 1.15 (no snap at its first tick)
        { at: 1.02, body: -10, head: -20, jaw: 22, legL: [40, -10], legR: [40, 10], legBL: [-24, 0], legBR: [-24, 0] },
        { at: 1.15, body: 18, head: 14, jaw: -14, legL: [50, -12], legR: [50, 12] },
        { at: 1.35, body: 16, head: 12, jaw: -12, legL: [40, -10], legR: [40, 10] },
        { at: 1.6, body: 6, head: 4, jaw: -4, legL: [-16, -6], legR: [-16, 6] },
        { at: 1.8, low: 0.1, body: -4, head: 2, jaw: -2, hard: true }, { at: 2, body: -1, head: 1 }],
      death: [{ at: 0.08, body: [7, 3], head: 14, jaw: -14 }, { at: 0.22, low: 0.35, limp: 0.1, spread: 0.3, body: [-4, -5], head: 10, jaw: -10 },
        { at: 0.4, low: 1, limp: 0.6, spread: 1, body: [-2, 18], head: -6, jaw: 4, hard: true }, { at: 0.45, low: 0.94, limp: 0.7, spread: 1, body: [-1, 14], head: -3, jaw: 0 },
        { at: 0.54, low: 1, limp: 1, spread: 1.1, body: [-2, 20], head: -9, jaw: 4 }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0.01, 0.57, 0.53], s: [1.2, 0.92, 1.98] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.69, -0.53], s: [0.65, 0.34, 0.55] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.39, -0.5], s: [0.51, 0.33, 0.48] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.42, 0.36, -0.31], s: [0.52, 0.55, 0.75] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.42, 0.34, -0.31], s: [0.52, 0.52, 0.75] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.52, 0.3, 0.24], s: [0.62, 0.6, 0.28] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.52, 0.3, 0.24], s: [0.62, 0.6, 0.28] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.48, 0.29, 0.68], s: [0.62, 0.56, 0.32] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.48, 0.28, 0.68], s: [0.62, 0.55, 0.32] },
      { g: 'ball', m: 'skin', b: 'shinL', p: [-0.59, 0.44, -0.37], s: [0.27, 0.3, 0.33] },
      { g: 'ball', m: 'skin', b: 'shinR', p: [0.59, 0.41, -0.39], s: [0.28, 0.32, 0.38] },
      { g: 'ball', m: 'skin', b: 'shinML', p: [-0.68, 0.38, 0.26], s: [0.24, 0.36, 0.24] },
      { g: 'ball', m: 'skin', b: 'shinMR', p: [0.68, 0.39, 0.26], s: [0.25, 0.35, 0.26] },
      { g: 'ball', m: 'skin', b: 'shinBL', p: [-0.65, 0.36, 0.72], s: [0.23, 0.33, 0.23] },
      { g: 'ball', m: 'skin', b: 'shinBR', p: [0.65, 0.35, 0.71], s: [0.21, 0.32, 0.25] },
      { g: 'ball', m: 'skin', b: 'pawL', p: [-0.56, 0.18, -0.65], s: [0.46, 0.36, 0.56] },
      { g: 'ball', m: 'skin', b: 'pawR', p: [0.56, 0.17, -0.68], s: [0.47, 0.34, 0.5] },
      { g: 'ball', m: 'skin', b: 'pawML', p: [-0.76, 0.07, 0.25], s: [0.35, 0.13, 0.35] },
      { g: 'ball', m: 'skin', b: 'pawMR', p: [0.76, 0.07, 0.25], s: [0.35, 0.13, 0.35] },
      { g: 'ball', m: 'skin', b: 'pawBL', p: [-0.74, 0.07, 0.71], s: [0.34, 0.13, 0.34] },
      { g: 'ball', m: 'skin', b: 'pawBR', p: [0.74, 0.07, 0.71], s: [0.34, 0.13, 0.34] },
      { g: 'ball', m: 'glow', b: 'body', p: [0, 0.58, -0.41], s: [0.26, 0.22, 0.07], f: 'g' },
    ],
  },
  // [C122] Abyssal (Hlubinář): clean mesh from the Hunyuan template (blender/monsters/hunter_families.py ABYSSAL,
  // docs/notes/c122-abyssal.md, c132-abyssal.md); printed by hunter_wiring.py. The tentacle crowns round the mouth = armL /
  // armR (parent head): their tips hang just over the ground, so a pose that leans forward turns them up (+) as well.
  // [C155] a new model, eight legs with three joints each, docs/notes/c155-abyssal.md; jaw = the INNER jaw in the throat:
  // its pivot lies far below it on purpose, so a turn shoots it forward: 0 = hidden .. -26 = out of the mouth.
  abyssal: {
    footprint: 0.32,
    gait: 'animal',
    model: { file: 'abyssal', footprint: 0.32 },
    bones: {
      body: { at: [0, 0.63, 0.35], parent: 'root' },
      head: { at: [0, 0.7, -0.14], parent: 'body' },
      jaw: { at: [0, 0.28, -0.12], parent: 'head' },
      armL: { at: [-0.2, 0.58, -0.28], parent: 'head' },
      armR: { at: [0.2, 0.58, -0.28], parent: 'head' },
      legL: { at: [-0.2, 0.56, -0.07], parent: 'root' },
      legR: { at: [0.2, 0.56, -0.07], parent: 'root' },
      legML: { at: [-0.24, 0.49, 0.11], parent: 'root' },
      legMR: { at: [0.24, 0.49, 0.11], parent: 'root' },
      legNL: { at: [-0.25, 0.48, 0.52], parent: 'root' },
      legNR: { at: [0.25, 0.48, 0.52], parent: 'root' },
      legBL: { at: [-0.24, 0.52, 0.85], parent: 'root' },
      legBR: { at: [0.24, 0.52, 0.85], parent: 'root' },
      shinL: { at: [-0.46, 0.47, -0.23], parent: 'legL' },
      shinR: { at: [0.46, 0.47, -0.23], parent: 'legR' },
      shinML: { at: [-0.56, 0.47, 0.07], parent: 'legML' },
      shinMR: { at: [0.56, 0.47, 0.07], parent: 'legMR' },
      shinNL: { at: [-0.58, 0.47, 0.53], parent: 'legNL' },
      shinNR: { at: [0.58, 0.47, 0.53], parent: 'legNR' },
      shinBL: { at: [-0.53, 0.49, 0.93], parent: 'legBL' },
      shinBR: { at: [0.53, 0.49, 0.93], parent: 'legBR' },
      pawL: { at: [-0.6, 0.12, -0.45], parent: 'shinL' },
      pawR: { at: [0.6, 0.12, -0.45], parent: 'shinR' },
      pawML: { at: [-0.83, 0.12, 0.02], parent: 'shinML' },
      pawMR: { at: [0.83, 0.12, 0.02], parent: 'shinMR' },
      pawNL: { at: [-0.84, 0.12, 0.53], parent: 'shinNL' },
      pawNR: { at: [0.84, 0.12, 0.53], parent: 'shinNR' },
      pawBL: { at: [-0.79, 0.12, 1], parent: 'shinBL' },
      pawBR: { at: [0.79, 0.12, 1], parent: 'shinBR' },
    },
    anim: {
      stepShare: 0.22, legSwing: 12, armSwing: 3, bob: 0.006, sway: 2, lean: 2, tailSway: 0,
      animal: {   // = the family's 'animal' in blender/monsters/hunter_families.py
        gait: 'wave8', stride: 0.32, duty: 0.82, lift: 0.085,
        legs: { F: { style: 'sprawl', fold: -20 }, M: { style: 'sprawl', fold: -20 }, N: { style: 'sprawl', fold: -20 }, B: { style: 'sprawl', fold: -20 } },
        bob: 0.008, roll: 1.8, yaw: 1.6, headNod: 0, headYaw: -0.5, armSwing: 3, armLift: 24, weight: 2, breath: 0.012,   // armLift: the tentacles stay over the ground (JS only)
      },
      windup: { body: 5, head: 9, jaw: 0, armL: [16, -12], armR: [16, 12] },
      attack: { body: -6, head: -5, jaw: -26, armL: [30, 8], armR: [30, -8] },
      leap: { head: 8, armL: [6, -6], armR: [6, 6] },
      // [C158] key poses of its own moves (docs/notes/c158-monster-moves.md): bite = the inner jaw shoots out; ranged = it braces
      // itself and stamps down (the geyser); sig = the dive: the run | it sinks; death = it caves in part by part
      bite: [{ at: 0.6, body: 4, head: 7, armL: [12, -12], armR: [12, 12] }, { at: 1, body: 6, head: 10, armL: [18, -16], armR: [18, 16] }, { at: 1.4, body: -3, head: -1, jaw: -8, armL: [24, -4], armR: [24, 4] },
        { at: 1.65, fwd: 0.04, body: -4, head: -4, jaw: -26, armL: [32, 6], armR: [32, -6], hard: true }, { at: 2.1, fwd: 0.02, body: -3, head: [-2, 0, 5], jaw: -14, armL: [26, 4], armR: [26, -4] }, { at: 2.5, body: -1, head: [0, 0, -3], jaw: -4, armL: 14, armR: 14 }],
      hold: [{ at: 0, body: -2, head: 0, jaw: -22, armL: [26, 4], armR: [26, -4] }, { at: 0.35, body: -3, head: [-2, 0, 3], jaw: -8, armL: [30, 6], armR: [30, -6] }, { at: 0.65, body: -2, head: [-1, 0, -3], jaw: -18, armL: [27, 5], armR: [27, -5] }],
      ranged: [{ at: 0.5, fwd: -0.02, body: 5, head: 6, armL: [14, -10], armR: [14, 10] }, { at: 1, fwd: -0.04, body: 9, head: 9, jaw: -4, armL: [22, -14], armR: [22, 14] },
        { at: 1.35, low: 0.16, body: -3, head: -2, jaw: -18, armL: [42, 6], armR: [42, -6], hard: true }, { at: 2, low: 0.08, body: -2, head: 0, jaw: -10, armL: [30, 4], armR: [30, -4] }],
      sig: [{ at: 1, body: -2, head: 3, armL: [14, 0], armR: [14, 0] }, { at: 1.4, body: 5, head: 7, jaw: -10, armL: [14, -12], armR: [14, 12] }, { at: 2, body: -14, head: -8, jaw: -4, armL: [24, 0], armR: [24, 0] }],
      death: [{ at: 0.08, body: [5, 2], head: 10, jaw: -22, armL: [14, -14], armR: [14, 14] }, { at: 0.2, low: 0.35, limp: 0.1, spread: 0.3, body: [-6, -4], head: 2, jaw: -18, armL: [38, -8], armR: [40, 8] },
        { at: 0.32, low: 0.65, limp: 0.4, spread: 0.8, body: [-8, 8], head: -8, jaw: -14, armL: [50, 4], armR: [50, -4] },
        { at: 0.45, low: 1, limp: 0.8, spread: 1.35, body: [-5, 21], head: [-21, 6], jaw: -10, armL: [68, 10], armR: [68, -10], hard: true },
        { at: 0.5, low: 0.96, limp: 0.85, spread: 1.35, body: [-5, 19], head: [-19, 6], jaw: -14, armL: [66, 10], armR: [66, -10] },
        { at: 0.59, low: 1, limp: 1, spread: 1.35, body: [-5, 24], head: [-24, 12], jaw: -8, armL: [70, 12], armR: [70, -12] }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.68, 0.62], s: [1.13, 0.8, 1.64] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.69, -0.21], s: [0.76, 0.6, 0.66] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.66, -0.12], s: [0.14, 0.14, 0.28] },
      { g: 'ball', m: 'skin', b: 'armL', p: [-0.33, 0.4, -0.41], s: [0.63, 0.67, 0.51] },
      { g: 'ball', m: 'skin', b: 'armR', p: [0.33, 0.4, -0.41], s: [0.63, 0.67, 0.51] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.39, 0.35, -0.25], s: [0.55, 0.6, 0.55] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.39, 0.35, -0.25], s: [0.55, 0.6, 0.55] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.54, 0.32, 0.08], s: [0.75, 0.55, 0.25] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.54, 0.32, 0.08], s: [0.75, 0.55, 0.25] },
      { g: 'cyl', m: 'skin', b: 'legNL', p: [-0.55, 0.32, 0.53], s: [0.76, 0.55, 0.2] },
      { g: 'cyl', m: 'skin', b: 'legNR', p: [0.55, 0.32, 0.53], s: [0.76, 0.55, 0.2] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.52, 0.34, 0.91], s: [0.71, 0.58, 0.31] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.52, 0.34, 0.91], s: [0.71, 0.58, 0.31] },
      { g: 'ball', m: 'skin', b: 'shinL', p: [-0.51, 0.43, -0.29], s: [0.2, 0.33, 0.24] },
      { g: 'ball', m: 'skin', b: 'shinR', p: [0.51, 0.43, -0.29], s: [0.2, 0.33, 0.24] },
      { g: 'ball', m: 'skin', b: 'shinML', p: [-0.66, 0.43, 0.07], s: [0.26, 0.35, 0.16] },
      { g: 'ball', m: 'skin', b: 'shinMR', p: [0.66, 0.43, 0.07], s: [0.26, 0.35, 0.16] },
      { g: 'ball', m: 'skin', b: 'shinNL', p: [-0.67, 0.41, 0.52], s: [0.25, 0.36, 0.17] },
      { g: 'ball', m: 'skin', b: 'shinNR', p: [0.67, 0.41, 0.52], s: [0.25, 0.36, 0.17] },
      { g: 'ball', m: 'skin', b: 'shinBL', p: [-0.62, 0.44, 0.94], s: [0.22, 0.34, 0.16] },
      { g: 'ball', m: 'skin', b: 'shinBR', p: [0.62, 0.44, 0.94], s: [0.22, 0.34, 0.16] },
      { g: 'ball', m: 'skin', b: 'pawL', p: [-0.63, 0.08, -0.5], s: [0.17, 0.15, 0.18] },
      { g: 'ball', m: 'skin', b: 'pawR', p: [0.63, 0.08, -0.5], s: [0.17, 0.15, 0.18] },
      { g: 'ball', m: 'skin', b: 'pawML', p: [-0.88, 0.07, 0.01], s: [0.18, 0.15, 0.15] },
      { g: 'ball', m: 'skin', b: 'pawMR', p: [0.88, 0.07, 0.01], s: [0.18, 0.15, 0.15] },
      { g: 'ball', m: 'skin', b: 'pawNL', p: [-0.89, 0.07, 0.52], s: [0.18, 0.15, 0.15] },
      { g: 'ball', m: 'skin', b: 'pawNR', p: [0.89, 0.07, 0.52], s: [0.18, 0.15, 0.15] },
      { g: 'ball', m: 'skin', b: 'pawBL', p: [-0.83, 0.08, 1.02], s: [0.17, 0.14, 0.14] },
      { g: 'ball', m: 'skin', b: 'pawBR', p: [0.83, 0.08, 1.02], s: [0.17, 0.14, 0.14] },
      { g: 'ball', m: 'glow', b: 'head', p: [0, 0.64, -0.39], s: [0.25, 0.26, 0.18], f: 'g' },
    ],
  },
  // [C122] Lurer (Lákavec): clean mesh from the Hunyuan template (blender/monsters/hunter_families.py LURER,
  // docs/notes/c122-lurer.md); printed by hunter_wiring.py. The two lure stalks with the glowing bulbs = armL / armR (parent
  // head, the weak spots); head = skull + upper jaws, jaw = the lower jaws.
  // [C155] a new model with a joint chain per leg (8 x leg + shin, the leg ends in a tip: no paw), docs/notes/c155-lurer.md.
  // It is modelled with the mouth open: jaw -18 = wide open .. +24 = shut.
  lurer: {
    footprint: 0.338,
    gait: 'animal',
    model: { file: 'lurer', footprint: 0.338 },
    bones: {
      body: { at: [0, 0.62, 0.3], parent: 'root' },
      head: { at: [0, 0.64, 0], parent: 'body' },
      jaw: { at: [0, 0.53, -0.13], parent: 'head' },
      armL: { at: [-0.09, 0.75, -0.2], parent: 'head' },
      armR: { at: [0.09, 0.75, -0.2], parent: 'head' },
      legL: { at: [-0.2, 0.48, -0.02], parent: 'root' },
      legR: { at: [0.2, 0.48, -0.02], parent: 'root' },
      legML: { at: [-0.2, 0.47, 0.17], parent: 'root' },
      legMR: { at: [0.2, 0.47, 0.17], parent: 'root' },
      legNL: { at: [-0.2, 0.47, 0.36], parent: 'root' },
      legNR: { at: [0.2, 0.47, 0.36], parent: 'root' },
      legBL: { at: [-0.18, 0.48, 0.56], parent: 'root' },
      legBR: { at: [0.18, 0.48, 0.56], parent: 'root' },
      shinL: { at: [-0.47, 0.42, -0.33], parent: 'legL' },
      shinR: { at: [0.47, 0.42, -0.33], parent: 'legR' },
      shinML: { at: [-0.54, 0.41, 0.14], parent: 'legML' },
      shinMR: { at: [0.54, 0.41, 0.14], parent: 'legMR' },
      shinNL: { at: [-0.51, 0.42, 0.41], parent: 'legNL' },
      shinNR: { at: [0.51, 0.42, 0.41], parent: 'legNR' },
      shinBL: { at: [-0.4, 0.43, 0.76], parent: 'legBL' },
      shinBR: { at: [0.4, 0.43, 0.76], parent: 'legBR' },
    },
    anim: {
      stepShare: 0.24, legSwing: 16, armSwing: 6, bob: 0.01, sway: 2, lean: 3, tailSway: 0,
      animal: {   // = the family's 'animal' in blender/monsters/hunter_families.py
        gait: 'wave8', stride: 0.4, duty: 0.78, lift: 0.11,
        legs: { F: { style: 'spider' }, M: { style: 'spider' }, N: { style: 'spider' }, B: { style: 'spider' } },
        bob: 0.01, roll: 1.8, yaw: 1.6, headNod: 0, headYaw: -0.5, armSwing: 6, weight: 1.3, breath: 0.012,
      },
      windup: { body: 7, head: 11, jaw: -14, armL: [18, -8], armR: [18, 8] },
      attack: { body: -7, head: -11, jaw: 22, armL: [-8, 0], armR: [-8, 0] },
      leap: { head: 7, jaw: -12, armL: [-14, 0], armR: [-14, 0] },
      // [C158] bite = from above down; ranged = the lures rise and flash; death = the long legs give way, it falls forward
      bite: [{ at: 0.6, body: 7, head: 11, jaw: -10, armL: [14, -8], armR: [14, 8] }, { at: 1, body: 10, head: 16, jaw: -18, armL: [20, -12], armR: [20, 12] }, { at: 1.5, body: -7, head: -11, jaw: -18, armL: [4, 0], armR: [4, 0] },
        { at: 1.8, body: -10, head: -15, jaw: 22, armL: [2, 0], armR: [2, 0], hard: true }, { at: 2.25, body: -6, head: [-8, 4], jaw: 16, armL: [2, 0], armR: [2, 0] }],   // the lures stay over the ground
      hold: [{ at: 0, body: -7, head: -12, jaw: -14, armL: [16, 0], armR: [16, 0] }, { at: 0.35, body: -8, head: [-13, 3], jaw: 18, armL: [14, 2], armR: [14, 2] }, { at: 0.65, body: -7, head: [-12, -3], jaw: 8, armL: [15, -2], armR: [15, -2] }],
      ranged: [{ at: 0.5, body: 5, head: 7, jaw: 10, armL: [16, -10], armR: [16, 10] }, { at: 1, body: 8, head: 11, jaw: 4, armL: [32, -20], armR: [32, 20] },
        { at: 1.3, body: 2, head: 4, jaw: -14, armL: [20, -14], armR: [20, 14], hard: true }, { at: 2, body: 2, head: 3, jaw: -6, armL: [16, -10], armR: [16, 10] }],
      death: [{ at: 0.1, body: [6, -4], head: 13, jaw: -18, armL: [20, -14], armR: [12, 14] }, { at: 0.25, low: 0.35, limp: 0.1, spread: 0.3, body: [-11, 5], head: 5, jaw: -12, armL: [-4, -4], armR: [-8, 8] },
        { at: 0.43, low: 1, limp: 0.7, spread: 0.9, body: [-6, 9], head: [-5, 5], jaw: 2, armL: [-12, 10], armR: [-10, -4], hard: true },
        { at: 0.48, low: 0.94, limp: 0.8, spread: 0.95, body: [-4, 7], head: [-2, 5], jaw: -6, armL: [-8, 10], armR: [-6, -4] },
        { at: 0.57, low: 1, limp: 1, spread: 1.1, body: [-6, 11], head: [-5, 7], jaw: 4, armL: [-14, 12], armR: [-12, -6] }],
    },
    parts: [
      { g: 'ball', m: 'skin', b: 'body', p: [0, 0.68, 0.71], s: [0.63, 0.66, 1.75] },
      { g: 'ball', m: 'skin', b: 'head', p: [0, 0.61, -0.27], s: [0.61, 0.46, 0.66] },
      { g: 'ball', m: 'claw', b: 'jaw', p: [0, 0.44, -0.33], s: [0.54, 0.31, 0.47] },
      { g: 'ball', m: 'skin', b: 'armL', p: [-0.18, 0.76, -0.56], s: [0.26, 0.44, 0.81] },
      { g: 'ball', m: 'skin', b: 'armR', p: [0.18, 0.76, -0.56], s: [0.26, 0.44, 0.81] },
      { g: 'cyl', m: 'skin', b: 'legL', p: [-0.32, 0.44, -0.17], s: [0.42, 0.2, 0.46] },
      { g: 'cyl', m: 'skin', b: 'legR', p: [0.32, 0.44, -0.17], s: [0.42, 0.2, 0.46] },
      { g: 'cyl', m: 'skin', b: 'legML', p: [-0.36, 0.43, 0.16], s: [0.49, 0.2, 0.15] },
      { g: 'cyl', m: 'skin', b: 'legMR', p: [0.36, 0.43, 0.16], s: [0.49, 0.2, 0.15] },
      { g: 'cyl', m: 'skin', b: 'legNL', p: [-0.35, 0.44, 0.37], s: [0.45, 0.2, 0.16] },
      { g: 'cyl', m: 'skin', b: 'legNR', p: [0.35, 0.44, 0.37], s: [0.45, 0.2, 0.16] },
      { g: 'cyl', m: 'skin', b: 'legBL', p: [-0.28, 0.44, 0.65], s: [0.34, 0.2, 0.31] },
      { g: 'cyl', m: 'skin', b: 'legBR', p: [0.28, 0.44, 0.65], s: [0.34, 0.2, 0.31] },
      { g: 'ball', m: 'skin', b: 'shinL', p: [-0.53, 0.27, -0.42], s: [0.2, 0.53, 0.31] },
      { g: 'ball', m: 'skin', b: 'shinR', p: [0.53, 0.27, -0.42], s: [0.2, 0.53, 0.31] },
      { g: 'ball', m: 'skin', b: 'shinML', p: [-0.62, 0.27, 0.13], s: [0.26, 0.53, 0.13] },
      { g: 'ball', m: 'skin', b: 'shinMR', p: [0.62, 0.27, 0.13], s: [0.26, 0.53, 0.13] },
      { g: 'ball', m: 'skin', b: 'shinNL', p: [-0.59, 0.27, 0.41], s: [0.25, 0.53, 0.14] },
      { g: 'ball', m: 'skin', b: 'shinNR', p: [0.59, 0.27, 0.41], s: [0.25, 0.53, 0.14] },
      { g: 'ball', m: 'skin', b: 'shinBL', p: [-0.45, 0.27, 0.79], s: [0.17, 0.54, 0.19] },
      { g: 'ball', m: 'skin', b: 'shinBR', p: [0.45, 0.27, 0.79], s: [0.17, 0.54, 0.19] },
      { g: 'ball', m: 'glow', b: 'armR', p: [0.25, 0.75, -0.83], s: [0.1, 0.34, 0.21], f: 'g' },
      { g: 'ball', m: 'glow', b: 'armL', p: [-0.25, 0.75, -0.83], s: [0.1, 0.34, 0.21], f: 'g' },
    ],
  },
};

for (const id of Object.keys(DEFENSE_MOTION)) SHAPES[id] = { ...SHAPES[id], ...DEFENSE_MOTION[id] };   // [C162]

/** Every family: what the view, the dev pages and the generator of src/sim/monsterPoseData.js read */
export const MONSTER_SHAPES = Object.freeze(SHAPES);

/** Family drawn when a type names one this file does not know */
export const MONSTER_SHAPE_FALLBACK = 'crawler';

/** Bones the animation knows (MonstersView); a family uses any subset ('root' is the ground frame) */
// [C119] + leg chains of the 'animal' gait (shin* = elbow / stifle, paw* = wrist / hock, parents leg* -> shin*) and the
// spitter's 'sac'. Appended: the first ten keep their indices. COPY in blender/monsters/monster_common.py GAME_BONES
// (the models store bone indices in _MONB) - change both.
// [C153] + the pairs between the fore and hind legs (*M* = the second pair from the front, *N* = the third, only with
// 8 legs: 4 legs = L, BL; 6 = L, ML, BL; 8 = L, ML, NL, BL; a leg without paw* ends in a tip), the second head
// (head2 / jaw2), the necks (neck / neck2: parent body, the head hangs on its neck) and the tail's links (tail -> tail2
// -> tail3). docs/notes/c153-monster-gait.md. Appended again: the first 19 keep their indices.
export const MONSTER_BONES = Object.freeze(['body', 'head', 'jaw', 'tail', 'armL', 'armR', 'legL', 'legR', 'legBL', 'legBR',
  'shinL', 'shinR', 'shinBL', 'shinBR', 'pawL', 'pawR', 'pawBL', 'pawBR', 'sac',
  'legML', 'legMR', 'shinML', 'shinMR', 'pawML', 'pawMR', 'legNL', 'legNR', 'shinNL', 'shinNR', 'pawNL', 'pawNR',
  'head2', 'jaw2', 'neck', 'neck2', 'tail2', 'tail3',
  // [C162] the two-legged rig (docs/notes/c162-rig.md): pelvis = body, waist, chest, collar bones, elbows, wrists, toes
  'spine', 'chest', 'clavL', 'clavR', 'foreL', 'foreR', 'handL', 'handR', 'toeL', 'toeR',
  // ... and the hind toes of the four-legged rig (c162-rig-quad.md)
  'toeBL', 'toeBR',
  // ... and what hangs from the hands: the Overseer's two chains (parent hand*, each link rigid), the Colossus' hammer (parent handR)
  'chainL', 'chainR', 'chainL2', 'chainR2', 'chainL3', 'chainR3', 'hammer']);

/** [C80] Colour roles (index = the role number in MonstersView and in the model's monInfo attribute) */
export const MONSTER_ROLES = Object.freeze(['skin', 'dark', 'bone', 'glow', 'claw']);
