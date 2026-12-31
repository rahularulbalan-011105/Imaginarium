import { describe, it, expect } from 'vitest'
import {
  BUILD_MATERIALS, BUILD_MATERIAL_KEYS, DEFAULT_BUILD_MATERIAL,
  buildMaterial, buildMaterialOf, effectiveBuildMaterial,
  materialSelectable, materialPatch,
} from '../../src/combat/buildMaterials.js'
import { ARMOR_MATERIALS, armorMaterialOf } from '../../src/combat/armorSides.js'
import { MATERIALS } from '../../src/managers/physics/robotics/materials.js'
import { getMass } from '../../src/managers/physics/MassCalculator.js'

describe('build material registry', () => {
  it('offers exactly the three the spec asks for', () => {
    expect(BUILD_MATERIAL_KEYS).toEqual(['plastic', 'aluminium', 'iron'])
  })

  it('uses the specified reference densities', () => {
    expect(BUILD_MATERIALS.plastic.density).toBe(1050)
    expect(BUILD_MATERIALS.aluminium.density).toBe(2700)
    expect(BUILD_MATERIALS.iron.density).toBe(7850)
  })

  // The whole reason this module exists. armorSides.js used to restate density
  // with a comment saying it "must match robotics/materials.js" — an agreement
  // that holds until someone edits one of the two.
  it('derives density from the physics registry, never restating it', () => {
    for (const k of BUILD_MATERIAL_KEYS) {
      expect(BUILD_MATERIALS[k].density, k).toBe(MATERIALS[k].density)
      expect(ARMOR_MATERIALS[k].density, k).toBe(MATERIALS[k].density)
    }
  })

  it('makes a plate weigh the same to the mass calculator as the builder claims', () => {
    const scale = { x: 2, y: 2, z: 2 }
    const plastic = getMass('box', scale, 'plastic')
    const iron = getMass('box', scale, 'iron')
    // Same volume, so the mass ratio must be exactly the density ratio.
    expect(iron / plastic).toBeCloseTo(BUILD_MATERIALS.iron.density / BUILD_MATERIALS.plastic.density, 4)
  })

  it('orders every gameplay coefficient plastic < aluminium < iron', () => {
    const P = BUILD_MATERIALS.plastic, A = BUILD_MATERIALS.aluminium, I = BUILD_MATERIALS.iron
    for (const f of ['density', 'durability', 'impactResist', 'attachStrength', 'deformResist']) {
      expect(P[f], f).toBeLessThan(A[f])
      expect(A[f], f).toBeLessThan(I[f])
    }
  })

  // Spec §5: "Do not hardcode movement speed based on material." Movement must
  // emerge from mass, torque and traction, so a heavy robot with strong motors
  // can out-drive a light one with weak motors.
  it('never carries a speed or acceleration figure', () => {
    for (const k of BUILD_MATERIAL_KEYS) {
      const keys = Object.keys(BUILD_MATERIALS[k])
      expect(keys.some(x => /speed|accel|velocity|torque/i.test(x)), k).toBe(false)
    }
  })

  it('separates physical material from cosmetic colour', () => {
    // The patch touches ONLY physics.material — never `color` or `material`
    // (the render material), so a player's paint survives a material change.
    const obj = { type: 'box', color: '#ff0000', material: 'metallic', physics: { mass: 4 } }
    const patch = materialPatch(obj, 'iron')
    expect(patch.physics.material).toBe('iron')
    expect(patch.physics.mass).toBe(4)        // other physics fields preserved
    expect(patch).not.toHaveProperty('color')
    expect(Object.keys(patch)).toEqual(['physics'])
  })

  it('clears cleanly back to no material', () => {
    const obj = { physics: { material: 'iron' } }
    expect(materialPatch(obj, null).physics).toBeUndefined()
  })

  it('ignores an unknown material rather than storing it', () => {
    expect(materialPatch({}, 'unobtainium').physics).toBeUndefined()
  })
})

describe('backward compatibility', () => {
  // Projects saved before `iron` existed used `steel`. Dropping it would make
  // old robots' armour silently vanish.
  it('still reads a legacy steel plate, as iron', () => {
    expect(buildMaterial('steel').key).toBe('iron')
    expect(buildMaterialOf({ physics: { material: 'steel' } }).key).toBe('iron')
    expect(armorMaterialOf({ physics: { material: 'steel' } })).toBe('iron')
  })

  it('leaves steel in the physics registry so old files keep their mass', () => {
    expect(MATERIALS.steel?.density).toBeGreaterThan(0)
  })

  it('treats a part with no material as the default, not as nothing', () => {
    expect(buildMaterialOf({})).toBe(null)                       // nothing CHOSEN
    expect(effectiveBuildMaterial({}).key).toBe(DEFAULT_BUILD_MATERIAL)   // but it behaves as this
  })
})

describe('which parts may change material', () => {
  it('allows the structural shapes people build chassis and armour from', () => {
    for (const t of ['box', 'cylinder', 'sphere', 'wedge', 'csg', 'model', 'text', 'gear', 'bolt',
                     'servo', 'servo_cr', 'motor_bo', 'motor_dc', 'motor_enc']) {   // motors: housing material (mass only)
      expect(materialSelectable(t), t).toBe(true)
    }
  })

  // Spec §6: an "aluminium Arduino" is meaningless, and a plastic battery is a
  // weight loophole rather than a design choice.
  it('refuses components with a fixed physical definition', () => {
    for (const t of ['arduino', 'subo', 'esp32', 'led',
                     'ultrasonic', 'ir_sensor', 'oled', 'buzzer', 'weapon_autocannon', 'weapon_flame']) {
      expect(materialSelectable(t), t).toBe(false)
    }
  })

  it('refuses nothing at all rather than crashing', () => {
    expect(materialSelectable(null)).toBe(false)
    expect(materialSelectable(undefined)).toBe(false)
    expect(materialSelectable({})).toBe(false)
  })
})

describe('armour resistance follows the material', () => {
  it('makes a tougher material stop more of a hit', () => {
    expect(ARMOR_MATERIALS.iron.resist).toBeLessThan(ARMOR_MATERIALS.aluminium.resist)
    expect(ARMOR_MATERIALS.aluminium.resist).toBeLessThan(ARMOR_MATERIALS.plastic.resist)
  })

  // No material may be immune, or the counter to iron is "nothing".
  it('never makes any material immune', () => {
    for (const k of BUILD_MATERIAL_KEYS) {
      expect(ARMOR_MATERIALS[k].resist).toBeGreaterThan(0.2)
      expect(ARMOR_MATERIALS[k].resist).toBeLessThanOrEqual(1)
    }
  })
})
