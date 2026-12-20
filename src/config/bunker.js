// STEEL MEN: Crew - look of the team bunkers (block C68, src/view/assets/BunkerView.js). Geometry (walls, floor, ramps,
// roof, barriers, bays) is arena data (data/arenas/<id>.json `bunkers`, prepared by src/sim/barriers.js); this file only
// says how it looks. Re-exported by src/config.js: import it from there.

/**
 * [C160] Finished models of a bunker (src/view/assets/BunkerModels.js), drawn instead of the code-made ramps, rails, roof,
 * berm, floor and shafts when the graphics have detail levels. The models fit ONE bunker layout (the one every map uses:
 * floor 54 x 54 at y -5, ramps 22 x 18, shafts 12 m); another layout in an arena's `bunkers` needs other parts
 * (dev/map-test.js compares them). parts: file under the catalog's dir (data/mapPieces.json), `omit` = child nodes left out.
 */
const LIFT_PLATFORM = 'anim_lift_platform';
const BERM_FILE = 'crew/Map_Bunker_Earth_Berm.glb';
const BOTH = Object.freeze(['fps', 'mid']);
const MID = Object.freeze(['mid']);   // the shafts: six per bunker, 22 k triangles each in the fps level
export const BUNKER_MODELS = Object.freeze({
  parts: Object.freeze({
    floor: { file: 'crew/Map_Bunker_Earth_Floor.glb', root: 'Map_Bunker_Earth_Floor', lod: BOTH },
    ramp: { file: 'crew/Map_Bunker_Earth_Ramp.glb', root: 'Map_Bunker_Earth_Ramp', lod: BOTH },
    ceiling: { file: 'crew/Map_Bunker_Earth_Ceiling.glb', root: 'Map_Bunker_Earth_Ceiling', lod: BOTH },
    frame: { file: 'crew/Map_Bunker_Earth_BarrierEmitter.glb', root: 'Map_Bunker_Earth_BarrierEmitter', lod: BOTH },
    bermCorner: { file: BERM_FILE, root: 'Map_Bunker_Earth_Berm', lod: BOTH, omit: ['Berm_15', 'Berm_19'] },
    berm15: { file: BERM_FILE, root: 'Berm_15', lod: BOTH },
    berm19: { file: BERM_FILE, root: 'Berm_19', lod: BOTH },
    shaft: { file: 'crew/Map_LiftShaft.glb', root: 'Map_LiftShaft', lod: MID, omit: [LIFT_PLATFORM] },
  }),
  platformNode: LIFT_PLATFORM,
  platformLevel: 'mid',       // detail level of the moving platforms (one for every distance)
  rimLift: 0.09,              // m above the floor: the light rim over the shaft's collar
  // bunker space (x right, z back), y = world height of the part's origin, rot in degrees; the shafts follow the bays
  layout: Object.freeze([
    { part: 'floor', x: 0, y: -5, z: 0, rot: 0 },
    { part: 'ramp', x: 32, y: 0, z: -3, rot: 90 }, { part: 'ramp', x: -3, y: 0, z: 32, rot: 0 },
    { part: 'frame', x: 22, y: -5, z: -3, rot: 90 }, { part: 'frame', x: -3, y: -5, z: 22, rot: 0 },
    { part: 'ceiling', x: -19, y: 0, z: -19, rot: 0 }, { part: 'ceiling', x: 9, y: 0, z: -19, rot: 0 },
    { part: 'ceiling', x: -19, y: 0, z: 9, rot: 0 }, { part: 'ceiling', x: 9, y: 0, z: 9, rot: 0 },
    { part: 'bermCorner', x: 23, y: 0, z: 23, rot: 0 },
    { part: 'berm15', x: 23, y: 0, z: 23, rot: 0 }, { part: 'berm15', x: 23, y: 0, z: 8, rot: 90 },
    { part: 'berm19', x: 23, y: 0, z: -14, rot: 0 }, { part: 'berm19', x: -33, y: 0, z: 23, rot: 270 },
  ]),
});

/** Bunker look (BunkerView, MechsView lift depth) */
export const BUNKER_VIEW = {
  // m a lift shaft reaches below the bunker floor (approved proposal: floor -5, shaft bottom -17). A riding mech starts
  // this deep under the floor (MechsView) - replaces TDM_VIEW.liftDepth of C67 where C68 draws the shafts.
  shaftDepth: 12,
  shaftSegments: 20,          // sides of a shaft tube / rim / platform
  rimWidth: 0.5,              // m: the light ring around a shaft (on the floor)
  rimOpacity: 0.45,           // [QA 2026-12-11: rims too loud on screen] 1 = opaque
  rimLift: 0.03,              // m above the floor (no z-fighting)
  platformShare: 0.92,        // platform radius = bay radius x this
  platformThickness: 0.5,     // m
  holeLift: 0.02,             // m: the stencil quads above the terrain / floor that cut the ground open
  colors: {
    shaft: 0x1b1f24,          // inside of a shaft
    platform: 0x5a6068,
    free: 0x2f9c52,           // rim of a free bay (muted green, QA: the bright one was too loud)
    busy: 0xc86a1c,           // rim of a taken bay (riding, standing, cooldown)
    floor: 0x6f6d68,
    ramp: 0x83807a,
    rail: 0x30343a,
  },
  // look per bunker `style` (data): 0 = blue team's concrete, 1 = red team's armour plates; walls, berm, roof
  styles: [
    { wall: 0x7d8288, berm: 0x7a6e55, roof: 0x5f656b },
    { wall: 0x5d5752, berm: 0x6b6a66, roof: 0x4c4744 },
  ],
  // light barrier: translucent curtain in the team colour (additive), shimmers when GRAPHICS.map glow is on
  barrier: {
    teamColors: [0x3a5ccc, 0xc8302c],   // per team (index = bunker team); others fall back to the last one
    opacity: 0.35,
    shimmerSpeed: 2.2,        // rad/s of the opacity wave (glow on only)
    shimmerShare: 0.25,       // +- share of the opacity
    flashSeconds: 0.35,       // a hit lights the whole curtain up, fading over this
    flashBoost: 2.5,          // colour multiplier at the moment of a hit
    thickness: 0.3,           // m drawn (the simulation's box may be thicker)
    dimRange: 14,             // m: the own team's curtain fades as the own mech comes this near (it walks through)
    dimShare: 0.3,            // colour share of the own curtain with the own mech in it
  },
};
