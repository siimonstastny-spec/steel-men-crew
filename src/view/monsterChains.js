// STEEL MEN: Crew - [C162] chains hanging from a monster's fists (the Overseer; docs/notes/c162-overseer-gait.md). View only: the
// simulation knows nothing of them (no weak spot hangs on a chain). Pure numbers, no three.js import; `frames` = the drawn bones'
// world matrices (Matrix4.elements, column by column).
//
// A chain = the bones chain<S>, chain<S>2, chain<S>3 one under the other (parent hand<S>), each a rigid row of links. Every one is a
// point on a string: it falls, is braked by the air, stays at its distance from the one above it, bends against it by `bend` at
// most (the links would come apart) and does not go into the ground. So the chain lags behind the fist and whips after it.
// anim.chains = { tip: length of the last part (unit), thick: half its thickness, bend: deg }

const RAD = Math.PI / 180;
const GRAVITY = 22;            // m per s2: a giant's chain under the real one swings too lazily to be noticed
const AIR = 9;              // per s: its swing dies down (less: the beat of the steps swings it higher and higher)
const WHIP = 26;               // per s: how fast a whipped chain (key `whip` of a move) stretches out along the forearm ...
const WHIP_LAG = 0.6;          // ... every further part this share slower
const FLAT = 10;               // per s: on the ground the loop falls over onto its flat side ...
const FLAT_FROM = 0.5;         // ... once it points no steeper than this (sine)
const HANG = 0.5;              // hanging freely it rises to this cosine under the horizon at most (60 deg off the plumb line)
const STEP = 1 / 90;          // s: longest step of the calculation ...
const DT_MOST = 0.1;           // ... of a frame at most this long
const JUMP = 3;                // a fist this many chain lengths away since the last frame = placed anew (a blow moves it by almost 1)
const TURN_BACK = 3;           // per s: the links' plane turns back to where the monster faces
const PARTS = 3;               // bones of a chain
const CHAINS = 2;
const SIDES = ['L', 'R'];
const POINT = 6;               // numbers per point: place, velocity
const KEEP = PARTS * POINT + 6;   // per chain: the points, where the fist was, the links' plane (its normal)

/** What a model with chains needs: [{ hand, links, rel, len }] or null; at = bones { name: { at, parent } }, ix(name) = bone index */
export function compileChains(spec, bones, ix) {
  if (!spec) return null;
  const list = [];
  for (const S of SIDES) {
    const names = [`chain${S}`, `chain${S}2`, `chain${S}3`], hand = bones[`hand${S}`];
    if (!hand || names.some((n) => !bones[n])) continue;
    const at = names.map((n) => bones[n].at);
    list.push({
      hand: ix(`hand${S}`), fore: ix(hand.parent), whip: S === 'R' ? 1 : -1, links: names.map(ix), rel: at[0].map((v, i) => v - hand.at[i]),
      len: [at[0][1] - at[1][1], at[1][1] - at[2][1], Number(spec.tip) || 0],
    });
  }
  if (!list.length) return null;
  return { list, thick: Number(spec.thick) || 0, bend: (Number(spec.bend) || 0) * RAD };
}

export class MonsterChains {
  constructor(capacity) {
    this.keep = new Float64Array(capacity * CHAINS * KEEP);
    this.id = new Float64Array(capacity).fill(-1);
  }

  /**
   * Writes the world matrices of the chains' bones, after every other bone has its own.
   * @param {object} C  compileChains; slot, id = the monster's; dt = s (0 = frozen)
   * @param {{elements: number[]}[]} frames  world matrices by bone; yaw = where it faces; ground = height of the ground (m)
   * @param {number} whip  0 hangs freely .. 1 the right chain is whipped out along its forearm (-1 = the left one)
   */
  hang(C, slot, id, dt, frames, yaw, ground, whip) {
    const fresh = this.id[slot] !== id;
    this.id[slot] = id;
    const t = Math.min(dt, DT_MOST), n = Math.max(1, Math.ceil(t / STEP)), h = t / n;
    for (let c = 0; c < C.list.length; c++) {
      const q = C.list[c];
      this.one(C, q, (slot * CHAINS + c) * KEEP, fresh, n, h, frames, Math.cos(yaw), -Math.sin(yaw), ground, Math.min(1, Math.max(0, whip * q.whip)));
    }
  }

  /** One chain; (rx, 0, rz) = the monster's right */
  one(C, q, o, fresh, n, h, frames, rx, rz, ground, whip) {
    const K = this.keep, H = frames[q.hand].elements, r = q.rel, a = o + PARTS * POINT, p = a + 3;
    const sx = Math.hypot(H[0], H[1], H[2]), sy = Math.hypot(H[4], H[5], H[6]), sz = Math.hypot(H[8], H[9], H[10]);   // m per unit
    const ax = H[0] * r[0] + H[4] * r[1] + H[8] * r[2] + H[12], ay = H[1] * r[0] + H[5] * r[1] + H[9] * r[2] + H[13],
      az = H[2] * r[0] + H[6] * r[1] + H[10] * r[2] + H[14];
    const all = (q.len[0] + q.len[1] + q.len[2]) * sy, floor = ground + C.thick * sy;
    let fx = K[a], fy = K[a + 1], fz = K[a + 2];
    if (fresh || Math.hypot(ax - fx, ay - fy, az - fz) > JUMP * all) {   // hangs still
      let y = ay;
      for (let i = 0; i < PARTS; i++) {
        const k = o + i * POINT;
        y -= q.len[i] * sy;
        K[k] = ax; K[k + 1] = y; K[k + 2] = az; K[k + 3] = 0; K[k + 4] = 0; K[k + 5] = 0;
      }
      K[p] = rx; K[p + 1] = 0; K[p + 2] = rz;
      fx = ax; fy = ay; fz = az;
    }
    K[a] = ax; K[a + 1] = ay; K[a + 2] = az;
    const A = frames[q.fore].elements;   // whipped: along the forearm
    let gx = H[12] - A[12], gy = H[13] - A[13], gz = H[14] - A[14];
    const g = Math.hypot(gx, gy, gz) || 1;
    gx /= g; gy /= g; gz /= g;
    const still = Math.exp(-AIR * h) * (1 - whip), cosB = Math.cos(C.bend), sinB = Math.sin(C.bend);
    const t = h * n || 1, wx = (ax - fx) / t, wy = (ay - fy) / t, wz = (az - fz) / t;   // the fist, m per s
    let lies = false;
    for (let s = 1; s <= n; s++) {
      const u = s / n;
      let x = fx + (ax - fx) * u, y = fy + (ay - fy) * u, z = fz + (az - fz) * u;   // the point above
      let ux = 0, uy = 0, uz = 0;   // the way the part above points
      for (let i = 0; i < PARTS; i++) {
        const k = o + i * POINT, len = q.len[i] * sy, ox = K[k], oy = K[k + 1], oz = K[k + 2];
        if (h > 0) K[k + 4] -= GRAVITY * (1 - whip) * h;        let dx = ox + K[k + 3] * h - x, dy = oy + K[k + 4] * h - y, dz = oz + K[k + 5] * h - z;
        let l = Math.hypot(dx, dy, dz);
        if (l < 1e-6) { dx = 0; dy = -1; dz = 0; l = 1; }
        dx /= l; dy /= l; dz /= l;
        if (whip > 0 && h > 0) {
          const e = 1 - Math.exp((-WHIP * whip * h) / (1 + WHIP_LAG * i));
          dx += (gx - dx) * e; dy += (gy - dy) * e; dz += (gz - dz) * e;
          l = Math.hypot(dx, dy, dz) || 1;
          dx /= l; dy /= l; dz /= l;
        }
        if (i > 0) {   // bent too far: back to the limit, in the plane of the two
          const dot = dx * ux + dy * uy + dz * uz;
          if (dot < cosB) {
            let vx = dx - ux * dot, vy = dy - uy * dot, vz = dz - uz * dot;
            const v = Math.hypot(vx, vy, vz);
            if (v > 1e-6) { vx /= v; vy /= v; vz /= v; }
            dx = ux * cosB + vx * sinB; dy = uy * cosB + vy * sinB; dz = uz * cosB + vz * sinB;
          }
        }
        // on the ground: it leans on its hook the way it pointed, straight (a fist under the ground's level: flat)
        let rest = 0;
        for (let j = i; j < PARTS; j++) rest += q.len[j] * sy;
        const least = Math.min(0, Math.max(-1, (floor - y) / rest)), most = Math.max(least, -HANG + (1 + HANG) * whip);
        if (dy > most) {   // heavy iron: a chain that is not whipped does not fly up around the fist
          const f = Math.hypot(dx, dz), w = f < 1e-6 ? 0 : Math.sqrt(1 - most * most) / f;
          if (w > 0) { dx *= w; dz *= w; dy = most; } else { dx = 0; dy = -1; dz = 0; }
        } else if (dy < least) {
          let f = Math.hypot(dx, dz);
          if (f < 1e-6) { dx = K[p + 2]; dz = -K[p]; f = Math.hypot(dx, dz) || 1; }
          const w = Math.sqrt(1 - least * least) / f;
          dx *= w; dz *= w; dy = least;
          if (least > -FLAT_FROM) lies = true;
        }
        x += dx * len; y += dy * len; z += dz * len;
        if (h > 0) {   // its swing about the fist dies down, not the way the fist takes it along
          K[k + 3] = wx + ((x - ox) / h - wx) * still; K[k + 4] = wy + ((y - oy) / h - wy) * still; K[k + 5] = wz + ((z - oz) / h - wz) * still;
        }
        K[k] = x; K[k + 1] = y; K[k + 2] = z;
        ux = dx; uy = dy; uz = dz;
      }
    }
    // the matrices: down the part = -Y, the plane of the links (its normal = X) goes with the chain and turns back slowly
    // (the nearer way: front and back of the loop look the same); pointing sideways it has nothing to turn back to
    const tx = lies ? 0 : rx, ty = lies ? 1 : 0, tz = lies ? 0 : rz;
    const l0 = q.len[0] * sy, along = (tx * (K[o] - ax) + ty * (K[o + 1] - ay) + tz * (K[o + 2] - az)) / l0;
    const back = (1 - Math.exp(-(lies ? FLAT : TURN_BACK) * h * n)) * Math.max(0, 1 - along * along);
    const side = K[p] * tx + K[p + 1] * ty + K[p + 2] * tz < 0 ? -1 : 1;
    let x = ax, y = ay, z = az;
    let nx = K[p] + (side * tx - K[p]) * back, ny = K[p + 1] + (side * ty - K[p + 1]) * back, nz = K[p + 2] + (side * tz - K[p + 2]) * back;
    for (let i = 0; i < PARTS; i++) {
      const k = o + i * POINT, len = q.len[i] * sy;
      const dx = (K[k] - x) / len, dy = (K[k + 1] - y) / len, dz = (K[k + 2] - z) / len;
      const dot = nx * dx + ny * dy + nz * dz;
      let vx = nx - dx * dot, vy = ny - dy * dot, vz = nz - dz * dot;
      let v = Math.hypot(vx, vy, vz);
      if (v < 1e-3) { vx = -dz; vy = 0; vz = dx; v = Math.hypot(vx, vz) || 1; }   // pointing straight sideways
      nx = vx / v; ny = vy / v; nz = vz / v;
      const E = frames[q.links[i]].elements;
      E[0] = nx * sx; E[1] = ny * sx; E[2] = nz * sx; E[3] = 0;
      E[4] = -dx * sy; E[5] = -dy * sy; E[6] = -dz * sy; E[7] = 0;
      // Z = X x Y
      E[8] = (-ny * dz + nz * dy) * sz; E[9] = (-nz * dx + nx * dz) * sz; E[10] = (-nx * dy + ny * dx) * sz; E[11] = 0;
      E[12] = x; E[13] = y; E[14] = z; E[15] = 1;
      if (i === 0) { K[p] = nx; K[p + 1] = ny; K[p + 2] = nz; }
      x = K[k]; y = K[k + 1]; z = K[k + 2];
    }
  }
}
