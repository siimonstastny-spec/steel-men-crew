// STEEL MEN: Crew - jet loop of the flying jetpack mechs (block C171). ArenaAudio makes it after its sounds are loaded and
// calls update() every tick; nothing here knows the shape of a flight (src/sim/activeAbilities.js flightPhase does).
//
//   const jets = new JetLoops(ownChannel, otherChannels);   // LoopChannels of ArenaAudio: own = at the listener (or null),
//                                                           // others = spatial ones (as many as may be heard at once)
//   jets.update(sim, lx, ly, lz);                           // every tick; l* = the ears
//   jets.silence();  jets.dispose();
//
// The state of the mech (alive, actMove) drives it, never an event: a landing, a death, a wall (BLOCKED), a respawn and a
// network client's mirror all end the sound the same way. When the ticks themselves stop (pause, exit, a cutscene, the end
// of the round) nobody would turn it off: a watch timer, running only while a jet is heard, does.
import { ACTIVE_SOUND } from '../config.js';
import { FLIGHT_PHASE, flightPhase, flightPhaseTime } from '../sim/activeAbilities.js';
import { groundAt } from '../sim/barriers.js';
import { PHASE } from '../sim/ArenaSim.js';

const NONE = -1;
const MS_PER_SECOND = 1000;

/**
 * A seamless loop of `data`: its last `fade` samples are mixed into its first ones (equal power, so the loudness of a
 * noise stays) and cut off. Returns a new array, `fade` samples shorter.
 */
export function seamlessLoop(data, fade) {
  const f = Math.max(0, Math.min(Math.floor(fade), Math.floor(data.length / 2)));
  const n = data.length - f;
  const out = data.slice(0, n);
  for (let i = 0; i < f; i++) {
    const k = ((i + 0.5) / f) * (Math.PI / 2);
    out[i] = data[i] * Math.sin(k) + data[n + i] * Math.cos(k);
  }
  return out;
}

/** seamlessLoop of every channel of an AudioBuffer (fade in s) -> a new AudioBuffer */
export function seamlessBuffer(ctx, buffer, seconds) {
  const fade = seconds * buffer.sampleRate;
  let out = null;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = seamlessLoop(buffer.getChannelData(c), fade);
    out ??= ctx.createBuffer(buffer.numberOfChannels, data.length, buffer.sampleRate);
    out.getChannelData(c).set(data);
  }
  return out;
}

const flying = (R, m) => !!m && m.alive && flightPhase(R, m) !== FLIGHT_PHASE.NONE;

/** Volume and pitch of channel `ch` by the flight phase of mech m (a channel acts only on a change: ~3 ramps per flight) */
function drive(ch, R, m) {
  const J = ACTIVE_SOUND.jet;
  const phase = flightPhase(R, m);
  const s = phase === FLIGHT_PHASE.LAND ? J.fall
    : phase === FLIGHT_PHASE.TAKE_OFF && flightPhaseTime(R, m, phase) < J.settleShare ? J.climb : J.hover;
  ch.set(s.level, s.rate, s.tau);
}

export class JetLoops {
  constructor(own, others) {
    this.own = own;
    this.others = others;
    this.mechs = new Int32Array(others.length).fill(NONE);       // mech index each spatial channel plays
    this.distance = new Float32Array(others.length);             // m to it at the last tick
    this.ticked = false;
    this.timer = 0;
    this.watch = () => {   // made once
      if (!this.ticked) this.silence();
      this.ticked = false;
    };
  }

  update(sim, lx, ly, lz) {
    const R = sim.phase === PHASE.PLAYING ? sim.world?.act ?? null : null;   // null = nobody flies
    const own = this.own;
    let heard = false;
    if (own) {
      if (R && flying(R, sim.player)) { drive(own, R, sim.player); heard = true; } else own.set(0);
    }
    const { others, mechs, distance } = this;
    for (let k = 0; k < others.length; k++) {
      const i = mechs[k];
      if (i === NONE) continue;
      const m = R && i !== sim.playerIndex ? sim.mechs[i] : null;
      const d = flying(R, m) ? this.#place(others[k], sim, m, lx, ly, lz) : Infinity;
      if (d > others[k].range) { this.#release(k); continue; }
      distance[k] = d;
      drive(others[k], R, m);
      heard = true;
    }
    if (R && others.length && this.#take(sim, R, lx, ly, lz)) heard = true;
    this.#watchTicks(heard);
  }

  /** Gives the nearest flying mech without a channel a silent one, or asks the farthest for its; true = one started */
  #take(sim, R, lx, ly, lz) {
    const { others, mechs, distance } = this;
    let best = NONE, bestD = others[0].range;
    for (let i = 0; i < sim.mechs.length; i++) {
      const m = sim.mechs[i];
      if (i === sim.playerIndex || !flying(R, m) || mechs.indexOf(i) !== -1) continue;
      const d = Math.hypot(m.x - lx, heightOf(sim, m) - ly, m.z - lz);
      if (d < bestD) { best = i; bestD = d; }
    }
    if (best === NONE) return false;
    let far = NONE;
    for (let k = 0; k < others.length; k++) {
      if (mechs[k] !== NONE) { if (far === NONE || distance[k] > distance[far]) far = k; continue; }
      if (others[k].source) return false;   // still fading out: it is free in a moment (moving it now would be heard)
      mechs[k] = best;
      distance[k] = this.#place(others[k], sim, sim.mechs[best], lx, ly, lz);
      drive(others[k], R, sim.mechs[best]);
      return true;
    }
    if (bestD < distance[far] * ACTIVE_SOUND.jet.takeOverShare) this.#release(far);
    return false;
  }

  #place(ch, sim, m, lx, ly, lz) {
    const y = heightOf(sim, m);
    const d = Math.hypot(m.x - lx, y - ly, m.z - lz);
    ch.place(m.x, y, m.z, d);
    return d;
  }

  #release(k) {
    this.others[k].set(0);
    this.mechs[k] = NONE;
  }

  /** The watch timer runs only while a jet is heard */
  #watchTicks(heard) {
    this.ticked = true;
    if (heard && !this.timer) this.timer = setInterval(this.watch, ACTIVE_SOUND.jet.watchSeconds * MS_PER_SECOND);
    else if (!heard && this.timer) this.#stopWatch();
  }

  #stopWatch() {
    clearInterval(this.timer);
    this.timer = 0;
  }

  /** Stops the sources that have faded out (every tick; the own channel is one of ArenaAudio's loops) */
  idle(now) {
    for (let k = 0; k < this.others.length; k++) this.others[k].idle(now);
  }

  /** Everything off (reset of the arena, the ticks stopped); the next tick of a flying mech starts it again */
  silence() {
    this.own?.set(0);
    for (let k = 0; k < this.others.length; k++) this.#release(k);
    this.#stopWatch();
  }

  /** The spatial channels are this object's, the own one belongs to ArenaAudio */
  dispose() {
    this.#stopWatch();
    for (const ch of this.others) ch.dispose();
    this.others.length = 0;
    this.own = null;
  }
}

/** World y the jets of mech m sound from */
const heightOf = (sim, m) => groundAt(sim.world.arena, m.x, m.z) + m.alt + ACTIVE_SOUND.jet.heightM;
