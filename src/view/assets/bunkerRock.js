// STEEL MEN: Crew - [C160] the rock and the ceiling of a bunker map from the finished models (Shaft 9): placements for
// MapPieceWorld made from the arena's `grid` (the same cells the collision comes from, mapLayout.js gridRockBoxes).
// Pure data, no three.js. Visual only. Used when the graphics have detail levels (GRAPHICS.map.pieceLod); without them
// (phones) the procedural BunkerShell with its two draw calls stays.
//
// Arena data: shell = { wall, corner, fill, ceiling } = piece ids of data/mapPieces.json:
//   wall    2 x 1 cells, steel on both long sides (local +z and -z)
//   corner  1 x 1 cell, steel on the local +z and +x sides
//   fill    1 x 1 cell, bare rock
//   ceiling 2 x 2 cells at the ceiling's height
// Only rock cells with a free neighbour get a model (also the ring of cells just outside the arena border); nobody sees
// the rest.

const ROCK = '#';
const WALL_CELLS = 2;      // cells a wall piece covers along its long side
const CEILING_CELLS = 2;   // cells a ceiling piece covers in both directions

/** [{ piece, x, z, rot }] of the rock and the ceiling; [] for an arena without `grid` or `shell` */
export function bunkerRockPlacements(arena) {
  const g = arena.grid, shell = arena.shell;
  if (!g || !shell) return [];
  const rows = g.rows, n = rows.length, m = rows[0]?.length ?? 0, cs = g.cell, o = -arena.size / 2;
  const free = (r, c) => r >= 0 && r < n && c >= 0 && c < m && rows[r][c] !== ROCK;
  const out = [];
  const put = (piece, r, c, rot) => out.push({ piece, x: o + (c + 0.5) * cs, z: o + (r + 0.5) * cs, rot });
  const key = (r, c) => (r + 1) * (m + 2) + c + 1;   // the ring outside the border included
  const open = new Map();   // exposed rock cell -> sides { s: +z, e: +x, n: -z, w: -x }
  for (let r = -1; r <= n; r++) {
    for (let c = -1; c <= m; c++) {
      if (free(r, c)) continue;
      const e = { r, c, s: free(r + 1, c), n: free(r - 1, c), e: free(r, c + 1), w: free(r, c - 1), used: false };
      if (e.s || e.n || e.e || e.w) open.set(key(r, c), e);
    }
  }
  // outer corners first: two neighbouring free sides (quarter turns: local +z / +x -> s e, e n, n w, w s)
  for (const e of open.values()) {
    const rot = e.s && e.e ? 0 : e.e && e.n ? 90 : e.n && e.w ? 180 : e.w && e.s ? 270 : -1;
    if (rot < 0) continue;
    e.used = true;
    put(shell.corner, e.r, e.c, rot);
  }
  // straight runs in pairs: along x (free to the north / south), then along z (free to the east / west)
  const pair = (e, f, alongX) => {
    if (!f || e.used || f.used) return;
    const both = alongX ? (e.s && f.s) || (e.n && f.n) : (e.e && f.e) || (e.w && f.w);
    if (!both) return;
    e.used = f.used = true;
    const half = (WALL_CELLS - 1) / 2;
    put(shell.wall, e.r + (alongX ? 0 : half), e.c + (alongX ? half : 0), alongX ? 0 : 90);
  };
  for (const e of open.values()) pair(e, open.get(key(e.r, e.c + 1)), true);
  for (const e of open.values()) pair(e, open.get(key(e.r + 1, e.c)), false);
  for (const e of open.values()) if (!e.used) put(shell.fill, e.r, e.c, 0);
  // ceiling over every block of cells with a free one
  for (let r = 0; r < n; r += CEILING_CELLS) {
    for (let c = 0; c < m; c += CEILING_CELLS) {
      let any = false;
      for (let i = 0; i < CEILING_CELLS; i++) for (let j = 0; j < CEILING_CELLS; j++) any = any || free(r + i, c + j);
      if (any) put(shell.ceiling, r + (CEILING_CELLS - 1) / 2, c + (CEILING_CELLS - 1) / 2, 0);
    }
  }
  return out;
}
