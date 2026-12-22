// STEEL MEN: Crew - [C158] the giants' own moves (bite, ranged attack, holding a mech, signature, death) measured on the drawn
// model: no jumps, nothing under the ground, nothing torn off, the dead body lies. Used by dev/monster-moves-test.js and by
// headless checks; no DOM, no loading. The weak spots in the same moves: dev/weakspot-pose-test.html.
// Times and speeds here are only the script of the test, no balance.

import { MONSTER_BONES } from '../src/view/assets/monsterShapes.js';
import { compileCorpse } from '../src/view/monsterDeath.js';
import { stepMonsterPose } from '../src/sim/monsterPose.js';
import { MONSTER_STATE as S } from '../src/sim/monsters.js';
import { HUNT_ATTACK, SIG_KIND } from '../src/sim/defenseWorld.js';
import { SIG, huntAtk } from '../src/sim/monsterSig.js';
import { put } from './weakspot-pose-lib.js';

const BONES = MONSTER_BONES.length;
const JUMP_RATIO = 2.6, JUMP_FROM = 0.035;   // a jump = a step of a point this many times its neighbours' and over this (unit)
const START_SECONDS = 0.5;                    // it gets to its speed in this time
const RAN_SHARE = 0.15;                       // share of dying in which the legs of a run come to rest
const TAIL_FROM = 0.6;                       // ... from which its tail has to lie along its whole length
const LIES_AT = 0.8;                        // share of dying at which the body has to lie (before it goes under)

/** The moves of a type: { name, steps: [{ state, sec, atk, sig, y(k), speed, of }] }; each starts and ends standing. of = the
 *  whole length of a state left after sec */
export function movesOf(type, def, R) {
  const list = [], strike = R.strikeSeconds;
  type.attacks.forEach((plain, atk) => {
    const at = huntAtk(def, plain);   // [C113] a ranged signature in use has its own times
    const bite = at.hunt === HUNT_ATTACK.BITE;
    if (!bite && at.hunt !== HUNT_ATTACK.RANGED) return;
    const steps = [{ state: S.WINDUP, sec: at.windup, atk }, { state: S.ATTACK, sec: strike, atk }];
    list.push({ name: bite ? 'bite' : 'ranged', steps: [...steps, { state: S.RECOVER, sec: at.recover, atk }] });
    if (bite) list.push({ name: 'hold', steps: [...steps, { state: S.BITE_HOLD, sec: 3, atk }] });
    if (bite) list.push({ name: 'bite cut short', steps: [{ state: S.WINDUP, sec: at.windup * 0.8, of: at.windup, atk }] });
  });
  const g = type.sig, B = { state: S.ATTACK, atk: -1 }, H = type.height;
  if (g && g.kind === SIG_KIND.TAIL) {
    list.push({ name: 'tail', steps: [{ ...B, sig: SIG.TAIL_WIND, sec: g.windup }, { ...B, sig: SIG.TAIL_SWING, sec: g.strikeSeconds }, { ...B, sig: SIG.TAIL_BACK, sec: g.recover }] });
  } else if (g && g.kind === SIG_KIND.PULL) {
    list.push({ name: 'pull', steps: [{ ...B, sig: SIG.PULL_AIM, sec: g.windup }, { ...B, sig: SIG.PULL_SHOT, sec: 0.4 }, { ...B, sig: SIG.PULL_DRAG, sec: 2 },
      { ...B, sig: SIG.PULL_BITE, sec: strike }, { state: S.RECOVER, atk: -1, sec: g.recover }] });
  } else if (g && g.kind === SIG_KIND.TWIN_HEADS) {
    list.push({ name: 'second head', steps: [{ state: S.WALK, atk: -1, sig: SIG.HEADS_WIND, sec: g.windup }, { state: S.WALK, atk: -1, sig: SIG.HEADS_BITE, sec: g.strikeSeconds }] });
  } else if (g && g.kind === SIG_KIND.BURROW) {
    // [C166] depth as monsters.js stepDig / stepRise: crouch (digCrouch) at the ground, then down by digEase; up by riseEase
    const SG = R.hunter.signatures, D = H + SG.hideMargin;
    const dive = (k) => (g.digCrouch < 1 ? Math.max(0, (k - g.digCrouch) / (1 - g.digCrouch)) : 0);
    list.push({ name: 'burrow', steps: [{ ...B, sig: SIG.BURROW_DIG, sec: g.digSeconds, y: (k) => -D * Math.pow(dive(k), SG.digEase) },
      { ...B, sig: SIG.BURROW_UNDER, sec: 0.4, y: () => -D },
      { ...B, sig: SIG.BURROW_SURFACE, sec: g.surfaceSeconds, y: (k) => -D * Math.pow(1 - k, SG.riseEase) }, { state: S.RECOVER, atk: -1, sec: g.recover }] });
  } else if (g && g.kind === SIG_KIND.DIVE) {
    list.push({ name: 'dive', steps: [{ ...B, sig: SIG.DIVE_RUN, sec: 1.5, speed: g.runSpeed }, { ...B, sig: SIG.DIVE_SINK, sec: g.sinkSeconds, y: (k) => -H * k },
      { state: S.EMERGE, atk: -1, sec: def.hunter.emergeSeconds, y: (k) => -def.hunter.emergeDepth * H * (1 - k) }] });
  }
  return list;
}

/** Deaths: out of standing, running, a bite, holding a mech */
function deathsOf(type, R) {
  const bite = Math.max(0, type.attacks.findIndex((a) => a.hunt === HUNT_ATTACK.BITE));
  const D = { state: S.DYING, atk: -1, sec: R.hunter.dyingSeconds }, wind = { state: S.WINDUP, atk: bite, sec: type.attacks[bite].windup };
  return [{ name: 'death', steps: [D] }, { name: 'death running', steps: [{ state: S.WALK, atk: -1, sec: 1.7, speed: type.speed }, D] },
    { name: 'death in a bite', steps: [wind, { state: S.ATTACK, atk: bite, sec: R.strikeSeconds * 0.5, of: R.strikeSeconds }, D] },
    { name: 'death holding', steps: [wind, { state: S.ATTACK, atk: bite, sec: R.strikeSeconds }, { state: S.BITE_HOLD, atk: bite, sec: 1.3 }, D] }];
}

/** Frame by frame: the outermost points of every bone as the model draws them, in shares of the monster's height */
class Watch {
  constructor(view, m, geo, defs, keys) {
    this.view = view; this.m = m; this.defs = defs;
    this.C = compileCorpse(geo, defs, null, keys);
    this.p = []; this.bone = [];
    for (let b = 0; b < BONES; b++) {
      const q = this.C.pts[b];
      if (!q) continue;
      const at = defs[MONSTER_BONES[b]].at;   // the bone matrices take points of the model
      for (let i = 0; i < q.length; i += 3) { this.p.push(q[i] + at[0], q[i + 1] + at[1], q[i + 2] + at[2]); this.bone.push(b); }
    }
    this.n = this.bone.length;
    this.was = null; this.d0 = new Float64Array(this.n); this.d1 = new Float64Array(this.n);
    this.now = new Float64Array(this.n * 3);
    this.low = new Float64Array(BONES);
    this.frames = 0;
  }
  matrix(b) { const md = this.view.typeModel[this.m.type].model; return [md.data, (this.m.slot * md.texBones + b) * 16]; }
  /**
   * The dead tail: cut into halves of its segments (nearer / farther from the segment's root) from the body to the tip, the
   * middle height of each (its outermost points). Returns null without a tail, else [[name, height]]
   */
  tail() {
    const list = [];
    for (const n of ['tail', 'tail2', 'tail3']) {
      const b = MONSTER_BONES.indexOf(n), d = this.defs[n];
      if (!d || !this.C.pts[b]) continue;
      let far = 0;
      const r = (i) => Math.hypot(this.p[i * 3] - d.at[0], this.p[i * 3 + 1] - d.at[1], this.p[i * 3 + 2] - d.at[2]);
      for (let i = 0; i < this.n; i++) if (this.bone[i] === b) far = Math.max(far, r(i));
      for (const half of [0, 1]) {
        let y = 0, c = 0;
        for (let i = 0; i < this.n; i++) if (this.bone[i] === b && (r(i) > far / 2 ? 1 : 0) === half) { y += this.was[i * 3 + 1]; c++; }
        if (c > 0) list.push([`${n} ${half ? 'end' : 'root'}`, y / c]);
      }
    }
    return list.length ? list : null;
  }
  /** Is the whole part n inside the box of the part it hangs on (at rest)? An inner jaw in a mouth cannot lie on the ground itself */
  inside(n) {
    const b = MONSTER_BONES.indexOf(n), up = MONSTER_BONES.indexOf(this.defs[n].parent);
    if (up < 0 || !this.C.pts[b] || !this.C.pts[up]) return false;
    for (let a = 0; a < 3; a++) {
      const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
      for (let i = 0; i < this.n; i++) {
        const j = this.bone[i] === b ? 0 : this.bone[i] === up ? 1 : -1;
        if (j < 0) continue;
        lo[j] = Math.min(lo[j], this.p[i * 3 + a]); hi[j] = Math.max(hi[j], this.p[i * 3 + a]);
      }
      if (lo[0] < lo[1] || hi[0] > hi[1]) return false;
    }
    return true;
  }
  /** Reads the frame; r ={ jump, under, torn } gets the worst so far (t = its name) */
  take(r, label, ground) {
    const H = this.m.height, prev = this.was;
    const cur = new Float64Array(this.n * 3), step = new Float64Array(this.n);
    this.low.fill(Infinity);
    for (let i = 0; i < this.n; i++) {
      const [M, o] = this.matrix(this.bone[i]), x = this.p[i * 3], y = this.p[i * 3 + 1], z = this.p[i * 3 + 2];
      cur[i * 3] = (M[o] * x + M[o + 4] * y + M[o + 8] * z + M[o + 12]) / H;
      cur[i * 3 + 1] = (M[o + 1] * x + M[o + 5] * y + M[o + 9] * z + M[o + 13]) / H;
      cur[i * 3 + 2] = (M[o + 2] * x + M[o + 6] * y + M[o + 10] * z + M[o + 14]) / H;
      if (cur[i * 3 + 1] < this.low[this.bone[i]]) this.low[this.bone[i]] = cur[i * 3 + 1];
      if (prev) step[i] = Math.hypot(cur[i * 3] - prev[i * 3], cur[i * 3 + 1] - prev[i * 3 + 1], cur[i * 3 + 2] - prev[i * 3 + 2]);
    }
    if (ground) for (let b = 0; b < BONES; b++) if (-this.low[b] > r.under) { r.under = -this.low[b]; r.underAt = `${MONSTER_BONES[b]} ${label}`; }
    if (this.frames >= 3) {   // the step before: against the ones around it
      for (let i = 0; i < this.n; i++) {
        const d = this.d1[i], by = Math.max(this.d0[i], step[i]);
        if (d > JUMP_FROM && d > JUMP_RATIO * by && d > r.jump) { r.jump = d; r.jumpAt = `${MONSTER_BONES[this.bone[i]]} ${this.label}`; }
      }
    }
    this.d0.set(this.d1); this.d1.set(step); this.was = cur; this.label = label; this.frames++;
    // torn off: a bone's pivot against the same point of its parent (a leg against the body: as far as at rest)
    for (const n of Object.keys(this.defs)) {
      const up = this.defs[n].parent;
      if (up === 'root') continue;
      const [x, y, z] = this.defs[n].at, [M, o] = this.matrix(MONSTER_BONES.indexOf(up)), [K, j] = this.matrix(MONSTER_BONES.indexOf(n));
      const d = (a) => (M[o + a] - K[j + a]) * x + (M[o + 4 + a] - K[j + 4 + a]) * y + (M[o + 8 + a] - K[j + 8 + a]) * z + M[o + 12 + a] - K[j + 12 + a];
      const g = Math.hypot(d(0), d(1), d(2)) / H;
      if (g > r.torn) { r.torn = g; r.tornAt = `${n} ${label}`; }
    }
  }
}

/**
 * Plays every move of type `index` in pool slot 0 of `sim` (nobody steps it) drawn by `view`. Returns per move
 * { name, jump, under, torn (shares of the height; ...At = bone, time), tail: undefined | { high, arch, ...At } (a dead tail), lies: null |{ body, gaps: [[bone, how high its lowest point is]] } }
 */
export function checkMoves(sim, view, index, which = '') {
  const def = sim.world.defense, type = def.types[index], R = sim.rules.defense, dt = sim.dt;
  const fam = view.typeModel[index], geo = fam.model.lods[0].mesh.geometry.attributes, defs = {};
  for (const b of fam.bones) defs[MONSTER_BONES[b.index]] = { at: b.at, parent: b.parent < 0 ? 'root' : MONSTER_BONES[b.parent] };
  const keys = Array.isArray(fam.anim.death) ? fam.anim.death : [{}];
  const out = [];
  for (const mv of [...movesOf(type, def, R), ...deathsOf(type, R)]) {
    if (which && mv.name !== which) continue;
    const m = put(sim, index, 0, 1, 0, 0, 0.3), r = { name: mv.name, jump: 0, under: 0, torn: 0, lies: null };
    const w = new Watch(view, m, { position: geo.position, monInfo: geo.monInfo }, defs, keys);
    const rest = { state: S.WALK, atk: -1, sec: 1 }, dead = mv.name.startsWith('death'), ran = mv.steps[0].speed > 0;
    for (const p of [rest, ...mv.steps, ...(dead ? [] : [rest])]) {
      const ticks = Math.max(1, Math.round(p.sec / dt));
      for (let i = 0; i < ticks; i++) {
        sim.tick++;
        const left = (p.of || p.sec) - (i + 1) * dt, k = Math.min(1, (i + 1) / ticks), v = (p.speed || 0) * Math.min(1, (i * dt) / START_SECONDS);
        m.prevX = m.x; m.prevZ = m.z; m.prevYaw = m.yaw;
        m.state = p.state; m.atk = p.atk; m.sig = p.sig || 0;
        m.alive = p.state !== S.DYING;
        m.timer = p.state === S.WALK || p.sig > 0 || p.state === S.BITE_HOLD ? 0 : Math.max(0, left);
        m.x -= Math.sin(m.yaw) * v * dt; m.z -= Math.cos(m.yaw) * v * dt;
        m.y = p.y ? p.y(k) : 0;
        stepMonsterPose(sim, m, dt);
        const under = p.y || m.sig === SIG.BURROW_UNDER;
        for (const a of [0.5, 1]) {
          view.update(dt / 2, a, null, false);
          if (under) { w.frames = 0; continue; }
          if (p.state === S.DYING && (i + a) / ticks > LIES_AT) continue;
          w.take(r, `${((i + a) / ticks).toFixed(2)} of ${p.state === S.DYING ? 'dying' : p.sig ? `phase ${p.sig}` : `state ${p.state}`}`,
            fam.limbs || !(v > 0 || (ran && dead && (i + a) / ticks < RAN_SHARE)));   // legs swinging without joints dip into the ground (C119)
          if (p.state === S.DYING) {
            const gaps = [];
            for (const n of Object.keys(defs)) {
              const low = (b) => Object.keys(defs).filter((c) => b !== 'body' && defs[c].parent === b).map(low)
                .reduce((x, y) => Math.min(x, y), w.low[MONSTER_BONES.indexOf(b)]);
              gaps.push([n, low(w.inside(n) ? defs[n].parent : n)]);   // with everything that hangs on it
            }
            gaps.sort((x, y) => y[1] - x[1]);
            r.lies = { body: w.low[MONSTER_BONES.indexOf('body')], gaps };
            const tail = (i + a) / ticks >= TAIL_FROM ? w.tail() : null;
            if (tail) {
              // high: the farther half of the tail, arch: how much higher a part is than the ones before it (over the back)
              tail.forEach(([n, y], j) => {
                const high = j * 2 >= tail.length ? y : 0, arch = y - Math.min(...tail.slice(0, j + 1).map((q) => q[1]));
                if (!r.tail) r.tail = { high: 0, arch: 0, highAt: '', archAt: '' };
                if (high > r.tail.high) { r.tail.high = high; r.tail.highAt = n; }
                if (arch > r.tail.arch) { r.tail.arch = arch; r.tail.archAt = n; }
              });
            }
          }
        }
      }
    }
    m.active = false; m.alive = false; sim.monsters.active = 0;
    view.update(dt, 1, null, false);
    out.push(r);
  }
  return out;
}
