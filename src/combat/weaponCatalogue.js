// ─────────────────────────────────────────────────────────────────────────────
// Battle weapon catalogue — the twelve supplied contact weapons.
//
// ONE entry per weapon, not one per file. Five of the twelve ship as both a
// static model and a powered assembly (motor/servo + board + code); showing
// those as two unrelated library cards would imply there are seventeen
// weapons, and leave a child guessing which "Hammer" to pick.
//
// All twelve move and deal real contact damage in the arena, with no code or
// wiring: combat/contactWeapons.js says how, ContactWeaponManager does it.
//
// The mass figures in the presets assume solid steel (the handoff README says
// so). They are left alone here: mass comes from the editor's own
// volume × density, and balancing is a separate job.
// ─────────────────────────────────────────────────────────────────────────────

/** Where the supplied assets live under public/. BASE_URL-aware at use sites. */
export const WEAPON_PRESET_DIR = 'presets/weapons'
export const WEAPON_THUMB_DIR = 'thumbs'

// ─── Import size ────────────────────────────────────────────────────────────
// ONE shared factor, applied ONCE when a weapon is inserted. Never on save,
// load, duplicate or reopen — a factor applied twice is how a weapon quietly
// shrinks to nothing over a few sessions.
//
// WHY 0.5, measured rather than guessed:
//   the editor's own mountable weapons   2.6 – 3.2 su  (WEAPON_SCALE, modelLoader)
//   an Arduino Uno                       6.8 su
//   the shipped 4-Wheel Chassis         18.1 su across
//   the supplied weapons AS AUTHORED     5.2 – 16 su, powered rigs ~21 su
//
// So a bar spinner arrived at 16 su — almost as wide as the whole robot — and
// the powered rigs arrived LARGER than the chassis. They are not in the wrong
// unit (millimetres would read in the hundreds); they were simply authored as
// standalone subjects, where the weapon is the whole scene.
//
// At 0.5 they land at 2.6 – 8 su: the small ones match the editor's existing
// weapons, the big ones stay convincingly big without swallowing the robot.
// A single factor is deliberate — per-weapon normalisation would flatten a
// drum spinner and a bar spinner to the same size and throw away the thing
// that makes them different weapons.
export const WEAPON_IMPORT_SCALE = 0.5

/** Clamp for any user resize afterwards. Keeps colliders and joints sane. */
export const WEAPON_SCALE_RANGE = { min: 0.25, max: 3 }
export const WEAPON_SCALE_PRESETS = [0.5, 0.75, 1, 1.25, 1.5]

export const WEAPON_CATEGORIES = {
  spinner:  { key: 'spinner',  label: 'Spinners', blurb: 'Spin up, then bite' },
  swinging: { key: 'swinging', label: 'Swinging', blurb: 'Lift and strike' },
  hybrid:   { key: 'hybrid',   label: 'Hybrid',   blurb: 'Two weapons in one' },
  lifting:  { key: 'lifting',  label: 'Lifting',  blurb: 'Get underneath and tip' },
  gripping: { key: 'gripping', label: 'Gripping', blurb: 'Grab and hold' },
}
export const CATEGORY_ORDER = ['spinner', 'swinging', 'hybrid', 'lifting', 'gripping']

/** What the three statuses mean, for the UI to show without inventing words. */
export const WEAPON_STATUS = {
  model: {
    key: 'model', label: 'Model only',
    hint: 'Looks right and bolts on, but has no motor yet and does no damage in a battle.',
    tone: 'neutral',
  },
  powered: {
    key: 'powered', label: 'Powered',
    hint: 'Has a motor and code, so it moves when you run the simulation. It does not damage opponents in the arena yet.',
    tone: 'good',
  },
  battle: {
    key: 'battle', label: 'Battle ready',
    hint: 'Moves and damages opponents in the arena. No code needed.',
    tone: 'best',
  },
}

// `model` is the static geometry preset; `powered` is the assembly with a
// motor, board and program where one was supplied.
const W = (id, name, category, model, opts = {}) => ({
  id, name, category,
  model: { file: model, thumb: `preset_${model}` },
  powered: opts.powered ? { file: opts.powered, thumb: `preset_${opts.powered}` } : null,
  // What it does, in words a ten-year-old can act on.
  blurb: opts.blurb || '',
  // The virtual behaviour it WOULD have once a contact strategy exists. Kept
  // here so the detail view can describe the intent without claiming it works.
  behaviour: opts.behaviour || null,
  needs: opts.needs || null,
  status: 'battle',
})

export const WEAPONS_CATALOGUE = [
  // ── Spinners ──────────────────────────────────────────────────────────────
  W('vertical-spinner', 'Vertical Spinner', 'spinner', 'model-vertical-spinner', {
    powered: 'weapon-vertical-spinner',
    blurb: 'A toothed disc that spins upright and throws robots into the air.',
    behaviour: 'Spins up, then hits hardest at full speed. Needs a moment to get going.',
    needs: 'A motor and a driver board (the powered version brings its own).',
  }),
  W('horizontal-bar-spinner', 'Horizontal Bar Spinner', 'spinner', 'model-horizontal-bar-spinner', {
    blurb: 'A long bar that sweeps around flat, keeping enemies away.',
    behaviour: 'Wide reach — good at hitting whatever comes close.',
    needs: 'A motor to spin it.',
  }),
  W('horizontal-disc-spinner', 'Horizontal Disc Spinner', 'spinner', 'model-horizontal-disc-spinner', {
    blurb: 'A heavy flat disc that spins around the robot.',
    behaviour: 'Holds its speed well once it is going.',
    needs: 'A motor to spin it.',
  }),
  W('drum-spinner', 'Drum Spinner', 'spinner', 'model-drum-spinner', {
    blurb: 'A fat roller low at the front that flings robots upward.',
    behaviour: 'Hard to stop and quick to spin up, but short reach.',
    needs: 'A motor to spin it.',
  }),
  W('eggbeater', 'Eggbeater', 'spinner', 'model-eggbeater', {
    blurb: 'A cage-shaped spinner that bites from any angle.',
    behaviour: 'Hits from more directions than a flat disc.',
    needs: 'A motor to spin it.',
  }),

  // ── Swinging ──────────────────────────────────────────────────────────────
  W('hammer', 'Hammer', 'swinging', 'model-hammer', {
    powered: 'weapon-hammer',
    blurb: 'A heavy head on an arm that slams down on top of an opponent.',
    behaviour: 'One big hit, then a pause while the arm lifts again.',
    needs: 'A servo to swing the arm (the powered version brings its own).',
  }),
  W('pickaxe-sting', 'Pickaxe Sting', 'swinging', 'model-pickaxe-sting', {
    blurb: 'A sharp spike that punches down into armour.',
    behaviour: 'Concentrates a hit on one small spot.',
    needs: 'A servo to swing it.',
  }),

  // ── Hybrid ────────────────────────────────────────────────────────────────
  W('hammer-saw', 'Hammer Saw', 'hybrid', 'model-hammer-saw', {
    powered: 'weapon-hammer-saw',
    blurb: 'A swinging arm with a spinning saw on the end.',
    behaviour: 'Swings like a hammer and cuts like a spinner.',
    needs: 'A servo and a motor (the powered version brings both).',
  }),

  // ── Lifting ───────────────────────────────────────────────────────────────
  W('flipper', 'Flipper', 'lifting', 'model-flipper', {
    blurb: 'A wedge that scoops under an opponent and throws it over.',
    behaviour: 'Does little damage, but a robot on its back cannot fight.',
    needs: 'A servo or ram to lift it.',
  }),
  W('lifter-forks', 'Lifter Forks', 'lifting', 'model-lifter-forks', {
    blurb: 'Two forks that slide under a robot and lift its wheels off the floor.',
    behaviour: 'Holds an opponent up so its wheels cannot grip.',
    needs: 'A servo to raise the forks.',
  }),

  // ── Gripping ──────────────────────────────────────────────────────────────
  W('crusher-jaw', 'Crusher Jaw', 'gripping', 'model-crusher-jaw', {
    blurb: 'A strong jaw that closes on an opponent and squeezes.',
    behaviour: 'Grabs and holds, so the other robot cannot drive away.',
    needs: 'A servo to close the jaw.',
  }),
  W('grabber-claws', 'Grabber Claws', 'gripping', 'model-grabber-claws', {
    blurb: 'Two claws that grab hold and drag a robot around.',
    behaviour: 'Keeps hold of an opponent so you can push it about.',
    needs: 'A servo to close the claws.',
  }),
]

export const weaponById = (id) => WEAPONS_CATALOGUE.find(w => w.id === id) || null

/** Every preset file the catalogue references — used by the asset test. */
export function cataloguePresetFiles() {
  const out = []
  for (const w of WEAPONS_CATALOGUE) {
    out.push(w.model.file)
    if (w.powered) out.push(w.powered.file)
  }
  return out
}

/** Every thumbnail the catalogue references. */
export function catalogueThumbFiles() {
  const out = []
  for (const w of WEAPONS_CATALOGUE) {
    out.push(w.model.thumb)
    if (w.powered) out.push(w.powered.thumb)
  }
  return out
}

/** Filter by category key, or 'all'. */
export function weaponsIn(category) {
  if (!category || category === 'all') return WEAPONS_CATALOGUE
  return WEAPONS_CATALOGUE.filter(w => w.category === category)
}
