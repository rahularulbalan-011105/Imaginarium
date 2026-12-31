// ─────────────────────────────────────────────────────────────────────────────
// DamageManager — the SINGLE funnel every damage source routes through.
//
// Stage 2: collision (ram) damage flows here; Stages 4+ (bullets, splash, burn,
// hazards) emit the same DamageEvent, so armor/core/crit/friendly-fire logic
// lives in exactly one place and never diverges.
//
// DamageEvent {
//   targetId, sourceId?,                     // robot ids (assembly rootId)
//   damageType,                              // 'collision'|'core'|'armor'|'stability'|'heat'|'explosion'|'burn'
//   amounts: { armor?, core?, stability?, heat? },
//   impulse?: {x,y,z}, hitPoint?: {x,y,z},   // physics response / VFX (applied by the host)
//   hitDir?: {x,y,z}, weaponKey?: string,    // travel direction + weapon (host: localized impact presentation)
//   crit?: bool, critMul?: number,           // bonus when core is exposed (armor==0)
// }
//
// Decoupled from CombatManager via configure(): the host provides getActor(id)
// (runtime actor with mutable armor/core/heat/stability/state) + onApplied(id,
// result, evt) (HUD mirror, physics impulse, win check) + allowFriendlyFire hook.
// ─────────────────────────────────────────────────────────────────────────────

export const DAMAGE_TYPES = ['collision', 'armor', 'core', 'stability', 'heat', 'explosion', 'burn']

const DEFAULT_CRIT_MUL = 1.5

// Exported so a host that runs SEVERAL independent matches at once — the
// multiplayer server — can give each one its own instance. The editor keeps
// using the shared `damageManager` singleton below; with one arena at a time
// that is correct, but two rooms sharing one funnel would route room A's hits
// through room B's actor lookup.
export class DamageManager {
  constructor() {
    this._getActor = null
    this._onApplied = null
    this._friendly = null   // (sourceId, targetId) => bool "allow damage"
    this._defense = null    // (evt) => { side, resist } | null
  }

  /**
   * `resolveDefense(evt)` is how DIRECTIONAL armour reaches the funnel: the host
   * owns the geometry (which way the robot faces, where the hit came from — see
   * combat/armorSides.js) and returns the side that was struck plus the damage
   * multiplier its plating earns. This file stays pure arithmetic, so it is
   * still the one place damage is applied and still trivially testable.
   */
  configure({ getActor, onApplied, allowFriendlyFire = null, resolveDefense = null }) {
    this._getActor = getActor
    this._onApplied = onApplied
    this._friendly = allowFriendlyFire
    this._defense = resolveDefense
    return this
  }

  reset() { this._getActor = this._onApplied = this._friendly = this._defense = null }

  // Apply one DamageEvent. Returns a result object (or null if dropped).
  apply(evt) {
    if (!this._getActor) return null
    const actor = this._getActor(evt.targetId)
    if (!actor || actor.state === 'destroyed') return null

    // Friendly-fire gate (Stage 5 rules; default = allow when no hook set).
    if (evt.sourceId != null && this._friendly && !this._friendly(evt.sourceId, evt.targetId)) {
      return { applied: false, blocked: 'friendly-fire' }
    }

    const amt = evt.amounts || {}

    // Directional armour: the side this hit landed on, and what its plating is
    // worth (1 = bare metal, lower = tougher). Plating blunts the blow before
    // any layer sees it — armour AND the core damage behind it — so a steel
    // front genuinely protects the robot, not just its outer layer. Stability
    // and heat are unaffected: a plate stops damage, not a shove.
    const def = (this._defense && (evt.hitDir || evt.hitPoint)) ? this._defense(evt) : null
    const plating = Number.isFinite(def?.resist) ? Math.max(0, def.resist) : 1
    // Robot attack and defence (battleProfiles.js); 1 for any ordinary build.
    const attack = (evt.sourceId != null && this._getActor(evt.sourceId)?.attack) || 1
    const resist = plating * attack / (actor.defence || 1)

    // Crit: hitting an already-exposed core does bonus core damage.
    let coreDmg = (amt.core || 0) * resist
    if (evt.crit && actor.armor <= 0) coreDmg = coreDmg * (evt.critMul || DEFAULT_CRIT_MUL)
    coreDmg = Math.round(coreDmg)

    // Armor layer absorbs first; overflow spills into core.
    let overflow = 0
    const armorDmg = Math.round((amt.armor || 0) * resist)
    if (armorDmg > 0) {
      const before = actor.armor
      actor.armor = Math.max(0, actor.armor - armorDmg)
      overflow = armorDmg - (before - actor.armor)
    }

    const coreTotal = coreDmg + overflow
    if (coreTotal > 0) actor.core = Math.max(0, actor.core - coreTotal)

    // Stability + heat accumulate (consumed by the Stability/Heat systems, Stage 3).
    if (amt.stability) actor.stability = Math.min(actor.stabilityMax, actor.stability + amt.stability)
    if (amt.heat)      actor.heat      = Math.min(actor.heatMax,      actor.heat + amt.heat)

    const destroyed = actor.core <= 0
    if (destroyed) { actor.core = 0; actor.state = 'destroyed' }

    const result = {
      applied: true, destroyed,
      armor: actor.armor, core: actor.core,
      stability: actor.stability, heat: actor.heat,
      coreDealt: coreTotal, armorDealt: armorDmg - overflow,
      // Which side took it, and how much the plating absorbed — the HUD marks
      // the side, and the effects layer plays a harder clang off thick armour.
      side: def?.side ?? null, resist: plating, deflected: plating < 0.995,
    }
    if (this._onApplied) this._onApplied(evt.targetId, result, evt)
    return result
  }
}

export const damageManager = new DamageManager()
