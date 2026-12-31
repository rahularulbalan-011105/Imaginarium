import { describe, it, expect } from 'vitest'
import { Structure, structureLinks, weaponGroupOf, remainingBox } from '../../src/combat/structure.js'
import { PartModel } from '../../src/combat/partModel.js'
import { PART_STATE } from '../../src/combat/partRules.js'

const box = (id, c, h) => ({ id, c: { x: c[0], y: c[1], z: c[2] }, h: { x: h[0], y: h[1], z: h[2] } })

// chassis · a plate on its nose · a weapon (two pieces) standing on the plate
const parts = [
  box('chassis', [0, 0, 0], [3, 1, 4]),
  box('plate', [0, 0, 5.5], [2, 0.5, 1.5]),
  box('w_base', [0, 1, 6], [1, 0.5, 1]),
  box('w_arm', [0, 2, 7], [0.3, 0.5, 1.5]),
]
const objs = new Map([['chassis', {}], ['plate', {}], ['w_base', { weaponId: 'hammer', weaponAssembly: 'w_base' }], ['w_arm', { weaponAssembly: 'w_base' }]])
const groupOf = weaponGroupOf(objs)

describe('what holds a robot together', () => {
  it('moves a weapon bolted to the chassis onto the plate it actually stands on', () => {
    // "Add to robot" bolts the weapon to the ROOT, wherever it sits.
    const links = structureLinks({ parts, bonds: [{ parentId: 'chassis', childId: 'plate' }, { parentId: 'chassis', childId: 'w_base' }, { parentId: 'w_base', childId: 'w_arm' }], groupOf })
    const key = links.map(l => [...l].sort().join('-')).sort()
    expect(key).toContain('plate-w_base')
    expect(key).not.toContain('chassis-w_base')
    expect(key).toContain('w_arm-w_base')
  })

  it('the plate breaks: plate and weapon fall together, the chassis stays', () => {
    const s = new Structure(parts.map(p => p.id), 'chassis', [['chassis', 'plate'], ['plate', 'w_base'], ['w_base', 'w_arm']])
    const pieces = s.breakMount('plate')
    expect(pieces).toHaveLength(1)
    expect(new Set(pieces[0])).toEqual(new Set(['plate', 'w_base', 'w_arm']))
    expect([...s.attached()]).toEqual(['chassis'])
  })

  it('keeps a part held a second way, and lets it go when that goes too', () => {
    // weapon standing across two plates
    const s = new Structure(['c', 'a', 'b', 'w'], 'c', [['c', 'a'], ['c', 'b'], ['a', 'w'], ['b', 'w']])
    expect(s.breakMount('a')).toEqual([['a']])
    expect(s.isAttached('w')).toBe(true)
    const p = s.breakMount('b')
    expect(new Set(p.flat())).toEqual(new Set(['b', 'w']))
  })

  it('a weapon snapping off its plate leaves the plate on', () => {
    const s = new Structure(['c', 'p', 'w', 'arm'], 'c', [['c', 'p'], ['p', 'w'], ['w', 'arm']])
    expect(new Set(s.breakMount('w').flat())).toEqual(new Set(['w', 'arm']))
    expect(s.isAttached('p')).toBe(true)
  })

  it('nested and cyclic: never loops, never loses what is still held', () => {
    const s = new Structure(['r', 'a', 'b', 'c', 'd'], 'r', [['r', 'a'], ['a', 'b'], ['b', 'c'], ['c', 'a'], ['c', 'd']])
    const p = s.breakMount('a')
    expect(new Set(p.flat())).toEqual(new Set(['a', 'b', 'c', 'd']))
    expect(s.breakMount('a')).toEqual([])       // already gone: nothing twice
    expect(s.breakMount('r')).toEqual([])       // the root never breaks off
  })

  it('a motor carries its wheel; groups what the server says came off the same way', () => {
    const links = structureLinks({ parts: [box('c', [0, 0, 0], [2, 1, 2]), box('m', [2.5, 0, 0], [0.5, 0.5, 0.5]), box('wh', [3.5, 0, 0], [0.5, 1, 1])], bonds: [{ parentId: 'c', childId: 'm' }], attachments: { wh: 'm' } })
    const s = new Structure(['c', 'm', 'wh'], 'c', links)
    expect(new Set(s.breakMount('m').flat())).toEqual(new Set(['m', 'wh']))
    const t = new Structure(['c', 'm', 'wh'], 'c', links)
    expect(t.piecesOf(['m', 'wh']).map(x => new Set(x))).toEqual([new Set(['m', 'wh'])])
  })

  it('the solid shape shrinks to what is left', () => {
    const b = remainingBox(parts, id => id === 'chassis')
    expect(b.h).toEqual({ x: 3, y: 1, z: 4 })
    expect(remainingBox(parts, () => false)).toBe(null)
  })
})

describe('the battle server breaks robots the same way', () => {
  it('a plate that fails takes its weapon with it, and nothing is counted twice', () => {
    const specs = parts.map(p => ({ ...p, parent: p.id === 'chassis' ? null : p.id === 'w_arm' ? 'w_base' : 'chassis' }))
    const objects = new Map([...objs].map(([id, o]) => [id, { id, type: id.startsWith('w_') ? 'csg' : 'box', ...o }]))
    const links = structureLinks({ parts, bonds: [{ parentId: 'chassis', childId: 'plate' }, { parentId: 'chassis', childId: 'w_base' }, { parentId: 'w_base', childId: 'w_arm' }], groupOf })
    const m = new PartModel({ specs, objects, rootId: 'chassis', structure: 400, mass: 20, links })
    let lost = []
    for (let i = 0; i < 200 && !lost.length; i++) lost = m.hit('plate', 60, 'blast', m.get('plate').mount.at)
    expect(new Set(lost.map(p => p.id))).toEqual(new Set(['plate', 'w_base', 'w_arm']))
    expect(m.get('chassis').state).not.toBe(PART_STATE.DETACHED)
    expect(m.hit('plate', 60, 'blast')).toEqual([])
    // Health is not handed out or zeroed by coming off.
    expect(m.get('w_arm').damage).toBe(0)
  })
})
