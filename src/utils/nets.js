// Circuit connectivity: which pins are electrically the SAME NODE.
//
// Wires are stored as pin ↔ pin pairs (electronicsStore.connections). That is
// enough for direct wiring, but a breadboard adds hidden connections (the five
// holes of a column strip are one node, each power-rail row is one node) and a
// resistor/jumper joins its two legs. This module resolves all of that with a
// union-find, and `expandConnections` turns the result back into the plain
// pin↔pin pairs every existing simulation helper already understands — so the
// simulator needs no breadboard-specific code, and scenes WITHOUT these parts
// are passed through untouched (no behaviour change for existing projects).

// ── Breadboard geometry (half-size, 30 columns, like Tinkercad's) ───────────
export const BB_COLS = 30
export const BB_RAIL = 25
export const BB_ROWS_TOP = ['a', 'b', 'c', 'd', 'e']   // one strip per column…
export const BB_ROWS_BOT = ['f', 'g', 'h', 'i', 'j']   // …and another below the centre gap
export const BB_RAILS = ['TM', 'TP', 'BP', 'BM']       // top −/+, bottom +/− (drawn top → bottom)

export const BREADBOARD_PINS = [
  ...Array.from({ length: BB_COLS }, (_, c) => [...BB_ROWS_TOP, ...BB_ROWS_BOT].map(r => `${r}${c + 1}`)).flat(),
  ...BB_RAILS.flatMap(r => Array.from({ length: BB_RAIL }, (_, i) => `${r}${i + 1}`)),
]

/** The node a breadboard hole belongs to: 'c12t' (column 12, upper half), 'c12b', or a rail name 'TP'. */
export function breadboardStrip(pin) {
  const m = /^([a-j])(\d+)$/.exec(pin)
  if (m) return `c${m[2]}${m[1] <= 'e' ? 't' : 'b'}`
  const r = /^(TM|TP|BP|BM)\d+$/.exec(pin)
  return r ? r[1] : null
}

/** Parts whose presence means connectivity must be resolved through nets. */
export const NET_PARTS = new Set(['breadboard', 'resistor', 'pushbutton', 'diode', 'transistor'])
/** Parts that are pure conductors in the logic model: their two legs are one node. */
// (A diode is modelled as conducting anode → cathode, the way it is normally wired; there is no
// current model, so a reverse-biased diode is not blocked. A capacitor passes no DC: no bridge.)
const BRIDGES = { resistor: ['A', 'B'], diode: ['A', 'K'] }
/** Parts that are wiring fabric, not controller/peripheral pins. */
const FABRIC = new Set(['breadboard', 'resistor', 'diode', 'transistor', 'capacitor'])
const isGroundish = (pinId) => /^(GND\d*|BAT_G|G|.*_G)$/.test(pinId.split(':')[1] ?? '') || /^(TM|BM)\d+$/.test(pinId.split(':')[1] ?? '')

class DSU {
  constructor() { this.p = new Map() }
  find(x) {
    if (!this.p.has(x)) this.p.set(x, x)
    let r = x
    while (this.p.get(r) !== r) r = this.p.get(r)
    while (this.p.get(x) !== r) { const n = this.p.get(x); this.p.set(x, r); x = n }
    return r
  }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p.set(ra, rb) }
}

/** Union-find over every pin the wires touch, plus breadboard strips and bridged parts. */
export function buildNets(connections, objects, extraPins = []) {
  const type = new Map(objects.map(o => [o.id, o.type]))
  const dsu = new DSU()
  const touch = (pinId) => {
    const [comp, pin] = pinId.split(':')
    dsu.find(pinId)
    if (type.get(comp) === 'breadboard') { const s = breadboardStrip(pin); if (s) dsu.union(pinId, `${comp}:#${s}`) }
    const br = BRIDGES[type.get(comp)]
    if (br && br.includes(pin)) dsu.union(`${comp}:${br[0]}`, `${comp}:${br[1]}`)
  }
  for (const c of Object.values(connections)) { touch(c.fromPinId); touch(c.toPinId); dsu.union(c.fromPinId, c.toPinId) }
  for (const p of extraPins) touch(p)
  return { dsu, type }
}

/** Are these two pins the same electrical node? */
export function sameNet(connections, objects, a, b) {
  const { dsu } = buildNets(connections, objects, [a, b])
  return dsu.find(a) === dsu.find(b)
}

/**
 * Direct pin↔pin pairs equivalent to the circuit, for the simulator.
 * Without any NET_PARTS in the scene the original object is returned as is.
 */
export function expandConnections(connections, objects) {
  if (!objects.some(o => NET_PARTS.has(o.type))) return connections
  const { dsu, type } = buildNets(connections, objects)
  const groups = new Map()
  for (const c of Object.values(connections)) {
    for (const pinId of [c.fromPinId, c.toPinId]) {
      const comp = pinId.split(':')[0]
      if (FABRIC.has(type.get(comp)) || !type.has(comp)) continue
      const r = dsu.find(pinId)
      if (!groups.has(r)) groups.set(r, new Set())
      groups.get(r).add(pinId)
    }
  }
  // An NPN transistor is an ideal logic switch: the controller pin on its BASE drives whatever load
  // sits on its COLLECTOR, provided the EMITTER returns to ground. We add base-pin ↔ load-pin pairs so
  // the existing simulator treats the load as wired to that pin.
  const realIn = (pinId) => { const r = dsu.find(pinId); return [...(groups.get(r) ?? [])] }
  const switched = []
  for (const [id, t] of type) {
    if (t !== 'transistor') continue
    const base = realIn(`${id}:B`), load = realIn(`${id}:C`)
    const emitterGrounded = [...allPins(connections)].some(p => dsu.find(p) === dsu.find(`${id}:E`) && isGroundish(p))
    if (!emitterGrounded) continue
    for (const b of base) for (const l of load) if (b.split(':')[0] !== l.split(':')[0]) switched.push([b, l])
  }
  // A pin may be reached only THROUGH a breadboard strip (not named in any wire): add every
  // real pin that shares a node, found via the wires' endpoints above (nothing else exists).
  const out = {}
  let n = 0
  for (const pins of groups.values()) {
    const list = [...pins]
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      // two pins of the same part are not a connection between parts
      if (list[i].split(':')[0] === list[j].split(':')[0]) continue
      out[`net${n++}`] = { fromPinId: list[i], toPinId: list[j] }
    }
  }
  for (const [a, b] of switched) out[`net${n++}`] = { fromPinId: a, toPinId: b }
  return out
}
function allPins(connections) { const s = new Set(); for (const c of Object.values(connections)) { s.add(c.fromPinId); s.add(c.toPinId) } return s }
