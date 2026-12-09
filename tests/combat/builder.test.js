import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { sideOfHit, SIDES, ARMOR_MATERIALS, BARE_RESIST } from '../../src/combat/armorSides.js'
import { WHEEL_SIZES, WHEEL_TREADS, WHEEL_GEARS, wheelOf, wheelMultipliers } from '../../src/combat/wheelSpec.js'
import { pointsForPart, DEFAULT_BUDGET } from '../../src/combat/buildBudget.js'
import { createGeometry } from '../../src/utils/geometryFactory.js'

// The robot frame: local +Z is the declared front. A quaternion of yaw `y`
// turns the robot; the side a hit lands on must turn with it.
const yaw = (rad) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rad)
const dir = (x, y, z) => ({ x, y, z })

describe('directional armour — which side was hit', () => {
  // A shot TRAVELLING in a direction strikes the face pointing back at it:
  // something flying along -Z hits the front of a robot facing +Z.
  it.each([
    ['from ahead  (travelling -Z)', dir(0, 0, -1), 'front'],
    ['from behind (travelling +Z)', dir(0, 0, 1), 'rear'],
    ['from the robot’s left   (travelling -X)', dir(-1, 0, 0), 'left'],
    ['from the robot’s right  (travelling +X)', dir(1, 0, 0), 'right'],
    ['from straight above', dir(0, -1, 0), 'top'],
  ])('%s', (_label, d, expected) => {
    expect(sideOfHit(yaw(0), d)).toBe(expected)
  })

  it('turns with the robot: spun 180°, a shot from world -Z now hits the rear', () => {
    expect(sideOfHit(yaw(0), dir(0, 0, -1))).toBe('front')
    expect(sideOfHit(yaw(Math.PI), dir(0, 0, -1))).toBe('rear')
    expect(sideOfHit(yaw(Math.PI / 2), dir(0, 0, -1))).toBe('right')
  })

  // A shallow downward shot is a hit on the flank, not on the roof — otherwise
  // every shot from a slightly raised gun would count as top armour.
  it('a glancing downward shot counts as the side it came from, not the top', () => {
    const shallow = new THREE.Vector3(0, -0.3, -1).normalize()
    expect(sideOfHit(yaw(0), shallow)).toBe('front')
    const steep = new THREE.Vector3(0, -1, -0.2).normalize()
    expect(sideOfHit(yaw(0), steep)).toBe('top')
  })

  it('returns null without a direction, so the funnel falls back to undirected damage', () => {
    expect(sideOfHit(yaw(0), null)).toBe(null)
    expect(sideOfHit(null, dir(0, 0, -1))).toBe(null)
    expect(sideOfHit(yaw(0), dir(0, 0, 0))).toBe(null)
  })

  it('every side is reachable from some direction', () => {
    const hit = new Set(SIDES.map(() => null))
    for (const d of [dir(0, 0, -1), dir(0, 0, 1), dir(-1, 0, 0), dir(1, 0, 0), dir(0, -1, 0)]) hit.add(sideOfHit(yaw(0), d))
    for (const s of SIDES) expect(hit.has(s)).toBe(true)
  })
})

describe('armour materials', () => {
  // The heavy plate is keyed `iron` since the build-material registry landed;
  // `steel` remains a valid legacy value that resolves to it.
  it('are ordered: iron stops most, plastic least, bare stops nothing', () => {
    expect(ARMOR_MATERIALS.iron.resist).toBeLessThan(ARMOR_MATERIALS.aluminium.resist)
    expect(ARMOR_MATERIALS.aluminium.resist).toBeLessThan(ARMOR_MATERIALS.plastic.resist)
    expect(ARMOR_MATERIALS.plastic.resist).toBeLessThan(BARE_RESIST)
  })

  // Protection has to cost something, or iron is a free win.
  it('are a real trade: tougher armour is denser, so it weighs more', () => {
    expect(ARMOR_MATERIALS.iron.density).toBeGreaterThan(ARMOR_MATERIALS.aluminium.density)
    expect(ARMOR_MATERIALS.aluminium.density).toBeGreaterThan(ARMOR_MATERIALS.plastic.density)
  })
})

describe('wheels and gearing', () => {
  it('fills in defaults, and ignores values that are not in the tables', () => {
    expect(wheelOf(null)).toEqual({ size: 'medium', tread: 'standard', gear: 'balanced' })
    expect(wheelOf({ wheel: { size: 'enormous', tread: 'slick', gear: null } }))
      .toEqual({ size: 'medium', tread: 'slick', gear: 'balanced' })
  })

  it('a default wheel changes nothing — existing robots drive as they did', () => {
    const m = wheelMultipliers({})
    expect(m.speed).toBeCloseTo(1, 5)
    expect(m.accel).toBeCloseTo(1, 5)
    expect(m.turn).toBeCloseTo(1, 5)
  })

  // The point of gearing: you cannot have both.
  it('speed gearing trades away acceleration, and torque trades away speed', () => {
    const fast = wheelMultipliers({ wheel: { gear: 'speed' } })
    const slow = wheelMultipliers({ wheel: { gear: 'torque' } })
    expect(fast.speed).toBeGreaterThan(1); expect(fast.accel).toBeLessThan(1)
    expect(slow.speed).toBeLessThan(1);    expect(slow.accel).toBeGreaterThan(1)
  })

  it('big wheels are faster but slower to get going', () => {
    const big = wheelMultipliers({ wheel: { size: 'large' } })
    const small = wheelMultipliers({ wheel: { size: 'small' } })
    expect(big.speed).toBeGreaterThan(small.speed)
    expect(big.accel).toBeLessThan(small.accel)
  })

  it('grip decides how much of the gearing reaches the floor', () => {
    const slick = wheelMultipliers({ wheel: { gear: 'speed', tread: 'slick' } })
    const grippy = wheelMultipliers({ wheel: { gear: 'speed', tread: 'grip' } })
    expect(grippy.accel).toBeGreaterThan(slick.accel)
    expect(grippy.turn).toBeGreaterThan(slick.turn)
    // Grip does not make you faster in a straight line, only quicker to get there.
    expect(grippy.speed).toBeCloseTo(slick.speed, 5)
  })

  it('every table entry is usable', () => {
    for (const t of [WHEEL_SIZES, WHEEL_TREADS, WHEEL_GEARS]) {
      for (const [key, v] of Object.entries(t)) { expect(v.key).toBe(key); expect(v.label).toBeTruthy() }
    }
  })
})

describe('build budget', () => {
  it('prices weapons far above ordinary parts, so points measure firepower', () => {
    const plate = pointsForPart({ type: 'box' })
    for (const w of ['weapon_autocannon', 'weapon_shotgun', 'weapon_rocket', 'weapon_flame']) {
      expect(pointsForPart({ type: w })).toBeGreaterThan(plate * 10)
    }
  })

  it('an unknown weapon still costs points rather than being free', () => {
    expect(pointsForPart({ type: 'weapon_mystery' })).toBeGreaterThan(0)
  })

  it('has caps that let a real robot exist', () => {
    expect(DEFAULT_BUDGET.massKg).toBeGreaterThan(1)
    expect(DEFAULT_BUDGET.points).toBeGreaterThan(pointsForPart({ type: 'weapon_rocket' }))
  })
})

describe('wedge chassis geometry', () => {
  // Mass comes from a signed-volume integral over the mesh, so a wedge that is
  // not a closed solid would weigh nonsense.
  it('is a closed solid of exactly half a 2x2x2 box', () => {
    const g = createGeometry('wedge')
    const pos = g.attributes.position

    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), cr = new THREE.Vector3()
    let vol = 0
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2)
      vol += a.dot(cr.crossVectors(b, c))
    }
    expect(Math.abs(vol) / 6).toBeCloseTo(4, 5)       // half of the 8 su³ box

    // Closed manifold. The faces carry their own vertices (flat shading), so
    // edges are matched by POSITION rather than by shared index.
    const key = (i) => `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`
    const edges = new Map()
    for (let i = 0; i < pos.count; i += 3) {
      const t = [key(i), key(i + 1), key(i + 2)]
      for (let k = 0; k < 3; k++) {
        const p = t[k], q = t[(k + 1) % 3]
        const e = p < q ? `${p}|${q}` : `${q}|${p}`
        edges.set(e, (edges.get(e) || 0) + 1)
      }
    }
    expect([...edges.values()].every(n => n === 2)).toBe(true)
    g.dispose()
  })

  // Smooth-averaged normals light a faceted solid wrongly, and a missing uv
  // makes three-bvh-csg refuse every boolean against it. Both were real bugs.
  it('is flat-shaded and carries the attributes CSG needs', () => {
    const g = createGeometry('wedge')
    expect(g.attributes.uv).toBeTruthy()
    expect(g.attributes.normal).toBeTruthy()

    const n = g.attributes.normal
    const distinct = new Set()
    for (let i = 0; i < n.count; i++) distinct.add([n.getX(i), n.getY(i), n.getZ(i)].map(v => v.toFixed(3)).join(','))
    // Five faces: bottom, back, slope, and the two side triangles.
    expect(distinct.size).toBe(5)
    expect(distinct.has('0.000,-1.000,0.000')).toBe(true)   // bottom sits flat
    expect(distinct.has('0.000,0.000,-1.000')).toBe(true)   // square rear
    g.dispose()
  })

  // The editor's wedge (utils/shapes3d.js) slopes along X; the Wedge chassis
  // button sets its front to +X so the low end leads.
  it('slopes from a full-height rear to a floor-level nose', () => {
    const g = createGeometry('wedge')
    const pos = g.attributes.position
    let rearTop = -Infinity, frontTop = -Infinity
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i), x = pos.getX(i)
      if (x < -0.5) rearTop = Math.max(rearTop, y)
      if (x > 0.5) frontTop = Math.max(frontTop, y)
    }
    expect(rearTop).toBeCloseTo(1, 6)
    expect(frontTop).toBeCloseTo(-1, 6)   // the nose is on the floor
    g.dispose()
  })
})
