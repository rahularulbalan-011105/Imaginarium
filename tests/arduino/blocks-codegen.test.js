// Every block in the Blocks toolbox must turn into Arduino C++ that the
// compiler check accepts AND the simulator's transpiler can run — otherwise a
// student drags a block in and Run refuses (or crashes) with code they never
// wrote. Builds one program per block, headless.
import { describe, it, expect } from 'vitest'
import * as Blockly from 'blockly'
import { transformSync } from 'esbuild'
import { loadParts, allParts } from '../../src/parts/registry.js'
import { defineArduinoBlocks, toolboxWithParts } from '../../src/blockly/arduinoBlocks.js'
import { arduinoGenerator } from '../../src/blockly/arduinoGenerator.js'
import { analyzeArduino } from '../../src/utils/arduinoDiagnostics.js'
import { parseAndTranspile } from '../../src/utils/arduinoParser.js'

await loadParts()
defineArduinoBlocks()
const TOOLBOX = toolboxWithParts(new Set(allParts().map((p) => p.type)))   // every part in the project

// Toolbox block entries (with their preset inputs / extraState), category by category.
const entries = []
for (const cat of TOOLBOX.contents) {
  // The setup/loop frame itself wraps every generated program below.
  for (const item of cat.contents ?? []) if (item.kind === 'block' && item.type !== 'arduino_setup_loop') entries.push({ cat: cat.name, ...item })
}

// Value blocks are printed so they appear in the sketch; statement blocks go in loop().
function programFor(entry) {
  const ws = new Blockly.Workspace()
  const probe = ws.newBlock(entry.type)
  const isValue = !!probe.outputConnection
  probe.dispose()
  const block = { type: entry.type, inputs: entry.inputs, extraState: entry.extraState }
  let body = isValue
    ? { type: 'arduino_serial_print', inputs: { VALUE: { block } } }
    : block
  // break / continue belong inside a loop.
  if (entry.type === 'controls_flow_statements') {
    body = { type: 'controls_repeat_ext', inputs: { TIMES: { shadow: { type: 'math_number', fields: { NUM: 3 } } }, DO: { block } } }
  }
  Blockly.serialization.blocks.append({ type: 'arduino_setup_loop', inputs: { LOOP: { block: body } } }, ws)
  return { ws, code: arduinoGenerator.workspaceToCode(ws) }
}

describe('Blocks toolbox → Arduino C++', () => {
  it('offers blocks for the parts in the editor', () => {
    const types = new Set(entries.map((e) => e.type))
    for (const t of ['part_motor_speed', 'part_l298n_drive', 'part_stepper_turn', 'part_encoder_count', 'part_servo_cr_drive', 'part_gripper',
      'part_pca_servo', 'part_ultrasonic_cm', 'part_ir_sees', 'part_gas_level', 'part_led_set', 'part_buzzer_note', 'part_oled_text',
      'part_walk', 'arduino_read_ldr', 'arduino_dht_temperature', 'arduino_read_color', 'logic_between', 'math_map_range', 'math_random_int']) {
      expect(types.has(t), t).toBe(true)
    }
    expect(entries.length).toBeGreaterThan(60)
  })

  it('lists each category once, and hides blocks of parts a student cannot add', () => {
    const names = toolboxWithParts().contents.map((c) => c.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names.slice(0, 5)).toEqual(['Basic', 'Lights & Sound', 'Motors', 'Servo', 'Sensors'])
    for (const gone of ['ICs & logic', 'Displays', 'Lights', 'Motor drivers', 'Communication']) expect(names).not.toContain(gone)
  })

  it('variables take the type of what is put in them', () => {
    const make = (value) => {
      const ws = new Blockly.Workspace()
      const v = ws.createVariable('x')
      Blockly.serialization.blocks.append({ type: 'arduino_setup_loop', inputs: { LOOP: { block: { type: 'variables_set', fields: { VAR: { id: v.getId() } }, inputs: { VALUE: { block: value } } } } } }, ws)
      const code = arduinoGenerator.workspaceToCode(ws); ws.dispose()
      return code
    }
    expect(make({ type: 'math_number', fields: { NUM: 3 } })).toMatch(/int x = 0;/)
    expect(make({ type: 'math_number', fields: { NUM: 2.5 } })).toMatch(/float x = 0;/)
    expect(make({ type: 'text', fields: { TEXT: 'hi' } })).toMatch(/String x = "";/)
  })

  it('a break outside any loop becomes a comment, not broken code', () => {
    const ws = new Blockly.Workspace()
    Blockly.serialization.blocks.append({ type: 'arduino_setup_loop', inputs: { LOOP: { block: { type: 'controls_flow_statements' } } } }, ws)
    const code = arduinoGenerator.workspaceToCode(ws)
    ws.dispose()
    expect(code).toMatch(/only works inside a repeat block/)
    expect(parseAndTranspile(code).error).toBeNull()
  })

  for (const e of entries) {
    it(`${e.cat} · ${e.type}${e.extraState ? ' (' + JSON.stringify(e.extraState) + ')' : ''}`, () => {
      const { ws, code } = programFor(e)
      ws.dispose()
      expect(code).toMatch(/void setup\(\)/)
      // SUBO blocks are only valid on a SUBO board (the analyzer flags them elsewhere by design).
      const board = e.type.startsWith('subo_') ? 'subo' : 'arduino'
      const report = analyzeArduino(code, { board })
      expect(report.errors.map((d) => `${d.line}:${d.message}`), code).toEqual([])
      const { code: js, error } = parseAndTranspile(code)
      expect(error, code).toBeNull()
      expect(() => transformSync(js, { loader: 'js' }), js).not.toThrow()
    })
  }
})
