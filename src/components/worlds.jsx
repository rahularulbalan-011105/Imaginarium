// The worlds a robot can be tested in (terrain + ground). Chosen when you press
// Simulate. Gravity is set by Environment (Earth / Moon / Mars / Zero-G).
import { usePhysicsStore } from '../stores/physicsStore.js'

// The three worlds a robot can be tested in (terrain + ground). Gravity is set
// by Environment (Earth / Moon / Mars / Zero-G).
export const WORLDS = [
  { id: 'lab',   label: 'Lab floor',    terrain: 'flat',  material: 'concrete', blurb: 'A flat, smooth floor. Best for first tests.',
    art: <><rect width="64" height="40" fill="#EEF1F5" /><rect y="28" width="64" height="12" fill="#B9C0CA" /></> },
  { id: 'hill',  label: 'Hill',         terrain: 'slope', material: 'grass',    blurb: 'A grassy slope to climb. Weak motors struggle.',
    art: <><rect width="64" height="40" fill="#E9F5FF" /><path d="M0 34 L40 14 L64 14 L64 40 L0 40 Z" fill="#5FB36A" /></> },
  { id: 'rocks', label: 'Rocky ground', terrain: 'rocks', material: 'sand',     blurb: 'Loose sand with rocks to drive over or around.',
    art: <><rect width="64" height="40" fill="#FFF6E6" /><rect y="30" width="64" height="10" fill="#E3C58E" /><ellipse cx="16" cy="30" rx="8" ry="5" fill="#8E8A84" /><ellipse cx="40" cy="31" rx="6" ry="4" fill="#A19C95" /><ellipse cx="54" cy="29" rx="5" ry="5" fill="#7D7872" /></> },
]


/** The world currently set, or the Lab floor. */
export function currentWorldId() {
  const t = usePhysicsStore.getState().worldPhysics?.terrain ?? {}
  return (WORLDS.find((w) => w.terrain === t.type && w.material === t.material) ?? WORLDS[0]).id
}

/** Switch to a world. */
export function setWorld(id) {
  const w = WORLDS.find((x) => x.id === id) ?? WORLDS[0]
  usePhysicsStore.getState().setWorldPhysics({ terrain: { type: w.terrain, material: w.material } })
}
