// The bodies of the built-in bots: one description, used twice. The fight builds
// real parts from it (stockOpponent.js) and the lobby draws its picture from it
// (OpponentPreview.jsx), so the bot you are shown is the bot you fight.
//
// Sizes are HALF sizes, places are from the middle of the chassis, nose along +Z.
//   parts  { shape: box|cylinder|cone|sphere, at, size, rot?, color }
//   wheels { x, y, z, r, t }   mirrored left and right: radius r, half-thickness t
// The weapon bolts on where the body's outline ends, so nothing here may stand
// higher than the deck (first part) or reach past the nose: it would be left
// hanging in the air. Every part must touch the chassis, or it is loose scrap.

const DEG = Math.PI / 180
const both = (p) => [p, { ...p, at: [-p.at[0], p.at[1], p.at[2]], rot: p.rot && [p.rot[0], -p.rot[1], -p.rot[2]] }]

export const BOT_BODIES = {
  // Easy. A short, tall box on two big back wheels, like a toy tractor.
  hammer: {
    color: '#0f766e', hub: '#facc15', tyre: '#22262b',
    chassis: { x: 1.4, y: 0.85, z: 1.7 },
    parts: [
      { shape: 'box', at: [0, 0.95, -0.2], size: [1.05, 0.1, 1.2], color: '#facc15' },
      { shape: 'cylinder', at: [0, -0.45, 1.6], size: [0.3, 1.3, 0.3], rot: [0, 0, 90 * DEG], color: '#facc15' },
      ...both({ shape: 'sphere', at: [0.62, 0.3, 1.62], size: [0.26, 0.26, 0.2], color: '#f8fafc' }),
      { shape: 'box', at: [0, 0, -1.75], size: [0.9, 0.5, 0.14], color: '#115e59' },
    ],
    wheels: [{ x: 1.85, y: -0.4, z: -0.75, r: 1.4, t: 0.42 }, { x: 1.7, y: -1.1, z: 1.15, r: 0.7, t: 0.28 }],
  },
  // Normal. Wide and very low, with sloped sides that hits slide off.
  'vertical-spinner': {
    color: '#c2410c', hub: '#cbd5e1', tyre: '#17191d',
    chassis: { x: 2.0, y: 0.5, z: 2.1 },
    parts: [
      { shape: 'box', at: [0, 0.58, -0.75], size: [1.3, 0.1, 1.1], color: '#1b242c' },
      ...both({ shape: 'box', at: [2.15, 0.05, 0], size: [0.6, 0.1, 0.85], rot: [0, 0, -38 * DEG], color: '#fb923c' }),
      ...both({ shape: 'cylinder', at: [0.8, 0.15, -2.25], size: [0.24, 0.4, 0.24], rot: [90 * DEG, 0, 0], color: '#94a3b8' }),
      ...both({ shape: 'box', at: [1.45, 0.52, 0.9], size: [0.22, 0.08, 0.9], color: '#fed7aa' }),
    ],
    wheels: [{ x: 2.4, y: -0.2, z: 1.45, r: 0.78, t: 0.38 }, { x: 2.4, y: -0.2, z: -1.45, r: 0.78, t: 0.38 }],
  },
  // Hard. A long armoured six-wheeler with skirts and spikes.
  'hammer-saw': {
    color: '#1f2329', hub: '#ef4444', tyre: '#0b0c0e',
    chassis: { x: 1.65, y: 0.8, z: 2.9 },
    parts: [
      { shape: 'box', at: [0, 0.9, -0.5], size: [1.2, 0.12, 2.1], color: '#991b1b' },
      ...both({ shape: 'box', at: [1.75, 0.5, 0], size: [0.16, 0.34, 2.85], color: '#b91c1c' }),
      ...both({ shape: 'cone', at: [0.95, 0.1, -3.3], size: [0.28, 0.5, 0.28], rot: [-90 * DEG, 0, 0], color: '#d1d5db' }),
      { shape: 'cone', at: [0, 0.1, -3.3], size: [0.28, 0.5, 0.28], rot: [-90 * DEG, 0, 0], color: '#d1d5db' },
      ...[-0.98, 0.98].flatMap(z => both({ shape: 'cone', at: [2.2, 0.5, z], size: [0.24, 0.42, 0.24], rot: [0, 0, -90 * DEG], color: '#d1d5db' })),
    ],
    wheels: [2.0, 0, -2.0].map(z => ({ x: 2.05, y: -0.55, z, r: 0.92, t: 0.36 })),
  },
}

/** Every wheel, left and right: { x, y, z, r, t }. */
export const wheelsOf = (b) => b.wheels.flatMap(w => [w, { ...w, x: -w.x }])
/** How far the wheels reach below the middle of the chassis. */
export const standOf = (b) => Math.max(...b.wheels.map(w => w.r - w.y))
