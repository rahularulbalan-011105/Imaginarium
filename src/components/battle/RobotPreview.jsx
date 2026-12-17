import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { objectManager } from '../../managers/ObjectManager.js'
import { robotHeading } from '../../combat/robotFront.js'
import { assemblyMembers } from '../../utils/robotAssembly.js'
import { useGameStore } from '../../stores/gameStore.js'
import { unpack } from '../../net/robotPayload.js'
import { createGeometry } from '../../utils/geometryFactory.js'
import { ensureModels, cloneModel } from '../../utils/modelLoader.js'
import { weaponById, WEAPON_PRESET_DIR } from '../../combat/weaponCatalogue.js'
import { partRole } from '../../combat/contactWeapons.js'
import { B } from './battleTheme.js'
import { makePlatform } from './stageFx.js'

const PRIMITIVE = /^(box|sphere|cylinder|cone|torus|tetrahedron|octahedron|dodecahedron|wedge|.*pyramid.*|.*prism.*|capsule)$/

// A friend's robot, from what their browser sent: shapes, not a picture.
export async function buildSent(robot) {
  const g = new THREE.Group(), byId = new Map(robot.parts.map(p => [p.id, p])), files = new Map(), own = []
  for (const raw of robot.parts) {
    const p = unpack(raw)
    let json = p.geometryJSON, obj = null
    const wid = p.weaponId || byId.get(p.weaponAssembly)?.weaponId, w = weaponById(wid)
    if (!json && p.type === 'csg' && w) {
      if (!files.has(wid)) files.set(wid, fetch(`${import.meta.env.BASE_URL}${WEAPON_PRESET_DIR}/${w.model.file}.json`).then(r => r.json()).catch(() => null))
      json = (await files.get(wid))?.objects.find(o => partRole(o) === partRole(p))?.geometryJSON
    }
    if (!json && !PRIMITIVE.test(p.type)) {
      const key = p.modelKey || p.type
      try { await ensureModels([key]); obj = cloneModel(key) } catch { /* drawn as a block */ }
    }
    if (!obj) {
      let geo = null
      try { geo = json ? new THREE.BufferGeometryLoader().parse(json) : PRIMITIVE.test(p.type) ? createGeometry(p.type) : null } catch { /* drawn as a block */ }
      geo ||= new THREE.BoxGeometry(1, 1, 1)
      const mat = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.5, metalness: 0.35 })
      own.push(geo, mat)
      obj = new THREE.Mesh(geo, mat)
    }
    obj.position.set(p.position.x, p.position.y, p.position.z)
    obj.rotation.set(p.rotation.x, p.rotation.y, p.rotation.z)
    obj.scale.multiply(new THREE.Vector3(p.scale.x, p.scale.y, p.scale.z))
    g.add(obj)
  }
  g.updateMatrixWorld(true)
  return { g, own }
}

// The editor's meshes for one robot, copied (geometry and materials shared).
export function copyRobot(robotId, group, box) {
  const riding = objectManager.attachedObjects
  for (const id of assemblyMembers(robotId)) {
    if (riding.has(id)) continue                 // drawn with its motor
    const m = objectManager.getMesh(id)
    if (!m) continue
    m.updateWorldMatrix(true, true)
    m.traverseVisible((c) => {
      if (!c.isMesh || !c.geometry || c.userData.isPinSphere || c.userData.isPinLabel || c.userData.isAttachMarker) return
      const copy = new THREE.Mesh(c.geometry, c.material)
      copy.matrixAutoUpdate = false
      copy.matrix.copy(c.matrixWorld)
      group.add(copy)
      c.geometry.computeBoundingBox()
      box.union(c.geometry.boundingBox.clone().applyMatrix4(c.matrixWorld))
    })
  }
}

// The way it will drive: an arrow on the floor and a FRONT tag, for a robot of radius r.
export function frontMarker(robotId, r, color, own) {
  const nose = robotHeading(robotId)
  if (!nose) return null
  const g = new THREE.Group()
  const L = r * 0.3, sh = new THREE.Shape([[-0.5, 0], [0.5, 0], [0, 1]].map(([x, y]) => new THREE.Vector2(x * L, y * L)))
  const ag = new THREE.ShapeGeometry(sh).rotateX(Math.PI / 2), am = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
  const arrow = new THREE.Mesh(ag, am)
  arrow.position.set(nose.axis.x, 0, nose.axis.z).multiplyScalar(r * 1.12).setY(r * 0.06)
  arrow.rotation.y = nose.yaw
  const cv = document.createElement('canvas'); cv.width = 160; cv.height = 56
  const cx = cv.getContext('2d')
  cx.fillStyle = color; cx.beginPath(); cx.roundRect(4, 4, 152, 48, 12); cx.fill()
  cx.fillStyle = '#1A0B02'; cx.font = 'bold 30px system-ui, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText('FRONT', 80, 30)
  const tt = new THREE.CanvasTexture(cv), sm = new THREE.SpriteMaterial({ map: tt, depthTest: false })
  const tag = new THREE.Sprite(sm)
  tag.scale.set(r * 0.42, r * 0.147, 1)
  tag.position.set(nose.axis.x, 0, nose.axis.z).multiplyScalar(r * 1.32).setY(r * 0.22)
  tag.renderOrder = 5
  own.push(ag, am, tt, sm)
  g.add(arrow, tag)
  return g
}

// The player's real robot on a turntable: the editor's own geometry and
// materials, drawn by a second small renderer that is thrown away on close.
export default function RobotPreview({ robotId = null, robot = null, color = B.orange, front = null, label = 'Your robot', duel = false }) {
  const host = useRef(null), angle = useRef(0.5)
  useEffect(() => {
    const el = host.current
    if (!el || (!robotId && !robot)) return
    let dead = false, stop = null
    ;(async () => {
    const sent = robot ? await buildSent(robot) : null
    if (dead) { sent?.own.forEach(x => x.dispose()); return }
    let renderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }) } catch { return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    el.appendChild(renderer.domElement)
    Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block' })

    const scene = new THREE.Scene(), inner = new THREE.Group(), box = new THREE.Box3(), own = []
    if (sent) { inner.add(sent.g); own.push(...sent.own); box.setFromObject(sent.g) }
    else copyRobot(robotId, inner, box)
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1))
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(1, box.getSize(new THREE.Vector3()).length() / 2)
    inner.position.set(-c.x, -box.min.y, -c.z)
    const turn = new THREE.Group()
    turn.add(inner)
    const mark = front && frontMarker(robotId, r, color, own)
    if (mark) turn.add(mark)
    const stage = makePlatform(r, new THREE.Color(color).getHex(), own, 0x2dd4bf)
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(3, 6, 4)
    const warm = new THREE.DirectionalLight(0xf97316, 1.6); warm.position.set(-5, 2, -3)
    const cool = new THREE.DirectionalLight(0x2dd4bf, 1.1); cool.position.set(5, 2, -4)
    scene.add(turn, stage.group, key, warm, cool, new THREE.HemisphereLight(0xdfe8ff, 0x20242a, 1.1))

    const cam = new THREE.PerspectiveCamera(34, 1, 0.1, r * 30)
    const size = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight)
      renderer.setSize(w, h, false)
      cam.aspect = w / h
      const d = (r * 1.35) / Math.sin((cam.fov * Math.PI) / 360) / Math.min(1, cam.aspect)
      cam.position.set(0, r * 0.4 + d * 0.36, d * 0.9)
      cam.lookAt(0, r * 0.32, 0)
      cam.updateProjectionMatrix()
    }
    size()
    const ro = new ResizeObserver(size); ro.observe(el)
    const still = useGameStore.getState().fx?.reducedMotion
    let raf = 0, last = performance.now()
    turn.rotation.y = angle.current
    const tick = (t) => {
      raf = requestAnimationFrame(tick)
      const dt = Math.min(0.05, Math.max(0, t - last) / 1000)
      if (!still) {
        if (duel) { turn.rotation.y = 0.5 + Math.sin(t / 1000 * 0.5) * 0.45; inner.position.y = -box.min.y + Math.sin(t / 1000 * 2) * r * 0.025 }   // sways toward the rival, hovers
        else turn.rotation.y += dt * 0.45
      }
      stage.update(dt, t / 1000, still)
      last = t
      angle.current = turn.rotation.y
      renderer.render(scene, cam)
    }
    raf = requestAnimationFrame(tick)
    stop = () => {
      cancelAnimationFrame(raf); ro.disconnect()
      own.forEach(x => x.dispose())
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()
    }
    if (dead) stop()
    })()
    return () => { dead = true; stop?.() }
  }, [robotId, robot, front, duel])   // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={host} style={{ position: 'absolute', inset: 0 }} aria-label={label} role="img" />
}
