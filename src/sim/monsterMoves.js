// STEEL MEN: Crew - [C158] the key poses of a monster's own moves: bite, ranged attack, holding a mech, signature move, death
// (docs/notes/c158-monster-moves.md = the contract for the authors of the poses). Pure numbers as monsterPose.js: the
// simulation (weak spots) and the view play the same tracks at the same time. No three.js, no DOM, no allocation after
// compileMoves.
//
// A track = rising keys { at, <bone>: deg | [x, z] | [x, z, y], low, fwd, limp, spread, hard }. `at` counts phases of the
// simulation (0 .. 1 the first, 1 .. 2 the second ...). Between keys: cubic curves without overshoot that do not stop at a key;
// `hard` = arrives at full speed and stops there. What a key does not name is at rest.

import { clamp } from './math.js';
import { SIG, sigOfHead as sigHead } from './monsterSig.js';   // a second head's track lies over the body's own move

const DEG = Math.PI / 180;

/** Which move is played (ps.mv) */
export const MOVE = Object.freeze({ NONE: 0, BITE: 1, RANGED: 2, HOLD: 3, SIG: 4, DEATH: 5 });
/** Key in anim / monsterPoseData.js per MOVE */
export const MOVE_KEYS = Object.freeze(['', 'bite', 'ranged', 'hold', 'sig', 'death']);
/** Channels of a key beside the bones: low = the body lowered (share of the hip height; death: 1 = lying), fwd = moved ahead
 *  (unit), limp = neck / tail / arms give way (death), spread = the legs slide apart (death); [C162] jointed legs only: hop = the
 *  whole monster over the ground, its feet let go of it, ahead = ... and that far ahead of its place, feet and all (unit; may
 *  change only while it is in the air); swell = the sac this share bigger about its joint (view only: a weak spot on it keeps its size) */
export const MOVE_EXTRA = Object.freeze(['low', 'fwd', 'limp', 'spread', 'hop', 'ahead', 'swell',
  'whip']);   // the right (> 0) / left (< 0) chain stretches out along its forearm (view only: src/view/monsterChains.js)
export const EX = Object.freeze({ LOW: 0, FWD: 1, LIMP: 2, SPREAD: 3, HOP: 4, AHEAD: 5, SWELL: 6, WHIP: 7 });

const FADE_SECONDS = 0.22;       // a move that was cut short (or ends in a pose) goes back to rest over this
const HOLD_IN_SECONDS = 0.18;    // the pose of holding a mech comes in over this
const DIVE_RUN_SECONDS = 0.8;    // the run into the sea has no fixed length: its pose is in after this
const PULL_SHOT_SECONDS = 0.3;   // ... nor has the flight of the tentacles
const UNSEEN = 0.02;             // a burrow's keys 1 .. 1.02 pass under the ground: from how it dug in to how it comes up
const SLOT_SPREAD = 0.618;      // the chewing of the pool slots is spread (golden ratio)
const RESTART = 0.5;             // the progress jumped back by more than this: the same move began anew

const smooth = (k) => k * k * (3 - 2 * k);

/**
 * Keys -> a track { n, at, ch (channels: bone * 3 + axis, or -1 - extra), v, mi, mo (value, slope in / out per key and channel) }.
 * @param {object[]} keys  as written in anim; ix(name) = bone index or -1 (skipped)
 * @param {number} end     a rest key is added here when the last key is earlier (0 = it stays in the last pose)
 * @param {boolean} cyclic runs 0 .. 1 round and round
 */
export function compileTrack(keys, ix, end = 0, cyclic = false) {
  if (!Array.isArray(keys) || keys.length === 0) return null;
  const list = keys.slice().sort((a, b) => a.at - b.at);
  if (cyclic) {
    const first = list[0], last = list[list.length - 1];
    if (first.at > 0) list.unshift(Object.assign({}, last, { at: last.at - 1 }));
    if (last.at < 1) list.push(Object.assign({}, first, { at: first.at + 1 }));
  } else {
    if (list[0].at > 0) list.unshift({ at: 0 });
    if (end > 0 && list[list.length - 1].at < end) list.push({ at: end });
  }
  const n = list.length;
  const value = (key, name, axis) => {
    const p = key[name];
    const x = Array.isArray(p) ? p[axis] : axis === 0 ? p : 0;
    return Number.isFinite(x) ? x : 0;
  };
  const ch = [], rows = [];
  const add = (code, get) => {
    const row = list.map(get);
    if (row.some((x) => x !== 0)) { ch.push(code); rows.push(row); }
  };
  const names = new Set();
  for (const k of list) for (const name of Object.keys(k)) names.add(name);
  for (const name of names) {
    const e = MOVE_EXTRA.indexOf(name);
    if (e >= 0) { add(-1 - e, (k) => value(k, name, 0)); continue; }
    const b = name === 'at' || name === 'hard' ? -1 : ix(name);
    if (b >= 0) for (let a = 0; a < 3; a++) add(b * 3 + a, (k) => value(k, name, a) * DEG);
  }
  const c = ch.length;
  const at = Float64Array.from(list, (k) => k.at);
  const v = new Float64Array(n * c), mi = new Float64Array(n * c), mo = new Float64Array(n * c);
  for (let j = 0; j < c; j++) {
    const row = rows[j];
    const slope = (i) => (i < 0 || i >= n - 1 ? 0 : (row[i + 1] - row[i]) / Math.max(1e-6, at[i + 1] - at[i]));
    for (let i = 0; i < n; i++) {
      v[i * c + j] = row[i];
      let d0 = slope(i - 1), d1 = slope(i);
      if (cyclic && i === 0) d0 = slope(n - 2);
      if (cyclic && i === n - 1) d1 = slope(0);
      // no overshoot: flat at a turning point, else the harmonic mean of both slopes
      const m = d0 * d1 > 0 ? (2 * d0 * d1) / (d0 + d1) : 0;
      mi[i * c + j] = list[i].hard === true ? 2 * d0 : m;
      mo[i * c + j] = list[i].hard === true ? 0 : m;
    }
  }
  let hit = -1;   // the first hard key that lies down (death): the body hits the ground
  for (let i = 0; i < n && hit < 0; i++) if (list[i].hard === true && list[i].low >= 1) hit = list[i].at;
  return { n, c, at, ch: Int16Array.from(ch), v, mi, mo, hit };
}

/**
 * Adds the pose of track T at time u, times w, to the rotations px / pz / py (rad, by bone index) and to ex[MOVE_EXTRA].
 */
export function sampleTrack(T, u, w, px, pz, py, ex) {
  const { n, c, at, ch, v, mi, mo } = T;
  let i = 0;
  while (i < n - 2 && u >= at[i + 1]) i++;
  const len = n > 1 ? at[i + 1] - at[i] : 0;
  const s = len > 1e-9 ? clamp((u - at[i]) / len, 0, 1) : 0;
  const s2 = s * s, s3 = s2 * s;
  const a0 = 2 * s3 - 3 * s2 + 1, b0 = (s3 - 2 * s2 + s) * len, a1 = 3 * s2 - 2 * s3, b1 = (s3 - s2) * len;
  const o = i * c, o1 = n > 1 ? o + c : o;
  for (let j = 0; j < c; j++) {
    const x = (a0 * v[o + j] + b0 * mo[o + j] + a1 * v[o1 + j] + b1 * mi[o1 + j]) * w;
    const k = ch[j];
    if (k < 0) { ex[-1 - k] += x; continue; }
    const b = (k / 3) | 0, axis = k - b * 3;
    if (axis === 0) px[b] += x; else if (axis === 1) pz[b] += x; else py[b] += x;
  }
}

/** The tracks of a family: anim.bite / ranged / hold / sig / death (the arrays only) -> [MOVE] = track | null; null = none */
export function compileMoves(anim, ix) {
  const out = [null,
    compileTrack(anim.bite, ix, 3), compileTrack(anim.ranged, ix, 3), compileTrack(anim.hold, ix, 0, true),
    compileTrack(anim.sig, ix), compileTrack(anim.death, ix)];
  return out.some((t) => t !== null) ? out : null;
}

/** [C162] Does any track of `moves` (compileMoves) lift the monster off the ground? */
export const hasHop = (moves) => moves !== null && moves.some((t) => t !== null && t.ch.includes(-1 - EX.HOP));

const part = (since, len) => (since < 0 ? 1 : clamp(since / Math.max(1e-3, len), 0, 1));
/** Time in the track `sig` of phase `sig`, `since` s after it began (< 0 = unknown: its end); g = type.sig; -1 = no pose */
export function sigTime(sig, since, g, strikeSeconds) {
  switch (sig) {
    case SIG.BURROW_DIG: return part(since, g.digSeconds);
    case SIG.BURROW_UNDER: case SIG.BURROW_WARN: return 1 + UNSEEN;
    case SIG.BURROW_SURFACE: return 1 + UNSEEN + (1 - UNSEEN) * part(since, g.surfaceSeconds);
    case SIG.DIVE_RUN: return part(since, DIVE_RUN_SECONDS);
    case SIG.DIVE_SINK: return 1 + part(since, g.sinkSeconds);
    case SIG.DIVE_UNDER: case SIG.DIVE_WARN: return 2;
    case SIG.PULL_AIM: return part(since, g.windup);
    case SIG.PULL_SHOT: return 1 + part(since, PULL_SHOT_SECONDS);
    case SIG.PULL_DRAG: return 2 + part(since, g.maxDragSeconds);
    case SIG.PULL_BITE: return 3 + part(since, strikeSeconds);
    case SIG.HEADS_WIND: return part(since, g.windup);
    case SIG.HEADS_BITE: return 1 + part(since, g.strikeSeconds);
    case SIG.TAIL_WIND: return part(since, g.windup);
    case SIG.TAIL_SWING: return 1 + part(since, g.strikeSeconds);
    case SIG.TAIL_BACK: return 2 + part(since, g.recover);
    default: return -1;
  }
}

/** moveOf: what monster m plays now; own = the move replaces the old windup / attack poses */
export const playing = { mv: 0, u: 0, own: false };

/**
 * Which move a monster is in. F.moves = compileMoves; phase = 0 wind-up, 1 strike, 2 recovery, -1 = none of these; k = its share;
 * hunt = the attack's kind (0 = no attack, 1 bite, 2 leap, 3 ranged); holdT = s it holds a mech (-1 = no; NaN never)
 */
export function moveOf(F, phase, k, hunt, calm, holds, holdT, chewHz, slot, sig, since, g, strikeSeconds) {
  const M = F.moves, o = playing;
  o.mv = 0; o.u = 0; o.own = false;
  if (!M || calm) return o;
  if (holds) {
    if (M[MOVE.HOLD]) {
      o.mv = MOVE.HOLD; o.own = true;
      const t = holdT < 0 ? 0 : holdT * chewHz + slot * SLOT_SPREAD;
      o.u = t - Math.floor(t);
    }
    return o;
  }
  if (sig > 0 && g && M[MOVE.SIG] && !sigHead(sig)) {
    const u = sigTime(sig, since, g, strikeSeconds);
    if (u >= 0) { o.mv = MOVE.SIG; o.u = u; o.own = true; return o; }
  }
  if (phase < 0 || hunt === 2) return o;
  if (hunt === 0) { o.own = M[MOVE.SIG] !== null; return o; }   // after a signature move: back to rest, no bite
  const mv = hunt === 1 ? MOVE.BITE : MOVE.RANGED;
  if (M[mv]) { o.mv = mv; o.u = phase + k; o.own = true; }
  return o;
}

/** The fields of the pose state (monsterPose.js createPoseState): what it plays, what fades out, the second head's bite */
export function moveState() { return { mv: 0, mu: 0, mt: 0, ov: 0, ou: 0, ot: 0, hu: -1, ht: 0 }; }
export function resetMove(s) { s.mv = 0; s.mu = 0; s.mt = 0; s.ov = 0; s.ou = 0; s.ot = 0; s.hu = -1; s.ht = 0; }

/** One step of dt s: `playing` (moveOf) is what it does now */
export function stepMove(s, F, sig, since, g, strikeSeconds, dt) {
  const o = playing;
  s.mt += dt; s.ot += dt;
  if (o.mv !== s.mv || (o.mv !== MOVE.HOLD && o.u < s.mu - RESTART)) {
    s.ov = s.mv; s.ou = s.mu; s.ot = 0;
    s.mt = 0;
  }
  s.mv = o.mv; s.mu = o.u;
  if (F.moves[MOVE.SIG] && g && sigHead(sig)) { s.hu = sigTime(sig, since, g, strikeSeconds); s.ht = 0; }
  else if (s.hu >= 0) { s.ht += dt; if (s.ht >= FADE_SECONDS) s.hu = -1; }
}

/**
 * Adds the pose of `playing` (moveOf), of what fades out and of the second head. ahead = s past the last step (a bot's
 * look ahead, or < 0: the view between two ticks); ex = zeroed MOVE_EXTRA values
 */
export function addMoves(F, s, sig, since, g, strikeSeconds, ahead, px, pz, py, ex) {
  const M = F.moves, o = playing;
  if (o.mv > 0) {
    const w = o.mv === MOVE.HOLD && s.mv === MOVE.HOLD ? smooth(clamp((s.mt + ahead) / HOLD_IN_SECONDS, 0, 1)) : 1;
    sampleTrack(M[o.mv], o.u, w, px, pz, py, ex);
  }
  if (s.ov > 0 && s.ot + ahead < FADE_SECONDS) {
    sampleTrack(M[s.ov], s.ou, 1 - smooth(clamp((s.ot + ahead) / FADE_SECONDS, 0, 1)), px, pz, py, ex);
  }
  if (s.hu >= 0) {
    if (g && sigHead(sig)) sampleTrack(M[MOVE.SIG], sigTime(sig, since, g, strikeSeconds), 1, px, pz, py, ex);
    else sampleTrack(M[MOVE.SIG], s.hu, 1 - smooth(clamp((s.ht + ahead) / FADE_SECONDS, 0, 1)), px, pz, py, ex);
  }
}
