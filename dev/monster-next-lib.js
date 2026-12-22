// STEEL MEN: Crew - [C162] a monster model that is not in the game yet (models/monsters/next/, monsterShapesNext.js) on a dev
// page: its type gets the weak spot and the pose record of the new model instead of the generated ones of today's
// (src/sim/monsterPoseData.js), worked out here as the generator does it. Used by dev/monsters.js (?type=warden&next=1).

import { MONSTER_SHAPES } from '../src/view/assets/monsterShapes.js';
import { MONSTER_SHAPES_NEXT, NEXT_DYING_SECONDS } from '../src/view/assets/monsterShapesNext.js';
import { prepareTypePose, poseBound, createPoseState } from '../src/sim/monsterPose.js';
import { DEFENSE_VIEW } from '../src/config.js';
import { poseRecord } from './weakspot-pose-lib.js';

/** All families, the candidates instead of today's ones: the option `shapes` of MonstersView */
export const shapesWithNext = () => Object.assign({}, MONSTER_SHAPES, MONSTER_SHAPES_NEXT);

/** 'warden' or 'tyrant_warden' -> index of the type whose family has a candidate, -1 = none */
export function nextType(types, name) {
  return types.findIndex((t) => (t.id === name || t.id.endsWith(`_${name}`)) && !!MONSTER_SHAPES_NEXT[t.view?.family]);
}

const SPOT_ROOM = 1.15;       // docs/monsters/GUIDE.md ch. 5: radius = the part's half size x this
const up3 = (v) => Math.ceil(v * 1000) / 1000;
const near3 = (v) => Math.round(v * 1000) / 1000;

/** data/defense.json weakSpots entry of a part of the model (docs/monsters/GUIDE.md ch. 5) */
export function spotOf(type, footprint, bone, ref) {
  const W = Math.min(DEFENSE_VIEW.widthMax, Math.max(DEFENSE_VIEW.widthMin, type.radius / type.height / footprint));
  const s = (W * type.height) / type.radius, c = ref.center, h = ref.half;
  return { at: [near3(c[0] * s), near3(c[1]), near3(c[2] * s)], r: up3(Math.max(h[0] * W, h[1], h[2] * W) * SPOT_ROOM), bone };
}

/**
 * Type `index` as it would be with the candidate in the game: weak spots from weakRef (the model's json; null = as today), the
 * pose they move with, the longer dying. Call once the view has loaded the model (view.typeModel[index]). Returns the spots for
 * data/defense.json
 */
export function useCandidate(sim, view, index, weakRef) {
  const type = sim.world.defense.types[index], fam = view.typeModel[index], list = [];
  if (!fam) return null;
  if (weakRef) {
    const mul = type.weakSpots.length > 0 ? type.weakSpots[0].mul : 1;
    for (const bone of Object.keys(weakRef)) list.push(spotOf(type, fam.footprint, bone, weakRef[bone]));
    type.weakSpots = list.map((s) => ({ x: s.at[0], y: s.at[1], z: s.at[2], r: s.r, bone: s.bone, mul }));
  }
  type.pose = prepareTypePose(type, type.view.family, sim.rules.defense, poseRecord(fam, [type]));
  if (type.pose) type.weakBound = Math.max(type.weakBound, poseBound(type));
  for (const m of sim.monsters.list) if (m.type === index && !m.ps) m.ps = createPoseState();
  const dying = NEXT_DYING_SECONDS[type.view.family];
  if (dying) view.dyingSec[index] = dying;
  return list;
}
