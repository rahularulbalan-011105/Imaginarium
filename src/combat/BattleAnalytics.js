import { SIDES, SIDE_LABEL } from './armorSides.js'

// ─────────────────────────────────────────────────────────────────────────────
// Battle analytics — what happened to your robot, and what to do about it.
//
// Fed from the events combat already emits (DamageManager.onApplied,
// RobotDamageView's onDetach / onWrecked, and the per-frame state
// CombatManager already tracks). It adds no physics and no new hooks: it
// listens, counts, and at the end turns the counts into advice.
//
// The point is the loop. A child who loses a fight should not have to guess
// why — they should read "your rear took 61% of the damage" and go bolt a
// plate on the back. Every tip therefore names a NUMBER from this match and a
// CHANGE to make in the editor.
// ─────────────────────────────────────────────────────────────────────────────

/** Fresh per-robot telemetry. */
export function makeBattleTelemetry() {
  const bySide = {}
  for (const s of SIDES) bySide[s] = 0
  return {
    bySide,                 // damage taken per side
    unknownSide: 0,         // hits with no direction (burn, self-damage)
    byPart: {},             // partId -> { name, role, critical, damage, broke, brokeAt }
    timeline: [],           // ordered { t, kind, text, partId? }
    shots: 0, hits: 0,      // fired vs landed — accuracy
    dealt: 0, taken: 0,
    overheats: 0, staggers: 0, tipOvers: 0, flips: 0,
    peakImpact: 0,          // biggest single hit taken
    firstBreakAt: null,
    dps: 0,                 // filled at the end
  }
}

const MAX_TIMELINE = 40

function log(tel, t, kind, text, partId = null) {
  if (tel.timeline.length >= MAX_TIMELINE) return
  tel.timeline.push({ t: Math.max(0, Math.round(t * 10) / 10), kind, text, partId })
}

export const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/**
 * Collects a match. One instance per match; CombatManager calls the on* methods
 * from the hooks that already exist.
 */
export class BattleAnalytics {
  constructor(robotIds = []) {
    this.tel = {}
    for (const id of robotIds) this.tel[id] = makeBattleTelemetry()
    this._seen = {}            // robotId -> Set of parts already reported damaged
  }

  of(id) { return this.tel[id] || (this.tel[id] = makeBattleTelemetry()) }

  /** DamageManager.onApplied — the single funnel every hit goes through. */
  onDamage(targetId, result, evt, t) {
    const tel = this.of(targetId)
    const amount = (result.armorDealt || 0) + (result.coreDealt || 0)
    if (amount <= 0) return
    tel.taken += amount
    if (amount > tel.peakImpact) tel.peakImpact = amount
    if (result.side) tel.bySide[result.side] = (tel.bySide[result.side] || 0) + amount
    else tel.unknownSide += amount

    if (evt?.sourceId && evt.sourceId !== targetId) {
      const src = this.of(evt.sourceId)
      src.dealt += amount
      src.hits++
    }
  }

  /** A shot left a barrel (WeaponManager.onFire) — the denominator for accuracy. */
  onFire(robotId) { this.of(robotId).shots++ }

  /** A component took damage, from RobotDamageView's own accounting. */
  onPartDamage(robotId, part, t) {
    if (!part?.id) return
    const tel = this.of(robotId)
    const rec = tel.byPart[part.id] || (tel.byPart[part.id] = {
      name: part.name || part.type || 'part', role: part.role, critical: part.critical || null,
      damage: 0, broke: false, brokeAt: null,
    })
    rec.damage = Math.max(rec.damage, Math.round(part.damage || 0))
    const seen = this._seen[robotId] || (this._seen[robotId] = new Set())
    if (!seen.has(part.id)) {
      seen.add(part.id)
      log(tel, t, 'damaged', `${rec.name} took its first hit`, part.id)
    }
  }

  onPartWrecked(robotId, part, t) {
    const tel = this.of(robotId)
    this.onPartDamage(robotId, part, t)
    const rec = tel.byPart[part.id]
    if (rec) rec.wrecked = true
    log(tel, t, 'wrecked', `${rec?.name || 'A part'} stopped working`, part?.id)
  }

  onPartDetached(robotId, part, t) {
    const tel = this.of(robotId)
    this.onPartDamage(robotId, part, t)
    const rec = tel.byPart[part?.id]
    if (rec) { rec.broke = true; rec.brokeAt = t }
    // Earliest break, not the first one reported — the tip quotes this time
    // back to the player, so it has to be the truth even if events arrive out
    // of order.
    if (tel.firstBreakAt == null || t < tel.firstBreakAt) tel.firstBreakAt = t
    log(tel, t, 'broke', `${rec?.name || 'A part'} broke off`, part?.id)
  }

  onOverheat(robotId, t) { const x = this.of(robotId); x.overheats++; log(x, t, 'heat', 'Weapon overheated') }
  onStagger(robotId, t) { const x = this.of(robotId); x.staggers++; log(x, t, 'stagger', 'Knocked off balance') }
  onTipOver(robotId, t) { const x = this.of(robotId); x.tipOvers++; log(x, t, 'tip', 'Tipped over') }
  onFlip(robotId, t) { const x = this.of(robotId); x.flips++; log(x, t, 'flip', 'Self-righted') }
  onDisabled(robotId, what, t) {
    const x = this.of(robotId)
    // What took it out: the result screen says it ("Your drive motor broke").
    if (!x.disabledBy) x.disabledBy = what
    log(x, t, 'disabled', `${what} destroyed — disabled`)
  }

  /** Close the books: fills derived figures and returns the per-robot report. */
  finish(seconds) {
    const t = Math.max(1, seconds || 1)
    for (const id in this.tel) {
      const x = this.tel[id]
      x.dps = Math.round((x.dealt / t) * 10) / 10
      x.accuracy = x.shots > 0 ? Math.round((x.hits / x.shots) * 100) : null
      x.totalTaken = SIDES.reduce((n, s) => n + x.bySide[s], 0) + x.unknownSide
      x.sideShare = {}
      for (const s of SIDES) x.sideShare[s] = x.totalTaken > 0 ? x.bySide[s] / x.totalTaken : 0
      x.worstParts = Object.entries(x.byPart)
        .map(([id2, p]) => ({ id: id2, ...p }))
        .sort((a, b) => b.damage - a.damage)
        .slice(0, 6)
      x.timeline.sort((a, b) => a.t - b.t)
    }
    return this.tel
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Engineering tips.
//
// Thresholds are deliberately blunt and few. A long list of hedged observations
// teaches nothing; three sharp ones that name a number and a change are worth
// more than twenty that say "consider reviewing your design".
// ─────────────────────────────────────────────────────────────────────────────

const pct = (v) => `${Math.round(v * 100)}%`

/**
 * @param tel    this robot's finished telemetry
 * @param stats  CombatStats block (mass, class, comFrac, drive, …)
 * @param armor  armorProfile — which sides are actually plated
 * @param ctx    { seconds, won }
 */
export function engineeringTips(tel, stats = null, armor = null, ctx = {}) {
  const tips = []
  const add = (level, title, body, fix, key) => tips.push({ level, title, body, fix, key })

  // ── Where you were hit ──────────────────────────────────────────────────
  // One side taking most of the damage is the single most actionable thing in
  // a report, and the fix is a part you can bolt on in ten seconds.
  const worstSide = SIDES.reduce((a, b) => (tel.sideShare?.[b] ?? 0) > (tel.sideShare?.[a] ?? 0) ? b : a, SIDES[0])
  const worstShare = tel.sideShare?.[worstSide] ?? 0
  if (tel.totalTaken > 0 && worstShare >= 0.45) {
    const plated = armor?.sides?.[worstSide]?.plates > 0
    add('high', `Your ${SIDE_LABEL[worstSide].toLowerCase()} took ${pct(worstShare)} of the damage`,
      plated
        ? `It is plated, but it is still where everything lands. Use a tougher material there, or turn faster so it is not the side facing the enemy.`
        : `That side is bare. Bolt a plate on the ${SIDE_LABEL[worstSide].toLowerCase()} and set its material in Properties → Armour plating.`,
      plated
        ? `Use a tougher material on your ${SIDE_LABEL[worstSide].toLowerCase()}, where most hits land.`
        : `Add an armour plate to your ${SIDE_LABEL[worstSide].toLowerCase()}, where most hits land.`)
  }

  // ── Balance ─────────────────────────────────────────────────────────────
  if (tel.tipOvers >= 2) {
    const high = (stats?.comFrac ?? 0.5) > 0.55
    add('high', `You tipped over ${tel.tipOvers} times`,
      high
        ? `Your centre of mass sits high. Move heavy parts (steel plates, motors) low and wide, and watch the amber CoM dot while you build.`
        : `Corner less sharply, or widen the wheelbase so the robot has a longer lever against a roll.`,
      high ? 'Move heavy parts lower so you stop tipping over.' : 'Set the wheels wider so you stop tipping over.')
  }

  // ── Heat ────────────────────────────────────────────────────────────────
  if (tel.overheats >= 2) {
    add('mid', `Your weapon overheated ${tel.overheats} times`,
      `Fire in bursts instead of holding the trigger. An overheated weapon costs you speed as well as shots.`,
      'Fire in short bursts so your weapon stays cool.')
  }

  // ── Structure ───────────────────────────────────────────────────────────
  const broke = (tel.worstParts || []).filter(p => p.broke)
  if (broke.length) {
    const first = broke.reduce((a, b) => (a.brokeAt ?? 1e9) <= (b.brokeAt ?? 1e9) ? a : b)
    add('high', `${first.name} broke off at ${fmtT(first.brokeAt || 0)}`,
      first.critical
        ? `That was a critical system, and losing it takes you out of the fight. Bury it inside the chassis, or armour the side it sits on.`
        : `Mount it further inside the robot, or put a plate in front of it. A part bolted to the outside is the first thing to go.`,
      first.critical
        ? `Move ${first.name} inside the body. Losing it ends the fight.`
        : `Protect ${first.name} with a plate. It broke off first.`)
  }

  // ── Firepower ───────────────────────────────────────────────────────────
  if (tel.shots > 12 && tel.accuracy != null && tel.accuracy < 35) {
    add('mid', `Only ${tel.accuracy}% of your shots landed`,
      `Close the distance before firing, or fit a weapon with a wider spread. Missing is the same as having no weapon.`,
      'Get closer before you fire.')
  }
  if (tel.shots === 0 && (ctx.seconds || 0) > 20) {
    add('high', 'You never fired a shot',
      `No weapon is mounted, or it never came to bear. Add one from Weapons in Design and check it points at your robot's front.`,
      "Point your weapon at your robot's front and fire when you are close.", 'no-shots')
  }

  // ── Drivetrain ──────────────────────────────────────────────────────────
  if ((stats?.drive?.wheels ?? 0) === 0) {
    add('mid', 'This robot has no wheels or motors',
      `It can be shoved around but it cannot drive. Add motors, then set size, tread and gearing in Properties → Drivetrain.`,
      'Add motors and wheels so your robot can drive.', 'no-wheels')
  }

  if (!tips.length) {
    add('ok', ctx.won ? 'A clean win' : 'Nothing obviously wrong',
      ctx.won
        ? `No side took the brunt, nothing broke off, and you kept your feet. Try a heavier opponent.`
        : `You were out-fought rather than out-built. Try more armour on the side you were hit most, or a faster drivetrain to control the distance.`,
      ctx.won ? 'A clean win. Try another arena next.' : 'Add armour, or go lighter to be faster.', 'ok')
  }
  return tips
}

/**
 * The one line the result screen shows: what to do to the robot next.
 * `armed` comes from the arena, because contact weapons never "fire a shot".
 * `partsLost` is the arena's own count of parts that came off (it is never
 * "Nothing broke" when one did); `hardest` = the opponent was the hardest bot
 * (so it never says "Try a harder opponent").
 */
export function nextStep(tips = [], { armed = true, won = false, partsLost = 0, hardest = false } = {}) {
  const useful = tips.filter(t => !(armed && t.key === 'no-shots') && t.key !== 'ok')
  const stuck = useful.find(t => t.key === 'no-wheels')
  if (stuck) return stuck.fix
  if (!armed) return 'Add a weapon to your robot so you hit harder.'
  const tip = useful.find(t => t.level === 'high') || useful.find(t => t.level === 'mid')
  if (tip) return tip.fix
  if (partsLost > 0) return `You lost ${partsLost} ${partsLost === 1 ? 'part' : 'parts'}. Fix ${partsLost === 1 ? 'it' : 'them'} on more firmly, or put a plate in front.`
  if (!won) return 'Add armour, or go lighter to be faster.'
  return hardest ? 'You beat the hardest bot. Try the other arena next.' : 'Nothing broke. Try a harder opponent.'
}
