// STEEL MEN: Crew - [C181] motion curves of the named nodes of a mech part (anim_*, glow_*, pst_* of data/partNodes.json).
// PURE functions: no three.js, no DOM, no clock, no allocation - testable (dev/part-nodes-test.js) and portable (a later
// Godot version reads the same data). src/view/PartNodes.js binds them to the nodes of a model.
//
// Time comes in as "seconds since the shot / blow / event" (Infinity = never), so a curve needs no state and looks the same
// on the host, on a network client and in the cockpit.

const clamp01 = (x) => (x > 0 ? (x < 1 ? x : 1) : 0);
/** smoothstep 0..1 */
export const smooth = (x) => { const t = clamp01(x); return t * t * (3 - 2 * t); };

/**
 * Kick and return: 0 -> 1 within `out` s, stays `hold` s, back to 0 within `back` s. interval > 0 = the next shot comes after
 * this long: the return is shortened so that the part is home by then (never shorter than out).
 */
export function kick(since, out, hold, back, interval = 0) {
  if (!(since >= 0) || since === Infinity) return 0;
  if (since < out) return out > 0 ? smooth(since / out) : 1;
  const t = since - out - hold;
  if (t <= 0) return 1;
  let b = back;
  const room = interval - out - hold;
  if (interval > 0 && room < b) b = Math.max(room, out);
  return b > 0 ? 1 - smooth(t / b) : 0;
}

/**
 * Hammer that drives the shot: at the shot it is in front (0), pulls back to 1 and is in front again after `period` s
 * (the shorter of period and the shot interval).
 */
export function ram(since, period, interval = 0) {
  const p = interval > 0 && interval < period ? interval : period;
  if (!(since >= 0) || !(p > 0) || since >= p) return 0;
  const k = since / p;
  return k < 0.6 ? smooth(k / 0.6) : 1 - smooth((k - 0.6) / 0.4);
}

/** Magazine row: moves 0 -> 1 (one round) within `period` s after a shot, then jumps back to 0 (the next round is there) */
export function feed(since, period, interval = 0) {
  const p = interval > 0 && interval < period ? interval : period;
  if (!(since >= 0) || !(p > 0) || since >= p) return 0;
  return smooth(since / p);
}

/**
 * Melee thrust of a part (drill feed, spear tip): out during the end of the wind-up (from `from` of the swing to the blow,
 * swing 1 = the blow lands), out for `hold` s after the blow, home within `back` s. swing < 0 = no wind-up now.
 */
export function strike(swing, since, from, hold, back) {
  const after = since >= 0 && since !== Infinity ? kick(since, 0, hold, back) : 0;
  const before = swing >= 0 ? smooth((swing - from) / Math.max(1e-6, 1 - from)) : 0;
  return after > before ? after : before;
}

/** Charge of a weapon between two shots 0..1 (1 = ready; never fired = ready) */
export function charge(since, interval) {
  if (!(since >= 0) || since === Infinity || !(interval > 0)) return 1;
  return clamp01(since / interval);
}

/** Light of stage i (1..n) when the driver value v (0..1) lights the stages one after another */
export const stageLit = (v, i, n) => clamp01(v * n - (i - 1));

/** Value at `u` of a key track (times ascending, one row of values per key), component k; smoothstep between the keys */
export function keyed(times, rows, u, k) {
  const n = times.length;
  if (u <= times[0]) return rows[0][k];
  for (let i = 1; i < n; i++) {
    if (u > times[i]) continue;
    const a = rows[i - 1][k], b = rows[i][k];
    const w = times[i] - times[i - 1];
    return a + (b - a) * (w > 0 ? smooth((u - times[i - 1]) / w) : 1);
  }
  return rows[n - 1][k];
}

/**
 * Angle (deg) of whip link k of n (0 = at the handle). C = the `crack` data: { times, poses, spread, hold, back, lag, ripple:
 * { deg, hz, seconds } }. swing 0..1 = the wind-up (1 = the blow lands), since = s after the blow.
 *  - wind-up: the keys (rest, over the head, wave, straight) run through the whip from the handle to the tip: link 0 is
 *    `spread` of the swing ahead, the tip is on time, so the whip is straight exactly at the blow;
 *  - after it: every link goes home `lag` s after the link before, with a ripple that dies out.
 * 0 = the shape of the model.
 */
export function whipAngle(C, swing, since, k, n) {
  const share = n > 1 ? k / (n - 1) : 1;
  const rest = whipReturn(C, since, k, share);
  if (!(swing >= 0)) return rest;
  const up = smooth(swing / C.times[1]);   // a new blow before the whip settled: the last one's rest fades out
  return keyed(C.times, C.poses, Math.min(1, swing + C.spread * (1 - share) * up), k) + rest * (1 - up);
}

/** Way home of a link after the blow (whipAngle), share = its place in the whip 0 (handle) .. 1 (tip) */
function whipReturn(C, since, k, share) {
  if (!(since >= 0) || since === Infinity) return 0;
  const t = since - C.hold - C.lag * k;
  const last = C.poses[C.poses.length - 1][k];
  if (t <= 0) return last;
  const R = C.ripple;
  const wave = since < R.seconds ? R.deg * Math.sin(2 * Math.PI * (R.hz * t)) * share * (1 - since / R.seconds) : 0;
  return last * (1 - smooth(t / C.back)) + wave;
}

/**
 * Length of the whip, 1 = as the model: it shoots out to C.stretch in the last part of the wind-up (from the wave key on), is
 * longest at the blow and shrinks back within a third of the way home. The blow reaches farther than the model's whip.
 */
export function whipStretch(C, swing, since) {
  const wave = C.times[C.times.length - 2];
  const up = swing >= 0 ? smooth((swing - wave) / (1 - wave)) : 0;
  const after = kick(since, 0, C.hold, C.back / 3);
  return 1 + (C.stretch - 1) * (up > after ? up : after);
}

/** Seconds after a blow until whipAngle is 0 again for every link */
export const whipSettled = (C, n) => Math.max(C.hold + C.lag * (n - 1) + C.back, C.ripple.seconds);

/**
 * Stomp (approved by the user 2026-12-20): the foot goes up, comes down, and in that moment the ram shoots into the boot;
 * it goes back up slowly. t = s since the stomp, S = { lift, slam, out, hold, back } (s).
 */
export const stompFoot = (t, S) => (!(t >= 0) || t >= S.lift + S.slam ? 0
  : t < S.lift ? smooth(t / S.lift) : 1 - ((t - S.lift) / S.slam) ** 2);
export const stompRam = (t, S) => kick(t - S.lift - S.slam, S.out, S.hold, S.back);

/** Value that follows `want` at `rate` per second (frame-rate independent) */
export const follow = (cur, want, rate, dt) => want + (cur - want) * Math.exp(-rate * dt);
