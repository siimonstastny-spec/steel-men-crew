// STEEL MEN: Crew - [C181] named nodes of the mech parts in motion: barrels, drills, spear tips, reactor ribs, whip links,
// drone cells ... of ONE MechModel. The table data/partNodes.json says which node of which part moves how (type), what
// drives it (drive), how far and how fast; the curves are src/anim/partMotion.js. No part or faction name in the code.
//
//   const data = getPartNodeData();                  // null until data/partNodes.json is loaded (starts loading)
//   const pn = PartNodes.create(model, data);        // null: no part of this model has anything to move (costs nothing)
//   events:    pn.setBarrel(k, barrel); pn.stomp(); pn.blink(); pn.launchDrone();
//   per frame: pn.update(dt, inputL, inputR, mech, rampL, rampR, cfg);   // after the animator (it poses the joints)
//              pn.takeCrack(k, out); pn.point(name, out); pn.legLift(leg)
//   pn.rest() (rest pose at once: cockpit guards), pn.reset() (new round), pn.dispose()
//
// Used by MechsView (every other mech) and cockpit/AnimArms (own arms), so both show the same. DISPLAY ONLY: it reads the
// simulation (arm inputs of ArmTracker, mech.reactorHeat, mech.harpoon, mech.aux), never writes it; missing fields = rest.
//
// The nodes are direct children of the joint groups (MechV2.js buildV2Part), side by side as in the file: a drill does not
// ride on its feed by itself (the table lists both in one slide) and the whip links are chained here (extras `chain`,
// `parent`). Every motion writes only its own channel (slide: position, spin / hinge / aim: rotation, whip: both), always
// from the rest pose, so two motions may share a node and nothing drifts.
// SIDES: hinge and whip degrees are written for the arm on the model's +x side (Crew armL, MechV2.js); the other arm is its
// mirror image, where the same movement turns the other way about the mirrored axis: sign -1. Slides need no sign (the
// axis is mirrored with the node).
// Glow = a per-mech copy of the material only while the light differs from the model's own (MechModel.setGlow).
// No allocation per frame; meshes added here (the held plasma ball) share one geometry / material per page.
import * as THREE from 'three';
import { MODEL_ROOT_URL, PART_NODES } from '../config.js';
import { kick, ram, feed, strike, charge, stageLit, whipAngle, whipStretch, whipSettled, stompFoot, stompRam, follow, smooth } from '../anim/partMotion.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const SLOTS = ['legs', 'torso', 'armL', 'armR'];
const ARM_OF = { armL: 0, armR: 1 };
const MAX_BARRELS = 4;
const REST_EPS = 1e-4;   // a value below this counts as rest: written once, then left alone
const UP = new THREE.Vector3(0, 1, 0);

const _q = new THREE.Quaternion();
const _tq = new THREE.Quaternion();
const _nq = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _tp = new THREE.Vector3();
const _ax = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

// ------------------------------------------------------------------------------------------------------------ data

let data = null;
let job = null;
let settled = false;

/** Loads data/partNodes.json once per page; resolves to the object or null (a warning: the parts then stay still) */
export function loadPartNodeData(rootUrl = MODEL_ROOT_URL) {
  job ??= fetch(new URL(PART_NODES.dataPath, rootUrl)).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }).then((d) => { data = d; settled = true; return d; }).catch((err) => {
    settled = true;
    console.warn(`[partNodes] ${PART_NODES.dataPath}:`, err);
    return null;
  });
  return job;
}

/** The loaded table or null (starts loading on the first call) */
export function getPartNodeData() {
  if (!data && !job) loadPartNodeData();
  return data;
}

/** The table is loaded, or its load failed (nothing will move): no use waiting for it any more */
export function partNodeDataSettled() {
  getPartNodeData();
  return settled;
}

// ------------------------------------------------------------------------------------------ held plasma ball (shared)

let ball = null;   // { users, geo, core: Map colour -> material, halo: Map }
function ballAssets() {
  ball ??= { users: 0, geo: new THREE.IcosahedronGeometry(1, 2), mats: new Map() };
  ball.users++;
  return ball;
}
function ballMaterial(color, halo, opacity) {
  const key = `${color}|${halo ? opacity : 'core'}`;
  let m = ball.mats.get(key);
  if (!m) {
    m = halo
      ? new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false })
      : new THREE.MeshBasicMaterial({ color });
    ball.mats.set(key, m);
  }
  return m;
}
function releaseBall() {
  if (!ball || --ball.users > 0) return;
  ball.geo.dispose();
  for (const m of ball.mats.values()) m.dispose();
  ball = null;
}

// ------------------------------------------------------------------------------------------------------------ binding

/** Named nodes of one part tree: the children of its joint groups that are no joints themselves (construction only) */
export function partNodesOf(root) {
  const out = [];
  const walk = (o) => {
    for (const c of o.children) {
      if (c.userData.gltfNode || c.userData.v2Head) walk(c);
      else out.push(c);
    }
  };
  if (root) walk(root);
  return out;
}

/** One moving node with its rest pose; axis = its own +Y in its parent's frame */
function bindNode(o) {
  return { o, p: o.position.clone(), q: o.quaternion.clone(), axis: UP.clone().applyQuaternion(o.quaternion), stage: 0, age: Infinity };
}

const numberIn = (name) => { const m = /(\d+)(?!.*\d)/.exec(name); return m ? Number(m[1]) : 0; };

export class PartNodes {
  /** The table given by hand instead of the file (checks without a server) */
  static useTable(table) { data = table; settled = true; }

  /** null when no part of the model is in the table (or none of its nodes exist: a part drawn as Basic) */
  static create(model, table, { armsOnly = false } = {}) {
    if (!table?.parts || !model?.mechType?.v2?.parts) return null;
    const pn = new PartNodes(model, table, armsOnly);
    if (pn.motions.length > 0 || pn.balls.length > 0 || pn.points.size > 0) return pn;
    pn.dispose();
    return null;
  }

  constructor(model, table, armsOnly) {
    this.model = model;
    this.motions = [];
    this.points = new Map();     // name -> node (world points for the effects)
    this.balls = [];             // held plasma balls { arm, spec, group }
    this.specs = {};             // slot -> part entry of the table
    this.time = 0;
    this.cfg = null;             // GRAPHICS.partNodes entry last used
    this.stompT = Infinity; this.stompSpec = null; this.stompLeg = 1;
    this.blinkT = Infinity;
    this.nextDrone = 0;
    this.drones = null;          // the launch motion
    this.arms = [this.#newArm(), this.#newArm()];
    this.disposed = false;
    for (const slot of SLOTS) {
      const id = model.mechType.v2.parts[slot];
      const spec = id && !id.basic && !id.fallback && Object.hasOwn(table.parts, id.part) ? table.parts[id.part] : null;
      if (!spec) continue;
      this.specs[slot] = spec;
      if (spec.prop) model.mechType.library?.requestProp(spec.prop);   // a loose model the effects need (one drone)
      const nodes = partNodesOf(model.animRoots?.[slot]);
      const k = ARM_OF[slot] ?? -1;
      for (const [name, re] of Object.entries(spec.points ?? {})) {
        const n = this.#match(nodes, re)[0];
        if (n) this.points.set(k >= 0 ? `${name}${k}` : name, n);
      }
      if (k >= 0) { this.arms[k].barrels = Math.min(MAX_BARRELS, spec.barrels ?? 1); this.arms[k].cracks = !!spec.crack; }
      if (armsOnly && k < 0) continue;   // the cockpit draws the arms only (torso points stay: the harpoon's start)
      if (spec.stomp) this.stompSpec = spec.stomp;
      for (const m of spec.motions ?? []) this.#bind(m, nodes, k, id.part);
      if (spec.orb && k >= 0) this.#bindBall(spec.orb, nodes, k);
    }
  }

  #newArm() {
    return { on: false, swing: -1, since: Infinity, raise: 0, interval: 0, beamOn: false, ramp: 0, barrels: 1, barrel: -1, last: -1,
      age: new Float64Array(MAX_BARRELS).fill(Infinity), cracks: false, crack: false };
  }

  #match(nodes, source) {
    const re = new RegExp(source);
    return nodes.filter((o) => re.test(o.name));
  }

  #bind(spec, nodes, arm, part) {
    const list = spec.extras ? nodes.filter((o) => o.userData.glow_stage > 0) : this.#match(nodes, spec.nodes);
    if (list.length === 0) { console.warn(`[partNodes] ${part}: no node for "${spec.nodes}" (${spec.type})`); return; }
    const m = { type: spec.type, spec, arm, sign: arm === 1 ? -1 : 1, on: true, moved: false, value: 0, angle: 0, rate: 0,
      nodes: [], stages: 0, tail: null, settled: 0, glow: null, pairs: null };
    if (spec.type === 'aim') m.pairs = this.#pairs(list, new RegExp(spec.nodes), part);
    else m.nodes = list.map(bindNode);
    if (spec.type === 'whip') {
      m.nodes.sort((a, b) => a.o.userData.chain - b.o.userData.chain);
      for (let i = 1; i < m.nodes.length; i++) {
        const want = m.nodes[i].o.userData.parent;
        if (want !== m.nodes[i - 1].o.name) console.warn(`[partNodes] ${part}: ${m.nodes[i].o.name} hangs on ${want}, not on the link before`);
      }
      for (const n of m.nodes) n.o.traverse((o) => { o.userData.noGuard = true; });   // AnimArms: no box of the guards
      const t = this.#match(nodes, spec.tail)[0];
      m.tail = t ? bindNode(t) : null;
      m.settled = whipSettled(spec, m.nodes.length);
      m.value = 1;   // length now (whipStretch)
    } else if (spec.type === 'glow') {
      m.glow = [];
      for (const n of m.nodes) {
        const stage = spec.stage === 'extras' ? n.o.userData.glow_stage : spec.stage === 'name' ? numberIn(n.o.name) : 1;
        m.stages = Math.max(m.stages, stage);
        n.o.traverse((o) => { const s = o.isMesh ? this.model.glowSlot(o) : null; if (s) m.glow.push({ slot: s, stage }); });
      }
    } else if (spec.type === 'launch') {
      m.nodes.sort((a, b) => numberIn(a.o.name) - numberIn(b.o.name));
      this.drones = m;
    }
    this.motions.push(m);
  }

  /** Damper pairs: A (cylinder, on the shin) and B (rod, on the foot = a child joint of A's); each turns its +Y to the other */
  #pairs(list, re, part) {
    const by = new Map();
    for (const o of list) {
      const [, id, end] = re.exec(o.name);
      if (!by.has(id)) by.set(id, {});
      by.get(id)[end] = bindNode(o);
    }
    const out = [];
    for (const [id, e] of by) {
      if (e.A && e.B && e.B.o.parent?.parent === e.A.o.parent) out.push({ a: e.A, b: e.B, foot: e.B.o.parent });
      else console.warn(`[partNodes] ${part}: damper ${id} has no A / B on a joint and its child`);
    }
    return out;
  }

  #bindBall(spec, nodes, arm) {
    const socket = this.#match(nodes, spec.socket)[0];
    if (!socket) return;
    ballAssets();
    const group = new THREE.Group();
    group.name = 'heldBall';
    const core = new THREE.Mesh(ball.geo, ballMaterial(spec.color, false, 1));
    const halo = new THREE.Mesh(ball.geo, ballMaterial(spec.color, true, spec.haloOpacity));
    halo.scale.setScalar(spec.halo);
    for (const m of [core, halo]) { m.userData.noGuard = true; group.add(m); }
    group.visible = false;
    socket.add(group);
    this.balls.push({ arm, spec, group });
  }

  // ---------------------------------------------------------------------------------------------------------- events

  /** Muzzle index of the next shot of arm k (EV.FIRE c); without it the barrels take turns */
  setBarrel(k, barrel) { this.arms[k].barrel = barrel; }

  /** Barrels of arm k that take turns (1 = one muzzle) */
  barrels(k) { return this.arms[k].barrels; }

  /** The legs stamp (EV.STOMP); the feet take turns */
  stomp() { this.stompT = 0; this.stompLeg = 1 - this.stompLeg; }

  /** The mech jumped (EV.BLINK) */
  blink() { this.blinkT = 0; }

  /** One drone leaves its cell (a slot shot of the swarm); it grows back once the slot is ready again */
  launchDrone() {
    const d = this.drones;
    if (!d) return;
    d.nodes[this.nextDrone].age = 0;
    this.nextDrone = (this.nextDrone + 1) % d.nodes.length;
  }

  /** Raise of foot `leg` (0 = the model's +x side) in model units for MechAnimatorV2.setLegLift */
  legLift(leg) {
    const S = this.stompSpec;
    return S && leg === this.stompLeg ? S.footUp * stompFoot(this.stompT, S) : 0;
  }

  /** World place of a named point of the table (arm points: name + 0 / 1); false = the model has none */
  point(name, out) {
    const o = this.points.get(name);
    if (!o) return false;
    o.updateWorldMatrix(true, false);
    out.setFromMatrixPosition(o.matrixWorld);
    return true;
  }

  /** Table entry of the crack effect once per blow of arm k, `out` = the whip's tip; null = nothing now */
  takeCrack(k, out) {
    const a = this.arms[k];
    if (!a.crack) return null;
    a.crack = false;
    return this.point(`crack${k}`, out) ? this.specs[k === 0 ? 'armL' : 'armR'].crack : null;
  }

  // ----------------------------------------------------------------------------------------------------------- frame

  /**
   * One frame, after the animator posed the joints. inL / inR = createArmInput() of the model's arms (null = none), mech =
   * the simulation's mech (read only; any object with the same fields), rampL / R = mech.beamRamp of those arms' mounts,
   * cfg = GRAPHICS.partNodes entry of the graphics level.
   */
  update(dt, inL, inR, mech, rampL = 0, rampR = 0, cfg = null) {
    if (this.disposed) return;
    if (cfg !== this.cfg) this.#setLevel(cfg);
    const live = !mech || mech.alive || mech.arriving > 0;
    this.time += dt;
    this.stompT += dt;
    this.blinkT += dt;
    this.#readArm(0, dt, inL, rampL, live);
    this.#readArm(1, dt, inR, rampR, live);
    for (let i = 0; i < this.motions.length; i++) {
      const m = this.motions[i];
      if (!m.on) continue;
      switch (m.type) {
        case 'slide': this.#slide(m, this.#drive(m, live) * m.spec.travel); break;
        case 'hinge': this.#hinge(m, this.#drive(m, live) * m.spec.deg * m.sign); break;
        case 'spin': this.#spin(m, dt, mech, live); break;
        case 'glow': this.#glow(m, dt, mech, live); break;
        case 'aim': this.#aim(m); break;
        case 'whip': this.#whip(m); break;
        case 'hide': this.#hide(m, (mech?.harpoon?.phase ?? 0) !== 0); break;
        case 'launch': this.#launch(m, dt, mech); break;
        default: break;
      }
    }
    for (let i = 0; i < this.balls.length; i++) this.#ball(this.balls[i], live);
  }

  #setLevel(cfg) {
    this.cfg = cfg;
    for (const m of this.motions) {
      const on = !cfg || cfg.motions.includes(m.type);
      if (m.on && !on) this.#restMotion(m);
      m.on = on;
    }
  }

  #readArm(k, dt, input, ramp, live) {
    const a = this.arms[k];
    a.ramp = ramp > 0 ? ramp : 0;
    for (let b = 0; b < a.barrels; b++) a.age[b] += dt;
    const on = !!input && input.alive !== false && live;
    a.on = on;   // false = no such arm, broken (it stays on and hangs) or a wreck: no light
    a.swing = on ? input.swing : -1;
    a.raise = on ? input.raise : 0;
    a.interval = input?.interval ?? 0;
    a.beamOn = on && input.beamOn === true;
    const since = input && input.sinceFire >= 0 ? input.sinceFire : Infinity;
    if (since < a.since && since !== Infinity && since <= PART_NODES.freshShotSeconds + dt) {   // a new shot / blow became visible
      const b = a.barrel >= 0 ? a.barrel % a.barrels : (a.last + 1) % a.barrels;
      a.barrel = -1;
      a.last = b;
      a.age[b] = since;
      if (a.cracks) a.crack = true;
    }
    a.since = since;
  }

  /** Driver value of a slide / hinge, mostly 0..1 (bob: -1..1) */
  #drive(m, live) {
    const s = m.spec;
    const a = m.arm >= 0 ? this.arms[m.arm] : null;
    switch (s.drive) {
      case 'recoil': return kick(a.barrels > 1 && s.barrel >= 0 ? a.age[s.barrel] : a.since, s.out, s.hold, s.back,
        a.barrels > 1 ? 0 : a.interval);
      case 'ram': return ram(a.since, s.period, a.interval);
      case 'feed': return feed(a.since, s.period, a.interval);
      case 'strike': return strike(a.swing, a.since, s.from, s.hold, s.back);
      case 'stomp': return this.stompSpec && s.leg === this.stompLeg ? stompRam(this.stompT, this.stompSpec) : 0;
      case 'bob': return live ? Math.sin(TAU * s.hz * this.time) : 0;   // a wreck does not hover
      default: return 0;
    }
  }

  #slide(m, d) {
    const rest = d > -REST_EPS && d < REST_EPS;
    if (rest && !m.moved) return;
    m.moved = !rest;
    for (let i = 0; i < m.nodes.length; i++) {
      const n = m.nodes[i];
      n.o.position.copy(n.p);
      if (!rest) n.o.position.addScaledVector(n.axis, d);
    }
  }

  #hinge(m, deg) {
    const rest = deg > -REST_EPS && deg < REST_EPS;
    if (rest && !m.moved) return;
    m.moved = !rest;
    this.#turn(m, deg * DEG);
  }

  /** Every node of the motion turned about its own axis by rad from its rest pose */
  #turn(m, rad) {
    _q.setFromAxisAngle(UP, rad);
    for (let i = 0; i < m.nodes.length; i++) m.nodes[i].o.quaternion.copy(m.nodes[i].q).multiply(_q);
  }

  #spin(m, dt, mech, live) {
    const s = m.spec;
    let want = 0;
    if (live) {
      if (s.drive === 'always') want = 1;
      else if (s.drive === 'attack') {
        const a = this.arms[m.arm];
        want = a.raise > 0 ? Math.max(s.idle, a.raise) : 0;
      } else if (s.drive === 'blink') {
        want = 1 + (this.blinkT < s.boostSeconds ? (s.boost / s.degPerSec) * (1 - smooth(this.blinkT / s.boostSeconds)) : 0);
      } else if (s.drive === 'harpoon') {
        const h = mech?.harpoon?.phase ?? 0;
        want = h === 1 ? 1 : h === 2 ? s.hold : h === 3 ? -1 : 0;   // pays the chain out, hauls, winds it back
      }
    }
    m.rate = s.follow > 0 ? follow(m.rate, want, s.follow, dt) : want;
    if (want === 0 && m.rate > -REST_EPS && m.rate < REST_EPS) { m.rate = 0; return; }   // stays where it stopped
    m.angle = (m.angle + m.rate * s.degPerSec * DEG * m.sign * dt) % TAU;
    m.moved = true;
    this.#turn(m, m.angle);
  }

  #glow(m, dt, mech, live) {
    const s = m.spec;
    const a = m.arm >= 0 ? this.arms[m.arm] : null;
    let v = 0;          // 0..1 over the stages
    let share = 1;      // of the whole range (a lowered arm shines less)
    switch (s.drive) {
      case 'charge': v = charge(a.since, a.interval); share = s.lowered + (1 - s.lowered) * a.raise; break;
      case 'ramp': v = a.beamOn ? (1 + a.ramp * (m.stages - 1)) / m.stages : 0; break;   // beam on: the first lens at once
      case 'heat': v = mech?.reactorHeat > 0 ? mech.reactorHeat : 0; break;
      case 'pulse': v = 0.5 + 0.5 * Math.sin(TAU * s.hz * this.time); break;
      default: break;
    }
    if (!live || (a && !a.on)) v = 0;
    m.value = s.follow > 0 ? follow(m.value, v, s.follow, dt) : v;
    for (let i = 0; i < m.glow.length; i++) {
      const g = m.glow[i];
      const lit = m.stages > 1 ? stageLit(m.value, g.stage, m.stages) : m.value;
      this.model.setGlow(g.slot, s.off + (s.on - s.off) * lit * share);
    }
  }

  /** Dampers: both ends point at each other, whatever the ankle does (A in the shin's frame, B in the foot's) */
  #aim(m) {
    for (let i = 0; i < m.pairs.length; i++) {
      const { a, b, foot } = m.pairs[i];
      _b.copy(b.p).applyQuaternion(foot.quaternion).add(foot.position);   // B in the shin's frame
      _a.copy(_b).sub(a.p).normalize();
      a.o.quaternion.copy(_q.setFromUnitVectors(a.axis, _a)).multiply(a.q);
      _a.negate().applyQuaternion(_tq.copy(foot.quaternion).invert());    // the way back, in the foot's frame
      b.o.quaternion.copy(_q.setFromUnitVectors(b.axis, _a)).multiply(b.q);
    }
    m.moved = true;
  }

  /** Whip: link angles of partMotion.whipAngle put one after another (T = the turn of everything after link i) */
  #whip(m) {
    const a = this.arms[m.arm];
    const n = m.nodes.length;
    const busy = a.swing >= 0 || a.since < m.settled;
    if (!busy && !m.moved) return;
    _tq.identity();
    _tp.set(0, 0, 0);
    for (let i = 0; i < n; i++) {
      const k = m.nodes[i];
      const ang = busy ? whipAngle(m.spec, a.swing, a.since, i, n) * DEG * m.sign : 0;
      _p.copy(k.p).applyQuaternion(_tq).add(_tp);        // the hinge where the links before it carried it
      _ax.copy(k.axis).applyQuaternion(_tq);
      _tq.premultiply(_q.setFromAxisAngle(_ax, ang));
      _tp.copy(k.p).applyQuaternion(_tq).negate().add(_p);
      k.o.position.copy(_p);
      k.o.quaternion.copy(_nq.copy(_tq).multiply(k.q));
    }
    if (m.tail) {
      m.tail.o.position.copy(m.tail.p).applyQuaternion(_tq).add(_tp);
      m.tail.o.quaternion.copy(_nq.copy(_tq).multiply(m.tail.q));
    }
    // longer at the blow: everything x stretch away from the hinge in the fist
    const k = busy ? whipStretch(m.spec, a.swing, a.since) : 1;
    if (k !== m.value) {
      for (let i = 0; i < n; i++) m.nodes[i].o.scale.setScalar(k);
      m.value = k;
    }
    if (k !== 1) {
      const root = m.nodes[0].p;
      for (let i = 1; i < n; i++) m.nodes[i].o.position.sub(root).multiplyScalar(k).add(root);
      if (m.tail) m.tail.o.position.sub(root).multiplyScalar(k).add(root);
    }
    m.moved = busy;
  }

  #hide(m, hidden) {
    if (hidden === m.moved) return;
    m.moved = hidden;
    for (let i = 0; i < m.nodes.length; i++) m.nodes[i].o.visible = !hidden;
  }

  /** Drones: out of the cell along its axis, gone, and back (growing) once the slot weapon is ready again */
  #launch(m, dt, mech) {
    const s = m.spec;
    const ready = !(mech?.aux?.[0]?.cooldown > 0);
    for (let i = 0; i < m.nodes.length; i++) {
      const n = m.nodes[i];
      if (n.age === Infinity) continue;
      const before = n.age;
      n.age += dt;
      if (n.age < s.out) {
        const k = n.age / s.out;
        n.o.position.copy(n.p).addScaledVector(n.axis, s.travel * k * k);
        n.o.visible = true;
      } else if (n.age < s.away || !ready) {
        n.o.visible = false;
        if (n.age > s.away) n.age = s.away;   // waits for the slot
      } else {
        const k = (n.age - s.away) / s.grow;
        n.o.position.copy(n.p);
        n.o.visible = true;
        n.o.scale.setScalar(k < 1 && before < s.away + s.grow ? Math.max(REST_EPS, smooth(k)) : 1);
        if (k >= 1) n.age = Infinity;
      }
    }
  }

  /** Plasma ball between the fingers: gone with the shot, grows while the weapon recharges */
  #ball(b, live) {
    const a = this.arms[b.arm];
    const show = live && a.on && (!this.cfg || this.cfg.heldBall);
    b.group.visible = show;
    if (!show) return;
    const s = b.spec;
    const c = s.empty + (1 - s.empty) * smooth(charge(a.since, a.interval));
    b.group.scale.setScalar(s.radius * c * (s.lowered + (1 - s.lowered) * a.raise));
  }

  // ----------------------------------------------------------------------------------------------------------- state

  #restMotion(m) {
    for (const n of m.nodes) {
      n.o.position.copy(n.p);
      n.o.quaternion.copy(n.q);
      n.o.visible = true;
      if (m.type === 'launch') { n.o.scale.setScalar(1); n.age = Infinity; }
      else if (m.type === 'whip') { n.o.scale.setScalar(1); m.value = 1; }
    }
    if (m.tail) { m.tail.o.position.copy(m.tail.p); m.tail.o.quaternion.copy(m.tail.q); }
    if (m.pairs) for (const p of m.pairs) { p.a.o.quaternion.copy(p.a.q); p.b.o.quaternion.copy(p.b.q); }
    if (m.glow) for (const g of m.glow) this.model.setGlow(g.slot, 1);
    m.moved = false;
    m.rate = 0;
  }

  /** Rest pose of every node now (the next update() moves them again): the cockpit guards measure the model's own shape */
  rest() {
    for (const m of this.motions) this.#restMotion(m);
  }

  /** New round: nothing is running any more */
  reset() {
    this.rest();
    this.stompT = Infinity;
    this.blinkT = Infinity;
    this.nextDrone = 0;
    for (const a of this.arms) {
      a.swing = -1; a.since = Infinity; a.barrel = -1; a.last = -1; a.crack = false;
      a.age.fill(Infinity);
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const b of this.balls) { b.group.removeFromParent(); releaseBall(); }
    this.balls.length = 0;
    this.motions.length = 0;
    this.points.clear();
  }
}
