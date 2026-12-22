// STEEL MEN: Crew - [C180 round 2] which ground of a map a mech can walk to from the map's start points: closed pockets between
// walls are no place for a blink (activeAbilities.js blinkFree). A grid of REACH_CELL m, filled once in buildWorld - from the
// same data on the host and on every client, so the prediction gives the same answer; the tick only reads it.
// A cell is walkable when a mech at its centre touches no obstacle, stands inside the arena square and on the island (SLACK
// smaller than the mech: a narrow passage that falls between two cell centres is not taken for a wall). Steelfront
// structures (box.sf: they can be destroyed) and light barriers (passable for their team) do not close anything.

import { deepRadiusAt } from './barriers.js';

const REACH_CELL = 1;
const SLACK = 0.35;        // m the body counts smaller
const SEED_SEARCH = 8;     // cells round a start point in which walkable ground is looked for
const WALKABLE = 1, REACHED = 2;

/** @returns {{ cell, n, half, cells: Uint8Array } | null} null = no start point on walkable ground: nothing is refused */
export function buildReach(arena, mechRadius, starts) {
  const half = arena.half;
  const n = Math.ceil((2 * half) / REACH_CELL);
  const r = mechRadius - SLACK;
  const at = (i) => -half + (i + 0.5) * REACH_CELL;                       // centre of a column / row
  const lo = (v) => Math.max(0, Math.ceil((v + half) / REACH_CELL - 0.5));   // first / last centre inside a border
  const hi = (v) => Math.min(n - 1, Math.floor((v + half) / REACH_CELL - 0.5));
  const cells = new Uint8Array(n * n);
  for (let k = lo(-half + r); k <= hi(half - r); k++) for (let i = lo(-half + r); i <= hi(half - r); i++) {
    const x = at(i), z = at(k);
    if (arena.water && Math.sqrt(x * x + z * z) > deepRadiusAt(arena.water, x, z) - r) continue;
    cells[k * n + i] = WALKABLE;
  }
  for (const o of arena.obstacles) {
    if (o.sf !== undefined) continue;
    const round = o.r !== undefined;
    for (let k = lo(o.minZ - r); k <= hi(o.maxZ + r); k++) for (let i = lo(o.minX - r); i <= hi(o.maxX + r); i++) {
      const x = at(i), z = at(k);
      const dx = round ? x - o.cx : x - Math.min(o.maxX, Math.max(o.minX, x));
      const dz = round ? z - o.cz : z - Math.min(o.maxZ, Math.max(o.minZ, z));
      const reach = round ? r + o.r : r;
      if (dx * dx + dz * dz < reach * reach) cells[k * n + i] = 0;
    }
  }
  const stack = new Int32Array(n * n);
  let top = 0;
  const visit = (i, k) => {
    if (i < 0 || k < 0 || i >= n || k >= n || cells[k * n + i] !== WALKABLE) return false;
    cells[k * n + i] = REACHED;
    stack[top++] = k * n + i;
    return true;
  };
  let any = false;
  for (const s of starts) {
    if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.z)) continue;
    const i0 = Math.floor((s.x + half) / REACH_CELL), k0 = Math.floor((s.z + half) / REACH_CELL);
    let found = false;
    for (let d = 0; d <= SEED_SEARCH && !found; d++) {
      for (let k = k0 - d; k <= k0 + d && !found; k++) for (let i = i0 - d; i <= i0 + d && !found; i++) {
        if (Math.max(Math.abs(i - i0), Math.abs(k - k0)) !== d || i < 0 || k < 0 || i >= n || k >= n) continue;
        found = cells[k * n + i] === REACHED || visit(i, k);
      }
    }
    any = any || found;
    while (top > 0) {
      const c = stack[--top], i = c % n, k = (c - i) / n;
      visit(i - 1, k); visit(i + 1, k); visit(i, k - 1); visit(i, k + 1);
    }
  }
  return any ? { cell: REACH_CELL, n, half, cells } : null;
}

/** Can a mech walk between the starts and the free place (x, z)? (its cell or a neighbour: no wall fits in between) */
export function reachable(R, x, z) {
  if (!R) return true;
  const i0 = Math.floor((x + R.half) / R.cell), k0 = Math.floor((z + R.half) / R.cell);
  for (let k = k0 - 1; k <= k0 + 1; k++) for (let i = i0 - 1; i <= i0 + 1; i++) {
    if (i >= 0 && k >= 0 && i < R.n && k < R.n && R.cells[k * R.n + i] === REACHED) return true;
  }
  return false;
}
