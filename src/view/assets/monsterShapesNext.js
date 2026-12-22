// STEEL MEN: Crew - [C162] candidates for the next monster models (models/monsters/next/*.glb): families of monsterShapes.js with a
// new rig and their own motion. ONLY dev pages read this (dev/monsters.html?type=<type>&next=1); the game does not.
// Empty now: the eight Defense monsters are in the game (monsterShapesDefense.js, docs/notes/c162-game.md).
//
// A new candidate: <family>: { ...MONSTER_SHAPES.<family>, gait, model: { file: 'next/<file>', footprint }, anim } and its dying time
// below. When accepted: its gait / model / anim go to monsterShapesDefense.js, the dying time to data/defense.json `dyingSeconds`.

export const MONSTER_SHAPES_NEXT = Object.freeze({});

/** How long a candidate dies (s), by family (instead of its type's data/defense.json dyingSeconds) */
export const NEXT_DYING_SECONDS = Object.freeze({});
