// Hole shapes for the Hole tool. A hole is an ordinary scene object with
// `isHole` (so move / rotate / resize, undo and save work as for any shape) plus
// `holeFor`, the model it was placed on. Every shape is 2 units tall along its
// local Y — the drilling axis — and 2 units wide at scale 1.
import * as THREE from 'three'
import { v4 as uuidv4 } from 'uuid'

export const HOLE_SHAPES = [
  { id: 'round',    label: 'Round',    type: 'cylinder' },
  { id: 'square',   label: 'Square',   type: 'box' },
  { id: 'hexagon',  label: 'Hexagon',  type: 'hexagon' },
  { id: 'triangle', label: 'Triangle', type: 'prism' },
  { id: 'slot',     label: 'Slot',     type: 'csg' },
]

// A slot: two half-circles joined by straight sides, twice as long as wide.
let _slot = null
function slotGeometryJSON() {
  if (!_slot) {
    // The outline as distinct points: repeating a joint (line end + arc start)
    // would leave zero-width side faces and an open solid.
    const half = (cx, from) => Array.from({ length: 17 }, (_, i) => {
      const a = from + (Math.PI * i) / 16
      return new THREE.Vector2(cx + Math.cos(a), Math.sin(a))
    })
    const s = new THREE.Shape([...half(1, -Math.PI / 2), ...half(-1, Math.PI / 2)])
    const g = new THREE.ExtrudeGeometry(s, { depth: 2, bevelEnabled: false })
    g.translate(0, 0, -1)
    g.rotateX(-Math.PI / 2)       // extrude along Y
    // ExtrudeGeometry stores its outline as parameters; keep only the triangles
    // so the saved project rebuilds it exactly.
    const plain = new THREE.BufferGeometry()
    plain.setAttribute('position', g.attributes.position)
    plain.setAttribute('normal', g.attributes.normal)
    _slot = plain.toJSON()
    g.dispose()
  }
  return _slot
}

/** The object fields that give a hole its shape. */
export function shapeFields(shapeId) {
  const shape = HOLE_SHAPES.find((s) => s.id === shapeId) ?? HOLE_SHAPES[0]
  return { type: shape.type, holeShape: shape.id, geometryJSON: shape.type === 'csg' ? slotGeometryJSON() : undefined }
}

// How far a hole pokes out of the surface, so the surface is cut cleanly even
// where it curves away under the hole's rim.
export const holeMargin = (width) => 0.1 + width * 0.15

/** Distance from `top` along -`normal` to the far side of `box`. */
export function throughDepth(box, top, normal) {
  const v = new THREE.Vector3()
  let far = 0
  for (let i = 0; i < 8; i++) {
    v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
    far = Math.max(far, v.subVectors(top, v).dot(normal))
  }
  return far + 0.2
}

/**
 * Length and centre of a hole drilled at `point` into a surface facing `normal`.
 * `depth` null = right through the model (`box` is the model's world box).
 */
export function holeSpan({ point, normal, width, depth, box }) {
  const margin = holeMargin(width)
  const top = point.clone().addScaledVector(normal, margin)
  const length = depth > 0 ? depth + margin : throughDepth(box, top, normal)
  return { length, center: top.addScaledVector(normal, -length / 2) }
}

/** A new hole object at a surface point, its axis along the surface normal. */
export function makeHole({ shapeId, point, normal, width, depth, box, targetId, name }) {
  const n = normal.clone().normalize()
  // Keep square / slot holes level: local X runs horizontally along the surface.
  const up = Math.abs(n.y) > 0.99 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0)
  const x = new THREE.Vector3().crossVectors(up, n).normalize()
  const z = new THREE.Vector3().crossVectors(x, n)
  const e = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, n, z))
  const { length, center } = holeSpan({ point, normal: n, width, depth, box })
  const now = new Date().toISOString()
  return {
    id: uuidv4(),
    name,
    ...shapeFields(shapeId),
    isHole: true,
    holeFor: targetId,
    holeMargin: holeMargin(width),   // how far it pokes out of the surface
    position: { x: center.x, y: center.y, z: center.z },
    rotation: { x: e.x, y: e.y, z: e.z },
    scale: { x: width / 2, y: length / 2, z: width / 2 },
    color: '#111827',   // dark, so the see-through hole reads on any model
    material: 'standard',
    visible: true,
    metadata: { createdAt: now, updatedAt: now },
  }
}
