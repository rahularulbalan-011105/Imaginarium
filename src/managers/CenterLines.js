import * as THREE from 'three'
import { sceneManager } from './SceneManager.js'
import { objectManager } from './ObjectManager.js'
import { handlesManager } from './HandlesManager.js'
import { alignmentManager, visibleMeshBox } from './AlignmentManager.js'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'

// Center axes: lines through the middle of a part (red = X, green = Y, blue = Z)
// with a dot at the center, drawn on top of the shapes.
//   PRIMARY (the selected part)  — solid lines, dark dot.
//   SECONDARY (the other parts you line it up with) — dashed lines, orange dot:
//   any further selected parts, and while dragging the parts nearest to it.
// Drawing only: nothing is moved or saved.

const AXES = ['x', 'y', 'z']
const AXIS_COLORS = { x: 0xef4444, y: 0x16a34a, z: 0x2563eb }
const PRIMARY_DOT = 0x111827
const SECONDARY_DOT = 0xf97316
const MAX_MARKS = 64          // selected parts + drag targets
const MAX_TARGETS = 6         // nearest drag targets shown (more would bury the view)

/** Line segments through a box's center: [{ axis, from, to }]. Each line sticks
 *  out past the part by an amount that follows its size ALONG THAT AXIS, so a
 *  flat part (a circuit board) doesn't get a tall vertical line. */
export function centerAxes(box, overhang = 0.6) {
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  return AXES.map((axis) => {
    const from = center.clone(), to = center.clone()
    const extra = overhang + size[axis] * 0.12
    from[axis] = box.min[axis] - extra
    to[axis] = box.max[axis] + extra
    return { axis, from, to }
  })
}

const dynamic = (count) => new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage)

// A preallocated line set that is refilled every frame.
function lineSet(Material, options) {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', dynamic(MAX_MARKS * 6))
  geo.setAttribute('color', dynamic(MAX_MARKS * 6))
  // Distance along each segment — what the dashed material cuts its dashes from.
  geo.setAttribute('lineDistance', new THREE.Float32BufferAttribute(new Float32Array(MAX_MARKS * 6), 1).setUsage(THREE.DynamicDrawUsage))
  return new THREE.LineSegments(geo, new Material(options))
}

// Round with a white edge, like the dots HandlesManager draws.
function roundDots(material) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float r = length(gl_PointCoord - 0.5);
      if (r > 0.5) discard;
      if (r > 0.37) diffuseColor.rgb = vec3(1.0);`)
  }
  return material
}

class CenterLines {
  init(scene) {
    this.scene = scene
    const dotGeo = new THREE.BufferGeometry()
    dotGeo.setAttribute('position', dynamic(MAX_MARKS))
    dotGeo.setAttribute('color', dynamic(MAX_MARKS))
    const look = { vertexColors: true, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false }
    this.solid = lineSet(THREE.LineBasicMaterial, { ...look, opacity: 0.95 })
    this.dashed = lineSet(THREE.LineDashedMaterial, { ...look, opacity: 0.9, dashSize: 0.22, gapSize: 0.14 })
    this.dots = new THREE.Points(dotGeo, roundDots(new THREE.PointsMaterial({ ...look, size: 20, sizeAttenuation: false })))
    this.group = new THREE.Group()
    this.group.name = 'center-lines'
    this.group.userData.isGuide = true
    // Primary lines paint last, so they stay on top when two axes coincide.
    for (const [i, o] of [this.dashed, this.solid, this.dots].entries()) {
      o.frustumCulled = false          // the buffers change every frame
      o.renderOrder = 996 + i
      o.raycast = () => {}             // never selectable
      o.geometry.setDrawRange(0, 0)
      this.group.add(o)
    }
    // A group's order counts first: the dots paint over the move arrows and rings.
    const top = new THREE.Group()
    top.renderOrder = 1
    top.add(this.dots)
    this.group.add(top)
    scene.add(this.group)
    // Place the lines just before each paint, so they follow every kind of move.
    const prev = scene.onBeforeRender
    scene.onBeforeRender = (...args) => { prev?.apply(scene, args); this.update() }
    this._unsubscribe = useUiStore.subscribe((s, p) => { if (s.centerLines !== p.centerLines) sceneManager.requestRender(200, true) })
  }

  update() {
    if (!this.group) return
    const ui = useUiStore.getState()
    const count = new Map([[this.solid, 0], [this.dashed, 0]])
    let d = 0
    const dotPos = this.dots.geometry.attributes.position, dotCol = this.dots.geometry.attributes.color
    const color = new THREE.Color()
    // One part's three axes + center dot.
    const mark = (box, set, dotColor) => {
      if (d >= MAX_MARKS || box.isEmpty()) return
      const { position, color: tint, lineDistance } = set.geometry.attributes
      let v = count.get(set)
      for (const { axis, from, to } of centerAxes(box)) {
        color.setHex(AXIS_COLORS[axis])
        for (const p of [from, to]) {
          position.setXYZ(v, p.x, p.y, p.z); tint.setXYZ(v, color.r, color.g, color.b)
          lineDistance.setX(v, p === from ? 0 : from.distanceTo(to)); v++
        }
      }
      count.set(set, v)
      // Handles with their own dot in the middle: two would look like two controls.
      // While attaching it would cover the spot being picked.
      if (dotColor === PRIMARY_DOT && (handlesManager.hasDot || ui.surfaceToolActive)) return
      const c = box.getCenter(new THREE.Vector3())
      color.setHex(dotColor)
      dotPos.setXYZ(d, c.x, c.y, c.z); dotCol.setXYZ(d, color.r, color.g, color.b); d++
    }

    if (ui.centerLines && !ui.simActive) {
      const state = useSceneStore.getState()
      const selected = new Set()
      let primary = null                     // center of the primary part
      selectedIdsOf(state).forEach((id, i) => {
        if (state.objects.find((o) => o.id === id)?.visible === false) return
        const mesh = objectManager.getMesh(id)
        if (!mesh?.parent) return
        selected.add(mesh.uuid)
        const box = visibleMeshBox(mesh)
        if (i === 0) primary = box.getCenter(new THREE.Vector3())
        mark(box, i === 0 ? this.solid : this.dashed, i === 0 ? PRIMARY_DOT : SECONDARY_DOT)
      })
      const targets = alignmentManager.targets().filter((t) => !selected.has(t.id))
      if (primary) targets.sort((a, b) => a.center.distanceToSquared(primary) - b.center.distanceToSquared(primary))
      const box = new THREE.Box3()
      for (const t of targets.slice(0, MAX_TARGETS)) mark(box.set(t.min, t.max), this.dashed, SECONDARY_DOT)
    }

    for (const [set, v] of count) {
      set.geometry.setDrawRange(0, v)
      for (const a of Object.values(set.geometry.attributes)) a.needsUpdate = true
    }
    this.dots.geometry.setDrawRange(0, d)
    dotPos.needsUpdate = dotCol.needsUpdate = true
  }

  dispose() {
    this._unsubscribe?.()
    if (!this.group) return
    this.scene?.remove(this.group)
    for (const o of [this.solid, this.dashed, this.dots]) { o.geometry.dispose(); o.material.dispose() }
    this.group = null
  }
}

export const centerLines = new CenterLines()
