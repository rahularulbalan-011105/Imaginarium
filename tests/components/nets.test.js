import { describe, it, expect } from 'vitest'
import { expandConnections, sameNet, breadboardStrip, BREADBOARD_PINS } from '../../src/utils/nets.js'

const objs = [
  { id: 'ard', type: 'arduino' }, { id: 'bb', type: 'breadboard' }, { id: 'r1', type: 'resistor' },
  { id: 'led', type: 'led' }, { id: 'btn', type: 'pushbutton' },
]
const C = (...pairs) => Object.fromEntries(pairs.map(([a, b], i) => [`w${i}`, { fromPinId: a, toPinId: b }]))
const has = (cx, a, b) => Object.values(cx).some(c => (c.fromPinId === a && c.toPinId === b) || (c.fromPinId === b && c.toPinId === a))

describe('breadboard geometry', () => {
  it('has 300 tie points + 100 rail holes', () => expect(BREADBOARD_PINS).toHaveLength(400))
  it('joins a–e of one column and f–j of one column, never across the gap or between columns', () => {
    expect(breadboardStrip('a7')).toBe(breadboardStrip('e7'))
    expect(breadboardStrip('f7')).toBe(breadboardStrip('j7'))
    expect(breadboardStrip('a7')).not.toBe(breadboardStrip('f7'))
    expect(breadboardStrip('a7')).not.toBe(breadboardStrip('a8'))
    expect(breadboardStrip('TP3')).toBe(breadboardStrip('TP25'))
    expect(breadboardStrip('TP3')).not.toBe(breadboardStrip('BP3'))
  })
})

describe('expandConnections', () => {
  it('passes scenes without net parts through unchanged', () => {
    const cx = C(['ard:D3', 'led:ANODE'])
    expect(expandConnections(cx, [objs[0], objs[3]])).toBe(cx)
  })
  it('resolves board → breadboard strip → LED (the pin is reached only through the strip)', () => {
    const cx = C(['ard:D3', 'bb:a5'], ['bb:c5', 'led:ANODE'])
    const e = expandConnections(cx, objs)
    expect(has(e, 'ard:D3', 'led:ANODE')).toBe(true)
  })
  it('does not connect different columns or the two halves of a column', () => {
    const e = expandConnections(C(['ard:D3', 'bb:a5'], ['bb:a6', 'led:ANODE'], ['ard:D4', 'bb:a9'], ['bb:f9', 'led:CATHODE']), objs)
    expect(has(e, 'ard:D3', 'led:ANODE')).toBe(false)
    expect(has(e, 'ard:D4', 'led:CATHODE')).toBe(false)
  })
  it('a resistor joins its two legs: D3 → R → LED', () => {
    const e = expandConnections(C(['ard:D3', 'r1:A'], ['r1:B', 'led:ANODE']), objs)
    expect(has(e, 'ard:D3', 'led:ANODE')).toBe(true)
  })
  it('a power rail is one node along its whole length', () => {
    const e = expandConnections(C(['ard:GND1', 'bb:TM1'], ['bb:TM20', 'led:CATHODE']), objs)
    expect(has(e, 'ard:GND1', 'led:CATHODE')).toBe(true)
  })
  it('sameNet answers for arbitrary pins', () => {
    const cx = C(['ard:D3', 'bb:a5'])
    expect(sameNet(cx, objs, 'bb:e5', 'ard:D3')).toBe(true)
    expect(sameNet(cx, objs, 'bb:f5', 'ard:D3')).toBe(false)
  })
})
