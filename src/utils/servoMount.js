// Servo mounts: fix any number of servos (or motors) onto ONE part — a chassis
// carrying four leg servos, an arm link carrying the next joint's servo.
//
// A mount is an ordinary rigid bond (rigidStore) with parent = the part and
// child = the servo, flagged kind: 'mount'. Bonds already follow their parent
// every frame (also when the part rides another servo's horn), save/load, undo
// and the articulated-physics graph — so a mount needs no new machinery.
//
// Pure data rules only (no three.js), so they are unit-testable.

export const MOUNTABLE_TYPES = new Set(['servo', 'servo_cr', 'motor', 'motor_bo', 'motor_dc', 'motor_enc', 'stepper'])

// Parts that can carry servos: anything that isn't itself electronics. A
// gripper is electronics but a claw is a jaw, not a bracket — no mounts on it.
const ELECTRONIC_TYPES = new Set([
  ...MOUNTABLE_TYPES, 'arduino', 'subo', 'esp32', 'led', 'uln2003', 'pca9685', 'gripper', 'l298n',
  'ultrasonic', 'ir_sensor', 'gas_sensor', 'oled', 'buzzer', 'ldr_sensor', 'dht11', 'color_sensor',
])

export function canCarryMounts(obj) {
  return !!obj && !ELECTRONIC_TYPES.has(obj.type) && obj.type !== 'field' && !String(obj.type).startsWith('weapon_')
}

// Everything that moves with `rootId`: parts on its shaft/horn (attachments)
// and its bond children, recursively.
export function descendantsOf(rootId, bonds, attachments) {
  const kids = new Map()
  const add = (p, c) => { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(c) }
  for (const b of bonds) add(b.parentId, b.childId)
  for (const [childId, hostId] of Object.entries(attachments ?? {})) add(hostId, childId)
  const out = new Set()
  const stack = [rootId]
  while (stack.length) {
    const id = stack.pop()
    for (const c of kids.get(id) ?? []) if (!out.has(c)) { out.add(c); stack.push(c) }
  }
  return out
}

/**
 * Why `servo` can't be mounted on `part` right now, or null when it can.
 * bonds: array of bond records; attachments: { objectId: shaftId }.
 */
export function mountBlocker(part, servo, bonds, attachments) {
  if (!part || !servo) return 'missing'
  if (!canCarryMounts(part)) return 'not-a-part'
  if (!MOUNTABLE_TYPES.has(servo.type)) return 'not-a-servo'
  const parentBond = bonds.find(b => b.childId === servo.id)
  if (parentBond?.parentId === part.id) return 'already-here'
  // Mounting a servo on a part that the servo itself moves would weld its own
  // horn to its body: the joint could never turn.
  if (descendantsOf(servo.id, bonds, attachments).has(part.id)) return 'drives-this-part'
  if (attachments?.[servo.id]) return 'on-a-shaft'
  if (parentBond) return 'mounted-elsewhere'
  return null
}

export const MOUNT_BLOCKER_TEXT = {
  'on-a-shaft':        'sits on a horn/shaft',
  'mounted-elsewhere': 'already mounted on another part',
  'drives-this-part':  'it moves this part',
}

/** Servos/motors on `part` (bond children), in bond order. */
export function mountedOn(partId, objects, bonds) {
  const byId = new Map(objects.map(o => [o.id, o]))
  return bonds
    .filter(b => b.parentId === partId && MOUNTABLE_TYPES.has(byId.get(b.childId)?.type))
    .map(b => ({ bond: b, servo: byId.get(b.childId) }))
}

/** Every servo/motor in the scene with whether it can be mounted on `part`. */
export function mountCandidates(part, objects, bonds, attachments) {
  return objects
    .filter(o => MOUNTABLE_TYPES.has(o.type) && o.id !== part?.id)
    .map(servo => ({ servo, blocker: mountBlocker(part, servo, bonds, attachments) }))
    .filter(c => c.blocker !== 'already-here')
}
