// Fixed stat profiles for the Battle Robots starters. A robot carries only the
// NAME of its profile (`battleProfile` on a part); the numbers live here, so the
// browser and the battle server agree and a saved file cannot invent its own.
//
// Each value multiplies what the build already earns: hp (armour and core),
// attack (damage dealt), speed (top speed) and defence (damage taken ÷ defence).
const profile = (style, hp, attack, speed, defence) => Object.freeze({ style, hp, attack, speed, defence })

// Every Battle Robot is at ×1: the robots differ only through their real parts
// (motor type, body material, size, armour and weapons). The profile keeps the
// robot's fighting style for the lobby and lets the server recognise the starter.
export const BATTLE_PROFILES = Object.freeze({
  wedge:                profile('Control: get under and grab', 1, 1, 1, 1),
  'vertical-spinner':   profile('Glass cannon: big hits, thin armour', 1, 1, 1, 1),
  'horizontal-spinner': profile('Heavy hitter: one long bar spinning low', 1, 1, 1, 1),
  lifter:               profile('Grappler: lift, then saw', 1, 1, 1, 1),
  flipper:              profile('Hit and run: flip, then hammer', 1, 1, 1, 1),
  drum:                 profile('Brawler: constant contact damage', 1, 1, 1, 1),
  tracked:              profile('Tank: armoured all round', 1, 1, 1, 1),
  'four-wheel':         profile('Skirmisher: fastest, chips and stings', 1, 1, 1, 1),
})

const NEUTRAL = Object.freeze(profile('', 1, 1, 1, 1))
export const isProfileId = (id) => typeof id === 'string' && Object.hasOwn(BATTLE_PROFILES, id)

/** The profile of a robot, from its parts. No tag (any player build) = all ×1. */
export function profileOf(objects) {
  const id = objects.find(o => isProfileId(o?.battleProfile))?.battleProfile
  return id ? BATTLE_PROFILES[id] : NEUTRAL
}
