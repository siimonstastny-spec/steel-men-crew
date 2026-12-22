// STEEL MEN: Crew - [C181] checks of the moving mech parts: data/partNodes.json against the nodes of the real GLBs, axes, ranges,
// sides, the order of the whip links, effects without errors. No drawing. Run by dev/part-nodes-test.html?checks=1; the module
// takes everything it needs, so it also runs without a browser (models built from the GLB nodes).
//
//   runPartNodeChecks({ THREE, PartNodes, PartFx, table, modelOf }) -> [{ name, ok, info }]
//   modelOf(partId, slot) -> a MechModel (or the same fields: mechType { v2.parts, scale, roots }, animRoots, glowSlot, setGlow)
import { createArmInput } from '../src/anim/armPhase.js';
import { EV, PROJ_STYLE } from '../src/sim/events.js';

const DT = 1 / 60;
const EPS = 1e-3;

export function runPartNodeChecks({ THREE, PartNodes, PartFx, table, modelOf }) {
  const out = [];
  const ok = (name, pass, info = '') => { out.push({ name, ok: !!pass, info: String(info) }); };
  const f = (v) => (typeof v === 'number' ? v.toFixed(3) : v);
  const slotsOf = (id) => (id.endsWith('.arm') ? ['armL', 'armR'] : [id.slice(id.lastIndexOf('.') + 1)]);
  const nodesOf = (pn, type) => pn.motions.filter((m) => m.type === type);
  const input = () => Object.assign(createArmInput(), { raise: 1, interval: 1 });
  const mech = () => ({ index: 0, alive: true, arriving: 0, x: 0, z: 0, alt: 0, reactorHeat: 0, harpoon: { phase: 0, targetKind: 0, targetId: -1, x: 0, y: 0, z: 0 },
    aux: [{ cooldown: 0 }, { cooldown: 0 }] });
  const step = (pn, k, inp, m = null, ramp = 0, dt = DT) => pn.update(dt, k === 0 ? inp : null, k === 1 ? inp : null, m, k === 0 ? ramp : 0, k === 1 ? ramp : 0, null);
  const pn = {};
  const snap = new Map();
  const all = (p) => { const l = []; for (const m of p.motions) { for (const n of m.nodes) l.push(n); if (m.tail) l.push(m.tail); if (m.pairs) for (const q of m.pairs) l.push(q.a, q.b); } return l; };

  // 1) every row of the table finds its nodes
  for (const id of Object.keys(table.parts)) {
    for (const slot of slotsOf(id)) {
      const p = pn[`${id}|${slot}`] = PartNodes.create(modelOf(id, slot), table);
      const want = (table.parts[id].motions ?? []).length;
      ok(`${id} ${slot}: every motion has its nodes`, p && p.motions.length === want, p ? `${p.motions.length} / ${want}, ${all(p).length} nodes` : 'nothing bound');
      if (p) snap.set(p, all(p).map((n) => ({ n, p: n.o.position.clone(), q: n.o.quaternion.clone() })));
      for (const name of Object.keys(table.parts[id].points ?? {})) {
        ok(`${id} ${slot}: point ${name}`, p?.points.has(slot === 'armL' ? `${name}0` : slot === 'armR' ? `${name}1` : name));
      }
    }
  }
  const home = (p) => { let d = 0; for (const s of snap.get(p)) d = Math.max(d, s.n.o.position.distanceTo(s.p), 1 - Math.abs(s.n.o.quaternion.dot(s.q)), Math.abs(s.n.o.scale.x - 1)); return d; };
  const each = (id, fn) => { for (const slot of slotsOf(id)) { const p = pn[`${id}|${slot}`]; if (p) fn(p, slot, slot === 'armR' ? 1 : 0); } };
  const along = (n) => n.o.position.clone().sub(n.p).dot(n.axis);

  // 2) slides driven by a shot: the full travel, along the barrel, and home before the next shot
  for (const id of ['GunRivet.arm']) {
    each(id, (p, slot, k) => {
      const inp = input();
      const peak = p.motions.map(() => 0);
      for (let t = 0; t < 1; t += DT) {
        inp.sinceFire = t;
        step(p, k, inp);
        p.motions.forEach((m, i) => { const d = along(m.nodes[0]); if (Math.abs(d) > Math.abs(peak[i])) peak[i] = d; });
      }
      p.motions.forEach((m, i) => ok(`${id} ${slot}: ${m.spec.drive} travels ${m.spec.travel}`, Math.abs(peak[i] - m.spec.travel) < 0.06, f(peak[i])));
      ok(`${id} ${slot}: home again after the shot`, home(p) < EPS, f(home(p)));
    });
  }

  // 3) two barrels take turns, a barrel given by the event wins
  each('CannonTwin.arm', (p, slot, k) => {
    const inp = input();
    const seen = [];
    const shoot = (barrel) => {
      if (barrel !== undefined) p.setBarrel(k, barrel);
      const d = [0, 0];
      for (let t = 0; t < 0.35; t += DT) { inp.sinceFire = t; step(p, k, inp); p.motions.forEach((m, i) => { d[i] = Math.min(d[i], along(m.nodes[0])); }); }
      seen.push(d[0] < -0.4 && d[1] > -0.1 ? 0 : d[1] < -0.4 && d[0] > -0.1 ? 1 : -1);
    };
    shoot(); shoot(); shoot(); shoot(0); shoot(0); shoot(1);
    ok(`CannonTwin.arm ${slot}: barrels 0 1 0, then as the event says`, seen.join('') === '010001', seen.join(' '));
  });

  // 4) thrusts: all the way out at the blow, home later; the tip rides along
  for (const id of ['FistDrill.arm', 'SpearPhoton.arm']) {
    each(id, (p, slot, k) => {
      const m = nodesOf(p, 'slide')[0];
      const inp = input();
      inp.swing = m.spec.from; step(p, k, inp);
      const early = along(m.nodes[0]);
      inp.swing = 1; step(p, k, inp);
      const d = m.nodes.map(along);
      ok(`${id} ${slot}: in until ${m.spec.from} of the swing, ${m.spec.travel} out at the blow, the tip with it`,
        Math.abs(early) < EPS && d.every((v) => Math.abs(v - m.spec.travel) < EPS), `${f(early)} -> ${d.map(f).join(' ')}`);
      inp.swing = -1;
      for (let t = 0; t < 1; t += DT) { inp.sinceFire = t; step(p, k, inp); }
      ok(`${id} ${slot}: home after the blow`, m.nodes.every((n) => Math.abs(along(n)) < EPS));
    });
  }

  // 5) whip
  const tips = {};
  each('WhipPlasma.arm', (p, slot, k) => {
    const m = nodesOf(p, 'whip')[0];
    const inp = input();
    const pts = () => [...m.nodes, m.tail].map((n) => n.o.position.clone());
    const len = (a) => { let l = 0; for (let i = 1; i < a.length; i++) l += a[i].distanceTo(a[i - 1]); return l; };
    const rest = pts();
    const share = (a) => a[a.length - 1].distanceTo(a[0]) / len(a);
    const L = len(rest);
    ok(`whip ${slot}: 11 links in the order of the file`, m.nodes.length === 11 && m.nodes.every((n, i) => n.o.userData.chain === i + 1));
    let worst = 0, over = 0;
    const last = m.spec.poses[m.spec.poses.length - 1];
    const reached = new Array(m.nodes.length).fill(-1);
    for (let u = 0; u <= 1.0001; u += 0.01) {
      inp.swing = Math.min(1, u);
      step(p, k, inp);
      const a = pts();
      worst = Math.max(worst, Math.abs(len(a) / m.value - L));
      if (u > 0.5 && u < 0.8) over = Math.max(over, a[a.length - 1].y - a[0].y);
      // turn of link i against the link before it = its own hinge angle
      let before = new THREE.Quaternion();
      m.nodes.forEach((n, i) => {
        const t = n.o.quaternion.clone().multiply(n.q.clone().invert());
        const own = t.clone().multiply(before.clone().invert());
        before = t;
        const deg = (2 * Math.acos(Math.min(1, Math.abs(own.w))) * 180) / Math.PI;
        if (Math.abs(deg - Math.abs(last[i])) < 0.5) { if (reached[i] < 0) reached[i] = u; } else reached[i] = -1;
      });
    }
    const straight = pts();
    tips[slot] = straight[straight.length - 1];
    ok(`whip ${slot}: the links keep together, x ${m.spec.stretch} long at the blow`, worst < EPS && Math.abs(m.value - m.spec.stretch) < EPS, `${f(worst)}, x ${f(m.value)}`);
    ok(`whip ${slot}: straight at the blow (> 99 %)`, share(straight) > 0.99, `${f(share(straight) * 100)} %, at rest ${f(share(rest) * 100)} %`);
    ok(`whip ${slot}: over the hand before the blow`, over > L * 0.5, `${f(over)} of ${f(L)}`);
    ok(`whip ${slot}: the wave runs from the handle to the tip`, reached.every((r, i) => r > 0 && (i === 0 || r >= reached[i - 1] - 1e-9)), reached.map((r) => r.toFixed(2)).join(' '));
    inp.swing = -1;
    let crack = 0;
    inp.sinceFire = 0; step(p, k, inp);
    if (p.takeCrack(k, new THREE.Vector3())) crack++;
    if (p.takeCrack(k, new THREE.Vector3())) crack++;
    ok(`whip ${slot}: one crack per blow, still straight then`, crack === 1 && share(pts()) > 0.98, `${crack}, ${f(share(pts()) * 100)} %`);
    for (let t = DT; t < 2.5; t += DT) { inp.sinceFire = t; step(p, k, inp); }
    ok(`whip ${slot}: hangs in the model's shape again`, home(p) < EPS, f(home(p)));
  });
  if (tips.armL && tips.armR) ok('whip: the arms are mirror images at the blow', Math.abs(tips.armL.x + tips.armR.x) < 0.02 && Math.abs(tips.armL.y - tips.armR.y) < 0.02
    && Math.abs(tips.armL.z - tips.armR.z) < 0.02, `${tips.armL.toArray().map(f)} / ${tips.armR.toArray().map(f)}`);

  // 6) fingers open away from the ball
  each('OrbPlasma.arm', (p, slot, k) => {
    const m = nodesOf(p, 'hinge')[0];
    const socket = p.points.get(`orb${k}`);
    const dir = new THREE.Vector3(0, 1, 0).applyQuaternion(socket.quaternion);
    const off = (n) => { // distance of the fingertip from the ball's axis (a point 4 units down the arm)
      const tip = dir.clone().multiplyScalar(4).applyQuaternion(n.o.quaternion.clone().multiply(n.q.clone().invert())).add(n.o.position).sub(socket.position);
      return tip.addScaledVector(dir, -tip.dot(dir)).length();
    };
    const inp = input();
    step(p, k, inp);
    const a = m.nodes.map(off);
    inp.sinceFire = m.spec.out; step(p, k, inp);
    const b = m.nodes.map(off);
    ok(`OrbPlasma.arm ${slot}: three fingers open by ${m.spec.deg} deg`, m.nodes.length === 3 && b.every((v, i) => v > a[i] + 1), `${a.map(f)} -> ${b.map(f)}`);
    const ball = p.balls[0].group;
    const small = ball.scale.x;
    inp.sinceFire = 1; step(p, k, inp);
    ok(`OrbPlasma.arm ${slot}: the ball leaves with the shot and grows back`, small < 0.35 && Math.abs(ball.scale.x - table.parts['OrbPlasma.arm'].orb.radius) < EPS, `${f(small)} -> ${f(ball.scale.x)}`);
  });

  // 7) dampers point at each other at any ankle
  each('Damper.legs', (p) => {
    const m = nodesOf(p, 'aim')[0];
    ok('Damper.legs: four dampers', m.pairs.length === 4, m.pairs.length);
    let worst = 0;
    for (const deg of [-30, -10, 0, 15, 30]) {
      for (const q of m.pairs) q.foot.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (deg * Math.PI) / 180);
      step(p, -1, null, mech());
      for (const { a, b, foot } of m.pairs) {
        const bAt = b.o.position.clone().applyQuaternion(foot.quaternion).add(foot.position);
        const dir = bAt.clone().sub(a.o.position).normalize();
        const ya = new THREE.Vector3(0, 1, 0).applyQuaternion(a.o.quaternion);
        const yb = new THREE.Vector3(0, 1, 0).applyQuaternion(b.o.quaternion).applyQuaternion(foot.quaternion);
        worst = Math.max(worst, ya.distanceTo(dir), yb.add(dir).length());
      }
    }
    ok('Damper.legs: both ends aim at each other at -30 .. 30 deg', worst < EPS, worst.toExponential(1));
    for (const q of m.pairs) q.foot.quaternion.identity();
  });

  // 8) stomp: ram only when the foot is down, all the way, slowly back; the feet take turns
  each('Stomp.legs', (p) => {
    const S = p.stompSpec;
    const slides = nodesOf(p, 'slide');
    const legs = [];
    for (let n = 0; n < 2; n++) {
      p.stomp();
      let early = 0, peak = 0, up = 0, late = 0;
      const leg = p.stompLeg;
      legs.push(leg);
      const node = slides.find((m) => m.spec.leg === leg).nodes[0];
      const other = slides.find((m) => m.spec.leg !== leg).nodes[0];
      let still = true;
      for (let t = DT; t < 3; t += DT) {
        up = Math.max(up, p.legLift(leg));
        step(p, -1, null, mech());
        const d = along(node);
        if (p.legLift(leg) > 0.01) early = Math.max(early, d);
        peak = Math.max(peak, d);
        if (t > S.lift + S.slam + S.out + S.hold + S.back / 2) late = Math.max(late, d);
        if (Math.abs(along(other)) > EPS) still = false;
      }
      ok(`Stomp.legs: foot ${leg} up ${f(up)}, ram waits for the ground, then 2.7 out, back slowly`, early < 0.05 && Math.abs(peak - 2.7) < EPS && up > S.footUp * 0.8 && still && late > 0.3 && late < 1.5,
        `in the air ${f(early)}, peak ${f(peak)}, half way back ${f(late)}`);
      ok(`Stomp.legs: the ram of foot ${leg} points down`, node.axis.y < -0.99, f(node.axis.y));
    }
    ok('Stomp.legs: the feet take turns', legs[0] !== legs[1], legs.join(' '));
  });

  // 9) light in stages
  const glowOf = (p, stage) => { const g = nodesOf(p, 'glow')[0].glow.filter((x) => x.stage === stage); return g.reduce((s, x) => s + x.slot.level, 0) / g.length; };
  each('Reactor.torso', (p) => {
    const m = mech();
    m.reactorHeat = 0.5;
    for (let i = 0; i < 200; i++) step(p, -1, null, m);
    const l = [1, 2, 3, 4, 5].map((s) => glowOf(p, s));
    ok('Reactor.torso: half heat lights the ribs from the core out', nodesOf(p, 'glow')[0].stages === 5 && l[0] > 1.5 && l[1] > 1.5 && l[2] > 0.5 && l[2] < 1.5 && l[3] < 0.2 && l[4] < 0.2, l.map(f).join(' '));
    m.reactorHeat = 0;
    for (let i = 0; i < 200; i++) step(p, -1, null, m);
    ok('Reactor.torso: cold = dark', glowOf(p, 1) < 0.2, f(glowOf(p, 1)));
  });
  each('CannonMagnetic.arm', (p, slot, k) => {
    const inp = input();
    inp.interval = 4;
    inp.sinceFire = 2; step(p, k, inp);
    const half = [1, 6].map((s) => glowOf(p, s));
    inp.sinceFire = 4; step(p, k, inp);
    ok(`CannonMagnetic.arm ${slot}: the coils light up from the breech to the muzzle`, half[0] > 1.2 && half[1] < 0.2 && glowOf(p, 6) > 1.2, `half ${half.map(f)}, full ${f(glowOf(p, 6))}`);
  });
  each('BeamMelter.arm', (p, slot, k) => {
    const inp = input();
    const run = (on, ramp) => { inp.beamOn = on; for (let i = 0; i < 120; i++) step(p, k, inp, null, ramp); return [1, 2, 3].map((s) => glowOf(p, s)); };
    const a = run(false, 0), b = run(true, 0), c = run(true, 1);
    ok(`BeamMelter.arm ${slot}: lenses dark, the first with the beam, all at full ramp`, a[0] < 0.2 && b[0] > 1.5 && b[2] < 0.2 && c[2] > 1.5, `${a.map(f)} / ${b.map(f)} / ${c.map(f)}`);
  });

  // 10) drones leave outwards, are gone, come back when the slot is ready
  each('DroneSwarm.torso', (p) => {
    const m = nodesOf(p, 'launch')[0];
    const md = mech();
    md.aux[0].cooldown = 5;
    ok('DroneSwarm.torso: 12 cells', m.nodes.length === 12, m.nodes.length);
    for (let i = 0; i < 6; i++) p.launchDrone();
    step(p, -1, null, md, 0, m.spec.out * 0.8);
    const flew = m.nodes.filter((n) => along(n) > 1).length;
    ok('DroneSwarm.torso: 6 fly out of their cells, backwards from the back plate', flew === 6 && m.nodes.every((n) => n.axis.z < 0), flew);
    for (let i = 0; i < 300; i++) step(p, -1, null, md);
    ok('DroneSwarm.torso: gone while the slot reloads', m.nodes.filter((n) => !n.o.visible).length === 6);
    md.aux[0].cooldown = 0;
    for (let i = 0; i < 60; i++) step(p, -1, null, md);
    ok('DroneSwarm.torso: back in their cells', m.nodes.every((n) => n.o.visible && Math.abs(n.o.scale.x - 1) < EPS) && home(p) < EPS);
    p.launchDrone(); step(p, -1, null, md, 0, 0.1);
    ok('DroneSwarm.torso: the next salva starts with the next cell', along(m.nodes[6]) > 0.5);
    p.reset();
  });

  // 11) harpoon and spins
  each('Harpoon.torso', (p) => {
    const m = mech();
    const head = p.points.get('harpoonHead');
    m.harpoon.phase = 1; step(p, -1, null, m);
    const gone = !head.visible;
    for (let i = 0; i < 30; i++) step(p, -1, null, m);
    const winch = nodesOf(p, 'spin')[0];
    const out1 = winch.rate;
    m.harpoon.phase = 3; for (let i = 0; i < 60; i++) step(p, -1, null, m);
    const back = winch.rate;
    m.harpoon.phase = 0; for (let i = 0; i < 200; i++) step(p, -1, null, m);
    ok('Harpoon.torso: the head is gone in flight and back afterwards; the winch pays out, winds back, stops', gone && head.visible && out1 > 0.9 && back < -0.9 && winch.rate === 0, `${f(out1)} ${f(back)} ${f(winch.rate)}`);
  });
  each('Phase.legs', (p) => {
    const spin = nodesOf(p, 'spin')[0];
    step(p, -1, null, mech());
    const slow = spin.rate;
    p.blink(); step(p, -1, null, mech());
    ok('Phase.legs: the rings turn, faster after a jump', slow === 1 && spin.rate > 5, `${f(slow)} -> ${f(spin.rate)}`);
    const bob = nodesOf(p, 'slide')[0].nodes[0];
    let up = 0, still = 0;
    for (let i = 0; i < 120; i++) { step(p, -1, null, mech()); up = Math.max(up, Math.abs(along(bob))); }
    const wreck = mech();
    wreck.alive = false;
    for (let i = 0; i < 120; i++) { step(p, -1, null, wreck); still = Math.max(still, Math.abs(along(bob))); }
    ok('Phase.legs: the rings bob, not on a wreck', up > 0.3 && still < EPS, `${f(up)} / ${f(still)}`);
  });

  // 11b) [round 2] a broken arm (its input is dead, the arm stays on and hangs) shines no more, and does again once restored
  each('OrbPlasma.arm', (p, slot, k) => {
    const inp = input();
    const shown = () => { step(p, k, inp); return p.balls[0].group.visible; };
    const a = shown(); inp.alive = false; const b = shown(); inp.alive = true;
    ok(`OrbPlasma.arm ${slot}: no ball in a broken arm`, a && !b && shown());
  });
  each('CannonMagnetic.arm', (p, slot, k) => {
    const inp = input();
    const light = () => { step(p, k, inp); return glowOf(p, 1); };
    const a = light(); inp.alive = false; const b = light(); inp.alive = true;
    ok(`CannonMagnetic.arm ${slot}: dark coils on a broken arm`, a > 1.2 && b < 0.1 && light() > 1.2, `${f(a)} -> ${f(b)}`);
  });

  // 12) reset puts every node back
  for (const [key, p] of Object.entries(pn)) {
    if (!p) continue;
    p.reset();
    if (home(p) >= EPS) ok(`${key}: reset = rest pose`, false, f(home(p)));
  }
  ok('reset puts every node of every part back to rest', Object.values(pn).every((p) => p && home(p) < EPS));

  // 13) world effects run through without an error and end by themselves
  if (PartFx) {
    PartNodes.useTable(table);
    const scene = new THREE.Scene();
    const m = mech();
    let bursts = 0;
    const sim = { mechs: [m], playerIndex: -1, tick: 0, dt: DT, world: { arena: {} } };
    const harpoon = pn['Harpoon.torso|torso'];
    const fx = new PartFx(scene, sim, { burst: () => { bursts++; } });
    fx.setSource({ partNodes: [harpoon], partNodesOfMech: () => harpoon, isDrawn: () => true }, () => null, { getProp: () => modelOf('DroneSwarm.torso', 'torso').mechType.roots.torso.getObjectByName('anim_Drone_01') });
    const shot = (style, id) => ({ id, style, x: 0, y: 5, z: -9, sx: 0, sy: 5, sz: 0, vx: 0, vy: 0, vz: -30 });
    const e = { type: EV.STOMP };
    let ball = false, drone = false;
    fx.begin(DT);
    fx.stomp(0, 0, 0, 12);
    fx.blink(0, 0, 0, 20, 0, 20);
    m.harpoon.phase = 1; m.harpoon.x = 0; m.harpoon.y = 8; m.harpoon.z = -20;
    for (let i = 0; i < 12; i++) {
      fx.begin(DT);
      ball = fx.projectile(shot(PROJ_STYLE.ORB, 1), 0, 5, -9, 0, 0, -1);
      drone = fx.projectile(shot(PROJ_STYLE.DRONE, 2), 0, 5, -9, 0, 0, -1);
      m.harpoon.z -= 1;
      sim.tick++;
      fx.end();
    }
    const links = fx.links?.mesh.count ?? 0;
    ok('PartFx: ball, drone, harpoon with its chain, stomp wave and dust, jump flashes are drawn', e.type > 0 && ball && drone && links > 20 && fx.head && fx.balls.mesh.count === 1 && fx.rCount === 1 && fx.uCount > 0 && fx.gCount === 3 && bursts === 3,
      `${links} links, ${fx.uCount} puffs, ${fx.gCount} flashes, ${bursts} bursts`);
    m.harpoon.phase = 0;
    for (let i = 0; i < 200; i++) { fx.begin(DT); fx.end(); }

    // [round 2] the tip moves evenly: 30 ticks/s drawn at 60 frames/s, a flight at 90 m/s, a last jump of 6 m onto a target that
    // then stands still for 2 s; `every` = ticks between two states (1 = host / solo, 2 = snapshots at 15 Hz), who = own / other mech
    const tipRun = (every, net, own) => {
      const TICK = 1 / 30, V = 90, FLIGHT = 12;
      fx.clear();
      sim.dt = TICK; sim.tick = 100;
      sim.playerIndex = own ? 0 : -1;
      sim.netView = net ? { valid: true, sampleTick: 100, drawnTick: 100, ownTick: 0 } : undefined;
      const r = { back: 0, most: 0, still: 0, end: 0, head: 0 };
      let last = 0, t = 0;
      for (let n = 0; n < 150; n++) {
        const tick = Math.floor(n / 2);
        if (tick % every === 0 && n % 2 === 0) {
          if (net && !own) { sim.netView.sampleTick = 100 + tick; sim.tick = 104 + tick; } else sim.tick = 100 + tick;
          m.harpoon.phase = tick < FLIGHT ? 1 : 2;
          m.harpoon.x = 0; m.harpoon.y = 8;
          t = -10 - (tick < FLIGHT ? tick * V * TICK : (FLIGHT - every) * V * TICK + 6);
          m.harpoon.z = t;
        }
        fx.begin(1 / 60); fx.end();
        const z = fx.hNow[2];
        if (n > 0) {
          r.back = Math.max(r.back, z - last);            // the way is towards -z: never back
          r.most = Math.max(r.most, last - z);
          if (tick >= FLIGHT + 2 * every) r.still = Math.max(r.still, Math.abs(z - last));
        }
        last = z;
      }
      r.end = Math.abs(last - t);
      return r;
    };
    for (const [name, every, net, own] of [['host', 1, false, false], ['client, other mech, 15 Hz', 2, true, false], ['client, own mech, 15 Hz', 2, true, true]]) {
      const r = tipRun(every, net, own);
      // an even flight = 1.5 m a frame; the 6 m jump spread over its state = 3 m (host), + what is still to catch up
      ok(`harpoon tip, ${name}: never back, no jumps, still on a target that stands still`, r.back < EPS && r.most < 3.5 && r.still < EPS && r.end < 0.01,
        `back ${f(r.back)}, largest step ${f(r.most)}, at rest ${f(r.still)}, off by ${f(r.end)} m`);
    }
    sim.playerIndex = -1; sim.netView = undefined;
    m.harpoon.phase = 0;
    fx.begin(DT); fx.end();
    const left = [fx.balls, fx.links, fx.glows, fx.rings, fx.puffs].reduce((s, b) => s + b.mesh.count, 0);
    ok('PartFx: everything ends', left === 0 && fx.rCount + fx.uCount + fx.gCount === 0, left);
    fx.dispose();
    ok('PartFx: dispose leaves nothing in the scene', scene.children.length === 0, scene.children.length);
  }
  for (const p of Object.values(pn)) p?.dispose();
  return out;
}
