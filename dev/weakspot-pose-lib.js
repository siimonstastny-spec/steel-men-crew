// STEEL MEN: Crew - [C157] the weak spot on the moving body: simulation against the drawn model (docs/notes/c157-weak-spots-pose.md).
// Used by dev/weakspot-pose-test.js. No DOM, no loading:
//   poseRecord()  one family of src/sim/monsterPoseData.js from what MonstersView compiled (monsterShapes.js + the GLB)
//   poseFile()    the whole text of that file
//   drawnSpot()   where the model really draws the point of a weak spot (the bone texture MonstersView wrote)
//   holdReach()   can a knocked-down mech shoot the weak spot of the monster that holds it
//   play()        one monster type through every state, frame by frame: the largest distance drawn <-> simulation
// Numbers of the plays are only the script of the test (seconds, speeds), no balance.

import { MONSTER_BONES } from '../src/view/assets/monsterShapes.js';
import { curlPoint, curlHeight, PIECE } from '../src/view/monsterCurl.js';
import { POSE_BONES, createPoseState, resetPose, stepMonsterPose } from '../src/sim/monsterPose.js';
import { BIPED_KEYS } from '../src/sim/monsterBiped.js';   // [C162]
import { QUAD_KEYS } from '../src/sim/monsterQuad.js';
import { TORSO_KEYS } from '../src/sim/monsterTorso.js';
import { MONSTER_STATE, pinJitter, holdPose } from '../src/sim/monsters.js';
import { HUNT_ATTACK, SIG_KIND } from '../src/sim/defenseWorld.js';
import { SIG } from '../src/sim/monsterSig.js';
import { weakSpotCenter, castSegment, createHit } from '../src/sim/raycast.js';
import { TEAM } from '../src/sim/world.js';
import { SURFACE } from '../src/sim/events.js';

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const round = (v, n = 5) => { const k = 10 ** n, x = Math.round(v * k) / k; return x === 0 ? 0 : x; };
const CURL_LEVELS = 10;       // rows of the ball's height table (steps of closing)
const CURL_DIRS = 48;         // columns (rolling angle)
const NEVER = 9;              // unit: lowMost of legs that fold all the way

// ------------------------------------------------------------------------------------------------ the generated record

/** Nearest plate / crystal vertex of the body to (x, y, z) -> the middle of its piece [y, z] (monCurlC) */
function pinOf(fam, p) {
  const geo = fam.model.lods[0].mesh.geometry.attributes, pos = geo.position, info = geo.monInfo, C = fam.curl.pieces;
  let best = Infinity, at = [p.y, p.z];
  for (let i = 0; i < pos.count; i++) {
    if (info.getX(i) !== 0 || C[i * 3 + 2] !== PIECE.PLATE) continue;
    const d = (pos.getX(i) - p.x) ** 2 + (pos.getY(i) - p.y) ** 2 + (pos.getZ(i) - p.z) ** 2;
    if (d < best) { best = d; at = [C[i * 3], C[i * 3 + 1]]; }
  }
  return at;
}

/**
 * @param {object} fam    compiled family of MonstersView (its model loaded)
 * @param {Array}  types  prepared types that use it (world.defense.types): their weak spots' bones and size
 */
export function poseRecord(fam, types) {
  const need = new Set();
  const byIndex = new Map(fam.bones.map((b) => [b.index, b]));
  for (const t of types) {
    for (const s of t.weakSpots) {
      for (let i = MONSTER_BONES.indexOf(s.bone); i >= 0 && byIndex.has(i); i = byIndex.get(i).parent) need.add(MONSTER_BONES[i]);
    }
  }
  const bones = {};
  for (const name of POSE_BONES) {
    if (!need.has(name)) continue;
    const i = MONSTER_BONES.indexOf(name), b = byIndex.get(i);
    const o = { at: b.at.map((v) => round(v)), parent: b.parent < 0 ? 'root' : MONSTER_BONES[b.parent] };
    for (const [key, X, Z] of [['windup', fam.windX, fam.windZ], ['attack', fam.attX, fam.attZ], ['leap', fam.leapX, fam.leapZ], ['curl', fam.curlX, fam.curlZ]]) {
      if (X && (X[i] !== 0 || Z[i] !== 0)) o[key] = [round(X[i] / RAD, 3), round(Z[i] / RAD, 3)];
    }
    bones[name] = o;
  }
  // [C158] the key poses of its own moves: what moves the bones above (every key, every track: their times matter)
  const moves = {};
  for (const mv of ['bite', 'ranged', 'hold', 'sig']) {
    if (!Array.isArray(fam.anim[mv])) continue;
    moves[mv] = fam.anim[mv].map((key) => {
      const o = {};
      for (const k of Object.keys(key)) if (k === 'at' || k === 'hard' || k === 'low' || k === 'fwd' || k === 'hop' || k === 'ahead' || need.has(k)) o[k] = key[k];
      return o;
    });
  }
  const r = { footprint: round(fam.footprint), bones, lean: round(fam.lean), sway: round(fam.sway), legSwing: round(fam.legSwing),
    armSwing: round(fam.armSwing), bob: round(fam.anim.bob), stepShare: round(fam.anim.stepShare) };
  if (Object.keys(moves).length > 0) r.moves = moves;
  if (fam.human) {
    r.human = { twist: round(fam.human.twist), headYaw: fam.human.headYaw, matchStride: fam.human.matchStride, hipY: round(fam.human.hipY) };
  }
  if (fam.animal) {
    const a = fam.animal;
    r.animal = { gaitAt: a.gaitAt, stride: a.stride.map((v) => round(v)) };
    for (const k of ['bob', 'roll', 'yaw', 'pitch', 'headNod', 'headYaw', 'tailYaw', 'tailLift', 'armSwing']) r.animal[k] = round(a[k]);
    r.animal.sac = a.sac ? { bob: round(a.sac.bob), roll: round(a.sac.roll), lag: round(a.sac.lag) } : null;
  }
  if (fam.limbs) {
    const L = fam.limbs;
    r.limbs = { lowMost: round(Math.min(NEVER, L.lowMost)), look: L.look, beats: L.beats, solo: L.solo };
    for (const k of ['hipY', 'crouch', 'ring', 'room', 'strideScale', 'shift', 'bob', 'roll', 'yaw', 'pitch', 'headNod', 'headYaw', 'armSwing']) r.limbs[k] = round(L[k]);
    if (L.armLift) r.limbs.armLift = round(L.armLift);
    r.limbs.stride = L.stride.map((v) => round(v));
    r.limbs.duty = L.duty.map((v) => round(v));
    r.limbs.gaitAt = L.gaitAt;
    if (L.biped || L.quad || L.torso) {   // [C162] the keys of monsterBiped / Quad / Torso.js as written; of the postures only the bones above
      const an = fam.anim.animal, o = r.limbs[L.biped ? 'biped' : L.quad ? 'quad' : 'torso'] = {};
      for (const k of L.biped ? BIPED_KEYS : L.quad ? QUAD_KEYS : TORSO_KEYS) {
        if (an[k] === undefined || k === 'arms' || k === 'blades') continue;
        if (k !== 'stand' && k !== 'walk' && k !== 'run') { o[k] = an[k]; continue; }
        o[k] = {};
        for (const b of Object.keys(an[k])) if (need.has(b)) o[k][b] = an[k][b];
      }
    }
    r.limbs.sac = L.sac ? { bob: round(L.sac.bob), roll: round(L.sac.roll), lag: round(L.sac.lag) } : null;
    r.limbs.legs = L.legs.map((l) => {
      const o = { side: l.side, aft: l.aft, off: l.off.map((v) => round(v)), P: l.P.map((v) => round(v)), F: l.F.map((v) => round(v)),
        reach: round(l.reach), ohx: round(l.ohx), ohz: round(l.ohz), ankle0: l.ankle0.map((v) => round(v)),
        ankle1: l.ankle1 ? l.ankle1.map((v) => round(v)) : null };
      if (L.solo) for (const k of ['sx', 'sz', 'sr']) o[k] = round(l[k]);
      return o;
    });
  }
  if (fam.curl) {
    const C = fam.curl, t = types[0], p = t.weakSpots[0];
    const ratio = t.radius / t.height, width = ratio / fam.footprint, s = 1 / width;
    curlHeight(C, 1, 0, 1, 1 / s);   // measures the outline of this shape
    const table = [];
    for (let l = 0; l <= CURL_LEVELS; l++) {
      for (let d = 0; d < CURL_DIRS; d++) table.push(round(curlHeight(C, l / CURL_LEVELS, (d / CURL_DIRS) * TAU, 1, 1 / s), 4));
    }
    r.curl = {};
    for (const k of ['y', 'z', 'h', 'a', 'e', 'r', 'front', 'rear', 'tuck', 'belly', 'headTurn', 'headIn', 'legScale', 'legIn', 'legs', 'oy', 'oz']) r.curl[k] = round(C[k]);
    r.curl.pin = pinOf(fam, { x: (p.x * ratio) / width, y: p.y, z: (p.z * ratio) / width }).map((v) => round(v));
    r.curl.dirs = CURL_DIRS;
    r.curl.table = table;
  }
  return r;
}

const js = (v) => {
  if (Array.isArray(v)) return `[${v.map(js).join(', ')}]`;
  if (v && typeof v === 'object') return `{ ${Object.keys(v).map((k) => `${k}: ${js(v[k])}`).join(', ')} }`;
  return typeof v === 'string' ? `'${v}'` : String(v);
};

/** Text of src/sim/monsterPoseData.js for { family: record } */
export function poseFile(records) {
  const out = ['// STEEL MEN: Crew - [C157] poses of the bones the weak spots sit on, per model family (monsterShapes.js). GENERATED by',
    '// dev/weakspot-pose-test.html from monsterShapes.js, models/monsters/*.glb and the weak spots\' `bone` in data/hunter.json /',
    '// data/defense.json: do not edit by hand. Again after every change of those (docs/monsters/GUIDE.md ch. 5). Read by',
    '// monsterPose.js compileRecord. at = pivot (unit space), windup / attack / leap / curl = [x, z] degrees, the rest rad / unit;',
    '// curl.table = height of the rolling ball\'s middle (shares of its height): rows = steps of closing, columns = rolling angle.', '',
    'export const MONSTER_POSES = {'];
  for (const name of Object.keys(records)) {
    out.push(`  ${name}: {`);
    const r = records[name];
    const flat = [];
    for (const k of Object.keys(r)) if (typeof r[k] !== 'object' || r[k] === null) flat.push(`${k}: ${js(r[k])}`);
    out.push(`    ${flat.join(', ')},`);
    out.push('    bones: {');
    for (const b of Object.keys(r.bones)) out.push(`      ${b}: ${js(r.bones[b])},`);
    out.push('    },');
    if (r.moves) {   // [C158]
      out.push('    moves: {');
      for (const mv of Object.keys(r.moves)) out.push(`      ${mv}: ${js(r.moves[mv])},`);
      out.push('    },');
    }
    for (const k of ['human', 'animal']) if (r[k]) out.push(`    ${k}: ${js(r[k])},`);
    if (r.limbs) {
      const rest = Object.assign({}, r.limbs), legs = rest.legs;
      delete rest.legs;
      out.push('    limbs: {', `      ${Object.keys(rest).map((k) => `${k}: ${js(rest[k])}`).join(', ')},`, '      legs: [');
      for (const l of legs) out.push(`        ${js(l)},`);
      out.push('      ],', '    },');
    }
    if (r.curl) {
      const c = { ...r.curl };
      const T = c.table;
      delete c.table;
      out.push('    curl: {', `      ${Object.keys(c).map((k) => `${k}: ${js(c[k])}`).join(', ')},`, '      table: [');
      for (let i = 0; i < T.length; i += c.dirs) {
        for (let j = 0; j < c.dirs; j += 24) out.push(`        ${T.slice(i + j, i + Math.min(c.dirs, j + 24)).join(', ')},`);
      }
      out.push('      ],', '    },');
    }
    out.push('  },');
  }
  out.push('};', '');
  return out.join('\n');
}

/** Largest difference of two records (numbers; a different structure = Infinity) */
export function recordGap(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b);
  if (a === null || a === undefined || b === null || b === undefined || typeof a !== 'object' || typeof b !== 'object') return (a ?? null) === (b ?? null) ? 0 : Infinity;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return Infinity;
  let g = 0;
  for (const k of ka) g = Math.max(g, k in b ? recordGap(a[k], b[k]) : Infinity);
  return g;
}

// ------------------------------------------------------------------------------------------------ where the model draws it

const _p = [0, 0, 0], _c = [0, 0];
function apply(M, o, p) {
  const x = p[0], y = p[1], z = p[2];
  p[0] = M[o] * x + M[o + 4] * y + M[o + 8] * z + M[o + 12];
  p[1] = M[o + 1] * x + M[o + 5] * y + M[o + 9] * z + M[o + 13];
  p[2] = M[o + 2] * x + M[o + 6] * y + M[o + 10] * z + M[o + 14];
}

/** World point of weak spot k of monster m in the last frame of `view` -> out { x, y, z }; as the model's vertex shader does it */
export function drawnSpot(view, m, type, k, out) {
  const fam = view.typeModel[m.type], md = fam.model, s = type.pose.spots[k];
  const D = md.data, row = m.slot * md.texBones * 16;
  _p[0] = s.x; _p[1] = s.y; _p[2] = s.z;
  apply(D, row + MONSTER_BONES.indexOf(POSE_BONES[s.bone]) * 16, _p);
  if (fam.curl) {
    const r = row + md.curlSlot * 16, shut = D[r + 16];
    if (shut > 0) {
      const pin = type.pose.family.curl.pin;
      curlPoint(fam.curl, shut, D[r + 17], _p[1], _p[2], pin[0], pin[1], PIECE.PLATE, _c);
      _p[1] = _c[0]; _p[2] = _c[1];
      apply(D, r, _p);
    }
  }
  out.x = _p[0]; out.y = _p[1]; out.z = _p[2];
  return out;
}

// ------------------------------------------------------------------------------------------------ the play

const SETTLE = 1.2;           // s of standing between two moves
const S = MONSTER_STATE;

/** The steps of a type's play: { name, state, sec, atk, sig, speed (m/s), turn (rad/s), y(k) (m), strike } */
function script(type, def, R) {
  const v = type.speed, list = [];
  const go = (name, o) => list.push({ name, state: S.WALK, sec: SETTLE, atk: -1, sig: 0, speed: 0, turn: 0, y: null, ...o });
  go('stání', { sec: 2.5 });
  go('chůze', { sec: 3, speed: 0.45 * v });
  go('běh', { sec: 3, speed: v });
  go('chůze do oblouku', { sec: 2.5, speed: 0.7 * v, turn: Math.min(type.turnRate, 0.8) });
  go('otáčení na místě', { sec: 2, turn: type.turnRate });
  go('úskok', { sec: 0.4, speed: 15 });
  const attacks = type.hunt ? type.attacks : [type.attack];
  attacks.forEach((at, i) => {
    const atk = type.hunt ? i : -1, leap = at.hunt === HUNT_ATTACK.LEAP;
    const name = leap ? 'skok' : type.hunt && at.hunt !== HUNT_ATTACK.BITE ? 'střelba' : 'útok';
    go(`${name}: rozběh`, { speed: v });
    go(`${name}: nápřah`, { state: S.WINDUP, sec: at.windup, atk });
    if (leap) go(`${name}: let`, { state: S.LEAP, sec: at.flight, atk, speed: 20, y: (k) => 4 * at.arcHeight * k * (1 - k) });
    else go(`${name}: úder`, { state: S.ATTACK, sec: R.strikeSeconds, atk });
    go(`${name}: návrat`, { state: S.RECOVER, sec: at.recover, atk });
    go(`${name}: po něm`, { sec: 0.8 });
  });
  if (type.hunt) {
    go('držení povaleného', { state: S.BITE_HOLD, sec: 3 });
    go('po držení', {});
    go('vynoření', { state: S.EMERGE, sec: def.hunter.emergeSeconds, y: (k) => -def.hunter.emergeDepth * type.height * (1 - k) });
    go('po vynoření', { sec: 0.8 });
  }
  const g = type.sig, B = { state: S.ATTACK, atk: -1 };
  if (g && g.kind === SIG_KIND.ROLL) {
    go('kutálení: svinutí', { ...B, sig: SIG.ROLL_CURL, sec: g.curlSeconds });
    go('kutálení', { ...B, sig: SIG.ROLL, sec: 2.2, speed: g.speed });
    go('kutálení: otevření', { ...B, sig: SIG.ROLL_UNCURL, sec: g.uncurlSeconds });
    go('kutálení: po něm', { state: S.RECOVER, sec: 0.5 });
    go('kutálení: chůze', { speed: v });
    go('kutálení: svinutí', { ...B, sig: SIG.ROLL_CURL, sec: g.curlSeconds });
    go('kutálení', { ...B, sig: SIG.ROLL, sec: 1.1, speed: g.speed });
    go('kutálení: náraz', { ...B, sig: SIG.ROLL_CRASH, sec: g.crashSeconds });
    go('kutálení: po něm', { state: S.RECOVER, sec: 0.5 });
  } else if (g && g.kind === SIG_KIND.BURROW) {
    // [C166] depth as monsters.js stepDig / stepRise (crouch first, then down by digEase; up by riseEase)
    const SG = R.hunter.signatures, D = type.height + SG.hideMargin;
    const dive = (k) => (g.digCrouch < 1 ? Math.max(0, (k - g.digCrouch) / (1 - g.digCrouch)) : 0);
    go('zahrabání', { ...B, sig: SIG.BURROW_DIG, sec: g.digSeconds, y: (k) => -D * Math.pow(dive(k), SG.digEase) });
    go('výskok ze země', { ...B, sig: SIG.BURROW_SURFACE, sec: g.surfaceSeconds, y: (k) => -D * Math.pow(1 - k, SG.riseEase) });
    go('po výskoku', {});
  } else if (g && g.kind === SIG_KIND.TAIL) {   // [C158]
    for (let i = 0; i < 2; i++) {   // the second time cut short
      go('ocas: nápřah', { ...B, sig: SIG.TAIL_WIND, sec: g.windup });
      if (i === 1) { go('ocas: přerušený', { sec: 0.5, speed: v }); break; }
      go('ocas: švih', { ...B, sig: SIG.TAIL_SWING, sec: g.strikeSeconds });
      go('ocas: zpět', { ...B, sig: SIG.TAIL_BACK, sec: g.recover });
      go('ocas: po něm', {});
    }
  } else if (g && g.kind === SIG_KIND.DIVE) {
    go('běh do vody', { ...B, sig: SIG.DIVE_RUN, sec: 2, speed: g.runSpeed });
    go('ponoření', { ...B, sig: SIG.DIVE_SINK, sec: 1.2, y: (k) => -type.height * k });
    go('po ponoření', { state: S.EMERGE, sec: 1, y: (k) => -type.height * (1 - k) });
    go('po ponoření', {});
  } else if (g && g.kind === SIG_KIND.PULL) {
    for (const sig of [SIG.PULL_AIM, SIG.PULL_SHOT, SIG.PULL_DRAG]) go('přitahování', { ...B, sig, sec: 0.8 });
    go('přitahování: kousnutí', { ...B, sig: SIG.PULL_BITE, sec: R.strikeSeconds });   // [C158]
    go('přitahování: po něm', { state: S.RECOVER, sec: g.recover });
    go('přitahování: chůze', { speed: v });
  } else if (g) {
    go('druhá hlava', { sig: SIG.HEADS_WIND, sec: g.windup, speed: 0.5 * v });
    go('druhá hlava: úder', { sig: SIG.HEADS_BITE, sec: g.strikeSeconds, speed: 0.5 * v });   // [C158]
    go('druhá hlava: po něm', { speed: 0.5 * v });
  }
  return list;
}

/** A fresh monster of type `index` in pool slot 0, the only one, at (x, 0, z) facing yaw */
export function put(sim, index, tier, scale, x, z, yaw) {
  const pool = sim.monsters, m = pool.list[0], type = sim.world.defense.types[index];
  if (!m.ps) m.ps = createPoseState();
  for (const o of pool.list) o.active = false;
  pool.nextId = Math.max(pool.nextId, m.id + 1);
  Object.assign(m, { id: pool.nextId++, active: true, alive: true, type: index, tier, x, z, prevX: x, prevZ: z, yaw, prevYaw: yaw, y: 0,
    radius: type.radius * scale, height: type.height * scale, scale, speed: type.speed, state: S.WALK, timer: 0, atk: -1, sig: 0, sigVX: 0, sigVZ: 0,
    target: 0, strikeTarget: 0, hitTick: -1, spawnTick: sim.tick, holdT: 0 });
  resetPose(m.ps, m.id, 0, x, z, yaw, 0);
  pool.active = 1;
  return m;
}

const HOLD_TRY = 4;           // s of holding ...
const HOLD_SETTLE = 0.4;      // ... the first s it bends over the mech (not counted)
const HOLD_RANGE = 150;       // m: length of the test shot
const _hit = createHit();
/**
 * [C109] Type `index` holds mech 0 (distance, side and cockpit tilt of monsters.js holdPose, chewing, twitching): every tick
 * (after the bend over the mech) a shot from the mech's eye at each weak spot, no farther than a knocked-down mech can aim:
 * the torso ±pin.twist, the pitch within the mech's own limits on top of the tilt. Returns { share = ticks a shot hit, pose }
 */
export function holdReach(sim, index, scale) {
  const def = sim.world.defense, R = sim.rules.mech, type = def.types[index], o = sim.mechs[0], dt = sim.dt;
  const was = { x: o.x, z: o.z, y: o.y }, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pose = holdPose(def, R, index, 0, scale, { dist: 0, aim: 0, lie: 0, spot: -1, side: 0 });
  o.x = 0; o.y = 0; o.z = 0;                              // it looks along -z at the monster, which looks back
  const m = put(sim, index, 0, scale, 0, -pose.dist, Math.PI);
  m.state = S.BITE_HOLD;
  const ex = 0, ey = R.eyeHeight, ez = -(R.eyeForward ?? 0);
  let hits = 0, n = 0;
  for (let i = 0; i * dt < HOLD_TRY; i++) {
    sim.tick++;
    m.holdT += dt; m.prevYaw = m.yaw;
    pinJitter(def.pin.jitter, m.id, sim.tick * dt, m.holdT, _j);
    m.yaw = Math.PI + pose.side + _j.yaw; m.ps.holdPitch = _j.pitch;
    stepMonsterPose(sim, m, dt);
    if (i * dt < HOLD_SETTLE) continue;
    n++;
    for (let k = 0; k < type.weakSpots.length; k++) {
      weakSpotCenter(m, type, def.tiers[0], k, _w);
      const dx = _w.x - ex, dy = _w.y - ey, dz = _w.z - ez;
      const az = clamp(Math.atan2(dx, -dz), -def.pin.twist, def.pin.twist);
      const el = clamp(Math.atan2(dy, Math.hypot(dx, dz)), pose.lie - o.def.pitchDown, pose.lie + o.def.pitchUp);
      const c = Math.cos(el) * HOLD_RANGE;
      castSegment(sim, ex, ey, ez, ex + Math.sin(az) * c, ey + Math.sin(el) * HOLD_RANGE, ez - Math.cos(az) * c, TEAM.PLAYER, _hit);
      if (_hit.surface === SURFACE.MONSTER && _hit.index === 0 && _hit.zone > 0) { hits++; break; }
    }
  }
  m.active = false; m.alive = false; sim.monsters.active = 0;
  o.x = was.x; o.y = was.y; o.z = was.z;
  return { share: hits / n, pose };
}

const _d = { x: 0, y: 0, z: 0 }, _w = { x: 0, y: 0, z: 0, r: 0 }, _b = { x: 0, y: 0, z: 0, r: 0 }, _j = { yaw: 0, pitch: 0 };

/**
 * Plays type `index` at tier `tier`, scale `scale` in pool slot 0 of `sim` (an ArenaSim nobody steps; its mechs stay where they
 * are: the heads look at mech 0). view = a MonstersView of it. Every tick: the state by hand, stepMonsterPose, then the view at
 * the tick's end (alpha 1: exactly this tick) and before it half way (alpha 0.5, against the middle of the two ticks' spots).
 * Returns { steps: Map(name -> { most, mean, half }), reach } in weak spot radii; reach = m over the type's weakBound (<= 0 = inside).
 */
export function play(sim, view, index, tier = 0, scale = 1, exact = false) {
  const def = sim.world.defense, R = sim.rules.defense, type = def.types[index], dt = sim.dt;
  const pool = sim.monsters, m = put(sim, index, tier, scale, 0, 0, 0.3), size = def.tiers[tier].size;
  const steps = new Map(), n = type.weakSpots.length;
  const was = Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0 }));
  let reach = -Infinity, fresh = true;
  for (const p of script(type, def, R)) {
    const ticks = Math.max(1, Math.round(p.sec / dt));
    for (let i = 0; i < ticks; i++) {
      sim.tick++;
      m.prevX = m.x; m.prevZ = m.z; m.prevYaw = m.yaw;
      m.state = p.state; m.atk = p.atk; m.sig = p.sig;
      const left = p.sec - (i + 1) * dt, k = Math.min(1, (i + 1) / ticks);
      m.timer = p.state === S.WALK || p.sig > 0 || p.state === S.BITE_HOLD ? 0 : Math.max(0, left);
      m.yaw += p.turn * dt;
      m.x -= Math.sin(m.yaw) * p.speed * dt; m.z -= Math.cos(m.yaw) * p.speed * dt;
      m.y = p.y ? p.y(p.state === S.LEAP ? 1 - m.timer / p.sec : k) * scale : 0;
      if (p.state === S.BITE_HOLD && def.pin) {
        m.holdT += dt;
        m.ps.holdPitch = pinJitter(def.pin.jitter, m.id, sim.tick * dt, m.holdT, _j).pitch;
      } else m.holdT = 0;
      if (exact) { m.prevX = m.x; m.prevZ = m.z; m.prevYaw = m.yaw; }
      stepMonsterPose(sim, m, dt, exact);
      if (p.state === S.BITE_HOLD && sim.mechs[0]) sim.mechs[0].downed = m.holdT;
      let e = steps.get(p.name);
      if (!e) { e = { most: 0, sum: 0, n: 0, half: 0 }; steps.set(p.name, e); }
      for (const half of [true, false]) {
        view.update(dt / 2, half ? 0.5 : 1, null, false);
        if (half && (fresh || exact)) continue;
        for (let s = 0; s < n; s++) {
          weakSpotCenter(m, type, def.tiers[tier], s, _w);
          drawnSpot(view, m, type, s, _d);
          _b.x = half ? (_w.x + was[s].x) / 2 : _w.x; _b.y = half ? (_w.y + was[s].y) / 2 : _w.y; _b.z = half ? (_w.z + was[s].z) / 2 : _w.z;
          let gap = Math.hypot(_d.x - _b.x, _d.y - _b.y, _d.z - _b.z) / _w.r;
          if (half) gap = Math.min(gap, Math.hypot(_d.x - _w.x, _d.y - _w.y, _d.z - _w.z) / _w.r);   // a pose that snaps with its state
          if (half) { if (gap > e.half) { e.half = gap; e.halfAt = [s, i * dt, _d.x - _b.x, _d.y - _b.y, _d.z - _b.z]; } }
          else {
            if (gap > e.most) { e.most = gap; e.at = [s, i * dt, _d.x - _b.x, _d.y - _b.y, _d.z - _b.z]; }
            e.sum += gap; e.n++;
            reach = Math.max(reach, Math.hypot(_w.x - m.x, _w.z - m.z) + _w.r - type.weakBound * size * scale);
            was[s].x = _w.x; was[s].y = _w.y; was[s].z = _w.z;
          }
        }
      }
      fresh = false;
    }
  }
  if (sim.mechs[0]) sim.mechs[0].downed = 0;
  m.active = false; m.alive = false; pool.active = 0;
  for (const e of steps.values()) e.mean = e.sum / Math.max(1, e.n);
  return { steps, reach };
}
