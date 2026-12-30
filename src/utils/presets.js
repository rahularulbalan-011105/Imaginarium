// Ready-made Constructa starter projects (full project files in public/presets/,
// fetched on demand). Opening one loads it as the current project through the
// same `constructa:load-project` path a saved project uses. Pictures live in
// public/thumbs/preset_<file>.webp (tools/thumbs/render-preset-thumbs.cjs).
import { v4 as uuidv4 } from 'uuid'

export const PRESETS = [
  { file: '2-wheel-chassis', label: '2-wheel robot car', blurb: 'Two motors and wheels on a base. The easiest robot to drive.' },
  { file: '4-wheel-chassis', label: '4-wheel robot car', blurb: 'Four-wheel drive on a bigger base.' },
  { file: 'battle-bot',     label: 'Battle Bot',        blurb: 'A 2-wheel robot with a flipper bolted to its nose that throws the opponent. Open it, then press Battle in the right-hand bar to fight.' },
  { file: 'battle-bot-saw', label: 'Saw Bot',          blurb: 'All aluminium body with a closed cover over the Arduino and the motor driver. Light armour and a spinning saw at the front.' },
  { file: 'battle-bot-hammer-saw', label: 'Hammer Saw Bot', blurb: 'The strongest battle bot. Thick armour over the electronics, iron front wedges, wheel guards, a saw and a hammer. Switch weapons with 1 and 2.' },
  { file: 'mars-rover',      label: 'Mars rover',        blurb: 'Four mecanum wheels, a robot arm with a claw and a camera mast.' },
  { file: 'robot-dog',       label: 'Robot dog',         blurb: 'Twelve-servo walking dog that wags its tail when it sees you.' },
  { file: 'humanoid',        label: 'Humanoid robot',    blurb: 'Monitor-head humanoid: 18 servos and an IMU. It walks swinging its clawed arms, and stops to wave when it sees you.' },
  { file: 'k-1000',          label: 'K-1000 walker',     blurb: 'Four-legged patrol robot with a camera head. Twelve strong servos on a servo driver; it turns away from walls.' },
  { file: 'solarvision-rover', label: 'Solarvision rover', blurb: 'Two-wheel rover with a screen face and two arms that carry a ball and lift it to show you.' },
  { file: 'aurel-r4-arm',    label: 'AUREL R4 Arm',      blurb: 'A jointed robot arm on a round base. An editable model.' },
  { file: 'hexapod',         label: 'Hexapod',           blurb: 'A six-legged robot on a metal plate. An editable model.' },
  { file: 'simple-claw',     label: 'Robot claw',        blurb: 'A servo-driven gripper that opens and closes.' },
  { file: 'single-leg',      label: 'Robot leg',         blurb: 'One jointed leg, the start of a walking robot.' },
  { file: 'robotic-head',    label: 'Robot head',        blurb: 'A head that turns on a servo.' },
  { file: 'propeller',       label: 'Propeller',         blurb: 'A motor spinning a propeller.' },
  { file: 'name-plate',      label: 'Name plate',        blurb: 'A 3D-printable sign with your name.' },
]

// Battle Robots: the second group in Design > Starter projects. They differ only
// through their real parts (motor type, body material, size, armour, weapons);
// every stat profile is x1 (combat/battleProfiles.js). Built by
// tools/presets/rebuild-battle-robots.mjs. speed / health / weight are what the
// game measures for each one (battle speed, armour + core HP, battle weight in kg).
const battleRobot = (file, label, type, blurb, { speed, health, weight }, weapons) =>
  ({ file: `battle-robot-${file}`, label, type, blurb, speed, health, weight, weapons })
export const BATTLE_ROBOT_PRESETS = [
  battleRobot('wedge', 'Wedge Bot', 'Weak and slow: a challenge',
    'A small, slow plastic wedge with grabber claws. The hardest robot to win with.',
    { speed: 18.9, health: 526, weight: 9.0 }, ['Grabber claws']),
  battleRobot('vertical-spinner', 'Vertical Spinner Bot', 'Hits hard, breaks easily',
    'A big vertical disc on a small, thinly armoured plastic body. Hits very hard, breaks easily.',
    { speed: 26.5, health: 636, weight: 14.0 }, ['Vertical spinner']),
  battleRobot('horizontal-spinner', 'Horizontal Spinner Bot', 'Heaviest and slowest',
    'A wide aluminium slab on strong slow motors, with a long bar spinning low out in front. Huge hits.',
    { speed: 16.7, health: 1236, weight: 42.5 }, ['Bar spinner']),
  battleRobot('lifter', 'Lifter Bot', 'Heavy grappler',
    'Aluminium armour and wheel guards. Its forks lift the other robot while the hammer saw comes down on it.',
    { speed: 24.9, health: 966, weight: 30.0 }, ['Lifter forks', 'Hammer saw']),
  battleRobot('flipper', 'Flipper Bot', 'Light and fast',
    'Light plastic on fast geared motors. It flips the other robot, then the hammer hits it.',
    { speed: 36.7, health: 669, weight: 16.0 }, ['Flipper', 'Hammer']),
  battleRobot('drum', 'Drum Bot', 'Always attacking',
    'A plastic brawler with a drum and an eggbeater side by side in front, both spinning.',
    { speed: 25.8, health: 750, weight: 20.0 }, ['Drum spinner', 'Eggbeater']),
  battleRobot('tracked', 'Tracked Battle Bot', 'Best all-rounder',
    'An aluminium tank on armoured tracks: a drum spinner in front and a hammer on its nose. Strong all round.',
    { speed: 24.0, health: 1171, weight: 40.1 }, ['Drum spinner', 'Hammer']),
  battleRobot('four-wheel', 'Four-Wheel Battle Bot', 'Lightest and fastest',
    'A small open plastic frame on big wheels and fast motors, with an eggbeater and a pickaxe sting.',
    { speed: 37.6, health: 539, weight: 10.0 }, ['Eggbeater', 'Pickaxe sting']),
]

// The robots a new visitor is offered: one is opened from the landing page, the
// other four are what the trial shows in Starter projects (RobotTutorial).
const TRIAL_FILES = ['robot-dog', 'mars-rover', 'humanoid', 'solarvision-rover', '2-wheel-chassis', 'k-1000']
// Robot models added later; shown after the original four.
const EXTRA_TRIAL_FILES = ['aurel-r4-arm', 'hexapod']
export const trialPresets = (openLabel) => TRIAL_FILES
  .map((f) => PRESETS.find((p) => p.file === f))
  .filter((p) => p && p.label !== openLabel)
  .slice(0, 4)
  .concat(EXTRA_TRIAL_FILES.map((f) => PRESETS.find((p) => p.file === f)).filter((p) => p && p.label !== openLabel))

// Battle weapons, listed in Design > Library only (not on the start screen).
export const WEAPON_PRESETS = [
  // Powered: motor or servo, Arduino and code.
  { file: 'weapon-vertical-spinner', label: 'Vertical spinner (powered)', blurb: 'A toothed disc on a motor, with driver, Arduino and code.' },
  { file: 'weapon-hammer', label: 'Hammer (powered)', blurb: 'A servo-swung hammer, with Arduino and code.' },
  { file: 'weapon-hammer-saw', label: 'Hammer saw (powered)', blurb: 'A servo arm carrying a motor-driven saw, with driver, Arduino and code.' },
  // Models only: no motor or code yet.
  { file: 'model-vertical-spinner', label: 'Vertical spinner', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-horizontal-bar-spinner', label: 'Horizontal bar spinner', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-horizontal-disc-spinner', label: 'Horizontal disc spinner', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-drum-spinner', label: 'Drum spinner', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-eggbeater', label: 'Eggbeater', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-hammer', label: 'Hammer', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-pickaxe-sting', label: 'Pickaxe sting', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-hammer-saw', label: 'Hammer saw', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-flipper', label: 'Flipper', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-lifter-forks', label: 'Lifter forks', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-crusher-jaw', label: 'Crusher jaw', blurb: 'Metal weapon model. No motor or code yet.' },
  { file: 'model-grabber-claws', label: 'Grabber claws', blurb: 'Metal weapon model. No motor or code yet.' },
]

export const presetThumb = (file) => `${import.meta.env.BASE_URL}thumbs/preset_${file}.webp?v=10`

/** Look a preset up by its file slug. Only listed presets can be opened. */
export function findPreset(file) {
  if (!file) return null
  return [...PRESETS, ...BATTLE_ROBOT_PRESETS, ...WEAPON_PRESETS].find((p) => p.file === file) || null
}

/**
 * Fetch a starter project's data, ready to apply as the current project:
 * a fresh id (so saving never overwrites another copy of the same preset)
 * and the preset's name instead of "Untitled Project".
 */
export async function fetchPresetData({ file, label }) {
  const res = await fetch(`${import.meta.env.BASE_URL}presets/${file}.json`, { cache: 'no-cache' })   // revalidate: a cached older copy of a preset must never win
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  if (!data || !Array.isArray(data.objects)) throw new Error('not a Constructa project file')
  return { ...data, projectId: uuidv4(), name: label }
}

/** Fetch a starter project and load it as the current project. */
export async function openPreset(preset) {
  const detail = await fetchPresetData(preset)
  window.dispatchEvent(new CustomEvent('constructa:load-project', { detail }))
}

// ── ?preset=<file> deep link (robot cards on the landing page) ───────────────

/** The preset named in the URL (?preset=<file>), or null if absent/unknown. */
export function presetFromUrl() {
  if (typeof window === 'undefined') return null
  return findPreset(new URLSearchParams(window.location.search).get('preset'))
}

/**
 * Drop ?preset= from the address bar once the robot is open, so a reload
 * reopens the user's autosaved copy (with their edits), not a fresh preset.
 */
export function clearPresetParam() {
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('preset')) return
    url.searchParams.delete('preset')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  } catch { /* ignore */ }
}
