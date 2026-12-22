// STEEL MEN: Crew - checks of block C116 (monster / water / laser sounds) on the data alone (1-5) and of the jet loop of
// block C171 (6-7, an OfflineAudioContext: nothing is heard, no click needed):
//  1. every file of every sound in data/sounds.json and DEFENSE_AUDIO.sounds (src/config/arena.js) loads (HTTP 200)
//  2. the Stable Audio set in sounds/crew/sfx is complete; left out on purpose: waterstep_15, laserhit_* (RTS sends them)
//  3. groups / loops / namedEvents / monsterVoices refer to existing sounds; the beam loop is a file loop (WAV)
//  4. every monster event (EV) has a voice in every size class; the old borrowed monster sounds are not used any more
//  5. the size class of every monster type (data/defense.json, data/hunter.json) - the rule of ArenaAudio #monsterSize
//  6. [C171] loop.jetpack: the file mixed into a seamless loop, the channel really sounds and goes silent
//  7. [C171] JetLoops: which channel plays what over a flight, a landing, a death, the end of the round, stopped ticks
//  8. [C182] the parts of C179 / C180: the sound of every new arm and slot weapon (rule of ArenaAudio #weaponSound over the real
//     workshop catalog), the sounds of EV.STOMP / BLINK / HARPOON, the shared rate limit of the own stomp in a network match
// Open dev/sounds-test.html through the local server (port 8090). Last line: ALL OK.
import { ACTIVE_SOUND, DEFENSE_AUDIO } from '../src/config.js';
import { EV } from '../src/sim/events.js';
import { ACT_MOVE } from '../src/sim/activeAbilities.js';
import { PHASE } from '../src/sim/ArenaSim.js';
import { LoopChannel } from '../src/audio/ArenaAudio.js';
import { JetLoops, seamlessBuffer } from '../src/audio/JetLoops.js';
import { LOADOUT_DATA } from '../src/config/loadout.js';
import { buildCatalog } from '../src/loadout/catalog.js';

const out = document.getElementById('out');
const lines = [];
let failures = 0;
const log = (s) => { lines.push(s); out.innerHTML = lines.join('\n'); };
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  log(`<span class="${ok ? 'ok' : 'bad'}">${ok ? 'OK  ' : 'FAIL'}</span> ${label}${detail ? ` - ${detail}` : ''}`);
};
const info = (s) => log(`<span class="info">INFO</span> ${s}`);
const section = (title) => log(`\n<b>${title}</b>`);
const ROOT = new URL('../', import.meta.url);
const loadJson = async (path) => (await fetch(new URL(path, ROOT))).json();
const status = async (url) => { try { return (await fetch(url, { cache: 'no-store' })).status; } catch { return 0; } };

// the cut sets of docs/blocks/C116.md: set -> [folder, count]
const SETS = {
  roar: ['monster', 5], attack: ['monster', 11], death: ['monster', 5], growl: ['monster', 5], hurt: ['monster', 18],
  emerge: ['monster', 9], small: ['monster', 19], bossstep: ['monster', 12], waterstep: ['water', 14], splash: ['water', 6],
};
const LASER = ['laser/laser_1.mp3', 'laser/laser_2_loop.wav', 'laser/laser_3.mp3', 'laser/laser_4.mp3'];
const LEFT_OUT = ['water/waterstep_15.mp3', 'monster/laserhit_1.mp3', 'laser/laserhit_1.mp3'];
const KINDS = ['emerge', 'roar', 'growl', 'attack', 'hurt', 'death', 'land', 'splash', 'pin', 'hold'];   // every size class needs these
const EVENTS = ['MONSTER_SPAWN', 'BOSS_SPAWN', 'MONSTER_WINDUP', 'MONSTER_ATTACK', 'HIT_MONSTER', 'MONSTER_KILLED', 'MONSTER_LEAP', 'MONSTER_LAND', 'MECH_PINNED'];

const wait = (seconds) => new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });

/** Loudness (RMS) of data[from .. to) (samples, rounded) */
function rms(data, from, to) {
  from = Math.round(from); to = Math.round(to);
  let sum = 0;
  for (let i = from; i < to; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

/** [C171] The file -> loop, and a real LoopChannel rendered offline */
async function jetLoopChecks(def) {
  section('6. [C171] loop.jetpack');
  const d = def.sounds[def.loops?.jetpack ?? 'loop.jetpack'];
  check(!!d && d.loop === true && d.loopFade > 0 && d.files?.length === 1, 'a file loop with a loopFade', JSON.stringify(d));
  if (!d) return;
  const RATE = 44100;
  const data = await (await fetch(new URL(d.files[0], new URL(d.root ?? def.root, ROOT)))).arrayBuffer();
  const file = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
  const loop = seamlessBuffer(new OfflineAudioContext(1, 1, RATE), file, d.loopFade);
  check(Math.abs(file.duration - d.loopFade - loop.duration) < 0.001, 'the loop is loopFade shorter than the file',
    `${file.duration.toFixed(2)} -> ${loop.duration.toFixed(2)} s`);
  const a = file.getChannelData(0), b = loop.getChannelData(0), n = b.length;
  let step = 0;   // the biggest step between two samples of the recording itself
  for (let i = 1; i < a.length; i++) step = Math.max(step, Math.abs(a[i] - a[i - 1]));
  check(Math.abs(b[0] - b[n - 1]) <= step, 'no click where the end meets the start',
    `step ${Math.abs(b[0] - b[n - 1]).toFixed(4)}, the file has up to ${step.toFixed(4)}`);
  const w = Math.round(0.1 * RATE);
  let lo = Infinity, hi = 0;
  for (let i = 0; i + w <= a.length; i += w) { const v = rms(a, i, i + w); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const fade = Math.round(d.loopFade * RATE);
  let fadeLo = Infinity, fadeHi = 0;
  for (let i = 0; i + w <= fade; i += w) { const v = rms(b, i, i + w); fadeLo = Math.min(fadeLo, v); fadeHi = Math.max(fadeHi, v); }
  check(fadeLo >= lo * 0.8 && fadeHi <= hi * 1.25, 'the mixed part is as loud as the recording',
    `${fadeLo.toFixed(3)}-${fadeHi.toFixed(3)}, the file ${lo.toFixed(3)}-${hi.toFixed(3)}`);

  // a real channel: on at 0 s, off at 0.5 s; spatial = the same 100 m away
  const render = async (spatial) => {
    const ctx = new OfflineAudioContext(2, RATE, RATE);
    const ch = new LoopChannel(ctx, ctx.destination, loop, d.gain, spatial);
    if (spatial) ch.place(0, 0, -100, 100);
    const J = ACTIVE_SOUND.jet.climb;
    ch.set(J.level, J.rate, J.tau);
    ctx.suspend(0.5).then(() => { ch.set(0); ctx.resume(); });
    const out = (await ctx.startRendering()).getChannelData(0);
    return { on: rms(out, 0.25 * RATE, 0.45 * RATE), off: rms(out, 0.95 * RATE, RATE) };
  };
  const own = await render(null);
  const far = await render({ range: d.range, refDistance: d.refDistance });
  check(own.on > 0.03 && own.off < 0.001, 'own channel: sounds, then silent', `${own.on.toFixed(3)} -> ${own.off.toFixed(5)}`);
  check(far.on > 0.005 && far.on < own.on * 0.5 && far.off < 0.001, 'spatial channel 100 m away: heard, much quieter, then silent',
    `${far.on.toFixed(3)} -> ${far.off.toFixed(5)}`);
}

/** [C171] JetLoops over made-up flights: the channels only remember what they were told */
async function jetStateChecks(balance) {
  section('7. [C171] JetLoops: the state of the mechs drives the channels');
  const J = ACTIVE_SOUND.jet;
  const F = balance.activeAbilities.flight;
  const R = { flightClimb: F.climbSeconds, flightFallSpeed: F.maxFallSpeed, gravity: balance.activeAbilities.gravity };
  const HEIGHT = 30, FALL = Math.sqrt(2 * HEIGHT / R.gravity), DUR = F.climbSeconds + F.holdSeconds + FALL;
  class FakeChannel {
    constructor() { this.level = 0; this.rate = 1; this.source = null; this.x = NaN; this.y = NaN; this.range = 250; }
    set(level, rate = 1) { this.level = level; this.rate = rate; if (level > 0) this.source = this; }
    place(x, y) { this.x = x; this.y = y; }
    idle() { if (this.level === 0) this.source = null; }   // faded out
    dispose() { this.level = 0; }
  }
  const mech = (x) => ({ alive: true, x, z: 0, alt: 0, actMove: ACT_MOVE.NONE, actT: 0, actDur: 0, actFromY: 0, actToY: 0, actApex: HEIGHT });
  const mechs = [mech(0), mech(50), mech(100), mech(20)];
  const sim = { phase: PHASE.PLAYING, playerIndex: 0, player: mechs[0], mechs, world: { act: R, arena: {} } };
  const own = new FakeChannel();
  const others = [new FakeChannel(), new FakeChannel()];
  const jets = new JetLoops(own, others);
  const tick = (n = 1) => { for (let i = 0; i < n; i++) { jets.update(sim, 0, 0, 0); jets.idle(0); } };
  const fly = (m, t) => { m.actMove = ACT_MOVE.FLIGHT; m.actT = t; m.actDur = DUR; };
  const is = (ch, s) => ch.level === s.level && ch.rate === s.rate;
  const heard = () => others.filter((c) => c.level > 0).map((c) => c.x).sort((p, q) => p - q).join(', ');
  const me = mechs[0];

  tick();
  check(own.level === 0 && heard() === '', 'nobody flies: silent');
  me.actMove = ACT_MOVE.HOP; me.actDur = 1; tick();
  check(own.level === 0, 'a hop of the legs: no jet loop');
  fly(me, 0.1); tick();
  check(is(own, J.climb), 'own climb: full thrust', `level ${own.level}, rate ${own.rate}`);
  fly(me, F.climbSeconds + 1); tick();
  check(is(own, J.hover) && J.hover.level < J.climb.level && J.hover.rate < J.climb.rate, 'own hover: quieter, lower', `level ${own.level}, rate ${own.rate}`);
  fly(me, DUR - FALL / 2); tick();
  check(is(own, J.fall) && J.fall.level <= 0.1, 'own fall: nearly silent', `level ${own.level}`);
  me.actMove = ACT_MOVE.NONE; tick();
  check(own.level === 0 && heard() === '', 'landed / blocked (actMove NONE): silent; the own mech never takes a spatial channel');
  fly(me, 0.5); tick(); me.alive = false; tick();
  check(own.level === 0, 'own death in the air: silent');
  me.alive = true; me.actMove = ACT_MOVE.NONE;

  fly(mechs[1], 0.2); fly(mechs[2], 0.2); mechs[1].alt = 5; tick(2);
  check(heard() === '50, 100', 'two flying mechs are heard at their places', heard());
  check(others.some((c) => c.y === 5 + J.heightM), '... at their height');
  fly(mechs[3], 0.2); tick(4);
  check(heard() === '20, 50', 'a nearer third one takes the channel of the farthest', heard());
  mechs[1].alive = false; mechs[3].actMove = ACT_MOVE.NONE; tick();
  check(!others.some((c) => c.level > 0 && c.x !== 100), 'death and landing: those two go silent', heard());
  tick(3);
  check(heard() === '100', '... and the one left is heard again', heard());
  mechs[2].x = others[0].range + 10; tick();
  check(heard() === '', 'out of range: silent');
  mechs[2].x = 100; fly(me, 0.5); tick(3);
  sim.phase = PHASE.OVER; tick();
  check(own.level === 0 && heard() === '', 'end of the round: silent');

  sim.phase = PHASE.PLAYING; tick(3);
  check(own.level > 0 && heard() === '100', 'flying again');
  await wait(J.watchSeconds * 3);
  check(own.level === 0 && heard() === '' && !jets.timer, 'the ticks stopped (pause, exit, cutscene): silent by itself');
  tick(3);
  check(own.level > 0 && heard() === '100', 'the ticks go on: heard again');
  jets.silence();
  check(own.level === 0 && heard() === '' && !jets.timer, 'silence (reset of the arena)');
  tick(3); jets.dispose();
  check(others.length === 0 && !jets.timer, 'dispose: channels and the timer are gone');
}

/** [C182] weapon id -> the sound it should have */
const PART_WEAPONS = {
  w_CannonTwin: 'shot.cannon', w_CannonMagnetic: 'shot.railgun', w_FistDrill: 'melee.drill', w_GunRivet: 'shot.autocannon',
  w_WhipPlasma: 'melee.swing', w_OrbPlasma: 'shot.plasma', w_BeamMelter: 'shot.laser', w_SpearPhoton: 'melee.swing',
  x_DroneSwarm_torso: 'shot.drone', x_Stomp_legs: 'stomp',
};
const PART_EVENT_SOUNDS = ['stomp', 'blink', 'harpoon.shot', 'harpoon.hit'];   // = PART_SOUNDS of ArenaAudio.js
const ROUND_TRIP_MS = 500;   // the host's EV.STOMP comes at most this long after the own predicted one

async function partSoundChecks(def) {
  section('8. [C182] sounds of the parts of C179 / C180');
  const [stats, loadout, balance, models] = [await loadJson(LOADOUT_DATA.stats), await loadJson(LOADOUT_DATA.loadout),
    await loadJson(LOADOUT_DATA.balance), await loadJson(LOADOUT_DATA.models)];
  const catalog = buildCatalog({ stats, loadout, balance, models });
  const W = def.weaponSounds;
  const soundOf = (id, w) => W.byId[id] ?? W.byType[w.type] ?? W.fallback;
  for (const [id, want] of Object.entries(PART_WEAPONS)) {
    const w = catalog.weapons[id];
    check(!!w && soundOf(id, w) === want && !!def.sounds[want], `${id} (${w?.type}) -> ${want}`, w ? soundOf(id, w) : 'not in the catalog');
  }
  const added = Object.values(catalog.parts).filter((p) => p.added);
  const ids = added.flatMap((p) => [p.weapon?.id, p.auxWeapon?.id]).filter(Boolean);
  check(ids.length > 0 && ids.every((id) => id in PART_WEAPONS), 'every weapon of the added parts is in this list', ids.filter((id) => !(id in PART_WEAPONS)).join(', '));
  check(W.laserTypes.includes(catalog.weapons.w_BeamMelter?.type), 'the melter beam hums like the other lasers (laserTypes)');
  for (const e of ['STOMP', 'BLINK', 'HARPOON']) {
    check(typeof EV[e] === 'number' && !def.namedEvents?.[e], `EV.${e} exists and is not in namedEvents (ArenaAudio plays it, no double sound)`);
  }
  for (const id of PART_EVENT_SOUNDS) {
    const d = def.sounds[id];
    check(!!d && d.files?.length > 1 && d.range > 0 && d.maxVoices > 0 && !d.own && !d.bus, `${id}: files, range, voices, in the world`, JSON.stringify(d));
  }
  const gap = def.sounds.stomp?.minIntervalMs;
  const cooldown = catalog.weapons.x_Stomp_legs?.aux.cooldown * 1000;
  check(gap >= ROUND_TRIP_MS && gap < cooldown, 'own stomp in a network match: heard once per stomp', `${ROUND_TRIP_MS} <= ${gap} < ${cooldown} ms`);
}

async function run() {
  const def = await loadJson('data/sounds.json');
  const all = { ...DEFENSE_AUDIO.sounds, ...def.sounds };   // data/sounds.json wins (as ArenaAudio #load)

  section('1. every file of every sound');
  const jobs = [];
  for (const [id, d] of Object.entries(all)) {
    if (d.synth) continue;
    const base = new URL(d.root ?? def.root, ROOT);
    for (const f of d.files ?? []) jobs.push(status(new URL(f, base)).then((s) => ({ id, f, s })));
  }
  const res = await Promise.all(jobs);
  const bad = res.filter((r) => r.s !== 200);
  check(bad.length === 0, `${res.length} files load`, bad.map((r) => `${r.id}: ${r.f} (${r.s})`).join(', '));

  section('2. Stable Audio set in sounds/crew/sfx');
  const want = [];
  for (const [set, [dir, n]] of Object.entries(SETS)) for (let i = 1; i <= n; i++) want.push(`${dir}/${set}_${i}.mp3`);
  want.push(...LASER);
  const crew = new URL('sounds/crew/sfx/', ROOT);
  const got = await Promise.all(want.map((f) => status(new URL(f, crew)).then((s) => ({ f, s }))));
  const missing = got.filter((r) => r.s !== 200).map((r) => r.f);
  check(missing.length === 0, `${want.length} built files present (tools/sfx/build-monster-sfx.ps1)`, missing.join(', '));
  const left = await Promise.all(LEFT_OUT.map((f) => status(new URL(f, crew)).then((s) => ({ f, s }))));
  check(left.every((r) => r.s === 404), 'waterstep_15 and laserhit_* are not built', left.filter((r) => r.s !== 404).map((r) => r.f).join(', '));
  const used = new Set();
  for (const d of Object.values(def.sounds)) if (d.root?.startsWith('sounds/crew/sfx/')) for (const f of d.files ?? []) used.add(d.root.slice('sounds/crew/sfx/'.length) + f);
  const unused = want.filter((f) => !used.has(f));
  check(unused.every((f) => f === 'laser/laser_4.mp3'), 'every built file is used (laser_4 = spare spin-up)', unused.join(', '));

  section('3. references');
  for (const [id, d] of Object.entries(def.sounds)) if (d.group) check(!!def.groups?.[d.group], `${id}: group "${d.group}" exists`);
  const g = def.groups?.monster;
  check(!!g && g.maxVoices >= g.minVoices && g.minVoices >= 1, 'groups.monster: 1 <= minVoices <= maxVoices', JSON.stringify(g));
  for (const [ch, id] of Object.entries(def.loops ?? {})) {
    if (ch === 'comment') continue;
    check(!!def.sounds[id], `loops.${ch} -> "${id}" exists`);
  }
  const beam = def.sounds[def.loops?.laser ?? 'loop.laser'];
  check(!!beam && beam.loop === true && /\.wav$/.test(beam.files?.[0] ?? ''), 'the beam loop is a WAV file loop (MP3 would gap)');
  check(!!def.sounds['loop.laser.synth']?.synth?.loop, 'the old procedural hum is kept (loop.laser.synth) for a one-line return');
  check(def.sounds['laser.on']?.root === 'sounds/crew/sfx/laser/' && def.sounds['laser.off']?.root === 'sounds/crew/sfx/laser/', 'laser.on / laser.off are the new files');
  for (const [name, n] of Object.entries(def.namedEvents ?? {})) {
    if (name === 'comment') continue;
    if (n.play) check(!!all[n.play], `namedEvents.${name} -> "${n.play}" exists`);
  }
  check(!def.namedEvents?.MONSTER_LEAP && !def.namedEvents?.MONSTER_LAND, 'MONSTER_LEAP / LAND are not in namedEvents (ArenaAudio plays them, no double sound)');

  section('4. monster voices');
  const mv = def.monsterVoices;
  check(!!mv && Array.isArray(mv.sizes) && mv.sizes.length > 0, 'monsterVoices.sizes');
  for (const e of EVENTS) check(typeof EV[e] === 'number', `EV.${e} exists`);
  const ids = mv.sizes.map((s) => s.id);
  for (const k of ['heavyMinSize', 'bossMinSize', 'roarFromSize', 'splashFromSize']) check(ids.includes(mv[k]), `${k} "${mv[k]}" is a size`);
  let lastMax = -Infinity;
  mv.sizes.forEach((s, i) => {
    const max = Number.isFinite(s.maxHeight) ? s.maxHeight : Infinity;
    check(max > lastMax && (i === mv.sizes.length - 1 || Number.isFinite(s.maxHeight)), `size ${s.id}: maxHeight grows (last open)`);
    lastMax = max;
    for (const kind of KINDS) {
      const own = s.sets?.[kind];
      const id = own === undefined ? mv.sets?.[kind] : typeof own === 'string' ? own : own?.sound;
      check(!!id && !!all[id], `size ${s.id}: ${kind} -> ${id}`);
    }
  });
  check(mv.sizes.some((s) => s.sets?.step), 'some size has a step voice (boss steps)');
  // (monster.death is reused on purpose: data/sounds.json redefines that id with the Stable Audio files)
  for (const id of ['monster.portal', 'monster.strike', 'monster.windup', 'boss.roar', 'boss.windup', 'monster.leap']) {
    const usedNow = Object.values(mv.sets).includes(id) || mv.sizes.some((s) => Object.values(s.sets ?? {}).some((o) => o === id || o?.sound === id));
    check(!usedNow, `old monster sound "${id}" not used by monsterVoices`);
  }
  check(!def.sounds['monster.leap'], 'monster.leap (borrowed mech swing) removed');
  const groupOk = (id) => !!def.sounds[id]?.group;
  const monsterIds = new Set([...Object.values(mv.sets), ...mv.sizes.flatMap((s) => Object.values(s.sets ?? {}).map((o) => (typeof o === 'string' ? o : o?.sound)))]);
  const ungrouped = [...monsterIds].filter((id) => id && !groupOk(id));
  check(ungrouped.length === 0, 'every monster voice is in a group (the cap holds)', ungrouped.join(', '));
  check(!def.sounds['water.splash']?.group, 'water.splash (mechs) stays outside the monster group');

  section('5. size class of every monster type (rule of ArenaAudio #monsterSize)');
  const sizeOf = (t) => {
    let k = mv.sizes.length - 1;
    for (let i = 0; i < mv.sizes.length; i++) if (t.height <= (mv.sizes[i].maxHeight ?? Infinity)) { k = i; break; }
    if (t.heavy && k < ids.indexOf(mv.heavyMinSize)) k = ids.indexOf(mv.heavyMinSize);
    if (t.boss && k < ids.indexOf(mv.bossMinSize)) k = ids.indexOf(mv.bossMinSize);
    return mv.sizes[k];
  };
  const counts = {};
  for (const file of ['data/defense.json', 'data/hunter.json']) {
    const data = await loadJson(file);
    const row = [];
    for (const [id, t] of Object.entries(data.monsters ?? {})) {
      if (id.startsWith('_') || !Number.isFinite(t.height)) continue;
      const s = sizeOf(t);
      counts[s.id] = (counts[s.id] ?? 0) + 1;
      row.push(`${id} ${t.height} m -> ${s.id} x${s.rate}`);
      if (t.boss) check(s.id === mv.bossMinSize, `${file}: boss ${id} -> ${mv.bossMinSize}`);
    }
    info(`${file}: ${row.join(', ')}`);
  }
  check((counts[ids[0]] ?? 0) > 0, `some monster type is "${ids[0]}" (the small set is used)`);
  info('Monster Hunter scales the height by the wave (monster.height): its class can move up during a hunt');

  await jetLoopChecks(def);
  await jetStateChecks(await loadJson('data/balance.json'));
  await partSoundChecks(def);

  log(failures ? `\n<span class="bad">${failures} FAILED</span>` : '\n<span class="ok">ALL OK</span>');
}

run().catch((err) => { failures++; log(`<span class="bad">FAIL</span> ${err.stack ?? err}`); });
