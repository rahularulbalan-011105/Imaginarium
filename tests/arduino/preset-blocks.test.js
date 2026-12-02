// Every starter project ships a Blocks version of its program
// (public/presets/*.json → electronics.blocksJson / blocksCode, built by
// tools/presets/build-preset-blocks.mjs). The blocks must (1) still be what
// the generator makes, (2) compile + transpile, and (3) do what the preset's
// own program does — same pins, delays, speeds, moves — without replacing a
// hand-written C++ program (it keeps running until the user picks "Use blocks").
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import * as Blockly from 'blockly'
import { transformSync } from 'esbuild'
import { defineArduinoBlocks } from '../../src/blockly/arduinoBlocks.js'
import { arduinoGenerator } from '../../src/blockly/arduinoGenerator.js'
import { analyzeArduino } from '../../src/utils/arduinoDiagnostics.js'
import { parseAndTranspile } from '../../src/utils/arduinoParser.js'
import { isHandWrittenCode, DEFAULT_CODE } from '../../src/stores/electronicsStore.js'

defineArduinoBlocks()
const OBSTACLE = ['mars-rover', 'robot-dog', 'k-1000', 'humanoid']        // ultrasonic on pins 2 / 3
const WHEELED = ['mars-rover', '2-wheel-chassis', '4-wheel-chassis', 'solarvision-rover']   // L298N on 5 / 6 / 10 / 11
const SAMPLE = ['simple-claw', 'single-leg', 'robotic-head', 'propeller', 'name-plate']     // only the generic sample sketch
const ALL = [...new Set([...OBSTACLE, ...WHEELED, ...SAMPLE])]
const load = (f) => JSON.parse(fs.readFileSync(path.resolve('public/presets', f + '.json'), 'utf8'))

const generate = (json) => {
  const ws = new Blockly.Workspace()
  try { Blockly.serialization.workspaces.load(json, ws); return arduinoGenerator.workspaceToCode(ws) } finally { ws.dispose() }
}
// Arguments of every call to `name(`, e.g. delay(400) → ['400'].
const args = (src, name) => [...src.matchAll(new RegExp(`\\b${name}\\(([^()]*)\\)`, 'g'))].map((m) => m[1].trim())
  // only real calls: skip a definition's own parameter list, e.g. readDistanceCm(int trig, int echo)
  .filter((a) => !/[A-Za-z_]\w*\s+[A-Za-z_]/.test(a))
const sorted = (a) => [...a].sort()
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

describe.each(ALL)('starter blocks · %s', (file) => {
  const { electronics } = load(file)
  const { code: cpp, blocksJson, blocksCode } = electronics
  const cppCode = noComments(cpp)
  const isSample = SAMPLE.includes(file)

  it('ships blocks, and never overwrites a hand-written C++ program', () => {
    expect(blocksJson?.blocks?.blocks?.length).toBe(1)
    expect(blocksCode).toBeTruthy()
    if (isSample) {
      // The sample sketch is not "written by hand": the first edit in Blocks replaces it.
      expect(cpp).toBe(DEFAULT_CODE)
      expect(isHandWrittenCode({ code: cpp, blocksJson, blocksCode })).toBe(false)
    } else {
      expect(cpp).not.toBe(blocksCode)
      expect(isHandWrittenCode({ code: cpp, blocksJson, blocksCode })).toBe(true)
    }
  })

  it('stored C++ is exactly what the blocks generate (rebuild with tools/presets/build-preset-blocks.mjs)', () => {
    expect(generate(blocksJson)).toBe(blocksCode)
  })

  it('compiles with no errors and transpiles', () => {
    expect(analyzeArduino(blocksCode, { board: 'arduino' }).errors.map((d) => `${d.line}:${d.message}`)).toEqual([])
    const { code: js, error } = parseAndTranspile(blocksCode)
    expect(error).toBeNull()
    expect(() => transformSync(js, { loader: 'js' })).not.toThrow()
  })

  it('waits the same times as the preset C++', () => {
    expect(sorted(args(blocksCode, 'delay'))).toEqual(sorted(args(cppCode, 'delay')))
  })

  if (!isSample) {
    it('only uses pins that are wired in the project', () => {
      const wired = new Set([...JSON.stringify(electronics.connections).matchAll(/:D(\d+)"/g)].map((m) => Number(m[1])))
      const used = [
        ...args(blocksCode, 'readDistanceCm').flatMap((a) => a.split(',').map(Number)),
        ...[...blocksCode.matchAll(/analogWrite\((\d+),/g)].map((m) => Number(m[1])),   // (constrain(...) nests, so not args())
        ...args(blocksCode, '\\w+\\.attach').map(Number),
      ]
      expect(used.length).toBeGreaterThan(0)
      for (const p of used) expect(wired.has(p), `pin ${p} is not wired`).toBe(true)
    })
  }
})

describe.each(OBSTACLE)('obstacle logic · %s', (file) => {
  const { code: cpp, blocksCode } = load(file).electronics
  const cppCode = noComments(cpp)
  it('same walking commands, same distance limit, same sensor pins', () => {
    for (const fn of ['walk', 'turn']) expect(sorted(args(blocksCode, fn)), fn).toEqual(sorted(args(cppCode, fn)))
    expect(blocksCode.match(/distance < (\d+)/)?.[1]).toBe(cpp.match(/d < (\d+)/)?.[1])
    expect(args(blocksCode, 'readDistanceCm')).toEqual(['2, 3'])   // TRIG = 2, ECHO = 3 in every preset
    expect(cpp).toMatch(/const int TRIG = 2;[\s\S]*const int ECHO = 3;/)
  })
})

describe.each(WHEELED)('drive moves · %s', (file) => {
  const { code: cpp, blocksCode } = load(file).electronics
  it('blocks make the same left/right moves, in order, as the C++ drive() calls', () => {
    // C++: drive(left, right) calls inside loop().
    const loopSrc = noComments(cpp).slice(noComments(cpp).indexOf('void loop'))
    const want = [...loopSrc.matchAll(/\bdrive\((-?\d+),\s*(-?\d+)\)/g)].map((m) => `${m[1]},${m[2]}`)
    // Blocks: four analogWrites per move — pins 5/6 = left forward/back, 10/11 = right forward/back.
    const w = [...blocksCode.matchAll(/analogWrite\((\d+), constrain\((\d+)/g)].map((m) => [Number(m[1]), Number(m[2])])
    expect(w.length % 4).toBe(0)
    const got = []
    for (let i = 0; i < w.length; i += 4) {
      expect(w.slice(i, i + 4).map((x) => x[0])).toEqual([5, 6, 10, 11])
      got.push(`${w[i][1] - w[i + 1][1]},${w[i + 2][1] - w[i + 3][1]}`)
    }
    expect(want.length).toBeGreaterThan(0)
    expect(got).toEqual(want)
  })
})

describe('solarvision rover arms', () => {
  const { code: cpp, blocksCode } = load('solarvision-rover').electronics
  it('servos are attached to the same pins', () => {
    expect(sorted(args(blocksCode, '\\w+\\.attach'))).toEqual(sorted(args(noComments(cpp), '\\w+\\.attach')))
  })
  it('lift-and-lower sweep gives the same servo angles as arms(a, a / 2)', () => {
    // C++: arms(lift, bend) → L shoulder (3) 90-lift, R shoulder (7) 90+lift, L elbow (4) 90-bend, R elbow (8) 90+bend.
    const angles = (lift) => ({ 3: 90 - lift, 7: 90 + lift, 4: 90 - Math.trunc(lift / 2), 8: 90 + Math.trunc(lift / 2) })
    const loops = [...blocksCode.matchAll(/for \(a = 0; a <= 35; a \+= 5\) \{([\s\S]*?)\n  \}/g)].map((m) => m[1])
    expect(loops.length).toBe(2)   // lift the ball, then lower it
    loops.forEach((body, idx) => {
      for (let a = 0; a <= 35; a += 5) {
        const lift = idx === 0 ? a : 35 - a   // C++ counts 35 → 0 for the second sweep; the block counts a up
        const want = angles(lift)
        const writes = [...body.matchAll(/servo_pin(\d)\.write\((.*)\);/g)]
        expect(writes.length).toBe(4)
        for (const [, pin, expr] of writes) {
          const got = new Function('a', `return ${expr}`)(a)
          // blocks use exact JS division; C++ truncates — at most 0.5° apart.
          expect(Math.abs(got - want[pin]), `${idx ? 'down' : 'up'} pin ${pin} a=${a}`).toBeLessThanOrEqual(0.5)
        }
      }
    })
  })
})

describe('sample sketch blocks', () => {
  it.each(SAMPLE)('%s ramps the motor on pin 3 like the sample sketch', (file) => {
    const { code: cpp, blocksCode } = load(file).electronics
    const want = [...noComments(cpp).matchAll(/analogWrite\(motorPin, (\d+)\)/g)].map((m) => Number(m[1]))
    const got = [...blocksCode.matchAll(/analogWrite\(3, constrain\((\d+)/g)].map((m) => Number(m[1]))
    expect(got).toEqual(want)
    expect(want).toEqual([220, 80, 0])
  })
})

describe('PCA9685 block address + IMU unit', () => {
  it('humanoid arms use their own 0x41 board, legs 0x40', () => {
    const { blocksCode } = load('humanoid').electronics
    expect(blocksCode).toMatch(/pwm_41 = Adafruit_PWMServoDriver\(0x41\)/)
    expect(blocksCode).toMatch(/pwm = Adafruit_PWMServoDriver\(0x40\)/)
  })
  it('robot tilt is reported in degrees (the IMU itself returns radians)', () => {
    const { blocksCode } = load('humanoid').electronics
    expect(blocksCode).toMatch(/imu\.getRoll\(\) \* 57\.2958/)
  })
})
