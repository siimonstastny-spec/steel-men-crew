// STEEL MEN: Crew - [C162] how the Defense monsters move: `gait`, `model` and `anim` of their families, laid over the shapes of
// monsterShapes.js (its last lines). Models: models/monsters/<file>.glb (docs/notes/c162-game.md).
//
//
// Two-legged families: anim.animal = the walk (src/sim/monsterBiped.js, src/view/monsterGait.js), anim.bite / death = key poses
// (src/sim/monsterMoves.js). Angles in degrees, [x, z, y]: X + = front up, limbs forwards; Y + = to the left; Z + = leans left.
// A key of a move lies on top of the posture `stand`; the death's keys are the whole pose.
// Four-legged ones with a bending back (flex, blades): src/sim/monsterQuad.js; hop / ahead of a move = the height and the way of a
// leap (unit), docs/notes/c162-runner-gait.md. A torso with arms on four legs: src/sim/monsterTorso.js, docs/notes/c162-colossus-gait.md.


export const DEFENSE_MOTION = Object.freeze({
  // Warden: a heavy stalker, shoulders forward, the sword arm low; one big cut from over its shoulder; goes down on its knees
  tyrant: {
    gait: 'animal',
    model: { file: 'warden', footprint: 0.345 },
    anim: {
      stepShare: 0.3, legSwing: 16, armSwing: 8, bob: 0.012, sway: 0, lean: 0, tailSway: 0,
      animal: {
        gait: 'walk2', stride: [0.5, 0.85], duty: [0.62, 0.42], lift: [0.035, 0.07], gaitAt: [1.4, 99],
        weight: 0.5, shift: 0.026, look: 1, breath: 0.004,
        foot: { off: 34, fold: 46, up: 14 },
        stand: { body: -3, spine: -8, chest: -10, neck: 8, head: 9, clavL: [0, 0, -8], clavR: [0, 0, 8],
          armL: [17, 2], armR: [15, 2], foreL: 12, foreR: 8, handR: -6 },
        walk: { body: -4, spine: -6, chest: -6, neck: 7, head: 7, armL: 8, armR: 10, foreL: 4 },
        run: { body: -9, spine: -10, chest: -10, neck: 13, head: 12, armL: 18, armR: 16, foreL: 48, foreR: 40 },
        low: [0.035, 0.05, 0.1], bob: [0.014, 0.03],
        pelvis: { yaw: 7, roll: 4 }, chest: { yaw: 8, roll: 3, nod: 2.5 }, headHold: 0.9,
        arms: { swing: [20, 14], elbow: 16, clav: 5, lag: 0.05 },
      },
      // phases: 0 .. 1 wind-up, 1 .. 2 strike (the damage lands at 1), 2 .. 3 recovery
      bite: [
        { at: 0.35, low: 0.1, fwd: -0.015, body: [2, 0, -7], spine: [5, 0, -9], chest: [8, 0, -12], neck: [-7, 0, 14], head: [-5, 0, 12],
          clavR: [14, 12, -8], armR: [66, 26], foreR: 62, handR: 12, armL: [22, -12], foreL: 34 },
        { at: 0.72, low: 0.03, fwd: -0.03, body: [5, 0, -9], spine: [9, 0, -12], chest: [12, 0, -16], neck: [-12, 0, 18], head: [-8, 0, 16],
          clavR: [28, 20, -10], armR: [112, 18], foreR: 84, handR: 20, armL: [38, -16], foreL: 48 },
        { at: 0.88, low: 0.05, fwd: -0.03, body: [5, 0, -10], spine: [10, 0, -13], chest: [13, 0, -17], neck: [-12, 0, 19], head: [-8, 0, 17],
          clavR: [30, 21, -10], armR: [116, 17], foreR: 88, handR: 22, armL: [42, -16], foreL: 50 },
        { at: 1, low: 0.12, fwd: 0.03, body: [-4, 0, 2], spine: [-6, 0, 2], chest: [-8, 0, 3], neck: [6, 0, -3], head: [6, 0, -2],
          clavR: [14, 12, 6], armR: [84, 4], foreR: 36, handR: 2, armL: [10, -14], foreL: 40 },
        { at: 1.6, low: 0.2, fwd: 0.07, body: [-8, 0, 8], spine: [-15, 0, 9], chest: [-17, 0, 13], neck: [17, 0, -12], head: [14, 0, -10],
          clavR: [0, 0, 12], armR: [66, -16], foreR: 10, handR: -4, armL: [-24, -16], foreL: 34 },
        { at: 2, low: 0.22, fwd: 0.07, body: [-9, 0, 9], spine: [-17, 0, 10], chest: [-19, 0, 15], neck: [19, 0, -13], head: [15, 0, -12],
          clavR: [0, -4, 12], armR: [56, -22], foreR: 10, handR: 4, armL: [-28, -16], foreL: 30 },
        { at: 2.3, low: 0.2, fwd: 0.06, body: [-8, 0, 8], spine: [-15, 0, 9], chest: [-17, 0, 13], neck: [16, 0, -11], head: [13, 0, -10],
          clavR: [0, -2, 10], armR: [50, -14], foreR: 14, handR: 4, armL: [-18, -12], foreL: 24 },
      ],
      // shares of dying; hard = it hits the ground there (first the knees, then the body)
      death: [
        { at: 0.09, low: 0.08, body: 3, spine: [4, 2], chest: [8, 4], neck: 10, head: 14, clavL: [0, 0, -8], clavR: [0, 0, 8],
          armL: [14, -14], armR: [10, 16], foreL: 30, foreR: 26 },
        { at: 0.3, low: 0.62, body: -2, spine: [-10, 1], chest: [-12, 2], neck: -8, head: -6, clavL: [0, 0, -8], clavR: [0, 0, 8],
          armL: [26, 4], armR: [24, -2], foreL: 22, foreR: 18, hard: true },
        { at: 0.46, low: 0.65, body: -3, spine: [-15, 2], chest: [-18, 4], neck: [-18, 4], head: [-14, 4], clavL: [0, 0, -10], clavR: [0, 0, 10],
          armL: [34, 4], armR: [32, -2], foreL: 10, foreR: 8 },
        { at: 0.54, low: 0.67, body: -12, spine: [-15, 2], chest: [-16, 4], neck: [-12, 4], head: [-8, 2, 10],
          armL: [44, -6], armR: [42, 8], foreL: 16, foreR: 14, limp: 0 },
        { at: 0.68, low: 1, body: -84, spine: -3, chest: 0, neck: [8, 0, 10], head: [4, 0, 34],
          armL: [72, -40], armR: [60, 44], foreL: 34, foreR: 26, limp: 0.5, hard: true },
        { at: 0.78, low: 1, body: -84, spine: -2, chest: 2, neck: [4, 0, 12], head: [0, 0, 38],
          armL: [72, -42], armR: [60, 46], foreL: 30, foreR: 22, limp: 1 },
        { at: 1, low: 1, body: -84, spine: -2, chest: 2, neck: [4, 0, 12], head: [0, 0, 38],
          armL: [72, -42], armR: [60, 46], foreL: 30, foreR: 22, limp: 1 },
      ],
    },
  },

  // Thrall: a hunched slave with long arms; heavy, lurching steps, it runs at its speed in the game (gears); rakes down with both
  // claws from over its head and snaps after them; killed, it goes down on its knees and slumps onto its face, a little on its side.
  // Its arms never go over 110 deg forwards (c162-thrall.md: the armpit folds), more height comes from the blades and the chest
  crawler: {
    gait: 'animal',
    model: { file: 'thrall', footprint: 0.447 },
    anim: {
      stepShare: 0.4, legSwing: 24, armSwing: 18, bob: 0.02, sway: 0, lean: 0, tailSway: 0,
      animal: {
        gait: 'walk2', gears: true, stride: [0.55, 1.0], duty: [0.62, 0.42], lift: [0.04, 0.08], gaitAt: [0.75, 99],
        weight: 0.55, shift: 0.03, look: 1, breath: 0.005,
        foot: { off: 34, fold: 46, up: 14 },
        stand: { body: -4, spine: -10, chest: -14, neck: 14, head: 12, jaw: -6, clavL: [4, 0, -6], clavR: [4, 0, 6],
          armL: [14, 4], armR: [12, 4], foreL: 22, foreR: 18, handL: 8, handR: 6 },
        walk: { body: -3, spine: -4, chest: -4, neck: 4, head: 3, foreL: 4, foreR: 4 },
        run: { body: -12, spine: -10, chest: -10, neck: 16, head: 12, jaw: -10, armL: 14, armR: 12, foreL: 52, foreR: 48 },
        low: [0.04, 0.06, 0.1], bob: [0.016, 0.035],
        pelvis: { yaw: 8, roll: 6 }, chest: { yaw: 9, roll: 4, nod: 3 }, headHold: 0.85,
        arms: { swing: [26, 20], elbow: 18, clav: 6, lag: 0.07 },
      },
      // phases: 0 .. 1 wind-up, 1 .. 2 strike (the claws land at 1, the jaws snap after them), 2 .. 3 recovery
      bite: [
        { at: 0.3, low: 0.06, fwd: -0.02, body: 3, spine: 4, chest: 6, neck: -4, head: 6, jaw: -20, clavL: [10, 0, -6], clavR: [10, 0, 6],
          armL: [52, -6], armR: [56, -6], foreL: 48, foreR: 50, handL: 10, handR: 10 },
        { at: 0.75, low: 0.08, fwd: -0.04, body: 6, spine: 8, chest: 14, neck: -10, head: 4, jaw: -34, clavL: [18, 0, -14], clavR: [18, 0, 14],
          armL: [88, -10], armR: [92, -10], foreL: 56, foreR: 60, handL: 16, handR: 16 },
        { at: 0.92, low: 0.08, fwd: -0.04, body: 7, spine: 9, chest: 15, neck: -11, head: 3, jaw: -36, clavL: [20, 0, -15], clavR: [20, 0, 15],
          armL: [92, -10], armR: [94, -10], foreL: 58, foreR: 62, handL: 18, handR: 18 },
        { at: 1, low: 0.12, fwd: 0.05, body: -8, spine: -10, chest: -12, neck: 12, head: 4, jaw: -36, clavL: [6, 0, -2], clavR: [6, 0, 2],
          armL: [46, -4], armR: [50, -4], foreL: 30, foreR: 30, handL: -6, handR: -6 },
        { at: 1.4, low: 0.14, fwd: 0.08, body: -11, spine: -12, chest: -14, neck: 18, head: 2, jaw: -38, clavL: [2, 0, 2], clavR: [2, 0, -2],
          armL: [30, -8], armR: [32, -8], foreL: 34, foreR: 34, handL: -10, handR: -10 },
        { at: 1.65, low: 0.14, fwd: 0.09, body: -11, spine: -12, chest: -14, neck: 20, head: -4, jaw: -2, clavL: [2, 0, 2], clavR: [2, 0, -2],
          armL: [28, -8], armR: [30, -8], foreL: 36, foreR: 36, handL: -8, handR: -8 },
        { at: 2.1, low: 0.1, fwd: 0.06, body: -8, spine: -10, chest: -12, neck: 16, head: 2, jaw: -8, armL: [24, -2], armR: [24, -2],
          foreL: 34, foreR: 32 },
        { at: 2.6, low: 0.06, fwd: 0.02, body: -2, spine: -4, chest: -5, neck: 6, head: 4, jaw: -8, armL: [8, 0], armR: [8, 0], foreL: 6, foreR: 6 },
      ],
      // shares of dying; hard = it hits the ground there (first the knees, then the body)
      death: [
        { at: 0.08, low: 0.06, body: 6, spine: [6, 3], chest: [10, 5], neck: 14, head: [18, 0, 8], jaw: -32, clavL: [0, 0, -10], clavR: [0, 0, 10],
          armL: [24, -12], armR: [8, 20], foreL: 50, foreR: 30 },
        { at: 0.28, low: 0.6, body: -2, spine: [-12, 3], chest: [-14, 4], neck: -6, head: [-4, 0, 6], jaw: -26, clavL: [0, 0, -8], clavR: [0, 0, 8],
          armL: [30, 6], armR: [20, -4], foreL: 30, foreR: 20, hard: true },
        { at: 0.44, low: 0.64, body: -4, spine: [-16, 4], chest: [-19, 6], neck: [-14, 6], head: [-10, 4], jaw: -22, clavL: [0, 0, -10], clavR: [0, 0, 10],
          armL: [38, 4], armR: [30, -6], foreL: 16, foreR: 14 },
        { at: 0.53, low: 0.66, body: [-14, 6], spine: [-16, 4], chest: [-16, 6], neck: [6, 6], head: [8, 4, 12], jaw: -20,
          armL: [46, -4], armR: [40, 10], foreL: 20, foreR: 16, limp: 0 },
        { at: 0.68, low: 1, body: [-82, 14], spine: -3, chest: [0, 4], neck: [18, 0, 16], head: [12, 0, 36], jaw: -24,
          armL: [74, -38], armR: [56, 48], foreL: 40, foreR: 26, limp: 0.5, hard: true },
        { at: 0.8, low: 1, body: [-82, 16], spine: -2, chest: [2, 4], neck: [10, 0, 18], head: [6, 0, 40], jaw: -18,
          armL: [74, -40], armR: [56, 50], foreL: 36, foreR: 22, limp: 1 },
        { at: 1, low: 1, body: [-82, 16], spine: -2, chest: [2, 4], neck: [10, 0, 18], head: [6, 0, 40], jaw: -16,
          armL: [74, -40], armR: [56, 50], foreL: 36, foreR: 22, limp: 1 },
      ],
    },
  },

  // Brute: a slow mountain of muscle, its knuckles low, the whole weight over every foot; both fists up and down like a hammer, the
  // big left one first; killed, it drops onto its knees, sways and falls on its face. Arms: as the Thrall, never over 110 deg
  ogre: {
    gait: 'animal',
    model: { file: 'brute', footprint: 0.495 },
    anim: {
      stepShare: 0.4, legSwing: 18, armSwing: 14, bob: 0.02, sway: 0, lean: 0, tailSway: 0,
      animal: {
        gait: 'walk2', stride: [0.42, 0.6], duty: [0.64, 0.45], lift: [0.04, 0.06], gaitAt: [1.4, 99],
        weight: 0.65, shift: 0.04, look: 1, breath: 0.006,
        foot: { off: 30, fold: 40, up: 12 },
        stand: { body: -3, spine: -7, chest: -9, neck: 8, head: 10, jaw: -3, clavL: [0, 0, -5], clavR: [0, 0, 5],
          armL: [10, -6], armR: [8, 5], foreL: 34, foreR: 30, handL: 6, handR: 6 },
        walk: { body: -4, spine: -4, chest: -4, neck: 5, head: 6, foreL: 22, foreR: 20 },
        run: { body: -9, spine: -8, chest: -8, neck: 11, head: 11, armL: 12, armR: 12, foreL: 40, foreR: 38 },
        low: [0.04, 0.08, 0.1], bob: [0.016, 0.03],
        pelvis: { yaw: 7, roll: 5 }, chest: { yaw: 10, roll: 5, nod: 2.5 }, headHold: 0.9,
        arms: { swing: [18, 20], elbow: 12, clav: 5, lag: 0.08 },
      },
      // phases: 0 .. 1 wind-up, 1 .. 2 strike (the fists land at 1), 2 .. 3 recovery
      bite: [
        { at: 0.35, low: 0.1, fwd: -0.01, body: [-2, -2], spine: -5, chest: [-6, -3], neck: 8, head: 4, jaw: -8, clavL: [2, 0, -4], clavR: [2, 0, 4],
          armL: [18, -8], armR: [16, 8], foreL: 36, foreR: 34 },
        { at: 0.78, low: 0.04, fwd: -0.04, body: [6, 2], spine: 8, chest: [13, 3], neck: -8, head: 2, jaw: -32, clavL: [17, 0, -12], clavR: [14, 0, 10],
          armL: [90, -8], armR: [84, 8], foreL: 48, foreR: 46, handL: 8, handR: 8 },
        { at: 0.92, low: 0.04, fwd: -0.05, body: [7, 2], spine: 9, chest: [14, 3], neck: -9, head: 1, jaw: -35, clavL: [19, 0, -13], clavR: [16, 0, 11],
          armL: [94, -8], armR: [88, 8], foreL: 52, foreR: 50, handL: 10, handR: 10 },
        { at: 1, low: 0.08, fwd: 0.03, body: [-6, -1], spine: -8, chest: [-8, -2], neck: 10, head: 4, jaw: -36, clavL: [8, 0, -2], clavR: [8, 0, 2],
          armL: [72, -2], armR: [74, 2], foreL: 0, foreR: 4 },
        { at: 1.35, low: 0.14, fwd: 0.07, body: [-11, -2], spine: -11, chest: [-12, -3], neck: 20, head: 6, jaw: -30, clavL: [2, 0, 4], clavR: [2, 0, -4],
          armL: [58, 2], armR: [62, -2], foreL: -12, foreR: 0, hard: true },
        { at: 2.05, low: 0.14, fwd: 0.07, body: [-10, -2], spine: -10, chest: [-11, -3], neck: 20, head: 8, jaw: -20, clavL: [2, 0, 4], clavR: [2, 0, -4],
          armL: [56, 2], armR: [59, -2], foreL: -12, foreR: 2 },
        { at: 2.6, low: 0.06, fwd: 0.03, body: -4, spine: -5, chest: -5, neck: 8, head: 4, jaw: -8, armL: 26, armR: 24, foreL: 16, foreR: 14 },
      ],
      // shares of dying; hard = it hits the ground there (first the knees, then the body)
      death: [
        { at: 0.1, low: 0.05, body: [5, -4], spine: [5, -3], chest: [9, -5], neck: 12, head: [14, 0, -10], jaw: -34, clavL: [0, 0, -8], clavR: [0, 0, 8],
          armL: [6, -20], armR: [26, 10], foreL: 26, foreR: 52 },
        { at: 0.3, low: 0.58, body: -2, spine: [-10, -3], chest: [-13, -4], neck: -4, head: -2, jaw: -28, clavL: [0, 0, -6], clavR: [0, 0, 6],
          armL: [22, -6], armR: [30, 4], foreL: 24, foreR: 34, hard: true },
        { at: 0.48, low: 0.62, body: -3, spine: [-12, 5], chest: [-16, 7], neck: [-10, 4], head: [-8, 4], jaw: -22, clavL: [0, 0, -8], clavR: [0, 0, 8],
          armL: [30, -4], armR: [32, 4], foreL: 14, foreR: 16 },
        { at: 0.57, low: 0.64, body: [-14, 4], spine: [-13, 4], chest: [-13, 4], neck: [6, 4], head: [8, 4, 8], jaw: -20,
          armL: [42, -10], armR: [42, 10], foreL: 18, foreR: 18, limp: 0 },
        { at: 0.7, low: 1, body: [-83, 1], spine: -3, chest: 3, neck: [18, 0, 10], head: [12, 0, 28], jaw: -22,
          armL: [62, -48], armR: [60, 48], foreL: 30, foreR: 34, limp: 0.5, hard: true },
        { at: 0.8, low: 1, body: [-83, 1], spine: -2, chest: 5, neck: [10, 0, 12], head: [6, 0, 34], jaw: -18,
          armL: [62, -50], armR: [60, 50], foreL: 26, foreR: 34, limp: 1 },
        { at: 1, low: 1, body: [-83, 1], spine: -2, chest: 5, neck: [10, 0, 12], head: [6, 0, 34], jaw: -16,
          armL: [62, -50], armR: [60, 50], foreL: 26, foreR: 34, limp: 1 },
      ],
    },
  },

  // Spitter: a careful insect walk under its swinging sac (no bending back: `walk4` of monsterGait.js); it draws its head back, the
  // sac swells, and it spits with its whole neck; killed, its legs slide apart under the sac. Neck and head never far down AND aside
  // (c162-spitter.md); swell at most 0.08 (tried on the mesh up to there)
  spitter: {
    gait: 'animal',
    model: { file: 'spitter', footprint: 0.453 },
    anim: {
      stepShare: 0.35, legSwing: 22, armSwing: 0, bob: 0.012, sway: 0, lean: 0, tailSway: 0,
      animal: {
        gait: 'walk4', stride: 0.4, duty: 0.66, lift: 0.035, fold: [-18, -14], toe: [0, 0.05],
        bob: 0.01, roll: 2.5, yaw: 3, headNod: 3, headYaw: 0.6, tailYaw: 8, tailLift: 3, weight: 0.4, shift: 0.015, look: 1, breath: 0.006,
        sac: { bob: 0.008, roll: 4, lag: 0.9 },
      },
      // phases: 0 .. 1 wind-up, 1 .. 2 strike (it spits at 1), 2 .. 3 recovery
      ranged: [
        { at: 0.45, low: 0.06, fwd: -0.02, body: 3, neck: 10, head: 4, jaw: -6, sac: 3, swell: 0.04, tail: 6, tail2: 4 },
        { at: 0.85, low: 0.12, fwd: -0.045, body: 6, neck: 18, head: 8, jaw: -12, sac: 5, swell: 0.08, tail: 8, tail2: 6 },
        { at: 1, low: 0.08, fwd: 0, body: 2, neck: 4, head: 10, jaw: -40, sac: 0, swell: 0.05, tail: 4, tail2: 2 },
        { at: 1.3, low: 0.04, fwd: 0.045, body: -5, neck: -12, head: 8, jaw: -45, sac: -5, swell: -0.03, tail: 2, hard: true },
        { at: 1.9, low: 0.05, fwd: 0.04, body: -4, neck: -11, head: 6, jaw: -36, sac: -2, swell: -0.03, tail: 2 },
        { at: 2.2, low: 0.04, fwd: 0.02, body: -2, neck: [-6, 0, 6], head: [2, 0, 6], jaw: -18, sac: 2, swell: -0.01 },
        { at: 2.5, low: 0.02, fwd: 0.01, body: -1, neck: [-2, 0, -5], head: [0, 0, -6], jaw: -8, sac: -1 },
      ],
      // shares of dying; hard = the belly hits the ground there
      death: [
        { at: 0.1, low: 0.05, body: [4, -3], neck: 16, head: 12, jaw: -40, sac: [4, 3], swell: 0.06, tail: 10, tail2: 8 },
        { at: 0.26, low: 0.45, body: [-5, 5], neck: 8, head: 8, jaw: -36, sac: [-3, -4], swell: 0.03, tail: 12, tail2: 6, spread: 0.3 },
        { at: 0.42, low: 1, body: [-2, 6], neck: 4, head: 6, jaw: -30, sac: [-5, -6], swell: -0.02, tail: 8, limp: 0.3, spread: 0.7, hard: true },
        { at: 0.52, low: 1, body: [-1, 5], neck: 8, head: 6, jaw: -20, sac: [2, 2], swell: 0.02, tail: 4, limp: 0.7, spread: 0.8 },
        { at: 0.66, low: 1, body: [-2, 6], jaw: -18, sac: [-2, -4], swell: -0.02, limp: 1, spread: 0.85 },
        { at: 1, low: 1, body: [-2, 6], jaw: -16, sac: [-2, -5], swell: -0.03, limp: 1, spread: 0.85 },
      ],
    },
  },

  // Plasma caster: tall, thin and upright, it stalks smoothly with its glowing palms held before it; gathers the plasma between them at
  // its chest and thrusts both palms out; killed, it arches back with its arms wide, drops onto its knees and falls on its face.
  // Thighs at most about 30 deg in the walk (c162-plasma.md: the loin cloth spreads)
  caster: {
    gait: 'animal',
    model: { file: 'plasma', footprint: 0.376 },
    anim: {
      stepShare: 0.35, legSwing: 18, armSwing: 6, bob: 0.01, sway: 0, lean: 0, tailSway: 0,
      animal: {
        gait: 'walk2', stride: [0.44, 0.7], duty: [0.64, 0.45], lift: [0.025, 0.045], gaitAt: [1.4, 99], turnStep: 75,
        weight: 0.4, shift: 0.02, look: 1, breath: 0.006,
        foot: { off: 28, fold: 34, up: 12 },
        stand: { body: -1, spine: -4, chest: -7, neck: -4, head: 12, jaw: -2, clavL: [2, 0, -3], clavR: [2, 0, 3],
          armL: [14, 2], armR: [10, -2], foreL: 42, foreR: 38, handL: 10, handR: 10 },
        walk: { body: -3, spine: -3, chest: -3, neck: 2, head: 6, armL: 4, armR: 4 },
        run: { body: -8, spine: -6, chest: -6, neck: 8, head: 10, armL: 8, armR: 8, foreL: 16, foreR: 16 },
        low: [0.02, 0.035, 0.08], bob: [0.009, 0.02],
        pelvis: { yaw: 6, roll: 3 }, chest: { yaw: 6, roll: 2, nod: 1.5 }, headHold: 0.95,
        arms: { swing: [7, 9], elbow: 7, clav: 3, lag: 0.1 },
      },
      // phases: 0 .. 1 wind-up, 1 .. 2 strike (the plasma leaves the palms at 1), 2 .. 3 recovery
      ranged: [
        { at: 0.3, low: 0.03, body: -2, spine: -4, chest: -6, neck: -2, head: 4, jaw: -4, clavL: [6, 0, -6], clavR: [6, 0, 6],
          armL: [12, 12], armR: [16, -12], foreL: 34, foreR: 38, handL: 10, handR: 10 },
        { at: 0.7, low: 0.06, fwd: -0.02, body: 3, spine: 4, chest: 7, neck: 2, head: 4, jaw: -14, clavL: [4, 0, 8], clavR: [4, 0, -8],
          armL: [22, 6], armR: [26, -6], foreL: 62, foreR: 64, handL: 22, handR: 22 },
        { at: 0.88, low: 0.08, fwd: -0.03, body: 4, spine: 5, chest: 9, neck: 2, head: 3, jaw: -18, clavL: [2, 0, 12], clavR: [2, 0, -12],
          armL: [20, 4], armR: [24, -4], foreL: 66, foreR: 68, handL: 26, handR: 26 },
        { at: 1, low: 0.06, fwd: 0.03, body: -5, spine: -5, chest: -6, neck: 6, head: 4, jaw: -32, clavL: [10, 0, -8], clavR: [10, 0, 8],
          armL: [80, 6], armR: [84, -6], foreL: -26, foreR: -22, handL: 30, handR: 30, hard: true },
        { at: 1.25, low: 0.05, fwd: 0, body: 2, spine: 2, chest: 3, neck: 2, head: 5, jaw: -28, clavL: [6, 0, -4], clavR: [6, 0, 4],
          armL: [84, 0], armR: [88, 0], foreL: -6, foreR: -2, handL: 26, handR: 26 },
        { at: 2, low: 0.04, body: -2, spine: -2, chest: -3, neck: 2, head: 3, jaw: -14, armL: [52, 2], armR: [56, -2], foreL: -4, foreR: 0,
          handL: 10, handR: 10 },
        { at: 2.5, low: 0.02, body: -1, spine: -2, chest: -3, neck: -2, head: -2, jaw: -4, armL: [12, 0], armR: [16, 0], foreL: 2, foreR: 2 },
      ],
      // shares of dying; hard = it hits the ground there (first the knees, then the body)
      death: [
        { at: 0.12, low: 0.04, body: 6, spine: [8, -3], chest: [14, -4], neck: 16, head: [22, 0, 8], jaw: -38, clavL: [-4, 0, -10], clavR: [-4, 0, 10],
          armL: [20, -48], armR: [34, 42], foreL: 40, foreR: 30, handL: -20, handR: -20 },
        { at: 0.32, low: 0.6, body: 1, spine: [2, -3], chest: [4, -4], neck: 8, head: [12, 0, 6], jaw: -34, clavL: [0, 0, -8], clavR: [0, 0, 8],
          armL: [16, -30], armR: [22, 26], foreL: 34, foreR: 28, hard: true },
        { at: 0.48, low: 0.64, body: -3, spine: [-14, 3], chest: [-18, 5], neck: [-14, 4], head: [-14, 5], jaw: -22, clavL: [0, 0, -6], clavR: [0, 0, 6],
          armL: [30, -4], armR: [32, 4], foreL: 18, foreR: 16 },
        { at: 0.57, low: 0.66, body: [-14, 3], spine: [-14, 3], chest: [-14, 4], neck: [6, 4], head: [8, 4, -10], jaw: -20,
          armL: [44, -8], armR: [44, 10], foreL: 20, foreR: 18, limp: 0 },
        { at: 0.71, low: 1, body: [-83, 4], spine: -3, chest: 2, neck: [42, 0, -12], head: [0, 0, -26], jaw: -22,
          armL: [66, -44], armR: [80, 34], foreL: 34, foreR: 24, limp: 0.5, hard: true },
        { at: 0.8, low: 1, body: [-83, 4], spine: -2, chest: 3, neck: [30, 0, -14], head: [-24, 0, -30], jaw: -18,
          armL: [66, -46], armR: [80, 36], foreL: 30, foreR: 20, limp: 1 },
        { at: 1, low: 1, body: [-83, 4], spine: -2, chest: 3, neck: [30, 0, -14], head: [-24, 0, -30], jaw: -16,
          armL: [66, -46], armR: [80, 36], foreL: 30, foreR: 20, limp: 1 },
      ],
    },
  },

  // Overseer: tall and gaunt, it strides slowly with its arms hanging away from the body, the chains swinging under its fists
  // (anim.chains, src/view/monsterChains.js); swings the right chain up over its shoulder and whips it down in front; killed, it
  // sinks onto its knees and falls on its face. Neck and head together at most 20 deg forward (c162-overseer.md: the beak)
  overseer: {
    gait: 'animal',
    model: { file: 'overseer', footprint: 0.267 },
    anim: {
      stepShare: 0.32, legSwing: 18, armSwing: 10, bob: 0.012, sway: 0, lean: 0, tailSway: 0,
      chains: { tip: 0.11, thick: 0.02, bend: 15 },
      animal: {
        gait: 'walk2', stride: [0.52, 0.8], duty: [0.63, 0.45], lift: [0.03, 0.055], gaitAt: [1.4, 99], turnStep: 75,
        weight: 0.45, shift: 0.022, look: 1, breath: 0.004,
        foot: { off: 30, fold: 40, up: 12 },
        stand: { body: -2, spine: -6, chest: -7, neck: 4, head: 6, clavL: [0, 0, -4], clavR: [0, 0, 4],
          armL: [16, -4], armR: [12, 4], foreL: 14, foreR: 18, handL: 0, handR: 0 },
        walk: { body: -3, spine: -4, chest: -4, neck: 5, head: 5, armL: 4, armR: 4 },
        run: { body: -8, spine: -7, chest: -7, neck: 10, head: 9, armL: 8, armR: 8, foreL: 16, foreR: 16 },
        low: [0.02, 0.035, 0.08], bob: [0.01, 0.024],
        pelvis: { yaw: 7, roll: 3 }, chest: { yaw: 8, roll: 2, nod: 2 }, headHold: 0.95,
        arms: { swing: [16, 14], elbow: 10, clav: 4, lag: 0.07 },
      },
      // phases: 0 .. 1 wind-up, 1 .. 2 strike (the damage lands at 1), 2 .. 3 recovery
      bite: [
        { at: 0.3, low: 0.06, fwd: -0.01, body: [2, 0, -5], spine: [3, 0, -6], chest: [4, 0, -10], neck: [-2, 0, 9], head: [-2, 0, 9],
          clavR: [-6, 0, 4], armR: [-34, 14], foreR: 0, armL: [18, -8], foreL: 22 },
        { at: 0.62, low: 0.02, fwd: -0.03, body: [5, 0, -7], spine: [7, 0, -9], chest: [10, 0, -14], neck: [-6, 0, 13], head: [-5, 0, 12],
          clavR: [22, 12, -8], armR: [96, 26], foreR: 40, armL: [30, -12], foreL: 34 },
        { at: 0.76, whip: 0.5, low: 0.03, fwd: -0.03, body: [5, 0, -8], spine: [9, 0, -10], chest: [12, 0, -15], neck: [-7, 0, 14], head: [-6, 0, 13],
          clavR: [26, 16, -10], armR: [118, 16], foreR: 44, armL: [30, -12], foreL: 32 },
        { at: 0.9, whip: 1, low: 0.06, body: [0, 0, -2], spine: [1, 0, -3], chest: [2, 0, -5], neck: [-2, 0, 5], head: [0, 0, 5],
          clavR: [24, 12, -4], armR: [106, 8], foreR: 36, armL: [20, -14], foreL: 32 },
        { at: 1, whip: 1, low: 0.1, fwd: 0.03, body: [-5, 0, 3], spine: [-7, 0, 3], chest: [-8, 0, 5], neck: [4, 0, -4], head: [6, 0, -3],
          clavR: [14, 8, 4], armR: [88, 2], foreR: 4, armL: [6, -14], foreL: 34, hard: true },
        { at: 2, whip: 0.9, low: 0.14, fwd: 0.05, body: [-7, 0, 6], spine: [-10, 0, 7], chest: [-12, 0, 10], neck: [10, 0, -9], head: [10, 0, -8],
          clavR: [4, 0, 8], armR: [66, -6], foreR: -6, armL: [-12, -14], foreL: 24 },
        { at: 2.35, whip: 0.2, low: 0.12, fwd: 0.04, body: [-6, 0, 5], spine: [-8, 0, 6], chest: [-10, 0, 8], neck: [8, 0, -8], head: [8, 0, -6],
          clavR: [0, 0, 6], armR: [44, -6], foreR: 6, armL: [-12, -10], foreL: 18 },
      ],
      // shares of dying; hard = it hits the ground there (first the knees, then the body)
      death: [
        { at: 0.1, low: 0.06, body: 4, spine: [5, 3], chest: [9, 4], neck: 10, head: 14, clavL: [0, 0, -8], clavR: [0, 0, 8],
          armL: [12, -24], armR: [16, 22], foreL: 26, foreR: 30 },
        { at: 0.32, low: 0.62, body: -1, spine: [-7, 2], chest: [-8, 3], neck: 0, head: 2, clavL: [0, 0, -6], clavR: [0, 0, 6],
          armL: [22, -10], armR: [20, 10], foreL: 20, foreR: 22, hard: true },
        { at: 0.47, low: 0.65, body: -3, spine: [-13, 3], chest: [-15, 4], neck: [-4, 4], head: [-4, 5], clavL: [0, 0, -8], clavR: [0, 0, 8],
          armL: [32, -6], armR: [30, 6], foreL: 12, foreR: 14 },
        { at: 0.56, low: 0.67, body: [-13, 2], spine: [-14, 2], chest: [-14, 4], neck: [4, 4], head: [4, 3, -10],
          armL: [44, -8], armR: [42, 10], foreL: 18, foreR: 16, limp: 0 },
        { at: 0.7, low: 1, body: [-84, 3], spine: -3, chest: 1, neck: [36, 0, -12], head: [4, 0, -28],
          armL: [70, -42], armR: [62, 44], foreL: 32, foreR: 26, limp: 0.5, hard: true },
        { at: 0.8, low: 1, body: [-84, 3], spine: -2, chest: 2, neck: [28, 0, -14], head: [-10, 0, -32],
          armL: [70, -44], armR: [62, 46], foreL: 28, foreR: 22, limp: 1 },
        { at: 1, low: 1, body: [-84, 3], spine: -2, chest: 2, neck: [28, 0, -14], head: [-10, 0, -32],
          armL: [70, -44], armR: [62, 46], foreL: 28, foreR: 22, limp: 1 },
      ],
    },
  },

  // Colossus: a centaur, a mountain on four pillars (src/sim/monsterTorso.js): short heavy steps, its belly rolls, the torso rides on it
  // and the hammer nods behind the fist; heaves the hammer over its shoulder and brings it down in front with its whole weight; killed,
  // its fore legs give way, the belly hits the ground and the torso slumps over it. Neck and head together at most 22 deg
  // (c162-colossus.md: the plates under the chin stretch)
  colossus: {
    gait: 'animal',
    model: { file: 'colossus', footprint: 0.41 },
    anim: {
      stepShare: 0.3, legSwing: 14, armSwing: 0, bob: 0.012, sway: 0, lean: 0, tailSway: 0,
      animal: {
        gait: 'walk4', stride: 0.24, duty: 0.7, lift: 0.03, fold: [-12, -10], toe: [0.04, 0.03],
        bob: 0.01, roll: 3, yaw: 2.5, headNod: 1, headYaw: 0.5, tailYaw: 9, tailLift: 0, weight: 0.6, shift: 0.02, look: 0.6, breath: 0.006,
        stand: { spine: -2, chest: -3, neck: 2, head: 3, jaw: -2, armL: [6, -4], armR: [4, 2], foreL: 10, foreR: 4, hammer: -4 },
        walk: { spine: -2, chest: -2, neck: 1, head: 2, armL: 4, armR: 4, foreL: 6 },
        torso: { hold: 1.4, lag: 0.06, yaw: 6, nod: 2, headHold: 0.9,
          arms: { swing: [12, 6], elbow: 8, clav: 3, lag: 0.05 }, held: { swing: 5, lag: 0.12 } },
      },
      // phases: 0 .. 1 wind-up, 1 .. 2 strike (the damage lands at 1), 2 .. 3 recovery
      bite: [
        { at: 0.3, low: 0.06, fwd: -0.01, body: 1, spine: [3, 0, -5], chest: [3, 0, -7], neck: [-1, 0, 6], head: [2, 0, 6], jaw: -8,
          clavR: [4, 4, -4], armR: [28, 8], foreR: 20, hammer: -16, armL: [12, -8], foreL: 16, tail: 4 },
        { at: 0.72, low: 0.02, fwd: -0.03, body: 4, spine: [7, 0, -8], chest: [10, 0, -10], neck: [-4, 0, 9], head: [-2, 0, 9], jaw: -22,
          clavR: [10, 8, -8], armR: [70, 10], foreR: 34, hammer: -18, armL: [30, -14], foreL: 26, tail: 6 },
        { at: 0.9, low: 0.02, fwd: -0.035, body: 5, spine: [8, 0, -9], chest: [11, 0, -11], neck: [-4, 0, 10], head: [-3, 0, 10], jaw: -26,
          clavR: [12, 9, -9], armR: [75, 9], foreR: 36, hammer: -8, armL: [32, -14], foreL: 28, tail: 6 },
        { at: 1, low: 0.08, fwd: 0.03, body: -4, spine: [-7, 0, 3], chest: [-9, 0, 4], neck: [4, 0, -3], head: [6, 0, -3], jaw: -28,
          clavR: [8, 4, 0], armR: [54, 2], foreR: 2, hammer: [-56, 0, 24], armL: [4, -14], foreL: 26, tail: -4 },
        { at: 1.4, low: 0.16, fwd: 0.05, body: -8, spine: [-11, 0, 6], chest: [-13, 0, 8], neck: [9, 0, -7], head: [11, 0, -6], jaw: -24,
          clavR: [2, 0, 4], armR: [36, -4], foreR: -6, hammer: [-104, 0, 26], armL: [-10, -14], foreL: 24, tail: -6, hard: true },
        { at: 2.15, low: 0.15, fwd: 0.05, body: -7, spine: [-11, 0, 6], chest: [-12, 0, 7], neck: [9, 0, -7], head: [11, 0, -6], jaw: -14,
          clavR: [2, 0, 4], armR: [33, -4], foreR: -4, hammer: [-100, 0, 26], armL: [-8, -12], foreL: 22, tail: -5 },
        { at: 2.6, low: 0.08, fwd: 0.02, body: -3, spine: [-5, 0, 2], chest: [-5, 0, 3], neck: [4, 0, -3], head: [5, 0, -2], jaw: -6,
          clavR: 1, armR: [22, 2], foreR: 10, hammer: [-46, 0, 14], armL: [2, -6], foreL: 12, tail: -2 },
      ],
      // shares of dying; hard = it hits the ground there (the belly)
      death: [
        { at: 0.12, low: 0.05, body: [3, 2], spine: [5, 3], chest: [9, 4], neck: 6, head: [10, 0, 8], jaw: -30, clavL: [0, 0, -4], clavR: [0, 0, 4],
          armL: [20, -20], armR: [34, 12], foreL: 26, foreR: 20, hammer: -10, tail: 8, tail2: 6 },
        { at: 0.32, low: 0.5, body: [-7, -4], spine: [-2, -3], chest: [-3, -3], neck: 2, head: 4, jaw: -28,
          armL: [24, -16], armR: [30, 10], foreL: 20, foreR: 14, hammer: -34, tail: 10, tail2: 8, spread: 0.3 },
        { at: 0.48, low: 1, body: [-5, -5], spine: [-8, -3], chest: [-11, -4], neck: [-4, -2], head: [-6, -2], jaw: -22,
          armL: [26, -10], armR: [26, 10], foreL: 12, foreR: 8, hammer: -60, tail: 14, tail2: 6, tail3: -4, spread: 0.7, limp: 0, hard: true },
        { at: 0.56, low: 1, body: [-4, -4], spine: [-7, -3], chest: [-9, -4], neck: [-2, -2], head: [-2, -2], jaw: -20,
          armL: [24, -10], armR: [26, 18], foreL: 10, handL: -8, foreR: 10, hammer: [-72, 0, 6], tail: 18, tail2: 6, tail3: -8, spread: 0.8, limp: 0.1 },
        { at: 0.74, low: 1, body: [-5, -5], spine: [-22, -5], chest: [-24, -6], neck: [-8, -2, 4], head: [-12, -3, 8], jaw: -20,
          armL: [24, 13], armR: [58, 16], foreL: [-8, 18], handL: -42, foreR: 0, hammer: [-121, 0, 6], tail: 22, tail2: 4, tail3: -14, spread: 0.85, limp: 0.7, hard: true },
        { at: 1, low: 1, body: [-5, -5], spine: [-22, -5], chest: [-24, -6], neck: [-8, -2, 4], head: [-12, -3, 8], jaw: -18,
          armL: [24, 13], armR: [58, 16], foreL: [-8, 18], handL: -42, foreR: 0, hammer: [-121, 0, 6], tail: 22, tail2: 4, tail3: -14, spread: 0.85, limp: 1,
          // the torso lies on its belly, the arms hang down beside it, the hammer leans on the fore foot (sinking, it would go through it)
          firm: ['spine', 'chest', 'neck', 'head', 'clavL', 'clavR', 'armL', 'armR', 'foreL', 'foreR', 'handL', 'handR', 'hammer', 'tail', 'tail2', 'tail3'] },
      ],
    },
  },

  // Runner: a lean hound that gallops with its whole back; one leap at the throat and back out of reach; killed, its fore legs
  // give way and it goes over onto its side (src/sim/monsterQuad.js)
  hound: {
    gait: 'animal',
    model: { file: 'runner', footprint: 0.486 },
    anim: {
      stepShare: 0.35, legSwing: 34, armSwing: 0, bob: 0.012, sway: 0, lean: 0, tailSway: 0,
      animal: {
        gait: 'walk4', stride: [0.6, 0.85, 1.1], duty: [0.66, 0.48, 0.34], lift: [0.06, 0.08, 0.11], gaitAt: [0.45, 0.8],
        // never quite straight legs; the foot folds in the swing (deg; FOOT of monsterGait.js)
        legs: { F: { reach: 0.97, foot: { fold: 50 } }, B: { reach: 0.965, lift: [0.05, 0.065, 0.075] } },
        fold: [-42, -35], weight: 0.35, shift: 0.012, look: 1, breath: 0.005,
        walk: { neck: -6, head: 4, tail: 4 },
        run: { neck: -10, head: 8, tail: 6 },
        low: [0, 0, 0, 0], bob: [0.008, 0.014, 0.018],
        pelvis: { yaw: 5, roll: 3 }, chest: { yaw: 4, roll: 3 },
        flex: { body: 14, spine: 18, chest: 16, trot: 0.12 }, rock: 4, headHold: 0.9, nod: 3,
        blades: { swing: [9, 11, 16], rise: 0.012 },
        tailYaw: 9, tailLift: 4, tailWave: 12,
      },
      // phases: 0 .. 1 wind-up, 1 .. 2 strike (the damage lands at 1), 2 .. 3 recovery; off the ground 0.72 .. 2.15 and 2.42 .. 2.8
      bite: [
        { at: 0.42, low: 0.17, fwd: -0.05, body: 5, spine: -11, chest: -6, neck: 15, head: 4, jaw: -12, clavL: 8, clavR: 8, tail: 10, tail2: -6 },
        { at: 0.72, low: 0.15, fwd: -0.02, hop: 0, ahead: 0, body: 12, spine: -4, chest: 2, neck: 6, head: 4, jaw: -20, clavL: 4, clavR: 4, tail: 4 },
        { at: 0.75, low: 0.12, hop: 0.01, ahead: 0, body: 12, spine: -2, chest: 3, neck: 5, head: 5, jaw: -24, clavL: 5, clavR: 5, tail: 4 },
        { at: 1, hop: 0.16, ahead: 0.37, body: -3, spine: 12, chest: 10, neck: -2, head: 10, jaw: -44, clavL: 10, clavR: 10, tail: 10, tail2: 8 },
        { at: 1.5, hop: 0.17, ahead: 0.48, body: -8, spine: 9, chest: 6, neck: -10, head: 2, jaw: -38, clavL: 10, clavR: 10, tail: 12, tail2: 8 },
        { at: 1.75, hop: 0.13, ahead: 0.53, body: -10, spine: 6, chest: 2, neck: -6, head: 4, jaw: -3, clavL: 10, clavR: 10, tail: 14, tail2: 6 },
        { at: 2.08, low: 0.02, hop: 0.02, ahead: 0.55, body: -7, spine: -1, chest: -2, neck: 4, head: 4, jaw: -2, clavL: 6, clavR: 6, tail: 13 },
        { at: 2.15, low: 0.04, hop: 0, ahead: 0.55, body: -6, spine: -4, chest: -4, neck: 8, head: 4, jaw: -2, clavL: 4, clavR: 4, tail: 12 },
        { at: 2.3, low: 0.17, body: 2, hop: 0, ahead: 0.55, spine: -10, chest: -7, neck: 14, head: 2, jaw: -6, tail: 6 },
        { at: 2.42, low: 0.12, body: 4, hop: 0, ahead: 0.55, spine: -8, chest: -4, neck: 12, head: 2, jaw: -10, tail: 2 },
        { at: 2.46, low: 0.06, body: 4, hop: 0.015, ahead: 0.55, spine: -8, chest: -4, neck: 11, head: 2, jaw: -10, tail: 2 },
        { at: 2.61, hop: 0.1, ahead: 0.26, body: 2, spine: -8, chest: -4, neck: 8, head: 4, jaw: -12, tail: 6 },
        { at: 2.75, low: 0.03, hop: 0.015, ahead: 0, body: 1, spine: -7, chest: -4, neck: 8, head: 4, jaw: -9, tail: 5 },
        { at: 2.8, low: 0.05, hop: 0, ahead: 0, body: 1, spine: -6, chest: -4, neck: 8, head: 4, jaw: -8, tail: 4 },
      ],
      // shares of dying; hard = it hits the ground there
      death: [
        { at: 0.1, low: 0.2, body: [2, 3], spine: -8, chest: -8, neck: 12, head: 10, jaw: -24, tail: 10 },
        { at: 0.26, low: 0.62, body: [-4, 26], spine: -5, chest: -5, neck: 4, head: 6, jaw: -20, tail: 14, tail2: 8, spread: 0.4 },
        { at: 0.4, low: 1, body: [0, 78, 3], spine: 4, chest: 4, neck: [10, 0, -6], head: [8, 0, -4], jaw: -24, tail: 10, tail2: 6, limp: 0.3, spread: 0.7, hard: true },
        { at: 0.48, low: 1, body: [0, 72, 3], spine: 3, chest: 3, neck: [10, 4, -6], head: [6, 4, -4], jaw: -14, tail: 6, limp: 0.7, spread: 0.8 },
        { at: 0.6, low: 1, body: [0, 82, 3], spine: 4, chest: 4, neck: [12, 0, -8], head: [8, 0, -6], jaw: -18, limp: 1, spread: 0.85 },
        { at: 1, low: 1, body: [0, 82, 3], spine: 4, chest: 4, neck: [12, 0, -8], head: [8, 0, -6], jaw: -20, limp: 1, spread: 0.85,
          firm: ['clavL', 'clavR'] },
      ],
    },
  },
});

