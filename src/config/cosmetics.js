// Cosmetics (block C18): looks only - the simulation never reads them (no hit zones, no balance). Shared by the pilots of the
// device (profile.cosmetics), worn in loadouts (loadout.cosmetics = { slot: id }), sold in the cosmetics shop.
// The items, slots and the fit per mech model type are data: data/cosmetics.json. Here are only code constants.
// Re-export from src/config.js is the coordinator's job (docs/notes/c18-cosmetics.md); until then modules import this file directly.

/** Project root as a URL (this file sits in src/config/): data and model paths are relative to it, so the lab works too */
export const COSMETICS_ROOT_URL = new URL('../../', import.meta.url).href;

/** Data file (path from the project root) */
export const COSMETICS_DATA = Object.freeze({ file: 'data/cosmetics.json' });

/** Shape limits of everything cosmetic that is stored (profile) or arrives from outside (network, data) */
export const COSMETIC_LIMITS = Object.freeze({
  idPattern: /^[a-z0-9_]{1,32}$/,     // item id (i18n cosmetic.<id>.name)
  slotPattern: /^[A-Za-z]{1,16}$/,    // slot id (headSet, makeup, back, shoulderL, shoulderR ...)
  maxSlots: 8,                        // slots of one loadout (= at most one item per slot)
  maxOwned: 200,                      // ids in profile.cosmetics.owned
  maxItems: 200,                      // items read from data/cosmetics.json
  maxTags: 8,
  maxAmount: 1_000_000,               // price amount
  maxVariants: 16,                    // [C63] variants per mech model type of one item
  maxReplaces: 16,                    // [C63] torso meshes a 'replace' variant may hide
});

/**
 * [C177] Mount point (MechType.cosmeticAnchors, measured in MechModel.js) of each slot of data/cosmetics.json. The anchor names
 * are not slot ids: head = top centre of the V2 head (*_Head), back = the back face of the torso, shoulderL / shoulderR = above
 * the arm sockets. A slot missing here has no mount point (its 'mount' pieces are not drawn; shells need none).
 */
export const COSMETIC_SLOT_ANCHOR = Object.freeze({
  headSet: 'head',      // head gear: one piece (ears, horns, gentleman ...)
  makeup: 'head',       // a skin over the head (skull), worn with anything
  back: 'back',
  shoulderL: 'shoulderL',
  shoulderR: 'shoulderR',
});

/**
 * [C177] Slot ids renamed since they were stored (user 2026-12-20: head -> headSet, headSkin -> makeup). Old key -> new key.
 * cleanCosmeticsShape (src/cosmetics/shape.js) moves a worn item under the new key, so saved profiles, transfer codes and the
 * loadouts of older network clients keep what they wear. Never reuse an old key as a new slot id.
 */
export const COSMETIC_SLOT_RENAMES = Object.freeze({ head: 'headSet', headSkin: 'makeup' });

/**
 * [C63] How an item is drawn (data/cosmetics.json item / variant `kind`): mount = a piece on a mount point of its slot (fit
 * per model type); shell = a GLB in the coordinates of the torso file, put on the head group as it is (skin shells made on
 * the V2 heads); replace = a shell that also hides the torso meshes named in `replaces` (a remodelled head). First = default.
 */
export const COSMETIC_KINDS = Object.freeze(['mount', 'shell', 'replace']);

/**
 * [C175] Visual effects of an item (data/cosmetics.json item `fx: { type }`): flames = burning flames out of the empty nodes
 * `fire_L_<n>` / `fire_R_<n>` of the piece (GLB or placeholder; node +Y = the flame direction, extras fireScale 0..1 = size).
 */
export const COSMETIC_FX_TYPES = Object.freeze(['flames']);
/** [C175] Name of a fire point node (the interface with the modeller, block C174: never change it without agreement) */
export const COSMETIC_FIRE_NODE = /^fire_[LR]_\d{1,2}$/;
/** [C175] Fire points read from one piece at most (GLB nodes / placeholder points) */
export const COSMETIC_FIRE_MAX_POINTS = 32;

/** Currencies of a price: free = get it in the shop at once; premium = real money later (Steam / Google Play), "Soon" for now */
export const COSMETIC_CURRENCY = Object.freeze({ FREE: 'free', PREMIUM: 'premium' });
export const COSMETIC_CURRENCIES = Object.freeze(Object.values(COSMETIC_CURRENCY));

/** Profile section `cosmetics` (Profile.js) */
export const COSMETICS_DEFAULTS = Object.freeze({ owned: Object.freeze([]) });

/** Default fit of an item on a mech model type (data/cosmetics.json fit.<modelType>.<slot> overrides it) */
export const COSMETIC_FIT_DEFAULT = Object.freeze({
  offset: Object.freeze([0, 0, 0]),   // RTS model units, model frame (+Y up, +Z forward like the RTS models)
  scale: 1,
  rotation: Object.freeze([0, 0, 0]), // degrees, model frame
});

/** Screens added to the main menu (data-screen of the section) and where Esc leads from each */
export const COSMETICS_SCREENS = Object.freeze(['cosmetics']);
export const COSMETICS_BACK = Object.freeze({ cosmetics: 'home' });

/** Shop / workshop UI */
export const COSMETICS_UI = Object.freeze({
  filterAll: 'all',                   // slot filter value "every slot"
  messageSeconds: 3,                  // how long an "acquired / equipped" line stays
});

/**
 * [C175] Flames per graphics effect density (Graphics.effectDensity()): tongues = flame quads per fire point, sparkStride = a
 * spark on every n-th point (0 = no sparks); null = no flames at all (only the glow of the horn's material)
 */
export const COSMETIC_FLAME_DENSITY = Object.freeze({
  full: Object.freeze({ tongues: 3, sparkStride: 2 }),
  reduced: Object.freeze({ tongues: 2, sparkStride: 0 }),
  minimal: null,
});
/** [C175] Burning mechs one view always has room for (coordinator 2026-12-20: 8); sizes COSMETICS_VIEW.flames.maxInstances */
export const COSMETIC_FLAME_MAX_MECHS = 8;

/** Drawing of the cosmetic pieces on mechs (MechModel.setCosmetics, MechsView, WorkshopPreview) */
export const COSMETICS_VIEW = Object.freeze({
  headNodeSuffix: '_Head',            // torso node of the head (V2_Head, see MechV2.js): the anchor `head` sits on top of its bounds
  fallbackHeadShare: 0.22,            // no head node: the head unit = this share of the torso height
  backDepthShare: 0.5,                // back slot: on the back face of the torso, at this share of the torso height
  hideFarBelowEffectScale: 0.5,       // graphics effect scale below this (preset Reduced = 0.2): far mechs show no cosmetics ...
  hideDistance: 45,                   // ... beyond this many metres from the own mech
  // menu preview (WorkshopPreview.setFocus): choosing a piece in the shop / workshop moves the camera to its slot.
  // Heights and distance as shares of the mech height (the head ends at ~1.0, the big ears reach ~1.25).
  // Slots without an entry keep the whole-mech view.
  previewFocus: Object.freeze({
    headSet: Object.freeze({ lookHeightShare: 1.04, cameraHeightShare: 1.12, distanceFactor: 1.25 }),   // [C177] was `head`
    makeup: Object.freeze({ lookHeightShare: 0.92, cameraHeightShare: 0.98, distanceFactor: 0.75 }),    // [C63] the face; [C177] was `headSkin`
  }),
  previewFocusSpeed: 3.5,             // camera move to / from the focus: share of the way per second (eased)
  // placeholder pieces (until the GLB of the modeller exists; same origin: base centre on top of the head, +Y up, +Z forward).
  // Sizes in head units (1 = the head height of the mech type), colours 0xRRGGBB.
  placeholder: Object.freeze({
    bodyColor: 0xd9dde2,
    teamColor: 0xffffff,              // inner side: material `team` (x the team paint)
    roughness: 0.7,
    metalness: 0.1,
    capSegments: 3,
    radialSegments: 8,
    bunnyEars: Object.freeze({
      spacing: 0.24,                  // half the distance between the two ears
      radius: 0.13,
      depthScale: 0.45,               // ears are flat (z scale of the capsule)
      length: 1.5,                    // straight ear (left), base to tip
      splayDeg: 12,                   // outward tilt of each ear
      lowerLength: 0.8,               // bent ear (right): the lower segment ...
      upperLength: 0.75,              // ... and the upper one, folded ...
      foldDeg: 65,                    // ... forward by this angle
      innerScale: 0.62,               // inner side = the ear shape scaled by this (x / y) ...
      innerForward: 0.035,            // ... and moved forward (head units)
    }),
    // [C175] burning demon horns, shape D (user 2026-12-20): two thin horns rising from the sides of the head top, bowing
    // outwards and meeting in a big crescent above it. Left horn (+X = the model's left); the right one is its mirror.
    demonHorns: Object.freeze({
      // cubic Bezier of the left horn's centre line, base (sunk into the helmet) -> tip; [x, y, z] head units, +Z forward
      curve: Object.freeze([
        Object.freeze([0.26, -0.05, 0]),
        Object.freeze([0.70, 0.22, -0.04]),
        Object.freeze([0.62, 0.95, -0.10]),
        Object.freeze([0.13, 1.10, -0.06]),
      ]),
      baseRadius: 0.085,
      tipRadius: 0.006,
      taperPower: 0.8,                // radius = lerp(base, tip, t^power) along the horn
      tubularSegments: 14,
      radialSegments: 6,
      color: 0xd8b56e,                // golden bone (material `horn`: never the team paint)
      emissive: 0xff5a14,             // the glow (kept on every graphics level: on minimal it burns without flames)
      emissiveIntensity: 0.55,
      roughness: 0.55,
      metalness: 0.15,
      // fire points (empty nodes fire_L_<n> / fire_R_<n>, same interface as the GLB of block C174): along the horn at the share
      // t of its length, size fireScale; the flame points up and out (fireOutward = outward share of the direction), the tip
      // point along the horn's tangent lifted up by fireTipLift (share of +Y added to the unit tangent)
      fire: Object.freeze([
        Object.freeze({ t: 0.25, scale: 0.45 }),
        Object.freeze({ t: 0.45, scale: 0.6 }),
        Object.freeze({ t: 0.65, scale: 0.75 }),
        Object.freeze({ t: 0.82, scale: 0.85 }),
        Object.freeze({ t: 1.0, scale: 1.0 }),
      ]),
      fireOutward: 0.45,
      fireTipLift: 1.2,
    }),
  }),
  // [C175] flames of a cosmetic with fx 'flames' (src/view/fx/CosmeticFlames.js): one InstancedMesh of camera-facing quads
  // (additive, procedural texture) per view, for every mech. Sizes in flame units (the GLB's extras fireUnit, else head units
  // of the piece's mech) x the fit scale x the point's fireScale. Colours 0xRRGGBB.
  flames: Object.freeze({
    maxMechs: COSMETIC_FLAME_MAX_MECHS,
    // quads of one view (all mechs) = maxMechs x the most fire points of a piece x (tongues + 1 spark) of the richest level:
    // maxMechs burning mechs always fit. Past it the nearest mechs to the camera burn first, a farther one that no longer fits
    // whole is skipped this frame (CosmeticFlames.end).
    maxInstances: COSMETIC_FLAME_MAX_MECHS * COSMETIC_FIRE_MAX_POINTS
      * (1 + Math.max(...Object.values(COSMETIC_FLAME_DENSITY).map((d) => (d ? d.tongues : 0)))),
    maxDistance: 70,                  // metres from the camera: farther mechs show no flames
    byDensity: COSMETIC_FLAME_DENSITY,
    texture: Object.freeze({ width: 32, height: 64, profileBase: 0.35, profileTip: 0.8, edgePower: 1.5 }),
    tongue: Object.freeze({
      lifeSeconds: 0.55,              // one tongue licks from the point and fades in this long (looping, phase per tongue)
      length: 0.42,                   // quad height at fireScale 1 (grows / shrinks over the life by lengthPulse)
      lengthPulse: 0.5,
      width: 0.2,                     // quad width at fireScale 1, narrowing to (1 - narrow) at the end of the life
      narrow: 0.5,
      rise: 0.3,                      // distance travelled along the flame direction over the life
      wobble: 0.05,                   // sideways sway ...
      wobbleHz: 6,                    // ... per second
      startColor: 0xfff0a0,           // hot yellow at the birth ...
      endColor: 0xff4a10,             // ... deep orange when fading
      brightness: 1.25,               // colour multiplier at the peak ...
      attack: 0.15,                   // ... reached at this share of the life (then fading out to the end)
    }),
    // sparks stay at the horns like the flames (coordinator 2026-12-20, user: fire "around, not above the horns"): same flame
    // unit, at the end of its life a spark is at most reach x tongue.length from its point (along^2 + drift^2 <= 1)
    spark: Object.freeze({
      lifeSeconds: 0.9,
      size: 0.06,
      reach: 1.2,                     // farthest distance from the point, in tongue lengths
      along: 0.9,                     // share of the reach along the flame direction ...
      drift: 0.4,                     // ... and sideways (a side that changes every life)
      color: 0xffc040,
      brightness: 1.5,
    }),
    minFireScale: 0.05,               // points with a smaller fireScale burn not at all
  }),
});
