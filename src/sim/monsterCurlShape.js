// STEEL MEN: Crew - [C156] the shape of a monster curled up into a ball: where a point of the shell goes. Pure numbers.
// [C157] moved here from src/view/monsterCurl.js: the simulation places the weak spot with the same formulas.
// docs/notes/c156-cragback-roll.md (how the bend works), monsterCurl.js (pieces, outline, the drawing).
// C = a compiled curl (monsterCurl.js compileCurl, or a record of monsterPoseData.js): y, z = middle of the belly plane; h, a =
// the shell's height over it and half length; r = the ball's radius; e, front, rear, tuck, belly, headTurn, headIn, legScale,
// legIn. The bend works in shares of the height in both directions (z / s, s = size / w).
// Copies: the shader in MonstersView.js and curl_bend / curl_points in blender/monsters/monster_common.py - change all three.

import { clamp, lerp } from './math.js';

/** Third component of monCurlC: how a vertex follows the bend (the shader compares with the same numbers) */
export const PIECE = Object.freeze({ BENT: 0, PLATE: 1, HEAD: 2, LEG: 3 });
const HALF = Math.PI / 2;
const EPS = 1e-3;                // step of the numeric derivative of the bend (same in the shader)
const TUCK_FROM = 0.6;           // rad from the top where the rear starts to be drawn in ...
const TUCK_MAX = 1.4;            // ... and how far the belly goes on with it (same in the shader)

let _y = 0, _z = 0, _turn = 0;   // results of bend / turnAt / place (shares of the height)

/** The skin: the point (y, z) bent by k -> _y, _z; z and the result in shares of the height (unit z / s) */
function bend(C, k, s, y, z) {
  const a = C.a / s, z0 = C.z / s;
  const v = (y - C.y) / C.h, w = (z - z0) / a;
  const rho = Math.hypot(v, w), psi = Math.atan2(Math.abs(w), v);
  const A = w < 0 ? C.front : C.rear;
  const full = psi < HALF ? A * (2 * psi + C.e * Math.sin(2 * psi)) : A * Math.PI + (psi - HALF) * C.belly;
  const chi = psi + (full - psi) * k;
  const u = clamp((psi - TUCK_FROM) / (HALF - TUCK_FROM), 0, TUCK_MAX);
  const in_ = w < 0 ? 1 : 1 - C.tuck * u * u * k;
  _y = C.y + lerp(C.h, C.r, k) * rho * in_ * Math.cos(chi);
  _z = z0 * (1 - k) + lerp(a, C.r, k) * rho * in_ * Math.sin(chi) * (w < 0 ? -1 : 1);
}

/** How far the bend by k turns the neighbourhood of (y, z) -> _turn (rad, from up to the rear) */
function turnAt(C, k, s, y, z) {
  bend(C, k, s, y + EPS, z); const y1 = _y, z1 = _z;
  bend(C, k, s, y - EPS, z); const y2 = _y, z2 = _z;
  bend(C, k, s, y, z + EPS); const y3 = _y, z3 = _z;
  bend(C, k, s, y, z - EPS);
  _turn = Math.atan2((z1 - z2) - (y3 - _y), (y1 - y2) + (z3 - _z));
}

/** A point of a piece -> _y, _z; z, cz and the result in shares of the height; cy, cz = the piece's middle */
function place(C, k, s, y, z, cy, cz, kind) {
  if (kind === PIECE.BENT) { bend(C, k, s, y, z); return; }
  turnAt(C, k, s, cy, cz);
  const t = kind === PIECE.HEAD ? _turn * C.headTurn : _turn;
  bend(C, k, s, cy, cz);
  const g = kind === PIECE.LEG ? lerp(1, C.legScale, k) : 1;
  const r = lerp(1, kind === PIECE.LEG ? C.legIn : kind === PIECE.HEAD ? C.headIn : 1, k);
  const m = (C.z / s) * (1 - k), c = Math.cos(t), n = Math.sin(t);
  const dy = (y - cy) * g, dz = (z - cz) * g;
  _y = C.y + (_y - C.y) * r + dy * c - dz * n;
  _z = m + (_z - m) * r + dy * n + dz * c;
}

/**
 * The point (y, z) of the posed model (unit space) of a piece (monCurlC: cy, cz, kind), curled by k -> out[0], out[1] (unit
 * space); s = size / w (a round ball in metres). x: only the legs, x lerp(1, C.legSide, k).
 */
export function curlPoint(C, k, s, y, z, cy, cz, kind, out) {
  place(C, k, s, y, z / s, cy, cz / s, kind);
  out[0] = _y; out[1] = _z * s;
  return out;
}
