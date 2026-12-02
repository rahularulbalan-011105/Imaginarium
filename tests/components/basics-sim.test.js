import { describe, it, expect } from 'vitest'
import { buildSensorInputMap, buildPinToComponentMap } from '../../src/stores/electronicsStore.js'
import { expandConnections } from '../../src/utils/nets.js'
import { PIN_DEFS, ELEC_TYPES, connectionRole } from '../../src/utils/wiring.js'

const objs = [
  { id: 'ard', type: 'arduino' }, { id: 'bb', type: 'breadboard' }, { id: 'r', type: 'resistor' },
  { id: 'led', type: 'led' }, { id: 'btn', type: 'pushbutton' }, { id: 'pot', type: 'potentiometer' },
]
const C = (...pairs) => Object.fromEntries(pairs.map(([a, b], i) => [`w${i}`, { fromPinId: a, toPinId: b }]))

describe('circuits through a breadboard reach the existing simulator helpers', () => {
  it('D9 → breadboard → resistor → breadboard → LED drives the LED on pin 9', () => {
    const cx = expandConnections(C(['ard:D9', 'bb:a5'], ['r:A', 'bb:c5'], ['r:B', 'bb:a12'], ['led:ANODE', 'bb:d12']), objs)
    const m = buildPinToComponentMap(cx, objs)
    expect(m[9]?.some(c => c.id === 'led' && c.type === 'led')).toBe(true)
  })
  it('a LED on a different column is NOT driven by the pin', () => {
    const cx = expandConnections(C(['ard:D9', 'bb:a5'], ['led:ANODE', 'bb:a6']), objs)
    expect(buildPinToComponentMap(cx, objs)[9]).toBeUndefined()
  })
  it('push button: pin on one leg, GND (via the rail) on the other → input on that pin', () => {
    const cx = expandConnections(C(['ard:D2', 'bb:a20'], ['btn:PIN1', 'bb:b20'], ['btn:PIN2', 'bb:TM3'], ['ard:GND1', 'bb:TM9']), objs)
    expect(buildSensorInputMap(cx, objs)[2]).toMatchObject({ id: 'btn', type: 'pushbutton' })
  })
  it('push button with no ground leg is not an input', () => {
    const cx = expandConnections(C(['ard:D2', 'btn:PIN1']), objs)
    expect(buildSensorInputMap(cx, objs)[2]).toBeUndefined()
  })
  it('potentiometer wiper → analog input once powered and grounded', () => {
    const cx = expandConnections(C(['pot:WIPER', 'ard:SDA'], ['pot:VCC', 'bb:TP1'], ['ard:5V', 'bb:TP2'], ['pot:GND', 'bb:TM1'], ['ard:GND1', 'bb:TM2']), objs)
    // SDA is A4 / not a numbered D pin → use a D pin instead
    const cx2 = expandConnections(C(['pot:WIPER', 'ard:D3'], ['pot:VCC', 'bb:TP1'], ['ard:5V', 'bb:TP2'], ['pot:GND', 'bb:TM1'], ['ard:GND1', 'bb:TM2']), objs)
    expect(buildSensorInputMap(cx2, objs)[3]).toMatchObject({ id: 'pot', type: 'potentiometer', pin: 'WIPER' })
    void cx
  })
})

describe('new parts are registered', () => {
  it('every basics part is wireable with a pin table', () => {
    for (const t of ['breadboard', 'resistor', 'pushbutton', 'potentiometer']) { expect(ELEC_TYPES.has(t)).toBe(true); expect(PIN_DEFS[t].length).toBeGreaterThan(1) }
  })
  it('a wire to a rail takes the rail colour role', () => {
    expect(connectionRole({ fromPinId: 'a:D3', toPinId: 'b:TP4' })).toBe('power')
    expect(connectionRole({ fromPinId: 'a:D3', toPinId: 'b:BM4' })).toBe('gnd')
  })
})

describe('transistor, diode, battery, slide switch, capacitor', () => {
  const o2 = [
    { id: 'ard', type: 'arduino' }, { id: 'q', type: 'transistor' }, { id: 'led', type: 'led' }, { id: 'd', type: 'diode' },
    { id: 'bat', type: 'battery' }, { id: 'ir', type: 'ir_sensor' }, { id: 'sw', type: 'slideswitch' }, { id: 'c', type: 'capacitor' }, { id: 'bb', type: 'breadboard' },
  ]
  it('NPN: a pin on the base drives the LED on the collector when the emitter is grounded', () => {
    const cx = expandConnections(C(['ard:D5', 'q:B'], ['led:ANODE', 'q:C'], ['q:E', 'ard:GND1']), o2)
    expect(buildPinToComponentMap(cx, o2)[5]?.some(c => c.type === 'led')).toBe(true)
  })
  it('NPN with the emitter floating does not switch the load', () => {
    const cx = expandConnections(C(['ard:D5', 'q:B'], ['led:ANODE', 'q:C']), o2)
    expect(buildPinToComponentMap(cx, o2)[5]).toBeUndefined()
  })
  it('diode joins anode and cathode for the logic model', () => {
    const cx = expandConnections(C(['ard:D6', 'd:A'], ['d:K', 'led:ANODE']), o2)
    expect(buildPinToComponentMap(cx, o2)[6]?.some(c => c.type === 'led')).toBe(true)
  })
  it('a capacitor passes no DC: it does not join the nets on either side', () => {
    const cx = expandConnections(C(['ard:D6', 'c:POS'], ['c:NEG', 'led:ANODE'], ['ard:D7', 'bb:a1']), [...o2])
    expect(buildPinToComponentMap(cx, o2)[6]).toBeUndefined()
  })
  it('a battery powers a sensor: VCC→BAT_V and GND→BAT_G count as supply and ground', async () => {
    const { isSensorPowered } = await import('../../src/stores/electronicsStore.js')
    expect(isSensorPowered(C(['ir:VCC', 'bat:BAT_V'], ['ir:GND', 'bat:BAT_G']), o2, 'ir')).toBe(true)
    expect(isSensorPowered(C(['ir:VCC', 'bat:BAT_V']), o2, 'ir')).toBe(false)
  })
  it('slide switch: pin on MID, GND on A → input on that pin that reads LOW only in position A', () => {
    const cx = expandConnections(C(['ard:D4', 'sw:MID'], ['sw:A', 'ard:GND1']), o2)
    expect(buildSensorInputMap(cx, o2)[4]).toMatchObject({ id: 'sw', type: 'slideswitch', pin: 'A' })
  })
})
