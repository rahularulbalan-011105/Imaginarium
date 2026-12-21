import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// The people round The Cage. Each is about 2.4 units tall, standing at y = 0 and
// facing +z. Built once, drawn as instances: legs, shirt with arms, skin, hair.

const at = (g, x, y, z, rx = 0, rz = 0) => g.rotateX(rx).rotateZ(rz).translate(x, y, z)

function build(own, pose) {
  const limb = (r, l) => new THREE.CapsuleGeometry(r, l, 2, 6)
  const legs = mergeGeometries([at(limb(0.13, 0.78), -0.16, 0.53, 0), at(limb(0.13, 0.78), 0.16, 0.53, 0), at(new THREE.BoxGeometry(0.22, 0.12, 0.42), -0.17, 0.06, 0.08), at(new THREE.BoxGeometry(0.22, 0.12, 0.42), 0.17, 0.06, 0.08)])
  const torso = new THREE.CapsuleGeometry(0.29, 0.5, 3, 10).scale(1.12, 1, 0.72)
  // [upper arm], [forearm], hand — for the two sides
  const arms = {
    down: s => [at(limb(0.095, 0.4), s * 0.42, 1.5, 0, 0, s * 0.18), at(limb(0.08, 0.38), s * 0.49, 1.13, 0.1, -0.45, s * 0.05)],
    crossed: s => [at(limb(0.095, 0.38), s * 0.4, 1.48, 0.06, -0.3, s * 0.15), at(limb(0.08, 0.38), s * 0.1, 1.33, 0.3, 0, s * 1.4)],
    cheer: s => [at(limb(0.095, 0.4), s * 0.47, 1.95, 0, 0, -s * 0.45), at(limb(0.08, 0.38), s * 0.56, 2.38, 0.05, 0, s * 0.05)],
  }[pose]
  const hands = { down: s => [s * 0.5, 0.88, 0.23], crossed: s => [-s * 0.14, 1.37, 0.33], cheer: s => [s * 0.55, 2.68, 0.06] }[pose]
  const shirt = mergeGeometries([at(torso, 0, 1.42, 0), ...arms(-1), ...arms(1)])
  const skin = mergeGeometries([
    new THREE.SphereGeometry(0.2, 12, 10).scale(0.92, 1.15, 1).translate(0, 2.2, 0), new THREE.CylinderGeometry(0.09, 0.1, 0.18, 8).translate(0, 1.95, 0),
    ...[-1, 1].map(s => new THREE.SphereGeometry(0.085, 6, 5).translate(...hands(s))),
  ])
  const hair = new THREE.SphereGeometry(0.215, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.95, 1.12, 1.03).rotateX(-0.28).translate(0, 2.23, -0.02)
  return [legs, shirt, skin, hair].map(own)
}

/** Returns add(list, parent, opts): list = [x, y, z, yaw]; shirts = colours to pick from. */
export function makeCrowd({ own, std, rand, scale }) {
  const poses = {}, mat = std({ roughness: 0.88, metalness: 0 }), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), col = new THREE.Color()
  const pick = (a) => a[Math.floor(rand() * a.length)]
  const SKIN = [0xd9a984, 0x9a6543, 0xe8c3a3, 0x6d452e, 0xb98058], HAIR = [0x17120f, 0x2b1c12, 0x4a3018, 0x0d0d0f, 0x8a6a3c], TROUSERS = [0x14161b, 0x1b2230, 0x24262b]
  return (list, parent, shirts, lively = 0.16) => {
    const by = { down: [], crossed: [], cheer: [] }
    for (const p of list) { const x = rand(); by[x < lively ? 'cheer' : x < 0.6 ? 'crossed' : 'down'].push(p) }
    for (const [pose, some] of Object.entries(by)) {
      if (!some.length) continue
      const parts = (poses[pose] ||= build(own, pose)).map(g => { const m = new THREE.InstancedMesh(g, mat, some.length); m.frustumCulled = false; parent.add(m); return m })
      some.forEach(([x, y, z, yaw], i) => {
        const k = scale * (0.93 + rand() * 0.14)
        M.compose(P.set(x, y, z), Q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw + (rand() - 0.5) * 0.7), S.set(k, k, k))
        const colours = [pick(TROUSERS), pick(shirts), pick(SKIN), pick(HAIR)]
        parts.forEach((m, j) => { m.setMatrixAt(i, M); m.setColorAt(i, col.setHex(colours[j])) })
      })
    }
  }
}
