import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { MeshDeformer } from '../../src/managers/arena/MeshDeformer.js'
import { DMG_MAX, KIND } from '../../src/managers/arena/damageShader.js'

// A battle part as RobotDamageView hands it to MeshDeformer.
function makePart(material = 'aluminium', { color = 0x22c55e, metalness = 0.1, scale = [1, 1, 1] } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color, metalness, roughness: 0.5 })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 4), mat)
  mesh.scale.set(...scale)
  const root = new THREE.Group(); root.add(mesh); root.updateMatrixWorld(true)
  return { part: { id: 'p1', _robotId: 'r1', mesh, meshes: [mesh], material, size: new THREE.Vector3(4 * scale[0], scale[1], 4 * scale[2]), damage: 0, cap: 100 }, mesh, mat, geo: mesh.geometry }
}
const top = (x = 0, z = 0) => new THREE.Vector3(x, 0.5, z)
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0)

describe('surface damage in the part\'s own material', () => {
  it('draws with a battle COPY of the material; the original is never touched and comes back', () => {
    const { part, mesh, mat, geo } = makePart()
    const d = new MeshDeformer()
    d.adopt(part)
    expect(mesh.material).not.toBe(mat)
    expect(mesh.material.userData.battleDamage).toBe(true)
    expect(mat.onBeforeCompile.toString()).not.toContain('dmgEval')          // the editor's material is untouched
    d.hit(part, { point: top(), normal: UP, dir: DOWN, frac: 0.1, family: 'striker', rank: 3, key: 'a' }, 1)
    d.update(2)
    expect(mesh.geometry).not.toBe(geo)                                      // dented on its own geometry copy
    d.clear()
    expect(mesh.material).toBe(mat)
    expect(mesh.geometry).toBe(geo)
  })

  it('a heavy hit leaves a real dent (moved vertices) and its shading feature', () => {
    const { part, mesh } = makePart()
    const d = new MeshDeformer()
    d.adopt(part)
    d.hit(part, { point: top(), normal: UP, dir: DOWN, frac: 0.12, family: 'striker', rank: 3, key: 'a' }, 1)
    d.update(3)
    const marks = d.marks('r1')
    expect(marks.some(m => m.kind === 'dent' && m.reach > 0)).toBe(true)
    const P = mesh.geometry.attributes.position
    let minY = Infinity
    for (let i = 0; i < P.count; i++) if (Math.abs(P.getX(i)) < 0.3 && Math.abs(P.getZ(i)) < 0.3) minY = Math.min(minY, P.getY(i))
    expect(minY).toBeLessThan(0.5 - 1e-3)
  })

  it('cracks, scrapes and craters are permanent, and grow instead of stacking', () => {
    const { part } = makePart('plastic')
    const d = new MeshDeformer()
    d.adopt(part)
    d.mark(part, top(0.5, 0.5), UP, 'bullet', 0.34, 1)
    d.mark(part, top(0.52, 0.5), UP, 'bullet', 0.34, 2)                    // same spot: the crater deepens
    d.scratch(part, { point: top(-1, 0), normal: UP, dir: new THREE.Vector3(1, 0, 0), frac: 0.02, key: 's' }, 3)
    d.scratch(part, { point: top(-1, 0.05), normal: UP, dir: new THREE.Vector3(1, 0, 0), frac: 0.02, key: 's2' }, 4)
    d.update(5)
    const m = d.marks('r1')
    expect(m.filter(x => x.kind === 'pit')).toHaveLength(1)
    expect(m.find(x => x.kind === 'pit').hits).toBe(2)
    expect(m.filter(x => x.kind === 'scratch')).toHaveLength(1)
    d.update(500)                                                              // much later: still there
    expect(d.marks('r1').every(x => x.visible)).toBe(true)
  })

  it('a full mesh consolidates instead of dropping damage', () => {
    const { part } = makePart('iron')
    const d = new MeshDeformer()
    d.adopt(part)
    for (let i = 0; i < 40; i++) d.mark(part, top(-1.8 + (i % 8) * 0.5, -1.8 + Math.floor(i / 8) * 0.9), UP, 'bullet', 0.2, i * 0.1)
    d.update(10)
    const pits = d.marks('r1').filter(x => x.kind === 'pit')
    expect(pits.length).toBeLessThanOrEqual(DMG_MAX)
    expect(pits.reduce((s, x) => s + x.hits, 0)).toBe(40)                     // every hit is still accounted for
    expect(d.stats.consolidated).toBeGreaterThan(0)
  })

  it('shows damage as it was at match time t (replays), and none before it happened', () => {
    const { part } = makePart('plastic')
    const d = new MeshDeformer()
    d.adopt(part)
    d.mark(part, top(), UP, 'torn', 1, 10)
    d.update(9)
    expect(d.marks('r1')[0].visible).toBe(false)
    d.update(10.1); const early = d.marks('r1')[0].reach
    d.update(12); const late = d.marks('r1')[0].reach
    expect(early).toBeGreaterThan(0)
    expect(late).toBeGreaterThan(early)
  })

  it('a mechanical hit never leaves soot; fire does', () => {
    const { part } = makePart('aluminium')
    const d = new MeshDeformer()
    d.adopt(part)
    d.hit(part, { point: top(), normal: UP, dir: DOWN, frac: 0.1, family: 'ram', rank: 2, key: 'k', scratch: true }, 1)
    d.mark(part, top(1, 1), UP, 'dent', 0.9, 1)
    d.mark(part, top(1, 1), UP, 'hot', 0.5, 1)
    d.update(3)
    expect(d.marks('r1').some(x => x.kind === 'soot')).toBe(false)
    d.mark(part, top(-1, -1), UP, 'soot', 0.8, 4)
    d.update(5)
    expect(d.marks('r1').some(x => x.kind === 'soot')).toBe(true)
  })

  it('packs features into the shader uniforms in the mesh\'s own frame', () => {
    const { part, mesh } = makePart('aluminium', { scale: [3, 0.5, 1] })
    const d = new MeshDeformer()
    d.adopt(part)
    d.mark(part, new THREE.Vector3(1.5, 0.25, 0), UP, 'bullet', 0.3, 1)
    d.update(2)
    const sh = { uniforms: {}, vertexShader: '#include <beginnormal_vertex>\n#include <begin_vertex>', fragmentShader: '#include <metalnessmap_fragment>\n#include <normal_fragment_maps>' }
    mesh.material.onBeforeCompile(sh)
    expect(sh.uniforms.uDmgN.value).toBe(1)
    const A = sh.uniforms.uDmg.value
    expect(A[0]).toBeCloseTo(0.5, 3)            // world x 1.5 / scale 3 = local 0.5
    expect(A[7]).toBe(KIND.pit)
    expect(sh.uniforms.uDmgS.value.toArray()).toEqual([3, 0.5, 1])
    expect(sh.fragmentShader).toContain('dmgEval(diffuseColor.rgb, roughnessFactor, metalnessFactor, dmgH)')
    expect(sh.vertexShader).toContain('vDmgPos = transformed')
  })
})
