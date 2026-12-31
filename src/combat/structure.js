// ─────────────────────────────────────────────────────────────────────────────
// What holds a robot together during a battle.
//
// Every part is a node; every bolt (a Robot-Builder bond) and every wheel on its
// motor is a link. A part belongs to the robot while some chain of unbroken links
// still reaches the root. When a part's mount fails it lets go of what held it:
// anything that was only held through that part goes with it, as one piece, and
// anything that still has another way back to the root stays on.
//
// Pure data (no three.js, no Rapier): the browser and the battle server build the
// same thing from the same robot, so they always agree on what fell off.
//
// Wires and parts merely sitting near each other are never links.
// ─────────────────────────────────────────────────────────────────────────────

const gap = (a, b) => {
  let d = 0
  for (const k of ['x', 'y', 'z']) { const s = Math.abs(a.c[k] - b.c[k]) - a.h[k] - b.h[k]; if (s > d) d = s }
  return d
}
const union = (boxes) => {
  const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const b of boxes) for (const k of ['x', 'y', 'z']) { lo[k] = Math.min(lo[k], b.c[k] - b.h[k]); hi[k] = Math.max(hi[k], b.c[k] + b.h[k]) }
  const c = {}, h = {}
  for (const k of ['x', 'y', 'z']) { c[k] = (lo[k] + hi[k]) / 2; h[k] = Math.max(0, (hi[k] - lo[k]) / 2) }
  return { c, h }
}

/**
 * The links between a robot's parts.
 *
 * A weapon added with "Add to robot" is bolted to the robot's ROOT, wherever it
 * actually sits. Taken literally, a weapon standing on a plate would hang in
 * the air when the plate broke off, still bolted to a chassis it never touched.
 * So a bolt between two parts that do not touch is moved to the part(s) the
 * bolted piece really rests on. The same rule covers any part bolted across a
 * gap, not only weapons.
 *
 * @param parts       [{ id, c, h }] boxes in one shared frame (the robot's)
 * @param bonds       [{ parentId, childId }]
 * @param attachments { partId: motorId }   wheels riding motors
 * @param groupOf     id → the id of the multi-part piece it belongs to (a weapon), or null
 * @returns [[a, b], …]
 */
export function structureLinks({ parts, bonds = [], attachments = {}, groupOf = () => null, tol = 0.25 }) {
  const box = new Map(parts.map(p => [p.id, p]))
  const members = (id) => { const g = groupOf(id); return g ? parts.filter(p => groupOf(p.id) === g) : [box.get(id)] }
  const links = [], seen = new Set()
  const add = (a, b) => { if (a === b || !box.has(a) || !box.has(b)) return; const k = a < b ? `${a}|${b}` : `${b}|${a}`; if (!seen.has(k)) { seen.add(k); links.push([a, b]) } }
  for (const [part, motor] of Object.entries(attachments || {})) add(part, motor)
  for (const b of bonds) {
    const P = box.get(b.parentId), C = box.get(b.childId)
    if (!P || !C) continue
    const g = groupOf(b.childId)
    // Inside one weapon: its own bolts are kept as they are.
    if (g && g === groupOf(b.parentId)) { add(b.parentId, b.childId); continue }
    const piece = members(b.childId), outline = union(piece), slack = tol + 0.03 * Math.max(outline.h.x, outline.h.y, outline.h.z)
    const touches = (q) => piece.some(m => gap(m, q) <= slack)
    if (touches(P)) { add(b.parentId, b.childId); continue }
    const inPiece = new Set(piece.map(m => m.id))
    const rests = parts.filter(q => !inPiece.has(q.id) && touches(q) && !(g && groupOf(q.id) === g))
    if (!rests.length) { add(b.parentId, b.childId); continue }     // touches nothing: keep what was declared
    for (const q of rests) add(q.id, b.childId)
  }
  return links
}

/** Which multi-part piece (a weapon) a scene part belongs to, if any. */
export const weaponGroupOf = (byId) => (id) => { const o = byId.get(id); return o?.weaponAssembly || (o?.weaponId ? o.id : null) }

/** The unscaled solid box of the parts still on the robot, or null. */
export function remainingBox(boxes, keep) {
  const list = boxes.filter(b => keep(b.id))
  if (!list.length) return null
  const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const b of list) for (const k of ['x', 'y', 'z']) { lo[k] = Math.min(lo[k], b.c[k] - b.h[k]); hi[k] = Math.max(hi[k], b.c[k] + b.h[k]) }
  return { c: { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2 }, h: { x: (hi.x - lo.x) / 2, y: (hi.y - lo.y) / 2, z: (hi.z - lo.z) / 2 } }
}

export class Structure {
  /** @param ids every part id · @param rootId the robot's root · @param links from structureLinks */
  constructor(ids, rootId, links) {
    this.rootId = rootId
    this.adj = new Map(ids.map(id => [id, new Set()]))
    for (const [a, b] of links) { if (this.adj.has(a) && this.adj.has(b)) { this.adj.get(a).add(b); this.adj.get(b).add(a) } }
    this.gone = new Set()                 // off the robot (in a piece that fell away)
  }

  /** Every part still joined to the root. Iterative, so a cycle is harmless. */
  attached() {
    const out = new Set()
    if (!this.adj.has(this.rootId) || this.gone.has(this.rootId)) return out
    const stack = [this.rootId]
    out.add(this.rootId)
    while (stack.length) {
      for (const n of this.adj.get(stack.pop())) if (!out.has(n) && !this.gone.has(n)) { out.add(n); stack.push(n) }
    }
    return out
  }

  isAttached(id) { return !this.gone.has(id) }

  /**
   * `id`'s mount gave way: it lets go of everything holding it. Returns the
   * pieces that came away, each a list of part ids that stay joined together
   * (usually one piece: the part and whatever only it was carrying). Empty when
   * nothing came off (the part is still held another way, or it is the root).
   */
  breakMount(id) {
    if (!this.adj.has(id) || id === this.rootId || this.gone.has(id)) return []
    const before = this.attached()
    const cut = [...this.adj.get(id)]
    for (const n of cut) { this.adj.get(n).delete(id) }
    this.adj.get(id).clear()
    const after = this.attached()
    const lost = [...before].filter(x => !after.has(x))
    if (!lost.length) return []
    const lostSet = new Set(lost)
    // Whatever only this part was carrying leaves with it, still bolted to it.
    for (const n of cut) if (lostSet.has(n)) { this.adj.get(id).add(n); this.adj.get(n).add(id) }
    const pieces = [], done = new Set()
    for (const start of lost) {
      if (done.has(start)) continue
      const piece = [], stack = [start]
      done.add(start)
      while (stack.length) {
        const x = stack.pop(); piece.push(x)
        for (const n of this.adj.get(x)) if (lostSet.has(n) && !done.has(n)) { done.add(n); stack.push(n) }
      }
      pieces.push(piece)
    }
    for (const x of lost) this.gone.add(x)
    return pieces
  }

  /** The server says these came off: group them the same way it did. */
  piecesOf(ids) {
    const set = new Set(ids.filter(x => this.adj.has(x))), pieces = [], done = new Set()
    for (const start of set) {
      if (done.has(start)) continue
      const piece = [], stack = [start]
      done.add(start)
      while (stack.length) {
        const x = stack.pop(); piece.push(x)
        for (const n of this.adj.get(x)) if (set.has(n) && !done.has(n)) { done.add(n); stack.push(n) }
      }
      pieces.push(piece)
    }
    for (const x of set) this.gone.add(x)
    return pieces
  }
}
