import * as THREE from 'three'

// Where each part really sits. A bonded part is placed by its bond (child =
// parent × relativeMatrix, applied parents first) exactly as the editor's bond
// pass does, so a robot sent with stale stored poses (an older tab) still
// shows its plates and wheels on the robot. Parts riding a motor are left as
// sent: their pose is the live one. Idempotent for poses that are already live.
export function settledPoses(robot) {
  const pose = new Map(robot.parts.map(p => [p.id, { position: { ...p.position }, rotation: { ...p.rotation }, scale: p.scale }]))
  const riders = robot.attachments || {}
  const bonds = (robot.bonds || []).filter(b => Array.isArray(b.relativeMatrix) && b.relativeMatrix.length === 16 && pose.has(b.parentId) && pose.has(b.childId) && !riders[b.childId])
  const parentOf = new Map(bonds.map(b => [b.childId, b.parentId]))
  const depth = (id) => { let d = 0, cur = id; const seen = new Set(); while (parentOf.has(cur) && !seen.has(cur)) { seen.add(cur); cur = parentOf.get(cur); d++ } return d }
  const M = new THREE.Matrix4(), R = new THREE.Matrix4(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), e = new THREE.Euler()
  for (const b of bonds.sort((a, c) => depth(a.parentId) - depth(c.parentId))) {
    const pp = pose.get(b.parentId), cp = pose.get(b.childId)
    M.compose(pos.set(pp.position.x, pp.position.y, pp.position.z), q.setFromEuler(e.set(pp.rotation.x, pp.rotation.y, pp.rotation.z)), sc.set(pp.scale.x, pp.scale.y, pp.scale.z))
    M.multiply(R.fromArray(b.relativeMatrix)).decompose(pos, q, sc)
    if (![pos.x, pos.y, pos.z, q.x, q.y, q.z, q.w].every(Number.isFinite)) continue
    e.setFromQuaternion(q)
    cp.position = { x: pos.x, y: pos.y, z: pos.z }
    cp.rotation = { x: e.x, y: e.y, z: e.z }
  }
  return pose
}
