// Fixed stat profiles for the Battle Robots starters. A robot carries only the
// NAME of its profile (`battleProfile` on a part); the numbers live here, so the
// browser and the battle server agree and a saved file cannot invent its own.
//
// Each value multiplies what the build already earns: hp (armour and core),
// attack (damage dealt), speed (top speed) and defence (damage taken ÷ defence).
const profile = (style, hp, attack, speed, defence) => Object.freeze({ style, hp, attack, speed, defence })

export const BATTLE_PROFILES = Object.freeze({
  wedge:                profile('Control: get under, pin and bite', 1.1, 0.95, 1.05, 1.2),
  'vertical-spinner':   profile('Glass cannon: big hits, thin armour', 0.85, 1.25, 1, 0.85),
  'horizontal-spinner': profile('Area denial: two flat spinners', 0.95, 1.15, 0.9, 0.95),
  lifter:               profile('Grappler: hold, lift and hammer', 1.2, 0.9, 0.95, 1.1),
  flipper:              profile('Hit and run: flip, then sting', 0.9, 1.05, 1.2, 0.9),
  drum:                 profile('Brawler: constant contact damage', 1.05, 1.1, 1.1, 1),
  tracked:              profile('Tank: slow and very hard to hurt', 1.35, 1, 0.8, 1.25),
  'four-wheel':         profile('Skirmisher: fastest, chips and drags', 0.8, 0.85, 1.3, 1.05),
})

const NEUTRAL = Object.freeze(profile('', 1, 1, 1, 1))
export const isProfileId = (id) => typeof id === 'string' && Object.hasOwn(BATTLE_PROFILES, id)

/** The profile of a robot, from its parts. No tag (any player build) = all ×1. */
export function profileOf(objects) {
  const id = objects.find(o => isProfileId(o?.battleProfile))?.battleProfile
  return id ? BATTLE_PROFILES[id] : NEUTRAL
}
