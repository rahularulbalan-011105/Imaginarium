import { describe, it, expect } from 'vitest'
import { mountBlocker, mountCandidates, mountedOn, descendantsOf, canCarryMounts } from '../../src/utils/servoMount.js'

const part   = (id, type = 'box') => ({ id, type, name: id })
const servo  = (id) => ({ id, type: 'servo', name: id })
const bond   = (parentId, childId, kind = 'mount') => ({ id: `${parentId}>${childId}`, parentId, childId, kind })

describe('servo mounts', () => {
  it('one part can carry several servos', () => {
    const objects = [part('chassis'), servo('s1'), servo('s2'), servo('s3'), servo('s4')]
    const bonds = [bond('chassis', 's1'), bond('chassis', 's2')]
    expect(mountedOn('chassis', objects, bonds).map(m => m.servo.id)).toEqual(['s1', 's2'])
    // already-mounted ones are not offered again; the rest are free to mount
    const cands = mountCandidates(objects[0], objects, bonds, {})
    expect(cands.map(c => c.servo.id)).toEqual(['s3', 's4'])
    expect(cands.every(c => c.blocker === null)).toBe(true)
  })

  it('a servo mounted elsewhere or sitting on a horn is blocked', () => {
    const objects = [part('a'), part('b'), servo('s1'), servo('s2')]
    expect(mountBlocker(objects[1], objects[2], [bond('a', 's1')], {})).toBe('mounted-elsewhere')
    expect(mountBlocker(objects[1], objects[3], [], { s2: 's1' })).toBe('on-a-shaft')
  })

  it('a servo cannot be mounted on a part it moves (horn welded to body)', () => {
    // link rides s1's horn; mounting s1 on link would lock its own joint
    const objects = [part('link'), servo('s1'), servo('s2')]
    const attachments = { link: 's1' }
    expect(mountBlocker(objects[0], objects[1], [], attachments)).toBe('drives-this-part')
    // ...but the NEXT joint's servo can go on that link (an arm chain)
    expect(mountBlocker(objects[0], objects[2], [], attachments)).toBeNull()
    // deeper: s2 on link, link2 on s2's horn → s1 can't mount on link2 either
    const deeper = { link: 's1', link2: 's2' }
    expect(descendantsOf('s1', [bond('link', 's2')], deeper)).toEqual(new Set(['link', 's2', 'link2']))
    expect(mountBlocker(part('link2'), objects[1], [bond('link', 's2')], deeper)).toBe('drives-this-part')
  })

  it('only plain parts carry mounts', () => {
    expect(canCarryMounts(part('p'))).toBe(true)
    expect(canCarryMounts(part('p', 'csg'))).toBe(true)
    for (const t of ['servo', 'arduino', 'gripper', 'ultrasonic', 'field', 'weapon_rocket']) expect(canCarryMounts(part('x', t))).toBe(false)
  })
})
