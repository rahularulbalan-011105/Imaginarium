import { useState, useRef, useEffect, useMemo, memo } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useHistory } from '../hooks/useHistory.js'
import ConnectionMenu from './ConnectionMenu.jsx'
import Icon from './ui/Icon.jsx'
import TrixIcon from './ui/TrixIcon.jsx'
import { objectManager } from '../managers/ObjectManager.js'
import { ELEC_TYPES, PIN_DEFS, pinRole, wireStyle, pinCheck, friendlyPin, ROLE_COLORS, ROLE_LABEL, SIGNAL_COLORS } from '../utils/wiring.js'
import { ESP32_PINS } from '../utils/esp32Board.js'
import { ArtDefs, microbitShape, arduinoShape, suboShape, servoShape, motorShape, ledShape, moduleShape, breadboardShape, resistorShape, pushbuttonShape, potentiometerShape, capacitorShape, diodeShape, transistorShape, batteryShape, slideswitchShape, fmtOhms, fmtFarads } from './wiring/componentArt.jsx'
import { CATEGORIES } from './ElectronicsLibrary.jsx'
import { SPRITE_VIEW, getSprite } from './wiring/spriteRenderer.js'
import { applySpritePins } from './wiring/spritePins.jsx'
import { PHYS_K, scaleShape, minPinGap } from './wiring/physical.jsx'
import { ensureModels, isModelLoaded, hasModel, modelKeyOf } from '../utils/modelLoader.js'
import { variantOverrides } from '../utils/componentVariants.js'
import { duplicateSelection, deleteSelection } from '../managers/editActions.js'
import { useSimToggle } from '../managers/simControl.js'
import { simulationManager } from '../managers/SimulationManager.js'
import { orthoRoute, roundedPath, dragCorner, dragSegment } from '../utils/wireRouting.js'

// ─────────────────────────────────────────────────────────────────────────────
// Wiring Workbench — every electronics part drawn as a 2D component (board,
// servo, motor, LED, sensor module…) with its real pins on its edges, on a
// Tinkercad-Circuits-style white grid with pan + zoom.
// Wire it like Tinkercad — entirely by hand, nothing is connected for you:
//   click a pin → the wire follows the cursor with clean right-angle routing →
//   click empty space to fix a corner → click another pin to finish (dragging
//   pin → pin works too). Invalid pins turn red and say why.
// Click a wire to select it: drag a corner (round handle) or a whole segment
// (square handle) to re-route, drag an end onto another pin to reconnect it,
// Delete removes it. Corners live on the connection as `points` (world coords).
// Reads/writes the single electronicsStore.connections list — the same wires as
// Pick a Pin and the 3D view. Right-click a wire → Edit / Reconnect / Delete.
// Lives in the main workspace (CenterWorkspace) when Build → Wiring → Workbench.
// ─────────────────────────────────────────────────────────────────────────────

const ROLE_DOT = { power: ROLE_COLORS.power, gnd: ROLE_COLORS.gnd, signal: '#f97316' }

// Pins evenly spread along one edge of a w×h body.
function edge(pins, side, w, h, from = 0.12, to = 0.88) {
  const n = pins.length
  return pins.map((pin, i) => {
    const t = n === 1 ? 0.5 : from + (to - from) * (i / (n - 1))
    if (side === 'top')    return { pin, x: w * t, y: 0, side }
    if (side === 'bottom') return { pin, x: w * t, y: h, side }
    if (side === 'left')   return { pin, x: 0, y: h * t, side }
    return { pin, x: w, y: h * t, side }
  })
}

// ── 2D component art (inline SVG, cheap) ─────────────────────────────────────
// ESP32 DevKit V1 — drawn the way the board actually looks (dark PCB, RF shield
// with its meander antenna, USB at the bottom, EN/BOOT buttons) and, crucially,
// with the header split 15 pins LEFT / 15 RIGHT exactly as on the hardware. The
// sides come from the same board table the 3D model and the validator use.
function Esp32Art({ w, h }) {
  const shieldW = w * 0.56, shieldX = (w - shieldW) / 2, shieldY = 28, shieldH = 74
  return (
    <>
      {/* PCB */}
      <rect x="1" y="1" width={w - 2} height={h - 2} rx="9" fill="#1b2430" stroke="#0b1016" strokeWidth="1.5" />
      <rect x="3" y="3" width={w - 6} height={h - 6} rx="7" fill="none" stroke="rgb(255 255 255 / 0.06)" />
      {/* header strips under the pins */}
      <rect x="4" y="18" width="15" height={h - 70} rx="3" fill="#0f1620" />
      <rect x={w - 19} y="18" width="15" height={h - 70} rx="3" fill="#0f1620" />
      {/* mounting holes */}
      {[[9, 10], [w - 9, 10], [9, h - 10], [w - 9, h - 10]].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="3" fill="#0b1016" stroke="rgb(255 255 255 / 0.18)" />
      ))}
      {/* meander antenna at the very top, then the RF shield */}
      <path d={`M${shieldX + 6} 20 h7 v-9 h7 v9 h7 v-9 h7 v9 h7 v-9 h7 v9 h7`}
        fill="none" stroke="#c9a227" strokeWidth="2.2" strokeLinejoin="round" />
      <rect x={shieldX} y={shieldY} width={shieldW} height={shieldH} rx="4" fill="#b8bfc9" stroke="#8a929d" />
      <rect x={shieldX + 4} y={shieldY + 4} width={shieldW - 8} height={shieldH - 8} rx="2" fill="none" stroke="#9aa2ad" />
      <text x={w / 2} y={shieldY + shieldH / 2 + 3} textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#4b5563" letterSpacing="0.5">ESP-WROOM-32</text>
      {/* crystal + regulator + LEDs */}
      <rect x={w / 2 - 26} y={shieldY + shieldH + 8} width="20" height="10" rx="2" fill="#9ca3af" />
      <rect x={w / 2 + 6} y={shieldY + shieldH + 8} width="20" height="10" rx="2" fill="#374151" />
      <circle cx={w / 2 - 14} cy={shieldY + shieldH + 28} r="3" fill="#ef4444" />
      <circle cx={w / 2 + 14} cy={shieldY + shieldH + 28} r="3" fill="#3b82f6" />
      <text x={w / 2 - 14} y={shieldY + shieldH + 40} textAnchor="middle" fontSize="5.5" fill="#9ca3af">PWR</text>
      <text x={w / 2 + 14} y={shieldY + shieldH + 40} textAnchor="middle" fontSize="5.5" fill="#9ca3af">IO2</text>
      {/* USB-serial chip */}
      <rect x={w / 2 - 14} y={h - 86} width="28" height="18" rx="2" fill="#111827" stroke="#374151" />
      {/* EN / BOOT buttons */}
      <rect x={w / 2 - 44} y={h - 60} width="22" height="16" rx="3" fill="#2f3845" stroke="#4b5563" />
      <rect x={w / 2 + 22} y={h - 60} width="22" height="16" rx="3" fill="#2f3845" stroke="#4b5563" />
      <text x={w / 2 - 33} y={h - 34} textAnchor="middle" fontSize="6" fill="#9ca3af">EN</text>
      <text x={w / 2 + 33} y={h - 34} textAnchor="middle" fontSize="6" fill="#9ca3af">BOOT</text>
      {/* micro-USB */}
      <rect x={w / 2 - 17} y={h - 22} width="34" height="16" rx="2" fill="#c7ccd4" stroke="#8a929d" />
      <rect x={w / 2 - 12} y={h - 18} width="24" height="8" rx="1" fill="#6b7280" />
      <text x={w / 2} y={h - 96} textAnchor="middle" fontSize="9" fontWeight="800" fill="#e5e7eb" letterSpacing="1.5">ESP32</text>
    </>
  )
}

const SHAPES = {
  // L298N: laid out like the real module — heatsink at the top, motor A screw
  // terminal on the left (OUT1/OUT2), motor B on the right (OUT3/OUT4), power
  // terminal bottom-left (12V GND 5V), logic header bottom-right (ENA…ENB).
  l298n: () => {
    const w = 210, h = 150
    const [o1, o2, o3, o4, v12, gnd, v5, ...hdr] = PIN_DEFS.l298n
    const term = (x, y, tw, th) => <rect x={x} y={y} width={tw} height={th} rx="3" fill="#1d4ed8" stroke="#1e3a8a" />
    return { w, h, title: 'L298N', pins: [
      ...edge([o1, o2], 'left', w, h, 0.42, 0.62),
      ...edge([o3, o4], 'right', w, h, 0.42, 0.62),
      ...edge([v12, gnd, v5], 'bottom', w, h, 0.08, 0.34),
      ...edge(hdr, 'bottom', w, h, 0.5, 0.94),
    ], art: (
      <>
        <rect x="1" y="1" width={w - 2} height={h - 2} rx="8" fill="#c81e1e" stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
        <rect x={w * 0.28} y="8" width={w * 0.44} height="44" rx="3" fill="#18181b" />
        {Array.from({ length: 9 }, (_, i) => <line key={i} x1={w * 0.3 + i * (w * 0.4 / 8)} y1="10" x2={w * 0.3 + i * (w * 0.4 / 8)} y2="50" stroke="#3f3f46" strokeWidth="2" />)}
        {term(4, h * 0.36, 22, h * 0.32)}{term(w - 26, h * 0.36, 22, h * 0.32)}
        {term(w * 0.04, h - 26, w * 0.34, 20)}
        <rect x={w * 0.48} y={h - 20} width={w * 0.48} height="12" rx="2" fill="#111827" />
        <rect x={w * 0.48} y={h - 24} width="12" height="18" rx="2" fill="#0a0a0a" /><rect x={w * 0.96 - 12} y={h - 24} width="12" height="18" rx="2" fill="#0a0a0a" />
        <text x={w / 2} y={h * 0.52} textAnchor="middle" fontSize="15" fontWeight="800" fill="#fff" letterSpacing="2">L298N</text>
        <text x={w / 2} y={h * 0.52 + 14} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#fecaca">DUAL H-BRIDGE</text>
        <text x="32" y={h * 0.36 - 4} fontSize="8" fontWeight="700" fill="#fee2e2">MOTOR A</text>
        <text x={w - 32} y={h * 0.36 - 4} textAnchor="end" fontSize="8" fontWeight="700" fill="#fee2e2">MOTOR B</text>
      </>
    ) }
  },
  // PCA9685: blue board — the 6-pin header on the left end, the 16 channel
  // signal pins (yellow row) along the bottom in four groups of four.
  pca9685: () => {
    const w = 330, h = 118
    const [gnd, oe, scl, sda, vcc, vp, ...pwm] = PIN_DEFS.pca9685
    const chX = (ch) => 46 + ch * 15.5 + Math.floor(ch / 4) * 12
    return { w, h, title: 'PCA9685', pins: [
      ...edge([gnd, oe, scl, sda, vcc, vp], 'left', w, h, 0.14, 0.86),
      ...pwm.map((pin, ch) => ({ pin, x: chX(ch), y: h, side: 'bottom', label: String(ch) })),   // numbered like the board
    ], art: (
      <>
        <rect x="1" y="1" width={w - 2} height={h - 2} rx="8" fill="#1d4fae" stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
        <rect x="4" y="10" width="14" height={h - 20} rx="3" fill="#111827" />
        {[0, 1, 2, 3].map(g => (
          <g key={g}>
            {[['#e2b31c', 0], ['#c0262d', 1], ['#151517', 2]].map(([c, r]) => (
              <rect key={r} x={chX(g * 4) - 7} y={h - 14 - (2 - r) * 9} width={15.5 * 3 + 14} height="8" rx="1.5" fill={c} />
            ))}
          </g>
        ))}
        <rect x={w * 0.36} y="12" width="44" height="34" rx="3" fill="#1f6fd1" stroke="#1e3a8a" />
        <circle cx={w * 0.36 + 12} cy="29" r="6" fill="#c3c8cf" /><circle cx={w * 0.36 + 32} cy="29" r="6" fill="#c3c8cf" />
        <text x={w * 0.36 + 22} y="56" textAnchor="middle" fontSize="7" fontWeight="700" fill="#dbeafe">V+  GND</text>
        <rect x={w * 0.6} y="18" width="40" height="18" rx="2" fill="#111827" />
        <text x={w * 0.6 + 20} y="30" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#c9ccd2">PCA9685</text>
        <text x={w / 2} y={h * 0.6} textAnchor="middle" fontSize="13" fontWeight="800" fill="#fff" letterSpacing="1.5">16-CH SERVO DRIVER</text>
        <text x={w - 8} y={h - 30} textAnchor="end" fontSize="6.5" fontWeight="700" fill="#dbeafe">PWM V+ GND</text>
      </>
    ) }
  },
  // Waveshare 2.8" touch LCD, seen from the front: black glass with the 240×320
  // screen (thick bezel at the bottom), the 13-pin GH1.25 header down the left
  // edge in board order (VCC first) — the blue PCB peeks out behind the glass.
  tft28: () => {
    const w = 190, h = 250
    const sx = 22, sy = 16, sw = w - 44, sh = (sw * 58.2) / 43.8
    return { w, h, title: '2.8" TOUCH LCD', pins: edge(PIN_DEFS.tft28, 'left', w, h, 0.1, 0.9), art: (
      <>
        <rect x="4" y="5" width={w - 8} height={h - 10} rx="4" fill="#2457ac" />
        <rect x="1" y="1" width={w - 2} height={h - 2} rx="9" fill="#0b0c0e" stroke="rgb(0 0 0 / 0.35)" strokeWidth="1.5" />
        <rect x={sx} y={sy} width={sw} height={sh} rx="2" fill="#050608" stroke="#1f2329" />
        <path d={`M${sx + sw * 0.55} ${sy} L${sx + sw} ${sy} L${sx + sw} ${sy + sh * 0.35} Z`} fill="rgb(255 255 255 / 0.04)" />
        <text x={w / 2} y={sy + sh + 20} textAnchor="middle" fontSize="10" fontWeight="800" fill="#e5e7eb" letterSpacing="1">2.8" TOUCH LCD</text>
        <text x={w / 2} y={sy + sh + 33} textAnchor="middle" fontSize="7" fontWeight="700" fill="#94a3b8">ST7789 SPI · CST328 TOUCH</text>
      </>
    ) }
  },
  // ULN2003: green board — IN1–IN4 on the left, − + power bottom-left, the
  // motor socket (OUT1–OUT4 + COM) along the top, LEDs A–D down the right.
  uln2003: () => {
    const w = 170, h = 130
    const [i1, i2, i3, i4, gnd, vcc, ...sock] = PIN_DEFS.uln2003
    return { w, h, title: 'ULN2003', pins: [
      ...edge([i1, i2, i3, i4], 'left', w, h, 0.3, 0.84),
      ...edge([gnd, vcc], 'bottom', w, h, 0.32, 0.5),
      ...edge(sock, 'top', w, h, 0.18, 0.62),
    ], art: (
      <>
        <rect x="1" y="1" width={w - 2} height={h - 2} rx="8" fill="#1f8a45" stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
        <rect x={w * 0.14} y="6" width={w * 0.52} height="20" rx="3" fill="#f2f0e8" stroke="#a8a49a" />
        <rect x={w * 0.3} y="40" width="26" height="66" rx="2" fill="#18181a" />
        <text x={w * 0.3 + 13} y="73" textAnchor="middle" fontSize="7" fontWeight="700" fill="#c9ccd2" transform={`rotate(90 ${w * 0.3 + 13} 73)`}>ULN2003</text>
        {['A', 'B', 'C', 'D'].map((n, i) => (
          <g key={n}><circle cx={w - 28} cy={38 + i * 18} r="5.5" fill="#dc2626" stroke="#7f1d1d" />
            <text x={w - 14} y={41 + i * 18} textAnchor="middle" fontSize="8" fontWeight="800" fill="#fff">{n}</text></g>
        ))}
        <text x={w * 0.62} y={h - 12} textAnchor="middle" fontSize="8" fontWeight="700" fill="#dcfce7">5–12V</text>
      </>
    ) }
  },
  // 28BYJ-48: round can with the shaft, wire box, and the five-wire cable whose
  // plug pins (in wire-colour order) sit on the bottom edge.
  stepper: () => {
    const w = 140, h = 118, cx = 70, cy = 50
    const WIRE = { BLUE: '#2563eb', PINK: '#ec4899', YELLOW: '#eab308', ORANGE: '#f97316', RED: '#dc2626' }
    const pins = edge(PIN_DEFS.stepper, 'bottom', w, h, 0.28, 0.72)
    return { w, h, title: 'STEPPER', pins, art: (
      <>
        {pins.map(p => <line key={p.pin} x1={cx + (p.x - cx) * 0.4} y1={cy + 34} x2={p.x} y2={h - 6} stroke={WIRE[p.pin]} strokeWidth="3" />)}
        <rect x={cx - 26} y={cy - 12} width="52" height="50" rx="5" fill="#2c66d1" />
        <rect x="8" y={cy - 7} width={w - 16} height="14" rx="7" fill="#b3b9c1" stroke="#8a929d" />
        <circle cx={cx} cy={cy} r="38" fill="#c2c7ce" stroke="#8a929d" strokeWidth="1.5" />
        <circle cx={cx} cy={cy - 16} r="9" fill="#b3b9c1" stroke="#8a929d" />
        <circle cx={cx} cy={cy - 16} r="4.5" fill="#d2a64a" />
        <text x={cx} y={cy + 14} textAnchor="middle" fontSize="10" fontWeight="800" fill="#1f2937">28BYJ-48</text>
        <rect x={cx - 22} y={h - 14} width="44" height="10" rx="2" fill="#f1efe6" stroke="#a8a49a" />
      </>
    ) }
  },
  esp32: () => {
    const left = ESP32_PINS.filter(p => p.side === 'left').map(p => p.name)
    const right = ESP32_PINS.filter(p => p.side === 'right').map(p => p.name)
    const w = 150, h = 26 + Math.max(left.length, right.length) * 17 + 60
    // Pads run down the header strips, not across the whole edge.
    const column = (names, x) => names.map((pin, i) => ({ pin, x, y: 26 + i * 17, side: x === 0 ? 'left' : 'right' }))
    return {
      w, h, title: 'ESP32',
      art: <Esp32Art w={w} h={h} />,
      pins: [...column(left, 0), ...column(right, w)],
    }
  },
  // Gripper: the claw drawn open, its servo lead (SIGNAL VCC GND) along the bottom.
  gripper: () => {
    const w = 150, h = 86
    return { w, h, title: 'GRIPPER', pins: edge(PIN_DEFS.gripper, 'bottom', w, h, 0.25, 0.75), art: (
      <>
        <rect x="1" y="22" width={w * 0.5} height={h - 23} rx="8" fill="#2563eb" stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
        <rect x={w * 0.42} y="30" width="22" height="30" rx="3" fill="#23262d" />
        <path d={`M${w * 0.55} 34 L${w - 8} 8 L${w - 4} 16 L${w * 0.62} 40 Z`} fill="#23262d" />
        <path d={`M${w * 0.55} 56 L${w - 8} 76 L${w - 4} 68 L${w * 0.62} 50 Z`} fill="#23262d" />
        <rect x={w - 14} y="4" width="10" height="16" rx="2" fill="#111" /><rect x={w - 14} y="64" width="10" height="16" rx="2" fill="#111" />
        <text x={w * 0.25} y="52" textAnchor="middle" fontSize="11" fontWeight="800" fill="#fff" letterSpacing="1">CLAW</text>
      </>
    ) }
  },
}
// Exported for tests: every wireable type must get a real shape whose pins match
// PIN_DEFS, so a newly added board can't silently fall back to the generic
// module art (which is how the ESP32 first appeared: one blue box, 30 pins on
// a single edge).
// `sprite` = use the measured 3D-model layout (card proportions + terminal positions). It applies from the first frame, so the card never jumps when the render arrives; only a failed render (`null`) reverts to the hand-drawn layout.
export function shapeOf(type, obj, sprite = false) {
  const sh = baseShapeOf(type, obj)
  const laid = sprite ? applySpritePins(sh, type) : sh
  return laid === sh && PHYS_K[type] ? scaleShape(sh, PHYS_K[type]) : laid        // real size: sprite parts by cm table, SVG parts by factor
}
function baseShapeOf(type, obj) {
  if (type === 'breadboard') return breadboardShape()
  if (type === 'resistor') return resistorShape(obj?.resistance ?? 220)
  if (type === 'pushbutton') return pushbuttonShape()
  if (type === 'potentiometer') return potentiometerShape()
  if (type === 'capacitor') return capacitorShape(obj?.capacitance ?? 100)
  if (type === 'diode') return diodeShape()
  if (type === 'transistor') return transistorShape()
  if (type === 'battery') return batteryShape()
  if (type === 'slideswitch') return slideswitchShape()
  if (type === 'arduino') return arduinoShape()
  if (type === 'microbit') return microbitShape()
  if (type === 'subo') return suboShape()
  if (type === 'esp32') return SHAPES.esp32()
  if (type === 'l298n') return SHAPES.l298n()
  if (type === 'uln2003') return SHAPES.uln2003()
  if (type === 'pca9685') return SHAPES.pca9685()
  if (type === 'tft28') return SHAPES.tft28()
  if (type === 'stepper') return SHAPES.stepper()
  if (type === 'servo') return servoShape()
  if (type === 'servo_cr') return servoShape(true)
  if (type === 'gripper') return SHAPES.gripper()
  if (type === 'motor' || type === 'motor_bo' || type === 'motor_dc' || type === 'motor_enc') return motorShape(type)
  if (type === 'led') return ledShape()
  return moduleShape(type)
}

// Card positions + the camera survive leaving and re-opening the Workbench (session only).
const savedPos = new Map()
const savedRot = new Map()   // compId → quarter turns (0–3)
const NEXT_SIDE = { top: 'right', right: 'bottom', bottom: 'left', left: 'top' }
// Turn a shape clockwise by r quarter turns: pins (and the side each wire leaves on) turn with it.
function rotateShape(s, r) {
  let { w, h, pins } = s
  for (let i = 0; i < r; i++) {
    pins = pins.map(q => ({ ...q, x: h - q.y, y: q.x, side: NEXT_SIDE[q.side] }))
    ;[w, h] = [h, w]
  }
  return { ...s, w, h, pins, rot: r, w0: s.w, h0: s.h }
}
// terminal dot size: 13 px normally, smaller where the real pitch is tight (so neighbours stay individually clickable)
const withDot = (s) => ({ ...s, dot: s.pins.length > 60 ? 9 : Math.max(7, Math.min(13, minPinGap(s.pins) * 0.88)) })
const rotTransform = (s) => {
  const r = s.rot ?? 0
  return r === 1 ? `translate(${s.h0} 0) rotate(90)` : r === 2 ? `translate(${s.w0} ${s.h0}) rotate(180)` : r === 3 ? `translate(0 ${s.w0}) rotate(270)` : undefined
}
let savedView = null
const LABEL_PAD = 22   // room for pin labels outside the body
const GRID = 20        // minor grid step (world px); major lines every 5
const ZMIN = 0.25, ZMAX = 3
const clampK = (k) => Math.min(ZMAX, Math.max(ZMIN, k))
const snap = (v) => Math.round(v / 10) * 10

// Tinkercad-style wire palette (Inspector). `null` = automatic role colour.
const WIRE_COLORS = [
  ['#ef4444', 'Red'], ['#1f2937', 'Black'], ['#f97316', 'Orange'], ['#eab308', 'Yellow'],
  ['#22c55e', 'Green'], ['#14b8a6', 'Turquoise'], ['#3b82f6', 'Blue'], ['#a855f7', 'Purple'],
  ['#ec4899', 'Pink'], ['#92400e', 'Brown'], ['#9ca3af', 'Grey'], ['#ffffff', 'White'],
]
// The canvas is always white (like Tinkercad), so text drawn ON it uses fixed ink,
// not the theme tokens (same rule as the 3D canvas).
const INK = { label: '#334155', name: '#0f172a', hint: '#64748b' }

export default function WiringWorkbench({ onClose, embedded = false }) {
  const objects     = useSceneStore(s => s.objects)
  const connections = useElectronicsStore(s => s.connections)
  const addWire     = useElectronicsStore(s => s.addWireConnection)
  const updateWire  = useElectronicsStore(s => s.updateWireConnection)
  const removeWire  = useElectronicsStore(s => s.removeWireConnection)
  const { snapshot } = useHistory()
  const { simActive, preparing, toggle: toggleSim } = useSimToggle()
  const sensorValues   = useElectronicsStore(s => s.sensorValues)
  const setSensorValue = useElectronicsStore(s => s.setSensorValue)
  const addObject      = useSceneStore(s => s.addObject)
  const updateObject   = useSceneStore(s => s.updateObject)
  const selectObject   = useSceneStore(s => s.selectObject)
  const [ledB, setLedB] = useState({})              // live LED brightness while a sketch runs
  const [sketchLive, setSketchLive] = useState(false)
  const [sprites, setSprites] = useState({})            // part type → rendered 3D-model sprite {url,w,h}
  useEffect(() => {
    const t = setInterval(() => {
      const live = simulationManager.isRunning()
      setSketchLive(l => (l === live ? l : live))
      const next = live ? { ...simulationManager.ledBrightness } : {}
      setLedB(prev => {
        const ks = new Set([...Object.keys(prev), ...Object.keys(next)])
        for (const k of ks) if (prev[k] !== next[k]) return next
        return prev
      })
    }, 120)
    return () => clearInterval(t)
  }, [])

  const comps = useMemo(() => objects.filter(o => ELEC_TYPES.has(o.type)), [objects])
  useEffect(() => {
    for (const t of new Set(comps.map(c => c.type))) {
      if (SPRITE_VIEW[t] && !(t in sprites)) getSprite(t).then(sp => setSprites(prev => (t in prev ? prev : { ...prev, [t]: sp })))
    }
  }, [comps])   // eslint-disable-line react-hooks/exhaustive-deps
  const [rots, setRots] = useState(() => Object.fromEntries(savedRot))
  const shapes = useMemo(() => Object.fromEntries(comps.map(c => [c.id, withDot(rotateShape(shapeOf(c.type, c, sprites[c.type] !== null), rots[c.id] ?? 0))])), [comps, rots, sprites])
  const selfOk = (id) => compById[id]?.type === 'breadboard'
  const compById = useMemo(() => Object.fromEntries(comps.map(c => [c.id, c])), [comps])

  const surfRef = useRef(null)
  const drag    = useRef(null)      // { type:'card'|'wire'|'pan'|'bend', … }
  const [pos, setPos] = useState(() => Object.fromEntries(savedPos))
  const [view, setViewState] = useState(() => savedView ?? { x: 0, y: 0, k: 1 })
  const viewRef = useRef(view)
  const setView = (v) => {
    const nv = typeof v === 'function' ? v(viewRef.current) : v
    viewRef.current = nv; savedView = nv; setViewState(nv)
  }
  const [draft, setDraft]       = useState(null)   // wire being drawn { fromPinId, points[], cursor }
  const [selWire, setSelWire]   = useState(null)   // selected connection id
  const [hoverPin, setHoverPin] = useState(null)   // { compId, pin }
  const [panning, setPanning]   = useState(false)
  const [menu, setMenu] = useState(null)           // { connId, x, y }
  const [reconnect, setReconnect] = useState(null) // { connId, end }
  const [tray, setTray] = useState(true)
  const [selComp, setSelComp] = useState(null)     // selected part (rotate with R)
  const [reCursor, setReCursor] = useState(null)   // world cursor while a wire end is being moved
  const [hoverWire, setHoverWire] = useState(null)
  const [notice, setNotice] = useState(null)       // { text } — why a connection was refused
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(null), 2600); return () => clearTimeout(t) }, [notice])

  // Auto-layout: boards on the left, parts flowing to the right.
  useEffect(() => {
    setPos(prev => {
      const next = { ...prev }
      const boards = comps.filter(c => c.type === 'arduino' || c.type === 'subo' || c.type === 'esp32' || c.type === 'microbit')
      const parts  = comps.filter(c => !boards.includes(c))
      let by = 60
      for (const c of boards) if (!next[c.id]) { next[c.id] = { x: 190, y: by + (c.type === 'microbit' ? 110 : 0) }; by += shapes[c.id].h + 150 }
      // Parts flow left → right by their real width, wrapping into rows.
      let x = 720, y = 60, rowH = 0
      for (const c of parts) {
        const { w, h } = shapes[c.id]
        if (x > 720 && x + w > 1420) { x = 720; y += rowH + 110; rowH = 0 }
        if (!next[c.id]) next[c.id] = { x, y }
        x += w + 70; rowH = Math.max(rowH, h)
      }
      for (const [id, p] of Object.entries(next)) savedPos.set(id, p)
      return next
    })
  }, [comps, shapes])

  // A wire that was deleted elsewhere can't stay selected.
  useEffect(() => { if (selWire && !connections[selWire]) setSelWire(null) }, [connections, selWire])

  const pinXY = (compId, pin) => {
    const s = shapes[compId], p = pos[compId]
    const def = s?.pins.find(q => q.pin === pin)
    if (!def || !p) return null
    return { x: p.x + LABEL_PAD + def.x, y: p.y + LABEL_PAD + def.y, side: def.side }
  }
  const pinIdXY = (pinId) => { const [c, p] = (pinId ?? '').split(':'); return pinXY(c, p) }

  // Screen ↔ world (the parts layer is translated + scaled by `view`).
  const toWorld = (e) => {
    const r = surfRef.current.getBoundingClientRect(), v = viewRef.current
    return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k }
  }
  const zoomAt = (f, sx, sy) => setView(v => {
    const k = clampK(v.k * f), r = k / v.k
    return { k, x: sx - (sx - v.x) * r, y: sy - (sy - v.y) * r }
  })
  const zoomCenter = (f) => { const el = surfRef.current; if (el) zoomAt(f, el.clientWidth / 2, el.clientHeight / 2) }

  // Zoom to fit every part (Tinkercad's "Zoom to fit").
  const fit = () => {
    const el = surfRef.current; if (!el) return
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const [id, p] of Object.entries(pos)) {
      const s = shapes[id]; if (!s) continue
      const bl = s.bleed ?? 0
      x0 = Math.min(x0, p.x - bl); y0 = Math.min(y0, p.y - bl)
      x1 = Math.max(x1, p.x + s.w + 2 * LABEL_PAD + bl * 0.3); y1 = Math.max(y1, p.y + s.h + 2 * LABEL_PAD + 24)
    }
    for (const c of Object.values(connections)) for (const q of c.points ?? []) {
      x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y)
    }
    if (!isFinite(x0)) { setView({ x: 0, y: 0, k: 1 }); return }
    const W = el.clientWidth - (tray ? 248 : 0), H = el.clientHeight, m = 48      // the Components tray covers the right 240 px
    const k = clampK(Math.min((W - 2 * m) / (x1 - x0), (H - 2 * m) / (y1 - y0), 1.25))
    setView({ k, x: (W - (x1 - x0) * k) / 2 - x0 * k, y: (H - (y1 - y0) * k) / 2 - y0 * k })
  }
  const fitted = useRef(!!savedView)
  useEffect(() => {
    if (!fitted.current && comps.length && comps.every(c => pos[c.id])) { fitted.current = true; fit() }
  })   // eslint-disable-line react-hooks/exhaustive-deps

  // Wheel: mouse wheel / pinch zooms at the cursor, two-finger trackpad scroll pans.
  useEffect(() => {
    const el = surfRef.current; if (!el) return
    const onWheel = (e) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50)
      if (e.ctrlKey || e.metaKey || mouseWheel) zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top)
      else setView(v => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const focusSurface = () => surfRef.current?.focus({ preventScroll: true })

  // ── wiring ────────────────────────────────────────────────────────────────
  const snapPt = (w) => ({ x: snap(w.x), y: snap(w.y) })
  // Full right-angle polyline of a stored wire (pin → corners → pin).
  const routeOf = (c) => {
    const a = pinIdXY(c.fromPinId), b = pinIdXY(c.toPinId)
    return a && b ? orthoRoute(a, c.points ?? [], b) : null
  }
  const refuse = (reason) => setNotice({ text: reason })

  const finish = (toPinId) => {
    if (!draft) return
    const from = draft.fromPinId
    const chk = pinCheck(connections, from, toPinId, null, selfOk)
    if (!chk.ok) { refuse(chk.reason); return }                 // stay in draw mode, wire keeps following
    const full = orthoRoute(pinIdXY(from), draft.points, pinIdXY(toPinId))
    const id = uuidv4()
    addWire(from, toPinId, id, full.length > 2 ? { points: full.slice(1, -1) } : undefined)
    snapshot('wire')
    setSelWire(id)
    setDraft(null)
    focusSurface()
  }

  const completeReconnect = (pinId) => {
    const c = connections[reconnect?.connId]
    if (!c) { setReconnect(null); setReCursor(null); return }
    const other = reconnect.end === 'fromPinId' ? c.toPinId : c.fromPinId
    const chk = pinCheck(connections, pinId, other, reconnect.connId, selfOk)
    if (!chk.ok) { refuse(chk.reason); return }
    updateWire(reconnect.connId, { [reconnect.end]: pinId, points: undefined })   // fresh route to the new pin
    snapshot('reconnect wire')
    setReconnect(null); setReCursor(null)
    focusSurface()
  }

  const deleteWire = (id) => {
    objectManager.removeWire?.(id)
    removeWire(id)
    snapshot('delete wire')
    setSelWire(null)
  }

  const setWirePoints = (id, points, label) => {
    updateWire(id, { points: points.length ? points : undefined })
    if (label) snapshot(label)
  }
  // Re-bake a wire's corners as its real right-angle route (drops redundant ones).
  const normalizeWire = (id) => {
    const c = useElectronicsStore.getState().connections[id]; if (!c) return
    const full = routeOf(c); if (!full) return
    setWirePoints(id, full.slice(1, -1))
  }

  // Add a part from the tray (dropped at `at`, or at the middle of the view).
  const addPart = async (item, at) => {
    const { type, variant } = item
    fitted.current = true                       // the user is placing parts: never re-fit the view under them
    const mk = modelKeyOf(type)
    if (hasModel(mk) && !isModelLoaded(mk)) await ensureModels([mk])
    const overrides = variant ? variantOverrides(variant, useSceneStore.getState().objects) : undefined
    const obj = addObject(type, undefined, overrides)
    if (type === 'potentiometer') setSensorValue(obj.id, 512)
    const sh = shapeOf(type, obj)
    const el = surfRef.current, v = viewRef.current
    const c = at ?? { x: ((el?.clientWidth ?? 800) / 2 - v.x) / v.k, y: ((el?.clientHeight ?? 500) / 2 - v.y) / v.k }
    let np = { x: snap(c.x - sh.w / 2 - LABEL_PAD), y: snap(c.y - sh.h / 2 - LABEL_PAD) }
    if (!at) {                                    // click-to-add: spiral out from the middle to the first free spot
      const W = sh.w + 2 * LABEL_PAD, H = sh.h + 2 * LABEL_PAD + 24
      const rects = comps.map(o => { const p = savedPos.get(o.id) ?? pos[o.id], q = shapes[o.id]; return p && q ? { x: p.x - (q.bleed ?? 0), y: p.y - (q.bleed ?? 0) * 0.5, w: q.w + 2 * LABEL_PAD + (q.bleed ?? 0), h: q.h + 2 * LABEL_PAD + 24 + (q.bleed ?? 0) * 0.5 } : null }).filter(Boolean)
      const clash = (x, y) => rects.some(r => x < r.x + r.w + 16 && x + W > r.x - 16 && y < r.y + r.h + 16 && y + H > r.y - 16)
      search: for (let r = 0; r < 14; r++) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        const x = np.x + dx * 90, y = np.y + dy * 80
        if (!clash(x, y)) { np = { x: snap(x), y: snap(y) }; break search }
      }
    }
    savedPos.set(obj.id, np); setPos(p => ({ ...p, [obj.id]: np }))
    setSelComp(obj.id); setSelWire(null); selectObject(obj.id)
    snapshot('add part')
  }
  const duplicatePart = () => {
    if (!selComp) return
    const src = pos[selComp]
    selectObject(selComp); duplicateSelection()
    const nid = useSceneStore.getState().selectedId
    if (nid && nid !== selComp && src) {
      const np = { x: src.x + 40, y: src.y + 40 }
      savedPos.set(nid, np); setPos(p => ({ ...p, [nid]: np }))
      const o = useSceneStore.getState().objects.find(x => x.id === selComp)
      if (o?.type === 'potentiometer') setSensorValue(nid, sensorValues[selComp] ?? 512)
      setSelComp(nid)
    }
  }
  const deletePart = () => { if (!selComp) return; selectObject(selComp); deleteSelection(); setSelComp(null) }
  const onDropPart = (e) => {
    const raw = e.dataTransfer?.getData('application/x-constructa-part'); if (!raw) return
    e.preventDefault()
    addPart(JSON.parse(raw), toWorld(e))
  }

  // Rotate a part by quarter turns around its centre; its wires stay on its pins.
  const rotateComp = (id, dir = 1) => {
    const base = shapes[id]; const p = savedPos.get(id) ?? pos[id]; if (!base || !p) return
    // Read the CURRENT quarter-turn from the synchronous map (not render state) so fast repeated
    // key presses compound instead of all starting from the same stale value.
    const cur = savedRot.get(id) ?? rots[id] ?? 0
    const r = (((cur + dir) % 4) + 4) % 4
    const odd = (n) => n % 2 === 1
    const w0 = base.w0 ?? base.w, h0 = base.h0 ?? base.h
    const dims = (q) => (odd(q) ? { w: h0, h: w0 } : { w: w0, h: h0 })
    const a = dims(cur), b = dims(r)                           // size before / after: swaps on each quarter turn
    const np = { x: Math.round(p.x + (a.w - b.w) / 2), y: Math.round(p.y + (a.h - b.h) / 2) }
    savedRot.set(id, r); savedPos.set(id, np)
    setRots(o => ({ ...o, [id]: r })); setPos(o => ({ ...o, [id]: np }))
  }

  // ── pointer handling ──────────────────────────────────────────────────────
  const onMove = (e) => {
    const d = drag.current
    if (d?.type === 'pan') { setView(v => ({ ...v, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy })); return }
    const w = toWorld(e)
    if (d?.type === 'card') {
      const np = { x: w.x - d.ox, y: w.y - d.oy }
      savedPos.set(d.id, np)
      setPos(p => ({ ...p, [d.id]: np }))
    } else if (d?.type === 'bend') {
      d.moved = true
      setWirePoints(d.connId, dragCorner(d.full, d.k, snapPt(w)).slice(1, -1))
    } else if (d?.type === 'seg') {
      d.moved = true
      setWirePoints(d.connId, dragSegment(d.full, d.i, snapPt(w)).slice(1, -1))
    } else if ((d?.type === 'wire' || d?.type === 'end') && !d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6) d.moved = true
    if (draft) setDraft(dr => dr && { ...dr, cursor: snapPt(w) })
    if (reconnect) setReCursor(snapPt(w))
  }
  const onUp = () => {
    const d = drag.current; drag.current = null
    setPanning(false)
    if (d?.type === 'wire' && d.moved) setDraft(null)        // dragged off a pin and let go on nothing
    if (d?.type === 'end' && d.moved) { setReconnect(null); setReCursor(null) }
    if ((d?.type === 'bend' || d?.type === 'seg') && d.moved) { normalizeWire(d.connId); snapshot(d.type === 'bend' ? 'move wire corner' : 'move wire segment') }
  }

  const onSurfaceDown = (e) => {
    focusSurface()
    if (drag.current || e.button === 2) return                // a card / pin / handle took it
    if (draft && e.button === 0) {                            // drawing: click empty space = fix a corner here
      const full = orthoRoute(pinIdXY(draft.fromPinId), draft.points, snapPt(toWorld(e)))
      setDraft(dr => ({ ...dr, points: full.slice(1) }))
      return
    }
    if (reconnect && e.button === 0) { setReconnect(null); setReCursor(null); return }
    setSelWire(null); setSelComp(null)
    drag.current = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y }
    setPanning(true)
  }

  const startCard = (id) => (e) => {
    if (e.button !== 0 || draft || reconnect) return          // while drawing, a click on a part = corner
    const w = toWorld(e)
    setSelComp(id); setSelWire(null); selectObject(id)
    if (compById[id]?.type === 'pushbutton' && (simActive || sketchLive)) {          // a running simulation: hold = pressed
      setSensorValue(id, 1)
      window.addEventListener('mouseup', () => setSensorValue(id, 0), { once: true })
      return
    }
    drag.current = { type: 'card', id, ox: w.x - pos[id].x, oy: w.y - pos[id].y }
    if (compById[id]?.type === 'slideswitch') {                        // a click (not a drag) flips the switch
      const x0 = e.clientX, y0 = e.clientY
      window.addEventListener('mouseup', (u) => { if (Math.hypot(u.clientX - x0, u.clientY - y0) < 4) setSensorValue(id, useElectronicsStore.getState().sensorValues[id] ? 0 : 1) }, { once: true })
    }
  }

  const pinDown = (compId, pin) => (e) => {
    e.stopPropagation(); focusSurface()
    if (e.button !== 0) return
    const pinId = `${compId}:${pin}`
    if (reconnect) { completeReconnect(pinId); return }
    if (draft) { finish(pinId); return }                      // click-mode: second pin ends the wire
    const pp = pinXY(compId, pin); if (!pp) return
    drag.current = { type: 'wire', from: pinId, sx: e.clientX, sy: e.clientY, moved: false }
    setSelWire(null)
    setDraft({ fromPinId: pinId, points: [], cursor: { x: pp.x, y: pp.y } })
  }
  const pinUp = (compId, pin) => (e) => {
    e.stopPropagation()
    const d = drag.current
    const to = `${compId}:${pin}`
    if (d?.type === 'end') { drag.current = null; if (d.moved) completeReconnect(to); return }
    if (d?.type !== 'wire') { onUp(); return }
    drag.current = null
    if (to !== d.from) finish(to)                             // drag-mode: released on another pin
    // released on the same pin → stay in click-mode, the wire follows the cursor
  }

  const wireDown = (id) => (e) => {
    if (draft || reconnect || e.button !== 0) return          // while drawing, let it become a corner
    e.stopPropagation(); focusSurface()
    setSelWire(id)
  }
  const openMenu = (connId) => (e) => { e.preventDefault(); e.stopPropagation(); setSelWire(connId); setMenu({ connId, x: e.clientX, y: e.clientY }) }

  // Handles on the selected wire: grabbing one remembers the current right-angle route.
  const grabCorner = (connId, k, full) => (e) => {
    e.stopPropagation(); if (e.button !== 0) return
    focusSurface(); drag.current = { type: 'bend', connId, k, full, moved: false }
  }
  const grabSegment = (connId, i, full) => (e) => {
    e.stopPropagation(); if (e.button !== 0) return
    focusSurface(); drag.current = { type: 'seg', connId, i, full, moved: false }
  }
  const grabEnd = (connId, end) => (e) => {
    e.stopPropagation(); if (e.button !== 0) return
    focusSurface()
    drag.current = { type: 'end', sx: e.clientX, sy: e.clientY, moved: false }
    setReconnect({ connId, end }); setReCursor(toWorld(e))
  }
  const removeCorner = (connId, k, full) => (e) => {
    e.stopPropagation()
    setWirePoints(connId, full.slice(1, -1).filter((_, j) => j !== k - 1), 'remove wire corner')
    normalizeWire(connId)
  }

  const stateRef = useRef({})
  stateRef.current = { selWire, draft, reconnect }

  const onKey = (e) => {
    const stop = () => { e.preventDefault(); e.stopPropagation() }
    if (e.key === 'Escape') { stop(); if (draft) setDraft(null); else if (reconnect) { setReconnect(null); setReCursor(null) } else setSelWire(null); return }
    if (draft && e.key === 'Backspace') { stop(); setDraft(dr => dr.points.length ? { ...dr, points: dr.points.slice(0, -1) } : null); return }
    if (selWire && (e.key === 'Delete' || e.key === 'Backspace')) { stop(); deleteWire(selWire); return }
    if (e.ctrlKey || e.metaKey || e.altKey) return             // undo/redo etc. stay with the editor
    if (e.key === '+' || e.key === '=') { stop(); zoomCenter(1.2) }
    else if (e.key === '-' || e.key === '_') { stop(); zoomCenter(1 / 1.2) }
    else if ((e.key === 'r' || e.key === 'R') && selComp) { stop(); rotateComp(selComp, e.shiftKey ? -1 : 1) }
    else if (e.key === 'f' || e.key === 'F') { stop(); fit() }
  }

  // Delete / Backspace / Esc must act on the wire even if keyboard focus drifted off the canvas
  // (otherwise the editor's own Delete would remove the selected 3D part instead).
  const keyRef = useRef(onKey)
  keyRef.current = onKey
  useEffect(() => {
    const h = (e) => {
      if (!['Delete', 'Backspace', 'Escape'].includes(e.key)) return
      const t = e.target
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      const st = stateRef.current
      if (!(st.selWire || st.draft || st.reconnect)) return
      keyRef.current(e)
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [])

  // ── render helpers ────────────────────────────────────────────────────────
  const connList = Object.entries(connections)
  // Size of the wire layer so every stroke stays hit-testable.
  const extent = Object.entries(pos).reduce((m, [id, p]) => {
    const s = shapes[id]; if (!s) return m
    return { w: Math.max(m.w, p.x + s.w + 2 * LABEL_PAD + 60), h: Math.max(m.h, p.y + s.h + 2 * LABEL_PAD + 60) }
  }, { w: 400, h: 300 })
  for (const [, c] of connList) for (const q of c.points ?? []) { extent.w = Math.max(extent.w, q.x + 60); extent.h = Math.max(extent.h, q.y + 60) }

  // What the cursor is wiring FROM right now (a new wire's start, or the fixed end of a wire being moved).
  const drawingFrom = draft ? draft.fromPinId
    : reconnect ? (reconnect.end === 'fromPinId' ? connections[reconnect.connId]?.toPinId : connections[reconnect.connId]?.fromPinId)
    : null
  const checkPin = (pinId) => pinCheck(connections, drawingFrom, pinId, reconnect?.connId, selfOk)
  const connectedPins = new Set(connList.flatMap(([, c]) => [c.fromPinId, c.toPinId]))
  const hoverId = hoverPin ? `${hoverPin.compId}:${hoverPin.pin}` : null
  const hoverChk = drawingFrom && hoverId && hoverId !== drawingFrom ? checkPin(hoverId) : null
  // Where the free end of a wire being drawn / moved points: the hovered pin if it is valid, else the cursor.
  const liveTarget = (cursor) => (hoverChk?.ok ? pinXY(hoverPin.compId, hoverPin.pin) : cursor)
  const liveColor = hoverChk && !hoverChk.ok ? '#ef4444' : '#22c55e'

  const wiresAt = (pinId) => connList.filter(([, c]) => c.fromPinId === pinId || c.toPinId === pinId).length
  const sel = selWire ? connections[selWire] : null
  const selA = sel && pinIdXY(sel.fromPinId), selB = sel && pinIdXY(sel.toPinId)
  const hp = hoverPin && pinXY(hoverPin.compId, hoverPin.pin)
  const gridMinor = GRID * view.k, gridMajor = GRID * 5 * view.k

  return (
    <div className={`${embedded ? 'absolute' : 'fixed z-50'} inset-0 flex flex-col`} style={{ background: 'rgb(var(--g-950))' }}>
      {/* Toolbar */}
      <div className="flex items-center gap-3 px-4 h-11 shrink-0" style={{ background: 'rgb(var(--g-900))', borderBottom: '1px solid rgb(var(--g-700) / 0.55)' }}>
        <span className="flex items-center gap-1.5 text-sm font-bold" style={{ color: 'rgb(var(--g-100))' }}>
          <span style={{ color: 'rgb(var(--a-600))' }}><Icon name="zap" size={15} /></span> Workbench
        </span>
        <span className="text-[11px] hidden lg:inline truncate min-w-0 flex-1" style={{ color: 'rgb(var(--g-400))' }}>
          {reconnect ? 'Click (or drop on) the new pin for this wire end · Esc cancels'
            : draft ? 'Click empty space to fix a corner · click a pin to finish · Backspace removes a corner · Esc cancels'
            : selComp ? 'Part selected — R rotates it · its wires stay attached'
            : 'Click a pin to start a wire · drag a part to move it · click a part to rotate it · scroll to zoom'}
        </span>
        <div className="flex-1 lg:hidden" />
        <span className="hidden xl:flex items-center gap-3 text-[10px] shrink-0" style={{ color: 'rgb(var(--g-400))' }}>
          <Dot c={ROLE_COLORS.power} l="Power" /><Dot c={ROLE_COLORS.gnd} l="GND" /><Dot c={`linear-gradient(90deg, ${SIGNAL_COLORS.slice(0, 4).join(", ")})`} l="Signal (one colour each)" />
        </span>
        <span className="text-[11px] whitespace-nowrap shrink-0" style={{ color: 'rgb(var(--g-400))' }}>{comps.length} parts · {connList.length} wires</span>
        <button onClick={toggleSim} disabled={preparing} className="ui-btn flex items-center gap-1.5 font-semibold"
          style={{ color: simActive ? '#dc2626' : '#16a34a' }} title="Run the circuit with your code">
          <span style={{ fontSize: 10 }}>{simActive ? '■' : '▶'}</span>{simActive ? 'Stop Simulation' : preparing ? 'Preparing…' : 'Start Simulation'}
        </button>
        <button onClick={() => setTray(t => !t)} className="ui-btn" title="Show or hide the component tray">Components</button>
        <button onClick={onClose} className="ui-btn ui-btn-primary">Done</button>
      </div>

      {/* Part toolbar — always present (no layout shift): rotate · duplicate · delete · the part's own value */}
      <div className="flex items-center gap-2 px-4 h-9 shrink-0 text-[11px]" style={{ background: 'rgb(var(--g-900))', borderBottom: '1px solid rgb(var(--g-700) / 0.55)', color: 'rgb(var(--g-200))' }}>
        {selComp && compById[selComp] ? (() => {
          const c = compById[selComp]
          return (
            <>
              <span className="font-bold">{c.name}</span>
              <span style={{ color: 'rgb(var(--g-500))' }}>{shapes[selComp]?.title}</span>
              <span className="w-px h-4" style={{ background: 'rgb(var(--g-700))' }} />
              <button className="ui-btn !py-0.5" onClick={() => rotateComp(selComp, -1)} title="Rotate left (Shift+R)">↺</button>
              <button className="ui-btn !py-0.5" onClick={() => rotateComp(selComp, 1)} title="Rotate right (R)">↻ Rotate</button>
              <button className="ui-btn !py-0.5" onClick={duplicatePart} title="Duplicate (Ctrl+D)">Duplicate</button>
              <button className="ui-btn !py-0.5" style={{ color: '#dc2626' }} onClick={deletePart} title="Delete part (Del)">Delete</button>
              {c.type === 'resistor' && (
                <label className="flex items-center gap-1.5 ml-2">Resistance
                  <select aria-label="Resistance" value={c.resistance ?? 220} onChange={(e) => { updateObject(c.id, { resistance: Number(e.target.value) }); snapshot('resistor value') }}
                    className="rounded px-1 py-0.5" style={{ background: 'rgb(var(--g-800))', color: 'rgb(var(--g-100))', border: '1px solid rgb(var(--g-700))' }}>
                    {[10, 47, 100, 220, 330, 470, 1000, 2200, 4700, 10000, 47000, 100000, 1000000].map(v => <option key={v} value={v}>{fmtOhms(v)}</option>)}
                  </select>
                </label>
              )}
              {c.type === 'potentiometer' && (
                <label className="flex items-center gap-1.5 ml-2">Knob
                  <input aria-label="Knob" type="range" min="0" max="1023" value={sensorValues[c.id] ?? 512} onChange={(e) => setSensorValue(c.id, Number(e.target.value))} />
                  <span className="font-mono w-9">{sensorValues[c.id] ?? 512}</span>
                </label>
              )}
              {c.type === 'capacitor' && (
                <label className="flex items-center gap-1.5 ml-2">Capacitance
                  <select aria-label="Capacitance" value={c.capacitance ?? 100} onChange={(e) => { updateObject(c.id, { capacitance: Number(e.target.value) }); snapshot('capacitor value') }}
                    className="rounded px-1 py-0.5" style={{ background: 'rgb(var(--g-800))', color: 'rgb(var(--g-100))', border: '1px solid rgb(var(--g-700))' }}>
                    {[1, 10, 47, 100, 220, 470, 1000, 4700].map(v => <option key={v} value={v}>{fmtFarads(v)}</option>)}
                  </select>
                </label>
              )}
              {c.type === 'slideswitch' && <span className="ml-2" style={{ color: 'rgb(var(--g-400))' }}>Click the switch to slide it ({sensorValues[c.id] ? 'MID–B' : 'MID–A'})</span>}
              {c.type === 'pushbutton' && <span className="ml-2" style={{ color: 'rgb(var(--g-400))' }}>{simActive || sketchLive ? 'Hold the mouse on the button to press it' : 'Run your code, then hold the mouse on the button to press it'}</span>}
            </>
          )
        })() : <span style={{ color: 'rgb(var(--g-500))' }}>Click a part to rotate, duplicate or delete it · drag a part from Components to add it</span>}
      </div>

      {/* Canvas — white engineering grid, pan + zoom */}
      <div
        ref={surfRef}
        className="relative flex-1 overflow-hidden select-none outline-none"
        style={{
          backgroundColor: '#f3f5f8',          // Tinkercad Circuits: plain light grey, no grid
          cursor: panning ? 'grabbing' : draft || reconnect ? 'crosshair' : 'default',
        }}
        onMouseDown={onSurfaceDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={onUp}
        onContextMenu={(e) => { e.preventDefault(); if (draft) setDraft(null) }}
        onDragOver={(e) => { if (e.dataTransfer?.types?.includes('application/x-constructa-part')) e.preventDefault() }}
        onDrop={onDropPart}
        onKeyDown={onKey}
        tabIndex={-1}
      >
        <ArtDefs />
        <div style={{ position: 'absolute', left: 0, top: 0, width: extent.w, height: extent.h, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: '0 0' }}>
          {/* Parts */}
          {[...comps].sort((a, b) => (a.type === 'breadboard' ? 0 : 1) - (b.type === 'breadboard' ? 0 : 1)).map(c => {
            const p = pos[c.id], s = shapes[c.id]; if (!p || !s) return null
            return (
              <div key={c.id} className="absolute" style={{ left: p.x, top: p.y, width: s.w + 2 * LABEL_PAD, height: s.h + 2 * LABEL_PAD }}>
                <svg width={s.w} height={s.h} style={{ position: 'absolute', left: LABEL_PAD, top: LABEL_PAD, overflow: 'visible', cursor: draft ? 'crosshair' : 'move', filter: 'drop-shadow(0 1px 1.5px rgb(15 23 42 / 0.22))' }}
                  onMouseDown={startCard(c.id)} role="img" aria-label={`${c.name} (${s.title})`}>
                  <g transform={rotTransform(s)}>
                    {sprites[c.type]
                      ? <image href={sprites[c.type].url} x="0" y="0" width={s.w0} height={s.h0} preserveAspectRatio="none" pointerEvents="none" style={{ filter: SPRITE_VIEW[c.type]?.css }} />
                      : <g filter={c.type === 'breadboard' ? undefined : 'url(#fxPlastic)'}>{s.art}</g>}
                    {c.type === 'slideswitch' && s.knob && <rect x={sensorValues[c.id] ? s.knob.x1 : s.knob.x0} y={s.knob.y} width={s.knob.w} height={s.knob.h} rx="3" fill="url(#gDome)" stroke="#8a929b" pointerEvents="none" />}
                    {s.decor}
                    {c.type === 'led' && ledB[c.id] > 0 && <circle cx={s.w0 * 0.5} cy={36} r={40} fill="url(#gGlow)" opacity={Math.min(1, ledB[c.id] / 255)} pointerEvents="none" />}
                    {c.type === 'pushbutton' && sensorValues[c.id] ? <circle cx={s.w0 / 2} cy={32} r={19} fill="#000" opacity=".35" pointerEvents="none" /> : null}
                  </g>
                  {selComp === c.id && <rect x="-8" y="-8" width={s.w + 16} height={s.h + 16} rx="10" fill="none" stroke="#22c55e" strokeWidth="1.5" strokeDasharray="5 4" pointerEvents="none" />}
                </svg>
                {selComp === c.id && !draft && !reconnect && (
                  <div className="absolute flex gap-1" style={{ left: LABEL_PAD + s.w / 2, top: LABEL_PAD - 34, transform: 'translateX(-50%)', zIndex: 4 }}
                    onMouseDown={(e) => e.stopPropagation()}>
                    {[[-1, 'Rotate left (Shift+R)', '↺'], [1, 'Rotate right (R)', '↻']].map(([d, t, g]) => (
                      <button key={d} title={t} aria-label={t} onClick={() => { rotateComp(c.id, d); focusSurface() }}
                        className="w-7 h-7 rounded-full text-sm font-bold shadow-md" style={{ background: '#fff', border: '1px solid #cbd5e1', color: '#0f172a' }}>{g}</button>
                    ))}
                  </div>
                )}
                <div className="absolute text-[10px] font-semibold truncate pointer-events-none" style={{ left: LABEL_PAD, top: LABEL_PAD + s.h + (s.pins.some(q => q.side === 'bottom') ? 26 : 6), width: s.w, textAlign: 'center', color: INK.name }}>
                  {c.name}
                </div>
                {s.pins.map(({ pin, x, y, side, label, silk, hole }) => {
                  const role = pinRole(pin)
                  const pinId = `${c.id}:${pin}`
                  const hot = hoverPin?.compId === c.id && hoverPin?.pin === pin
                  const isSrc = drawingFrom === pinId
                  const chk = drawingFrom && !isSrc ? checkPin(pinId) : null
                  const bad = chk && !chk.ok
                  const linked = connectedPins.has(pinId)
                  const lx = side === 'left' ? -10 : side === 'right' ? 10 : 0
                  const ly = side === 'top' ? -11 : side === 'bottom' ? 11 : 0
                  if (hole) {                                     // breadboard hole: small square terminal
                    return (
                      <button key={pin}
                        onMouseDown={pinDown(c.id, pin)} onMouseUp={pinUp(c.id, pin)}
                        onMouseEnter={() => setHoverPin({ compId: c.id, pin })}
                        onMouseLeave={() => setHoverPin(h => (h?.compId === c.id && h?.pin === pin ? null : h))}
                        aria-label={`${c.name} pin ${label ?? pin}`}
                        className="absolute rounded-[2px]"
                        style={{
                          left: LABEL_PAD + x - 4.5, top: LABEL_PAD + y - 4.5, width: 9, height: 9, zIndex: 3, cursor: bad && hot ? 'not-allowed' : 'crosshair',
                          background: bad && hot ? '#ef4444' : hot || isSrc ? '#22c55e' : linked ? '#f59e0b' : 'transparent',
                          boxShadow: hot || isSrc || linked ? '0 0 0 2px rgb(15 23 42 / 0.55)' : 'none',
                        }} />
                    )
                  }
                  return (
                    <div key={pin}>
                      <button
                        onMouseDown={pinDown(c.id, pin)}
                        onMouseUp={pinUp(c.id, pin)}
                        onMouseEnter={() => setHoverPin({ compId: c.id, pin })}
                        onMouseLeave={() => setHoverPin(h => (h?.compId === c.id && h?.pin === pin ? null : h))}
                        aria-label={`${c.name} pin ${label ?? pin}`}
                        className="absolute rounded-full transition-transform"
                        style={{
                          left: LABEL_PAD + x - s.dot / 2, top: LABEL_PAD + y - s.dot / 2, width: s.dot, height: s.dot, zIndex: 3,
                          background: bad && hot ? '#ef4444' : hot ? '#22c55e' : ROLE_DOT[role],
                          border: `2px solid ${linked ? '#0f172a' : '#fff'}`,
                          cursor: bad ? 'not-allowed' : 'crosshair',
                          opacity: bad && !hot ? 0.35 : 1,
                          transform: hot || isSrc ? 'scale(1.35)' : 'none',
                          boxShadow: isSrc ? '0 0 0 3px #22c55e, 0 0 0 7px rgb(34 197 94 / 0.25)'
                            : bad && hot ? '0 0 0 3px #ef4444, 0 0 0 7px rgb(239 68 68 / 0.25)'
                            : chk?.ok ? '0 0 0 3px rgb(34 197 94 / 0.4)'
                            : '0 1px 3px rgb(0 0 0 / 0.35)',
                        }}
                      />
                  {!silk && <span className={`absolute ${c.type === 'ir_sensor' ? 'text-[6px] font-sans' : 'text-[8.5px] font-mono'} font-semibold pointer-events-none whitespace-nowrap${c.type === 'ir_sensor' ? ' rounded bg-white/90 px-px' : ''}`}
                        style={{
                          left: LABEL_PAD + x + lx + (c.type === 'ir_sensor' ? ({ OUT: -3, GND: 0, VCC: 3 }[pin] ?? 0) : 0), top: LABEL_PAD + y + ly,
                          transform: `${side === 'left' ? 'translate(-100%, -50%)' : side === 'right' ? 'translate(0, -50%)' : 'translate(-50%, -50%)'}${c.type === 'ir_sensor' ? ' scaleX(.78)' : ''}`,
                          color: INK.label,
                        }}>
                        {label ?? pin}
                      </span>}
                    </div>
                  )
                })}
              </div>
            )
          })}

          {/* Wires — above the parts, clickable only on the stroke */}
          <svg className="absolute inset-0" width={extent.w} height={extent.h} style={{ pointerEvents: 'none', overflow: 'visible' }}>
            {connList.map(([id, c]) => {
              let a = pinIdXY(c.fromPinId), b = pinIdXY(c.toPinId)
              if (!a || !b) return null
              const st = wireStyle(id, c)
              const moving = reconnect?.connId === id && reCursor
              let route
              if (moving) {                                   // one end follows the cursor while it is being moved
                const t = liveTarget(reCursor)
                route = reconnect.end === 'fromPinId' ? orthoRoute(t, [], b) : orthoRoute(a, [], t)
              } else route = orthoRoute(a, c.points ?? [], b)
              const d = roundedPath(route)
              const on = id === selWire, hov = id === hoverWire && !draft
              return (
                <g key={id} style={{ pointerEvents: draft || moving ? 'none' : 'stroke', cursor: 'pointer', opacity: moving ? 0.75 : 1 }}
                  onMouseDown={wireDown(id)} onContextMenu={openMenu(id)}
                  onMouseEnter={() => setHoverWire(id)} onMouseLeave={() => setHoverWire(h => (h === id ? null : h))}>
                  <title>{`${st.label} wire — click to select · right-click for more`}</title>
                  <path d={d} fill="none" stroke="transparent" strokeWidth="14" />
                  {(on || hov) && <path d={d} fill="none" stroke={on ? '#22c55e' : '#94a3b8'} strokeOpacity={on ? 0.4 : 0.35} strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />}
                  <path d={d} fill="none" stroke="#0f172a" strokeOpacity="0.22" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
                  <path d={d} fill="none" stroke={st.color} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
                </g>
              )
            })}

            {/* Wire being drawn: pin → fixed corners → cursor (right-angle preview) */}
            {draft && (() => {
              const a = pinIdXY(draft.fromPinId); if (!a) return null
              const route = orthoRoute(a, draft.points, liveTarget(draft.cursor))
              return (
                <g>
                  <path d={roundedPath(route)} fill="none" stroke={liveColor} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="8 5" />
                  {draft.points.map((q, i) => <circle key={i} cx={q.x} cy={q.y} r="4.5" fill="#fff" stroke={liveColor} strokeWidth="2.5" />)}
                </g>
              )
            })()}
          </svg>
          {/* Handles of the selected wire sit ABOVE the pins, so an end can be grabbed on its terminal */}
          <svg className="absolute inset-0" width={extent.w} height={extent.h} style={{ pointerEvents: 'none', overflow: 'visible', zIndex: 4 }}>
            {/* Selected wire: draggable ends, corners and segments */}
            {sel && selA && selB && !reconnect && (() => {
              const full = orthoRoute(selA, sel.points ?? [], selB)
              return (
                <g>
                  {full.slice(1, -1).map((q, j) => {
                    const k = j + 1
                    return (
                      <circle key={`c${k}`} cx={q.x} cy={q.y} r="5.5" fill="#fff" stroke="#22c55e" strokeWidth="2.5"
                        style={{ pointerEvents: 'all', cursor: 'move' }}
                        onMouseDown={grabCorner(selWire, k, full)} onDoubleClick={removeCorner(selWire, k, full)}>
                        <title>Drag to move this corner · double-click to remove it</title>
                      </circle>
                    )
                  })}
                  {full.length >= 4 && full.slice(1, -2).map((q, j) => {
                    const i = j + 1, n = full[i + 1]
                    const horiz = q.y === n.y
                    if (Math.abs(q.x - n.x) + Math.abs(q.y - n.y) < 24) return null
                    return (
                      <rect key={`s${i}`} x={(q.x + n.x) / 2 - 5} y={(q.y + n.y) / 2 - 5} width="10" height="10" rx="2"
                        fill="#22c55e" stroke="#fff" strokeWidth="1.5"
                        style={{ pointerEvents: 'all', cursor: horiz ? 'ns-resize' : 'ew-resize' }}
                        onMouseDown={grabSegment(selWire, i, full)}>
                        <title>Drag to slide this segment</title>
                      </rect>
                    )
                  })}
                  {[['fromPinId', selA], ['toPinId', selB]].map(([end, q]) => (
                    <circle key={end} cx={q.x} cy={q.y} r="8.5" data-wire-end fill="rgb(34 197 94 / 0.12)" stroke="#22c55e" strokeWidth="2"
                      style={{ pointerEvents: 'all', cursor: 'grab' }} onMouseDown={grabEnd(selWire, end)}>
                      <title>Drag this end onto another pin to reconnect it</title>
                    </circle>
                  ))}
                </g>
              )
            })()}
          </svg>
        </div>

        {/* (the part toolbar is the fixed row above the canvas) */}
        {tray && <PartTray onAdd={(it) => addPart(it)} />}

        {/* Why a connection was refused */}
        {notice && (
          <div role="alert" className="absolute bottom-5 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg text-xs font-semibold shadow-xl pointer-events-none"
            style={{ background: '#7f1d1d', color: '#fff', zIndex: 7 }}>✕ {notice.text}</div>
        )}

        {/* Empty state */}
        {comps.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-sm pointer-events-none" style={{ color: INK.hint }}>
            Add electronics (Arduino, motors, sensors…) from Build → Electronics to wire them here.
          </div>
        )}

        {/* Pin tooltip (screen space, so it stays readable at any zoom) */}
        {hp && !panning && (() => {
          const c = compById[hoverPin.compId]
          const def = shapes[hoverPin.compId]?.pins.find(q => q.pin === hoverPin.pin)
          const role = pinRole(hoverPin.pin)
          const n = wiresAt(`${hoverPin.compId}:${hoverPin.pin}`)
          return (
            <div className="absolute pointer-events-none px-2 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shadow-lg"
              style={{ left: hp.x * view.k + view.x, top: hp.y * view.k + view.y - 14, transform: 'translate(-50%, -100%)', background: '#0f172a', color: '#fff', zIndex: 5 }}>
              {c?.name}: <span className="font-mono">{def?.label ?? hoverPin.pin}</span>
              <span className="ml-1.5 font-normal" style={{ color: ROLE_DOT[role] === ROLE_COLORS.gnd ? '#94a3b8' : ROLE_DOT[role] }}>{ROLE_LABEL[role]}</span>
              {n > 0 && <span className="ml-1.5 font-normal" style={{ color: '#94a3b8' }}>· {n} wire{n > 1 ? 's' : ''}</span>}
              {hoverChk && !hoverChk.ok && hoverChk.reason && <div className="font-normal" style={{ color: '#fca5a5' }}>✕ {hoverChk.reason}</div>}
              {hoverChk?.ok && <div className="font-normal" style={{ color: '#86efac' }}>Click to connect</div>}
            </div>
          )
        })()}

        {/* Zoom controls (bottom-left, like Tinkercad) */}
        <div className="absolute left-3 bottom-3 flex flex-col items-center gap-1.5" style={{ zIndex: 6 }}
          onMouseDown={(e) => e.stopPropagation()}>
          {[
            [{ glyph: 'fit' }, 'Zoom to fit (F)', fit],
            [{ name: 'zoomIn' }, 'Zoom in (+)', () => zoomCenter(1.2)],
            [{ name: 'zoomOut' }, 'Zoom out (−)', () => zoomCenter(1 / 1.2)],
          ].map(([ic, label, fn]) => (
            <button key={label} onClick={fn} title={label} aria-label={label}
              className="w-9 h-9 flex items-center justify-center rounded-full transition-transform hover:scale-110 active:scale-95">
              <TrixIcon {...ic} shape="circle" size={30} style={{ '--trix-ink': '#000' }} />
            </button>
          ))}
          <div className="text-[10px] text-center font-bold" style={{ color: INK.hint }}>{Math.round(view.k * 100)}%</div>
        </div>

        {/* Wire inspector (top-right, like Tinkercad's wire colour panel) */}
        {sel && !menu && (
          <div className="absolute top-3 w-64 rounded-2xl p-3 shadow-2xl" style={{ right: tray ? 252 : 12, background: 'rgb(var(--g-900))', border: '1px solid rgb(var(--g-700) / 0.6)', zIndex: 6 }}
            onMouseDown={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 mb-2">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ background: wireStyle(selWire, sel).color, border: '1px solid rgb(0 0 0 / 0.2)' }} />
              <span className="text-xs font-bold flex-1" style={{ color: 'rgb(var(--g-100))' }}>Wire</span>
              <button onClick={() => setSelWire(null)} aria-label="Close" className="ui-icon-btn w-6 h-6 flex items-center justify-center rounded-md" style={{ color: 'rgb(var(--g-400))' }}><Icon name="close" size={13} /></button>
            </div>
            <div className="text-[11px] font-medium truncate" style={{ color: 'rgb(var(--g-100))' }}>{friendlyPin(sel.fromPinId, objects)}</div>
            <div className="text-[11px] truncate mb-3" style={{ color: 'rgb(var(--g-400))' }}>→ {friendlyPin(sel.toPinId, objects)}</div>

            <div className="text-[9px] font-bold uppercase tracking-wider mb-1.5" style={{ color: 'rgb(var(--g-500))' }}>Colour</div>
            <div className="flex flex-wrap gap-1.5 mb-3">
              <button onClick={() => { updateWire(selWire, { color: undefined }); snapshot('wire colour') }}
                title="Automatic — red for power, black for GND, a signal colour otherwise"
                className="h-6 px-2 rounded-full text-[10px] font-semibold border"
                style={!sel.color ? { borderColor: 'rgb(var(--a-600))', color: 'rgb(var(--a-600))' } : { borderColor: 'rgb(var(--g-700))', color: 'rgb(var(--g-400))' }}>
                Auto
              </button>
              {WIRE_COLORS.map(([c, name]) => (
                <button key={c} onClick={() => { updateWire(selWire, { color: c }); snapshot('wire colour') }} title={name} aria-label={`${name} wire`}
                  className="w-6 h-6 rounded-full"
                  style={{ background: c, boxShadow: sel.color === c ? '0 0 0 2px rgb(var(--g-900)), 0 0 0 4px rgb(var(--a-600))' : '0 0 0 1px rgb(0 0 0 / 0.25)' }} />
              ))}
            </div>

            <div className="flex gap-1.5">
              <button className="ui-btn flex-1 !px-1" disabled={!sel.points?.length}
                onClick={() => setWirePoints(selWire, [], 'reset wire route')} title="Forget your corners and use the automatic right-angle route">Reset route</button>
              <button className="ui-btn flex-1 !px-1 flex items-center justify-center gap-1" style={{ color: '#dc2626' }}
                onClick={() => deleteWire(selWire)} title="Delete wire (Del)"><Icon name="trash" size={13} /> Delete</button>
            </div>
            <div className="text-[10px] mt-2" style={{ color: 'rgb(var(--g-500))' }}>Drag a corner or a square handle to re-route · drag an end onto another pin to reconnect</div>
          </div>
        )}
      </div>

      {menu && <ConnectionMenu {...menu} onClose={() => setMenu(null)} onReconnect={(connId, end) => setReconnect({ connId, end })} />}
    </div>
  )
}

// The component tray (Tinkercad's right-hand "Components" panel): every wireable part drawn with its own
// 2D art. Drag one onto the canvas, or click it to drop it in the middle of the view.
const TRAY = CATEGORIES
  .map(cat => ({ ...cat, items: cat.items.filter(i => ELEC_TYPES.has(i.type)).map(i => ({ ...i, shape: shapeOf(i.type) })) }))
  .filter(cat => cat.items.length)
const PartTray = memo(function PartTray({ onAdd }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('all')
  const match = (i) => !q || `${i.label} ${i.desc ?? ''} ${i.type}`.toLowerCase().includes(q.toLowerCase())
  const groups = TRAY.filter(c => cat === 'all' || c.key === cat).map(c => ({ ...c, items: c.items.filter(match) })).filter(c => c.items.length)
  return (
    <div className="absolute top-0 right-0 bottom-0 w-60 flex flex-col" style={{ background: '#fff', borderLeft: '1px solid #d5dde8', zIndex: 6 }}
      onMouseDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()} data-testid="part-tray">
      <div className="px-3 pt-3 pb-2 flex flex-col gap-2" style={{ borderBottom: '1px solid #e5eaf1' }}>
        <div className="text-[11px] font-bold" style={{ color: INK.hint }}>Components</div>
        <select aria-label="Component category" value={cat} onChange={(e) => setCat(e.target.value)} className="rounded border px-2 py-1 text-xs" style={{ borderColor: '#cbd5e1', color: INK.name, background: '#fff' }}>
          <option value="all">All</option>
          {TRAY.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <input aria-label="Search components" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="rounded border px-2 py-1 text-xs" style={{ borderColor: '#cbd5e1', color: INK.name, background: '#fff' }} />
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {groups.map(g => (
          <div key={g.key}>
            <div className="text-[10px] font-bold uppercase tracking-wider px-1 pt-3 pb-1" style={{ color: INK.hint }}>{g.label}</div>
            <div className="grid grid-cols-2 gap-1.5">
              {g.items.map(it => (
                <button key={it.variant ?? it.type} draggable aria-label={`Add ${it.label}`}
                  onDragStart={(e) => { e.dataTransfer.setData('application/x-constructa-part', JSON.stringify({ type: it.type, variant: it.variant })); e.dataTransfer.effectAllowed = 'copy' }}
                  onClick={() => onAdd({ type: it.type, variant: it.variant })}
                  title={`${it.label} — ${it.desc ?? ''}\nDrag onto the canvas, or click to add`}
                  className="flex flex-col items-center gap-1 rounded-lg p-1.5 text-center hover:bg-slate-100" style={{ border: '1px solid #e5eaf1' }}>
                  <svg viewBox={`-6 -6 ${it.shape.w + 12} ${it.shape.h + 12}`} width="100%" height="46" preserveAspectRatio="xMidYMid meet" style={{ overflow: 'visible', pointerEvents: 'none' }}>{it.shape.art}</svg>
                  <span className="text-[10px] leading-tight" style={{ color: INK.name }}>{it.label}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
        {!groups.length && <div className="text-xs p-3" style={{ color: INK.hint }}>No components match.</div>}
      </div>
    </div>
  )
})

function Dot({ c, l }) {
  return <span className="flex items-center gap-1"><span className="w-4 h-[3px] rounded-full" style={{ background: c }} />{l}</span>
}
