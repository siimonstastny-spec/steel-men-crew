// STEEL MEN: Crew - torso / legs slot weapons (C85) in the view (block C168): which projectiles they fired and what the HUD
// calls them. No three.js and no DOM, so dev/aux-weapons-test.js can check it.

/**
 * True = projectile p was fired by a torso / legs slot weapon of `mech` (its owner), not by an arm. Such a shot is drawn
 * from its own simulation muzzle: EffectsView must not move it to an arm's barrel (the flak came from under the cockpit).
 * The weapon travels with the shot (p.fx, valid while p.fxId = p.id; only slot weapons have `slot`; on a network client
 * src/net/shotOrigin.js finds it). Without one (arm missiles, weapons.js fireMissile): a slot shot when the mech has a slot
 * weapon of that kind and no arm weapon of it.
 */
export function isSlotShot(p, mech) {
  if (p.fx && p.fxId === p.id) return typeof p.fx.slot === 'number';
  const aux = mech?.def?.aux;
  if (!aux) return false;
  let slot = false;
  for (let k = 0; k < aux.length; k++) if (aux[k] && aux[k].kind === p.kind) slot = true;
  if (!slot) return false;
  const arms = mech.arms;
  for (let i = 0; i < arms.length; i++) if (arms[i].weapon?.kind === p.kind) return false;
  return true;
}

/**
 * HUD name of a prepared slot weapon: arena.aux.weapon.<rtsId> when it has its own text, else its kind (kindKey, e.g.
 * 'arena.aux.kind.missile': a name there would only repeat it). Short texts: the row is AUX_HUD.widthPx wide.
 */
export function slotWeaponName(t, weapon, kindKey) {
  const key = `arena.aux.weapon.${weapon.rtsId}`;
  const name = t(key);
  return name === key ? t(kindKey) : name;   // t() returns an unknown key itself
}
