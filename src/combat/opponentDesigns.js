// Difficulty picks the opponent. The lobby never lists the bots: it shows the one
// the chosen difficulty will fight, next to the player's robot.

export const DIFFICULTY_FOE = { easy: 'hammer', normal: 'vertical-spinner', hard: 'hammer-saw' }
export const foeFor = (difficulty) => DIFFICULTY_FOE[difficulty] || DIFFICULTY_FOE.normal

// Each bot measured the way the lobby measures your robot (assessRobot → rateRobot),
// by tools/bench/measure-bots.cjs: top speed cm/s, damage per second, weight kg.
// In a match the bot is scaled to your robot's size, so these are its standard build.
export const FOE_NUMBERS = {
  hammer: { speed: 27, damage: 22, weight: 4.6 },
  'vertical-spinner': { speed: 28, damage: 22, weight: 4.2 },
  'hammer-saw': { speed: 27, damage: 22, weight: 7.1 },
}

export const DIFFICULTIES = [
  ['easy', 'Easy', 'Slow reactions. Fights with a hammer.'],
  ['normal', 'Normal', 'Fights with a vertical spinner.'],
  ['hard', 'Hard', 'Fast reactions. Fights with a saw on a swinging arm.'],
]

// A picture-grade stand-in for each stock bot (shapes only, nose along +Z). Fed to
// RobotPreview's `robot` prop, so it is drawn exactly like a friend's robot is.
let n = 0
const part = (type, [x, y, z], [sx, sy, sz], color, rot = [0, 0, 0]) => ({
  id: `foe${n++}`, type, color, position: { x, y, z }, rotation: { x: rot[0], y: rot[1], z: rot[2] }, scale: { x: sx, y: sy, z: sz },
})

function chassis(body, trim) {
  return [
    part('box', [0, 0.35, 0], [1.8, 0.7, 2.3], body),
    part('box', [1.0, 0.3, 0], [0.14, 0.55, 1.9], trim),
    part('box', [-1.0, 0.3, 0], [0.14, 0.55, 1.9], trim),
    part('box', [0, 0.78, -0.9], [1.4, 0.16, 0.9], trim),
    part('cylinder', [0.85, 0.2, 0.9], [0.8, 0.4, 0.8], '#0b0d10', [0, 0, Math.PI / 2]),
    part('cylinder', [-0.85, 0.2, 0.9], [0.8, 0.4, 0.8], '#0b0d10', [0, 0, Math.PI / 2]),
    part('cylinder', [0.85, 0.2, -0.9], [0.8, 0.4, 0.8], '#0b0d10', [0, 0, Math.PI / 2]),
    part('cylinder', [-0.85, 0.2, -0.9], [0.8, 0.4, 0.8], '#0b0d10', [0, 0, Math.PI / 2]),
  ]
}
const hammer = (c) => [
  part('box', [0, 1.2, -0.2], [0.3, 1.3, 0.3], '#6b7280'),
  part('box', [0, 1.85, 0.5], [1.1, 0.7, 0.8], c),
]

const DESIGNS = {
  hammer: () => [...chassis('#115e59', '#1f2937'), ...hammer('#2dd4bf')],
  'vertical-spinner': () => [
    ...chassis('#9a3412', '#1f2937'),
    part('box', [0, 0.95, 1.0], [0.3, 0.3, 0.5], '#6b7280'),
    part('cylinder', [0, 1.0, 1.45], [1.7, 0.3, 1.7], '#f97316', [0, 0, Math.PI / 2]),
    part('cylinder', [0, 1.0, 1.45], [0.4, 0.5, 0.4], '#1f2937', [0, 0, Math.PI / 2]),
  ],
  'hammer-saw': () => [
    ...chassis('#7f1d1d', '#1f2937'),
    ...hammer('#ef4444'),
    part('cylinder', [0, 0.55, 1.5], [1.5, 0.12, 1.5], '#e5e7eb'),
    part('cylinder', [0, 0.65, 1.5], [0.35, 0.2, 0.35], '#1f2937'),
  ],
}

/** { parts } for RobotPreview, or null for an unknown bot. */
export function opponentRobot(foeId) {
  const make = DESIGNS[foeId]
  return make ? { parts: make() } : null
}
