// STEEL MEN: Crew - [C158] dev page: the own moves of the Monster Hunter giants (docs/notes/c158-monster-moves.md) on the drawn
// model: bite, holding a mech, ranged attack, special move and four deaths (standing, running, in a bite, holding a mech).
// Checked per move, in shares of the monster's height:
//   jump   a point of the model jumps within half a tick (much more than just before and after)
//   under  something is under the ground (a burrow comes out of it, so it is left out)
//   torn   a bone left the place where it hangs on its parent
//   lies   the dead body (before it goes under): its lowest point on the ground, no part left standing or hanging
//   tail   the dead tail lies along its whole length (from 60 % of dying on), no arch over the back, no tip in the air
// A death without key poses (Twinmaw, Cragback: C132, unchanged by the user's wish) is only written out, not judged.
// ?only=skimmer,beakmaw = these types. Logic: dev/monster-moves-lib.js. Weak spots in the same moves: dev/weakspot-pose-test.html.

import * as THREE from 'three';
import { ArenaSim } from '../src/sim/ArenaSim.js';
import { resolveMatch } from '../src/sim/match.js';
import { ARENA_RULES } from '../src/config.js';
import { MonstersView } from '../src/view/MonstersView.js';
import { MOVE } from '../src/sim/monsterMoves.js';
import { checkMoves } from './monster-moves-lib.js';

const JUMP_MAX = 0.25;       // half a tick (1/60 s): a claw or a tail tip of a snapping body moves this far, a switched pose further
const UNDER_MAX = 0.06;      // a whole body bent over a mech pushes its front feet in a little (legs without joints)
const UNDER_DYING = 0.1;     // a falling tail dips in for a moment before it is pushed out (monsterDeath.js RISE_RATE)
const TORN_MAX = 0.005;
const BODY_MAX = 0.04;       // the body lies: at most this far over / under the ground
const GAP_MAX = 0.25;        // a part that lies on others or stands out of a body on its side
const TAIL_HIGH_MAX = 0.2;   // the farther half of a dead tail: the middle of its thickness over the ground at most
// no part of it this much higher than a part nearer to the body. Sailback's lying tail bends up by 0.14; the faulty deaths of
// 2026-12-20 (an arch over the back, a tip in the air) had high 0.45 - 0.5, arch 0.47
const TAIL_ARCH_MAX = 0.18;
const LOAD_SECONDS = 60;

const out = document.getElementById('out');
const lines = [];
let failures = 0;
const log = (s) => { lines.push(s); out.innerHTML = lines.join('\n'); };
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  log(`<span class="${ok ? 'ok' : 'bad'}">${ok ? 'OK  ' : 'FAIL'}</span> ${label}${detail ? ` - ${detail}` : ''}`);
};
const at = (v, where) => `${v.toFixed(3)}${v > 0.005 && where ? ` (${where})` : ''}`;

async function main() {
  const load = async (p) => (await fetch(p)).json();
  const balance = await load('../data/balance.json');
  const b = { ...balance, defense: await load('../data/hunter.json') };
  const only = (new URLSearchParams(location.search).get('only') || '').split(',').filter(Boolean);
  const match = resolveMatch(b, 'hunter', { allies: 0 });
  const sim = new ArenaSim({ balance: b, arena: await load(`../data/arenas/${match.arena}.json`), match, rules: ARENA_RULES, seed: 1 });
  const view = new MonstersView(new THREE.Scene(), sim);
  const types = sim.world.defense.types;
  const wanted = types.map((t, i) => i).filter((i) => types[i].hunt && (!only.length || only.includes(types[i].id)));
  log('…    loading the models');
  for (let n = 0; n < LOAD_SECONDS * 10 && !wanted.every((i) => view.typeModel[i]); n++) await new Promise((r) => { setTimeout(r, 100); });
  lines.pop();
  for (const i of wanted) {
    const t = types[i], fam = view.typeModel[i];
    check(!!fam, `${t.id}: the model is loaded`);
    if (!fam) continue;
    const own = !!(fam.moves && fam.moves[MOVE.DEATH]);
    for (const r of checkMoves(sim, view, i)) {
      const label = `${t.id}: ${r.name}`;
      const detail = `jump ${at(r.jump, r.jumpAt)}, under ${at(r.under, r.underAt)}, torn ${at(r.torn, r.tornAt)}`;
      if (r.lies && !own) { log(`     ${label} (pose of C132) - ${detail}`); continue; }
      check(r.jump <= JUMP_MAX && (r.under <= (r.lies ? UNDER_DYING : UNDER_MAX) || r.name === 'burrow') && r.torn <= TORN_MAX, label, detail);
      if (r.lies) {
        const [bone, high] = r.lies.gaps[0];
        check(Math.abs(r.lies.body) <= BODY_MAX && high <= GAP_MAX, `${label}: the body lies on the ground`,
          `body ${r.lies.body.toFixed(3)}, the highest part ${bone} ${high.toFixed(3)}`);
        if (r.tail) {
          check(r.tail.high <= TAIL_HIGH_MAX && r.tail.arch <= TAIL_ARCH_MAX, `${label}: the tail lies along its length`,
            `middle of the farther half ${at(r.tail.high, r.tail.highAt)}, rises again by ${at(r.tail.arch, r.tail.archAt)}`);
        }
      }
      await new Promise((ok) => { setTimeout(ok, 0); });   // the page stays alive
    }
  }
  view.dispose();
  log('');
  log(failures === 0 ? '<span class="ok">ALL OK</span>' : `<span class="bad">FAIL: ${failures}</span>`);
}

main().catch((e) => { log(`<span class="bad">FAIL: ${e.message}</span>`); console.error(e); });
