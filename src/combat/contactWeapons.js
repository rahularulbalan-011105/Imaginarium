// ─────────────────────────────────────────────────────────────────────────────
// Contact weapons — the twelve supplied designs as data plus small state
// machines. Pure logic: no Three.js, no Rapier, no React. ContactWeaponManager
// turns the angles in here into moving meshes and real hits.
//
// COORDINATES
// Every supplied part's mesh-local space is the author's own frame (Y up, front
// = −X), so a pivot written here in that frame is right however the weapon is
// mounted, turned or resized. Positive rotation about Z swings the front DOWN.
//
// CHANNELS are the virtual actuators. One weapon may own several (the hammer
// saw's arm and disc), and they never share state:
//   spin    a motor     idle → starting → active → stopping → idle; runs only while its key is held
//   strike  a fast arm  ready → striking → holding → returning → cooldown → ready
//   move    a slow arm  travels toward a target angle at a set speed
// `fold` on a spinning group: how often its busiest clear pattern (teeth, bars or
// the holes in a disc) repeats in one turn. Drawing only: combat/spinLook.js.
// ─────────────────────────────────────────────────────────────────────────────

const D = Math.PI / 180

// Every spinning weapon: seconds from still to full speed with the key held, and back once it is let go.
export const SPIN_UP = 2.5, SPIN_DOWN = 1.5
const spin = (o) => ({ type: 'spin', max: 34, up: SPIN_UP, down: SPIN_DOWN, ...o })
const strike = (o) => ({ type: 'strike', rest: 0, hit: 1, strikeTime: 0.14, hold: 0.12, returnTime: 0.6, cooldown: 0.35, ...o })
const move = (o) => ({ type: 'move', min: 0, max: 1, speed: 1, ...o })

// One action = one thing a key, a button or the AI can ask for. `key` is the
// default control: A (Space), B (Q) or C (E).
const act = (id, label, key, channel, op, mode = 'press') => ({ id, label, key, channel, op, mode })
const SPIN_ACTIONS = [act('spin', 'Hold to spin', 'A', 'spin', 'hold', 'hold')]

// Damage reference: a typical robot has 300–700 HP in total; the built-in melee
// poke deals 16, a shotgun blast about 60.
export const CONTACT_WEAPONS = {
  'vertical-spinner': {
    kind: 'spinner', mount: 'front', category: 'spinner', fixed: ['frame'],
    channels: { spin: spin({ max: 38 }) },
    groups: [{ channel: 'spin', axis: 'z', sign: -1, pivot: [0, 5.6, 0], fold: 5, parts: ['disc', 'teeth', 'hub'] }],
    reach: ring('z', [0, 5.6, 0], 5.2, 12), actions: SPIN_ACTIONS,
    hit: { armor: 30, core: 8, stability: 22, launch: 20, knock: 9, recoil: 4, spinLoss: 0.75, every: 0.9 },
  },
  'horizontal-bar-spinner': {
    sweep: false,
    kind: 'spinner', mount: 'front', category: 'spinner', fixed: [],
    channels: { spin: spin({ max: 30 }) },
    groups: [{ channel: 'spin', axis: 'y', sign: 1, pivot: [0, 1.4, 0], fold: 2, parts: ['bar', 'hub', 'sprocket'] }],
    reach: ring('y', [0, 1.4, 0], 7.8, 16), actions: SPIN_ACTIONS,
    hit: { armor: 36, core: 6, stability: 20, launch: 0, knock: 16, recoil: 8, spinLoss: 0.8, every: 1 },
  },
  'horizontal-disc-spinner': {
    kind: 'spinner', mount: 'front', category: 'spinner', fixed: [],
    channels: { spin: spin({ max: 32 }) },
    groups: [{ channel: 'spin', axis: 'y', sign: 1, pivot: [0, 1.4, 0], fold: 6, parts: ['disc', 'edges', 'hub'] }],
    reach: ring('y', [0, 1.4, 0], 6.9, 16), actions: SPIN_ACTIONS,
    hit: { armor: 24, core: 6, stability: 16, launch: 0, knock: 11, recoil: 5, spinLoss: 0.55, every: 0.9 },
  },
  'drum-spinner': {
    kind: 'spinner', mount: 'front', category: 'spinner', fixed: ['cheeks'],
    channels: { spin: spin({ max: 46 }) },
    groups: [{ channel: 'spin', axis: 'z', sign: -1, pivot: [0, 2.6, 0], fold: 6, parts: ['drum', 'teeth', 'axle'] }],
    reach: [...ring('z', [0, 2.6, -2.4], 2.6, 8), ...ring('z', [0, 2.6, 2.4], 2.6, 8)], actions: SPIN_ACTIONS,
    hit: { armor: 18, core: 4, stability: 16, launch: 26, knock: 5, recoil: 2, spinLoss: 0.6, every: 0.7 },
  },
  eggbeater: {
    kind: 'spinner', mount: 'front', category: 'spinner', fixed: ['supports'],
    channels: { spin: spin({ max: 44 }) },
    groups: [{ channel: 'spin', axis: 'z', sign: -1, pivot: [0, 3.2, 0], fold: 8, parts: ['beater', 'axle'] }],
    reach: [...ring('z', [0, 3.2, -2], 2.8, 8), ...ring('z', [0, 3.2, 2], 2.8, 8)], actions: SPIN_ACTIONS,
    hit: { armor: 11, core: 3, stability: 10, launch: 13, knock: 6, recoil: 2, spinLoss: 0.45, every: 0.45 },
  },
  hammer: {
    kind: 'striker', mount: 'top', category: 'swinging', fixed: ['base', 'pivot'],
    channels: { strike: strike({ rest: -14 * D, hit: 56 * D, strikeTime: 0.13, hold: 0.15, returnTime: 0.7, cooldown: 0.8 }) },
    groups: [{ channel: 'strike', axis: 'z', sign: 1, pivot: [3.5, 3, 0], parts: ['head', 'handle'] }],
    reach: [[-5.4, 6, 0], [-6, 7, 0], [-4.6, 7.9, 0], [-5.2, 6.4, 1.1], [-5.2, 6.4, -1.1]],
    actions: [act('strike', 'Strike', 'A', 'strike', 'strike'), act('raise', 'Raise', 'B', 'strike', 'reset')],
    hit: { armor: 30, core: 8, stability: 30, launch: 0, knock: 7, down: 6 },
  },
  'pickaxe-sting': {
    kind: 'striker', mount: 'top', category: 'swinging', fixed: ['base', 'pin'],
    channels: { strike: strike({ rest: -34 * D, hit: 44 * D, strikeTime: 0.1, hold: 0.22, returnTime: 0.5, cooldown: 0.7 }) },
    groups: [{ channel: 'strike', axis: 'z', sign: 1, pivot: [3.6, 2.7, 0], parts: ['claw', 'tip'] }],
    reach: [[-4.9, 4.2, 0], [-4.7, 5, 0], [-4.2, 6, 0], [-3.6, 7.2, 0]],
    actions: [act('strike', 'Strike', 'A', 'strike', 'strike'), act('retract', 'Pull Back', 'B', 'strike', 'reset')],
    // The point goes through plating: most of its damage reaches the core.
    hit: { armor: 5, core: 18, stability: 10, launch: 0, knock: 3, down: 3, crit: true },
  },
  'hammer-saw': {
    kind: 'saw', mount: 'top', category: 'hybrid', fixed: ['base'],
    channels: {
      spin: spin({ max: 42 }),
      arm: move({ min: -4 * D, max: 46 * D, start: -4 * D, speed: 70 * D }),
    },
    groups: [
      { channel: 'arm', axis: 'z', sign: 1, pivot: [3.8, 2.7, 0], parts: ['arms', 'axle', 'blade'] },
      // Nested: the blade spins inside the arm's frame, so it follows the arm.
      { channel: 'spin', axis: 'z', sign: 1, pivot: [-4.2, 7.2, 0], fold: 4, parts: ['blade'], inner: true },
    ],
    reach: ring('z', [-4.2, 7.2, 0], 3.3, 12), reachStill: 'blade',
    actions: [
      // One key: the blade runs and the arm comes down while it is held, and it lifts again on release.
      { ...act('disc', 'Hold to spin and lower', 'A', 'spin', 'hold', 'hold'), arm: 'arm' },
    ],
    hit: { armor: 3, core: 1, stability: 2, launch: 0, knock: 0.6, recoil: 0.4, spinLoss: 0.05, every: 0.25 },
  },
  flipper: {
    kind: 'flipper', mount: 'front', category: 'lifting', fixed: ['frame', 'hinge', 'ram'],
    channels: { strike: strike({ rest: 0, hit: -74 * D, strikeTime: 0.12, hold: 0.8, returnTime: 0.7, cooldown: 0.5 }) },
    groups: [{ channel: 'strike', axis: 'z', sign: 1, pivot: [3.9, 3, 0], parts: ['plate', 'ribs'] }],
    reach: [[-6.5, 0.1, 0], [-6.3, 0.1, 3.3], [-6.3, 0.1, -3.3], [-3, 1.2, 0], [-3, 1.2, 3], [-3, 1.2, -3]],
    actions: [act('flip', 'Flip', 'A', 'strike', 'strike'), act('reset', 'Reset', 'B', 'strike', 'reset')],
    hit: { armor: 5, core: 1, stability: 30, launch: 48, knock: 8, spin: 9 },
  },
  'lifter-forks': {
    kind: 'lifter', mount: 'front', category: 'lifting', fixed: ['mounts'],
    channels: { arm: move({ min: -38 * D, max: 0, start: 0, speed: 45 * D }) },
    groups: [{ channel: 'arm', axis: 'z', sign: 1, pivot: [4, 3, 0], parts: ['forks', 'shafts'] }],
    reach: [[-7, 0.1, 2.6], [-7, 0.1, -2.6], [-4, 0.5, 2.6], [-4, 0.5, -2.6], [-1.5, 1, 0]],
    actions: [act('lift', 'Raise', 'A', 'arm', 'min', 'hold'), act('lower', 'Lower', 'B', 'arm', 'max', 'hold')],
    hit: { armor: 0, core: 0, stability: 2, every: 0.4 }, holdSeconds: 3,
  },
  'crusher-jaw': {
    kind: 'jaw', mount: 'front', category: 'gripping', fixed: ['lower', 'ram', 'pin'],
    channels: { arm: move({ min: -50 * D, max: 6 * D, start: -50 * D, speed: 80 * D }) },
    groups: [{ channel: 'arm', axis: 'z', sign: 1, pivot: [3.3, 3.2, 0], parts: ['jaw', 'point'] }],
    reach: [[-4.3, 2.4, 0], [-4, 3.2, 0], [-3.4, 4.4, 0], [-1.5, 5, 0]], closeTo: 'max',
    actions: [act('close', 'Close', 'A', 'arm', 'max', 'press'), act('open', 'Open', 'B', 'arm', 'min', 'press')],
    hit: { armor: 10, core: 8, stability: 6, every: 0.5, maxHits: 5 }, holdSeconds: 2.5, gripK: 0.35,
  },
  'grabber-claws': {
    kind: 'grabber', mount: 'front', category: 'gripping', fixed: ['base', 'pivots'],
    // Authored shut, so it starts swung open. The claws are one
    // mesh, so `split` turns each half about its own pin.
    channels: { arm: move({ min: -30 * D, max: 3 * D, start: -30 * D, speed: 110 * D }) },
    groups: [{ channel: 'arm', axis: 'y', sign: -1, pivot: [3.2, 1.4, 1.4], parts: ['claws'], split: 'z' }],
    reach: [[-5, 1.2, 0], [-3, 1.2, 0], [-1, 1.2, 0], [-4, 1.2, 2.4], [-4, 1.2, -2.4]], still: true, closeTo: 'max',
    actions: [act('grab', 'Grab', 'A', 'arm', 'max', 'press'), act('release', 'Release', 'B', 'arm', 'min', 'press')],
    hit: { armor: 1, core: 0, stability: 3, every: 0.8, maxHits: 3 }, holdSeconds: 4, gripK: 0.6,
  },
}

/** n points on a circle about an axis — the rim of a spinner, author frame. */
function ring(axis, c, r, n) {
  const out = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, u = Math.cos(a) * r, v = Math.sin(a) * r
    out.push(axis === 'z' ? [c[0] + u, c[1] + v, c[2]] : [c[0] + u, c[1], c[2] + v])
  }
  return out
}

export const contactWeapon = (id) => CONTACT_WEAPONS[id] || null

/**
 * Which piece of its weapon a scene part is. Weapons added since this existed
 * carry an explicit tag; older ones are recognised by the name they came with.
 */
export function partRole(obj) {
  if (obj?.weaponPart) return obj.weaponPart
  const bits = String(obj?.name || '').split(/\s+[·-]\s+/)
  return bits[bits.length - 1].trim().toLowerCase().replace(/[_\s]\d+$/, '')
}

/** The action set a controls screen / HUD shows for a weapon. */
export const actionsOf = (id) => CONTACT_WEAPONS[id]?.actions || []

// ── Runtime state machines ──────────────────────────────────────────────────

export function makeChannels(def) {
  const out = {}
  for (const [k, c] of Object.entries(def.channels)) {
    out[k] = c.type === 'spin' ? { c, on: false, speed: 0, angle: 0, state: 'idle' }
      : c.type === 'strike' ? { c, angle: c.rest, t: 0, state: 'ready', cycle: 0 }
        : { c, angle: c.start, target: c.start, state: 'still' }
  }
  return out
}

/** Apply one action. Returns true when it did something. */
export function command(ch, op, phase = 'press') {
  if (!ch) return false
  const { c } = ch
  if (c.type === 'spin') {
    // Only what the motor is asked for changes here. Its speed carries on from where it is.
    ch.on = phase !== 'release' && op !== 'off'
    return true
  }
  if (c.type === 'strike') {
    if (phase === 'release') return false
    if (op === 'strike') {
      // One full cycle per press: nothing restarts a swing that is under way.
      if (ch.state !== 'ready') return false
      ch.state = 'striking'; ch.t = 0; ch.cycle++
      return true
    }
    if (op === 'reset' && (ch.state === 'holding' || ch.state === 'striking')) {
      ch.from = ch.angle; ch.state = 'returning'; ch.t = 0
      return true
    }
    return false
  }
  // move
  if (phase === 'release') { ch.target = ch.angle; return true }
  const t = op === 'flip' ? (ch.target === c.max ? c.min : c.max) : c[op]
  if (!Number.isFinite(t)) return false
  ch.target = t
  return true
}

/** Advance one channel. `power` 0..1 is how well the weapon's parts still work. */
export function stepChannel(ch, dt, power = 1) {
  const { c } = ch
  if (c.type === 'spin') {
    const want = ch.on && power > 0.02 ? c.max * (0.4 + 0.6 * power) : 0
    const rate = c.max / (want > ch.speed ? c.up : c.down)
    const d = want - ch.speed
    ch.speed += Math.sign(d) * Math.min(Math.abs(d), rate * dt)
    ch.angle = (ch.angle + ch.speed * dt) % (Math.PI * 2)
    ch.state = power <= 0.02 ? 'disabled'
      : ch.speed < 0.05 ? (ch.on ? 'starting' : 'idle')
        : ch.on ? (ch.speed > 0.98 * want ? 'active' : 'starting') : 'stopping'
    return ch
  }
  if (c.type === 'strike') {
    ch.t += dt
    if (ch.state === 'striking') {
      const k = Math.min(1, ch.t / c.strikeTime)
      ch.angle = c.rest + (c.hit - c.rest) * k * k          // accelerates into the blow
      if (k >= 1) { ch.state = 'holding'; ch.t = 0 }
    } else if (ch.state === 'holding') {
      if (ch.t >= c.hold) { ch.from = ch.angle; ch.state = 'returning'; ch.t = 0 }
    } else if (ch.state === 'returning') {
      const k = Math.min(1, (ch.t * Math.max(0.25, power)) / c.returnTime)
      ch.angle = ch.from + (c.rest - ch.from) * (k * k * (3 - 2 * k))
      if (k >= 1) { ch.angle = c.rest; ch.state = 'cooldown'; ch.t = 0 }
    } else if (ch.state === 'cooldown') {
      if (ch.t >= c.cooldown) { ch.state = 'ready'; ch.t = 0 }
    }
    if (power <= 0.02 && ch.state === 'ready') ch.state = 'disabled'
    else if (power > 0.02 && ch.state === 'disabled') ch.state = 'ready'
    return ch
  }
  if (power <= 0.02) { ch.state = 'disabled'; return ch }
  const d = ch.target - ch.angle
  const step = c.speed * Math.max(0.3, power) * dt
  ch.angle += Math.sign(d) * Math.min(Math.abs(d), step)
  ch.state = Math.abs(d) > 1e-3 ? (d > 0 ? 'toMax' : 'toMin')
    : Math.abs(ch.angle - c.max) < 1e-3 ? 'atMax' : Math.abs(ch.angle - c.min) < 1e-3 ? 'atMin' : 'still'
  return ch
}

/** 0..1 of a spin channel's full speed. */
export const spinFrac = (ch) => (ch?.c?.type === 'spin' ? ch.speed / ch.c.max : 0)

/** Stopped dead, not slowing: nobody is at the controls. */
export function halt(channels) {
  for (const ch of Object.values(channels)) if (ch?.c.type === 'spin') { ch.on = false; ch.speed = 0; ch.state = 'idle' }
}

/** Everything off: round over, weapon lost, focus lost for good. */
export function quiet(channels) {
  for (const ch of Object.values(channels)) {
    if (ch.c.type === 'spin') ch.on = false
    else if (ch.c.type === 'move') ch.target = ch.angle
  }
}

// What each state is called on screen, per weapon.
const WORDS = {
  idle: 'Stopped', starting: 'Spinning up', active: 'Full speed', stopping: 'Slowing', disabled: 'Broken',
  ready: 'Ready', striking: 'Strike!', holding: 'Down', returning: 'Returning', cooldown: 'Recharging',
  still: 'Holding', toMax: 'Moving', toMin: 'Moving', atMax: 'Lowered', atMin: 'Raised',
}
const JAW = { atMax: 'Closed', atMin: 'Open', toMax: 'Closing', toMin: 'Opening' }

/** Plain words for the HUD: one line per channel, so a saw shows both. */
export function stateWords(weaponId, channels) {
  const def = CONTACT_WEAPONS[weaponId]
  if (!def) return []
  const grip = def.kind === 'jaw' || def.kind === 'grabber'
  return Object.entries(channels).map(([k, ch]) => ({
    channel: k,
    label: k === 'spin' ? (def.kind === 'saw' ? 'Blade' : 'Spin') : k === 'arm' ? (def.kind === 'saw' ? 'Arm' : grip ? 'Grip' : 'Forks') : 'Weapon',
    text: (grip && JAW[ch.state]) || (def.kind === 'flipper' && ch.state === 'holding' ? 'Open' : WORDS[ch.state]) || ch.state,
    busy: ch.state !== 'ready' && ch.c.type === 'strike',
    charge: ch.c.type === 'spin' ? spinFrac(ch)
      : ch.c.type === 'strike' ? (ch.state === 'ready' ? 1 : ch.state === 'cooldown' ? Math.min(1, ch.t / ch.c.cooldown) : 0)
        : (ch.angle - ch.c.min) / (ch.c.max - ch.c.min),
  }))
}

/**
 * The AI's finger on the button. It asks for the same actions a player has and
 * gets no extra reach, damage or cooldown. `hit` = the target is within reach.
 * A list of { id, phase }: a spinning weapon is held down, and let go, like a player's.
 */
export const aiCommands = (weaponId, channels, seen) => aiAsks(weaponId, channels, seen).map(x => (typeof x === 'string' ? { id: x, phase: 'press' } : x))
function aiAsks(weaponId, channels, { dist, reach, facing, hit, t, skill = 0.6 }) {
  const def = CONTACT_WEAPONS[weaponId]
  if (!def) return []
  const near = dist < reach * 1.15 && facing < 0.5
  switch (def.kind) {
    case 'spinner': return !channels.spin.on && t > 1.2 - skill ? ['spin'] : []
    case 'saw': {
      // It has to be at speed by the time it arrives, so the key goes down on the way in.
      const { on } = channels.spin
      if (!on) return t > 1 && (hit || (dist < reach * 2.2 && facing < 0.9)) ? ['disc'] : []
      return !hit && (dist > reach * 3 || facing > 1.6) ? [{ id: 'disc', phase: 'release' }] : []
    }
    case 'striker': case 'flipper': {
      const id = def.actions[0].id
      return channels.strike.state === 'ready' && (hit || near) ? [id] : []
    }
    case 'lifter': return [near || hit ? 'lift' : 'lower']
    case 'jaw': case 'grabber': {
      // Open, it touches nobody, so waiting for a touch would mean never biting: snap
      // when they are in range, and open again if that caught nothing.
      const [shut, open] = def.actions.map(a => a.id), { angle, target, c } = channels.arm
      if (hit) return [shut]
      if (target === c.max) return angle > c.max - 0.02 ? [open] : []
      if (dist > reach * 1.4) return [open]
      return dist < reach * 1.3 && facing < 0.5 && angle < c.min + 0.02 ? [shut] : []
    }
    default: return []
  }
}
