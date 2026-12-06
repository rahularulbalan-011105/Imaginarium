import { useState, useRef, useEffect, useMemo } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useHistory } from '../hooks/useHistory.js'
import ConnectionMenu from './ConnectionMenu.jsx'
import Icon from './ui/IconClassic.jsx'
import TrixIcon from './ui/TrixTile.jsx'
import { objectManager } from '../managers/ObjectManager.js'
import { ELEC_TYPES, PIN_DEFS, pinRole, wireStyle, isDuplicate, friendlyPin, ROLE_COLORS, ROLE_LABEL, SIGNAL_COLORS } from '../utils/wiring.js'
import { ESP32_PINS } from '../utils/esp32Board.js'
import { getPart } from '../parts/registry.js'
import { pinsOf, PART_CATEGORIES } from '../parts/definePart.js'

// ─────────────────────────────────────────────────────────────────────────────
// Wiring Workbench — every electronics part drawn as a 2D component (board,
// servo, motor, LED, sensor module…) with its real pins on its edges, on a
// Tinkercad-Circuits-style white grid with pan + zoom.
// Wire it like Tinkercad: click a pin, click empty space to add bends, click
// another pin to finish (dragging pin → pin still works). Click a wire to select
// it → colour / straighten / delete in the inspector; double-click adds a bend,
// bend handles drag. Bends live on the connection as `points` (world coords).
// Reads/writes the single electronicsStore.connections list — the same wires as
// Pick a Pin and the 3D view. Right-click a wire → Edit / Reconnect / Delete.
// Lives in the main workspace (CenterWorkspace) when Electronics → Wiring → Workbench.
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
function Board({ w, h, fill, label, sub }) {
  return (
    <>
      <rect x="1" y="1" width={w - 2} height={h - 2} rx="12" fill={fill} stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
      {[[10, 10], [w - 10, 10], [10, h - 10], [w - 10, h - 10]].map(([cx, cy], i) => <circle key={i} cx={cx} cy={cy} r="3.2" fill="rgb(255 255 255 / 0.55)" />)}
      <rect x="1" y={h * 0.38} width="26" height="30" rx="3" fill="#cbd5e1" stroke="#94a3b8" />
      <rect x={w * 0.42} y={h * 0.42} width={w * 0.3} height="20" rx="2" fill="#111827" />
      <text x={w / 2} y={h * 0.33} textAnchor="middle" fontSize="15" fontWeight="800" fill="#fff" letterSpacing="2">{label}</text>
      {sub && <text x={w * 0.57} y={h * 0.42 + 14} textAnchor="middle" fontSize="9" fontWeight="700" fill="#e5e7eb">{sub}</text>}
      <rect x="12" y="7" width={w - 24} height="12" rx="3" fill="rgb(0 0 0 / 0.35)" />
      <rect x="12" y={h - 19} width={w - 24} height="12" rx="3" fill="rgb(0 0 0 / 0.35)" />
    </>
  )
}
function Module({ w, h, fill = '#1d4ed8', children }) {
  return (
    <>
      <rect x="1" y="1" width={w - 2} height={h - 2} rx="10" fill={fill} stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
      <rect x="8" y={h - 16} width={w - 16} height="10" rx="3" fill="rgb(0 0 0 / 0.3)" />
      {children}
    </>
  )
}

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
  arduino: () => {
    const w = 380, h = 160, pins = PIN_DEFS.arduino
    return { w, h, title: 'ARDUINO', art: <Board w={w} h={h} fill="#0f8f96" label="ARDUINO" sub="UNO" />,
      pins: [...edge(pins.slice(0, 17).reverse(), 'top', w, h, 0.22, 0.97), ...edge(pins.slice(17, 22), 'bottom', w, h, 0.3, 0.56), ...edge(pins.slice(22), 'bottom', w, h, 0.64, 0.95)] }
  },
  subo: () => {
    const w = 320, h = 160, pins = PIN_DEFS.subo
    return { w, h, title: 'SUBO', art: <Board w={w} h={h} fill="#17181c" label="SUBO" sub="ESP32-S3" />,
      pins: [...edge(pins.slice(0, 12), 'top', w, h, 0.07, 0.93), ...edge(pins.slice(12), 'bottom', w, h, 0.07, 0.93)] }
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
  // servo_cr (continuous) uses the same card with a dark case and a 360° badge.
  servo: (cr = false) => {
    const w = 150, h = 78
    const body = cr ? '#2a2c31' : '#2563eb', ear = cr ? '#18191c' : '#1e40af'
    return { w, h, title: cr ? '360° SERVO' : 'SERVO', pins: edge(PIN_DEFS.servo, 'bottom', w, h, 0.25, 0.75), art: (
      <>
        <rect x="1" y="12" width={w - 2} height={h - 13} rx="9" fill={body} stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
        <rect x="-0" y="24" width="12" height="18" rx="3" fill={ear} /><rect x={w - 12} y="24" width="12" height="18" rx="3" fill={ear} />
        <circle cx={w * 0.7} cy="14" r="12" fill="#f8fafc" stroke="#94a3b8" /><rect x={w * 0.7 - 22} y="10" width="44" height="8" rx="4" fill="#f8fafc" stroke="#94a3b8" />
        <circle cx={w * 0.7} cy="14" r="3" fill="#64748b" />
        <text x={w * 0.36} y="46" textAnchor="middle" fontSize="12" fontWeight="800" fill="#fff" letterSpacing="1.5">{cr ? 'FS90R' : 'SERVO'}</text>
        {cr && <text x={w * 0.36} y="60" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#9ca3af">360° · SPEED</text>}
      </>
    ) }
  },
  // motor_enc: the BO art + the blue encoder board on the left, its motor
  // pins (M1/M2) on the left edge and A · B · VCC · GND along the bottom.
  motor: (type) => {
    const enc = type === 'motor_enc'
    const w = 150, h = enc ? 84 : 74, bo = type === 'motor_bo' || enc
    const pins = enc
      ? [...edge(['TERM_A', 'TERM_B'], 'left', w, h, 0.3, 0.6), ...edge(['ENC_A', 'ENC_B', 'VCC', 'GND'], 'bottom', w, h, 0.12, 0.62)]
      : edge(PIN_DEFS[type], 'left', w, h, 0.3, 0.7)
    return { w, h, title: enc ? 'ENCODER MOTOR' : bo ? 'BO MOTOR' : 'DC MOTOR', pins, art: (
      <>
        {enc && <rect x="2" y="6" width="12" height={h - 12} rx="3" fill="#2357b8" stroke="#1e3a8a" />}
        <rect x="10" y="8" width={w * 0.62} height={h - 16} rx="10" fill={bo ? '#facc15' : '#cbd5e1'} stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
        <rect x={w * 0.62 + 6} y="20" width={w * 0.2} height={h - 40} rx="5" fill={bo ? '#eab308' : '#94a3b8'} />
        <rect x={w * 0.82 + 4} y={h / 2 - 4} width={w * 0.14} height="8" rx="2" fill="#475569" />
        <text x={w * 0.33 + 6} y={h / 2 + 4} textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#1f2937">{enc ? 'ENC MOTOR' : bo ? 'BO MOTOR' : 'DC MOTOR'}</text>
      </>
    ) }
  },
  led: () => {
    const w = 64, h = 96
    return { w, h, title: 'LED', pins: edge(PIN_DEFS.led, 'bottom', w, h, 0.3, 0.7), art: (
      <>
        <path d={`M14 54 V30 a18 18 0 0 1 36 0 V54 Z`} fill="#ef4444" stroke="rgb(0 0 0 / 0.25)" strokeWidth="1.5" />
        <rect x="9" y="52" width="46" height="8" rx="2" fill="#dc2626" />
        <path d="M23 26 q4 -8 12 -6" stroke="#fff" strokeOpacity="0.7" strokeWidth="3" fill="none" strokeLinecap="round" />
        <line x1={w * 0.3} y1="60" x2={w * 0.3} y2={h} stroke="#94a3b8" strokeWidth="2.5" /><line x1={w * 0.7} y1="60" x2={w * 0.7} y2={h - 8} stroke="#94a3b8" strokeWidth="2.5" />
      </>
    ) }
  },
  module: (type) => {
    const pins = PIN_DEFS[type]
    const w = Math.max(120, 30 + pins.length * 26), h = 92
    const T = { ultrasonic: 'ULTRASONIC', ir_sensor: 'IR SENSOR', oled: 'OLED', buzzer: 'BUZZER', gas_sensor: 'GAS', color_sensor: 'COLOR', ldr_sensor: 'LDR', dht11: 'DHT11',
      pir_sensor: 'PIR', flame_sensor: 'FLAME', soil_moisture: 'SOIL', rain_sensor: 'RAIN', sound_sensor: 'SOUND', touch_sensor: 'TOUCH', bmp280: 'BMP280', accelerometer: 'ACCEL', gyroscope: 'GYRO', hall_sensor: 'HALL' }[type] ?? type.toUpperCase()
    const fill = { oled: '#1e3a8a', buzzer: '#111827', dht11: '#0369a1', gas_sensor: '#0f766e',
      pir_sensor: '#166534', sound_sensor: '#991b1b', touch_sensor: '#b91c1c', bmp280: '#6b21a8', hall_sensor: '#18181b', rain_sensor: '#172554' }[type] ?? '#1d4ed8'
    const cx = w / 2
    const face = {
      ultrasonic: <><circle cx={cx - 26} cy="36" r="19" fill="#e5e7eb" stroke="#94a3b8" /><circle cx={cx + 26} cy="36" r="19" fill="#e5e7eb" stroke="#94a3b8" /><circle cx={cx - 26} cy="36" r="9" fill="#64748b" /><circle cx={cx + 26} cy="36" r="9" fill="#64748b" /></>,
      oled: <rect x="14" y="12" width={w - 28} height="44" rx="4" fill="#020617" stroke="#334155" />,
      buzzer: <><circle cx={cx} cy="38" r="26" fill="#1f2937" stroke="#4b5563" /><circle cx={cx} cy="38" r="4" fill="#9ca3af" /></>,
      ir_sensor: <><circle cx={cx - 14} cy="30" r="10" fill="#e5e7eb" /><circle cx={cx + 14} cy="30" r="10" fill="#111827" /></>,
      gas_sensor: <><circle cx={cx} cy="36" r="24" fill="#cbd5e1" stroke="#94a3b8" /><circle cx={cx} cy="36" r="15" fill="none" stroke="#64748b" strokeDasharray="2 3" strokeWidth="3" /></>,
      dht11: <rect x={cx - 24} y="10" width="48" height="50" rx="5" fill="#bae6fd" stroke="#0284c7" />,
      ldr_sensor: <><circle cx={cx} cy="34" r="16" fill="#fde68a" stroke="#d97706" /><path d={`M${cx - 10} 34 q3 -8 6 0 t6 0 t6 0`} stroke="#b45309" strokeWidth="2" fill="none" /></>,
      color_sensor: <>{[-14, 14].map(dx => [-12, 12].map(dy => <circle key={`${dx}${dy}`} cx={cx + dx} cy={34 + dy} r="6" fill="#fff" stroke="#94a3b8" />))}</>,
      pir_sensor: <><circle cx={cx} cy="36" r="24" fill="#f5f5f0" stroke="#cbd5e1" />{[-12, 0, 12].map(d => <line key={d} x1={cx + d} y1="16" x2={cx + d} y2="56" stroke="#d4d4d8" strokeWidth="1.2" />)}{[-12, 0, 12].map(d => <line key={`h${d}`} x1={cx - 20} y1={36 + d} x2={cx + 20} y2={36 + d} stroke="#d4d4d8" strokeWidth="1.2" />)}</>,
      flame_sensor: <><rect x={cx - 26} y="20" width="18" height="30" rx="2" fill="#2563eb" /><ellipse cx={cx + 14} cy="34" rx="11" ry="14" fill="#0b0b0d" /><path d={`M${cx + 14} 12 q8 8 0 16 q-8 -8 0 -16`} fill="#f97316" /></>,
      soil_moisture: <>{[-1, 1].map(s => <path key={s} d={`M${cx + s * 12 - 6} 12 h12 v34 l-6 10 l-6 -10 Z`} fill="#d4d4d8" stroke="#71717a" />)}</>,
      rain_sensor: <><rect x={cx - 28} y="12" width="56" height="44" rx="3" fill="#0f172a" />{[0, 1, 2, 3, 4, 5].map(i => <line key={i} x1={i % 2 ? cx - 24 : cx - 20} y1={17 + i * 7} x2={i % 2 ? cx + 20 : cx + 24} y2={17 + i * 7} stroke="#cbd5e1" strokeWidth="2" />)}</>,
      sound_sensor: <><circle cx={cx - 16} cy="36" r="17" fill="#d4d4d8" stroke="#71717a" /><circle cx={cx - 16} cy="36" r="12" fill="#18181b" /><rect x={cx + 8} y="20" width="18" height="30" rx="2" fill="#2563eb" /></>,
      touch_sensor: <><circle cx={cx} cy="36" r="22" fill="#ef4444" stroke="#fee2e2" strokeWidth="2" /><circle cx={cx} cy="36" r="15" fill="none" stroke="#fee2e2" strokeWidth="2" /></>,
      bmp280: <><rect x={cx - 9} y="24" width="18" height="22" rx="2" fill="#d4d4d8" stroke="#a1a1aa" /><circle cx={cx + 3} cy="30" r="2" fill="#18181b" /></>,
      accelerometer: <><rect x={cx - 14} y="20" width="28" height="28" rx="2" fill="#111827" /><path d={`M${cx + 22} 50 h22 m-6 -4 l6 4 l-6 4 M${cx + 22} 50 v-22 m-4 6 l4 -6 l4 6`} stroke="#fff" strokeWidth="1.6" fill="none" /></>,
      gyroscope: <><rect x={cx - 14} y="20" width="28" height="28" rx="2" fill="#111827" /><path d={`M${cx + 24} 22 a12 12 0 1 1 -2 22`} stroke="#fff" strokeWidth="1.8" fill="none" /><path d={`M${cx + 17} 41 l5 4 l-6 3`} stroke="#fff" strokeWidth="1.6" fill="none" /></>,
      hall_sensor: <><rect x={cx - 9} y="18" width="18" height="16" rx="2" fill="#0a0a0a" stroke="#52525b" />{[-5, 0, 5].map(d => <line key={d} x1={cx + d} y1="34" x2={cx + d} y2="48" stroke="#d4a017" strokeWidth="2" />)}</>,
    }[type]
    return { w, h, title: T, pins: edge(pins, 'bottom', w, h, 0.12, 0.88), art: (
      <Module w={w} h={h} fill={fill}>
        {face}
        <text x={cx} y={h - 22} textAnchor="middle" fontSize="9" fontWeight="800" fill="#fff" letterSpacing="1">{T}</text>
      </Module>
    ) }
  },
}
// Exported for tests: every wireable type must get a real shape whose pins match
// PIN_DEFS, so a newly added board can't silently fall back to the generic
// module art (which is how the ESP32 first appeared: one blue box, 30 pins on
// a single edge).
export function shapeOf(type, obj) {
  const part = getPart(type)
  if (part) return catalogShape(part, obj)
  if (type === 'arduino') return SHAPES.arduino()
  if (type === 'subo') return SHAPES.subo()
  if (type === 'esp32') return SHAPES.esp32()
  if (type === 'l298n') return SHAPES.l298n()
  if (type === 'uln2003') return SHAPES.uln2003()
  if (type === 'pca9685') return SHAPES.pca9685()
  if (type === 'tft28') return SHAPES.tft28()
  if (type === 'stepper') return SHAPES.stepper()
  if (type === 'servo') return SHAPES.servo()
  if (type === 'servo_cr') return SHAPES.servo(true)
  if (type === 'gripper') return SHAPES.gripper()
  if (type === 'motor' || type === 'motor_bo' || type === 'motor_dc' || type === 'motor_enc') return SHAPES.motor(type)
  if (type === 'led') return SHAPES.led()
  return SHAPES.module(type)
}

// Catalogue part (src/parts): its own workbench art if it has one, else a card
// whose pins sit on the edge nearest their real position on the part (front
// row → bottom edge, back row → top edge, each row in its real left→right order).
function catalogShape(part, obj) {
  const pins3d = pinsOf(part, obj)
  if (part.workbench) return part.workbench({ pins: pins3d.map(p => p.name), edge, obj })
  const zs = pins3d.map(p => p.z), zMid = (Math.min(...zs) + Math.max(...zs)) / 2
  const split = Math.max(...zs) - Math.min(...zs) > 0.2
  const bottom = pins3d.filter(p => !split || p.z >= zMid).sort((a, b) => a.x - b.x).map(p => p.name)
  const top = split ? pins3d.filter(p => p.z < zMid).sort((a, b) => a.x - b.x).map(p => p.name) : []
  const most = Math.max(bottom.length, top.length)
  const w = Math.max(110, 24 + most * 24), h = 84
  const color = part.workbenchColor ?? PART_CATEGORIES.find(c => c.key === part.category)?.color ?? '#475569'
  const title = (part.shortName ?? part.label).toUpperCase()
  return {
    w, h, title,
    art: (
      <Module w={w} h={h} fill={color}>
        <text x={w / 2} y={h / 2 + 2} textAnchor="middle" fontSize="11" fontWeight="800" fill="#fff">{title.length > 16 ? title.slice(0, 15) + '…' : title}</text>
      </Module>
    ),
    pins: [...edge(bottom, 'bottom', w, h, 0.1, 0.9), ...edge(top, 'top', w, h, 0.1, 0.9)],
  }
}

// Card positions + the camera survive leaving and re-opening the Workbench (session only).
const savedPos = new Map()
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

const polyPath = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')
function distToSeg(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

export default function WiringWorkbench({ onClose, embedded = false }) {
  const objects     = useSceneStore(s => s.objects)
  const connections = useElectronicsStore(s => s.connections)
  const addWire     = useElectronicsStore(s => s.addWireConnection)
  const updateWire  = useElectronicsStore(s => s.updateWireConnection)
  const removeWire  = useElectronicsStore(s => s.removeWireConnection)
  const { snapshot } = useHistory()

  const comps = useMemo(() => objects.filter(o => ELEC_TYPES.has(o.type)), [objects])
  const shapes = useMemo(() => Object.fromEntries(comps.map(c => [c.id, shapeOf(c.type, c)])), [comps])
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

  // Auto-layout: boards on the left, parts flowing to the right.
  useEffect(() => {
    setPos(prev => {
      const next = { ...prev }
      const boards = comps.filter(c => c.type === 'arduino' || c.type === 'subo' || c.type === 'esp32')
      const parts  = comps.filter(c => !boards.includes(c))
      let by = 60
      for (const c of boards) if (!next[c.id]) { next[c.id] = { x: 50, y: by }; by += shapes[c.id].h + 110 }
      // Parts flow left → right by their real width, wrapping into rows.
      let x = 450, y = 60, rowH = 0
      for (const c of parts) {
        const { w, h } = shapes[c.id]
        if (x > 450 && x + w > 1150) { x = 450; y += rowH + 110; rowH = 0 }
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
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y)
      x1 = Math.max(x1, p.x + s.w + 2 * LABEL_PAD); y1 = Math.max(y1, p.y + s.h + 2 * LABEL_PAD + 24)
    }
    for (const c of Object.values(connections)) for (const q of c.points ?? []) {
      x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y)
    }
    if (!isFinite(x0)) { setView({ x: 0, y: 0, k: 1 }); return }
    const W = el.clientWidth, H = el.clientHeight, m = 48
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
  const finish = (toPinId) => {
    if (!draft) return
    const from = draft.fromPinId
    if (from !== toPinId && !isDuplicate(connections, from, toPinId)) {
      const id = uuidv4()
      addWire(from, toPinId, id, draft.points.length ? { points: draft.points } : undefined)
      snapshot('wire')
      setSelWire(id)
    }
    setDraft(null)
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
      const c = useElectronicsStore.getState().connections[d.connId]; if (!c) return
      const pts = [...(c.points ?? [])]; pts[d.idx] = { x: snap(w.x), y: snap(w.y) }
      setWirePoints(d.connId, pts); d.moved = true
    } else if (d?.type === 'wire' && !d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6) d.moved = true
    if (draft) setDraft(dr => dr && { ...dr, cursor: w })
  }
  const onUp = () => {
    const d = drag.current; drag.current = null
    setPanning(false)
    if (d?.type === 'wire' && d.moved) setDraft(null)        // dragged off a pin and let go on nothing
    if (d?.type === 'bend' && d.moved) snapshot('move wire bend')
  }

  const onSurfaceDown = (e) => {
    focusSurface()
    if (drag.current || e.button === 2) return                // a card / pin / handle took it
    if (draft && e.button === 0) {                            // drawing: click empty space = bend point
      const w = toWorld(e)
      setDraft(dr => ({ ...dr, points: [...dr.points, { x: snap(w.x), y: snap(w.y) }] }))
      return
    }
    setSelWire(null)
    drag.current = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y }
    setPanning(true)
  }

  const startCard = (id) => (e) => {
    if (e.button !== 0 || draft) return                       // while drawing, a click on a part = bend point
    const w = toWorld(e)
    drag.current = { type: 'card', id, ox: w.x - pos[id].x, oy: w.y - pos[id].y }
  }

  const pinDown = (compId, pin) => (e) => {
    e.stopPropagation(); focusSurface()
    if (e.button !== 0) return
    const pinId = `${compId}:${pin}`
    if (reconnect) {
      const c = connections[reconnect.connId]
      const other = reconnect.end === 'fromPinId' ? c?.toPinId : c?.fromPinId
      if (c && pinId !== other && !isDuplicate(connections, pinId, other)) { updateWire(reconnect.connId, { [reconnect.end]: pinId }); snapshot('reconnect wire') }
      setReconnect(null)
      return
    }
    if (draft) { finish(pinId); return }                      // click-mode: second pin ends the wire
    const pp = pinXY(compId, pin); if (!pp) return
    drag.current = { type: 'wire', from: pinId, sx: e.clientX, sy: e.clientY, moved: false }
    setSelWire(null)
    setDraft({ fromPinId: pinId, points: [], cursor: { x: pp.x, y: pp.y } })
  }
  const pinUp = (compId, pin) => (e) => {
    e.stopPropagation()
    const d = drag.current
    if (d?.type !== 'wire') { onUp(); return }
    drag.current = null
    const to = `${compId}:${pin}`
    if (to !== d.from) finish(to)                             // drag-mode: released on another pin
    // released on the same pin → stay in click-mode, the wire follows the cursor
  }

  const wireDown = (id) => (e) => {
    if (draft || e.button !== 0) return                       // while drawing, let it become a bend point
    e.stopPropagation(); focusSurface()
    setSelWire(id)
  }
  const addBend = (id, a, b) => (e) => {
    e.stopPropagation()
    const w = toWorld(e), c = connections[id], pts = c?.points ?? []
    const chain = [a, ...pts, b]
    let best = 0, bd = Infinity
    for (let i = 0; i < chain.length - 1; i++) { const d = distToSeg(w, chain[i], chain[i + 1]); if (d < bd) { bd = d; best = i } }
    const np = [...pts]; np.splice(best, 0, { x: snap(w.x), y: snap(w.y) })
    setWirePoints(id, np, 'add wire bend')
    setSelWire(id)
  }
  const openMenu = (connId) => (e) => { e.preventDefault(); e.stopPropagation(); setSelWire(connId); setMenu({ connId, x: e.clientX, y: e.clientY }) }

  const onKey = (e) => {
    const stop = () => { e.preventDefault(); e.stopPropagation() }
    if (e.key === 'Escape') { stop(); if (draft) setDraft(null); else if (reconnect) setReconnect(null); else setSelWire(null); return }
    if (draft && e.key === 'Backspace') { stop(); setDraft(dr => dr.points.length ? { ...dr, points: dr.points.slice(0, -1) } : null); return }
    if (selWire && (e.key === 'Delete' || e.key === 'Backspace')) { stop(); deleteWire(selWire); return }
    if (e.ctrlKey || e.metaKey || e.altKey) return             // undo/redo etc. stay with the editor
    if (e.key === '+' || e.key === '=') { stop(); zoomCenter(1.2) }
    else if (e.key === '-' || e.key === '_') { stop(); zoomCenter(1 / 1.2) }
    else if (e.key === 'f' || e.key === 'F') { stop(); fit() }
  }

  // ── render helpers ────────────────────────────────────────────────────────
  const connList = Object.entries(connections)
  // Size of the wire layer so every stroke stays hit-testable.
  const extent = Object.entries(pos).reduce((m, [id, p]) => {
    const s = shapes[id]; if (!s) return m
    return { w: Math.max(m.w, p.x + s.w + 2 * LABEL_PAD + 60), h: Math.max(m.h, p.y + s.h + 2 * LABEL_PAD + 60) }
  }, { w: 400, h: 300 })
  for (const [, c] of connList) for (const q of c.points ?? []) { extent.w = Math.max(extent.w, q.x + 60); extent.h = Math.max(extent.h, q.y + 60) }

  // No bends: leave each pin along its edge's outward normal, then curve.
  // With bends: straight runs through the bend points (Tinkercad style).
  const wirePath = (a, b, pts) => {
    if (pts?.length) return polyPath([a, ...pts, b])
    const k = 50
    const n = (s) => ({ top: [0, -k], bottom: [0, k], left: [-k, 0], right: [k, 0] }[s] ?? [0, 0])
    const [ax, ay] = n(a.side), [bx, by] = n(b.side)
    return `M ${a.x} ${a.y} C ${a.x + ax} ${a.y + ay}, ${b.x + bx} ${b.y + by}, ${b.x} ${b.y}`
  }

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
          {reconnect ? 'Click the new pin for this wire (Esc to cancel)'
            : draft ? 'Click empty space to bend the wire · click a pin to finish · Backspace removes a bend · Esc cancels'
            : 'Click a pin to start a wire · drag a part to move it · drag the background to pan · scroll to zoom'}
        </span>
        <div className="flex-1 lg:hidden" />
        <span className="hidden xl:flex items-center gap-3 text-[10px] shrink-0" style={{ color: 'rgb(var(--g-400))' }}>
          <Dot c={ROLE_COLORS.power} l="Power" /><Dot c={ROLE_COLORS.gnd} l="GND" /><Dot c={`linear-gradient(90deg, ${SIGNAL_COLORS.slice(0, 4).join(", ")})`} l="Signal (one colour each)" />
        </span>
        <span className="text-[11px] whitespace-nowrap shrink-0" style={{ color: 'rgb(var(--g-400))' }}>{comps.length} parts · {connList.length} wires</span>
        <button onClick={onClose} className="ui-btn ui-btn-primary">Done</button>
      </div>

      {/* Canvas — white engineering grid, pan + zoom */}
      <div
        ref={surfRef}
        className="relative flex-1 overflow-hidden select-none outline-none"
        style={{
          backgroundColor: '#ffffff',
          backgroundImage: 'linear-gradient(#d5dde8 1px, transparent 1px), linear-gradient(90deg, #d5dde8 1px, transparent 1px), linear-gradient(#eef2f7 1px, transparent 1px), linear-gradient(90deg, #eef2f7 1px, transparent 1px)',
          backgroundSize: `${gridMajor}px ${gridMajor}px, ${gridMajor}px ${gridMajor}px, ${gridMinor}px ${gridMinor}px, ${gridMinor}px ${gridMinor}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
          cursor: panning ? 'grabbing' : draft || reconnect ? 'crosshair' : 'default',
        }}
        onMouseDown={onSurfaceDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={onUp}
        onContextMenu={(e) => { e.preventDefault(); if (draft) setDraft(null) }}
        onKeyDown={onKey}
        tabIndex={-1}
      >
        <div style={{ position: 'absolute', left: 0, top: 0, width: extent.w, height: extent.h, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: '0 0' }}>
          {/* Parts */}
          {comps.map(c => {
            const p = pos[c.id], s = shapes[c.id]; if (!p || !s) return null
            return (
              <div key={c.id} className="absolute" style={{ left: p.x, top: p.y, width: s.w + 2 * LABEL_PAD, height: s.h + 2 * LABEL_PAD }}>
                <svg width={s.w} height={s.h} style={{ position: 'absolute', left: LABEL_PAD, top: LABEL_PAD, overflow: 'visible', cursor: draft ? 'crosshair' : 'move', filter: 'drop-shadow(0 3px 6px rgb(15 23 42 / 0.18))' }}
                  onMouseDown={startCard(c.id)} role="img" aria-label={`${c.name} (${s.title})`}>
                  {s.art}
                </svg>
                <div className="absolute text-[10px] font-semibold truncate pointer-events-none" style={{ left: LABEL_PAD, top: LABEL_PAD + s.h + (s.pins.some(q => q.side === 'bottom') ? 26 : 6), width: s.w, textAlign: 'center', color: INK.name }}>
                  {c.name}
                </div>
                {s.pins.map(({ pin, x, y, side, label }) => {
                  const role = pinRole(pin)
                  const pinId = `${c.id}:${pin}`
                  const hot = hoverPin?.compId === c.id && hoverPin?.pin === pin
                  const target = (draft && draft.fromPinId !== pinId) || reconnect
                  const lx = side === 'left' ? -4 : side === 'right' ? 4 : 0
                  const ly = side === 'top' ? -11 : side === 'bottom' ? 11 : 0
                  return (
                    <div key={pin}>
                      <button
                        onMouseDown={pinDown(c.id, pin)}
                        onMouseUp={pinUp(c.id, pin)}
                        onMouseEnter={() => setHoverPin({ compId: c.id, pin })}
                        onMouseLeave={() => setHoverPin(h => (h?.compId === c.id && h?.pin === pin ? null : h))}
                        aria-label={`${c.name} pin ${label ?? pin}`}
                        className="absolute rounded-[3px] transition-transform"
                        style={{
                          left: LABEL_PAD + x - 6, top: LABEL_PAD + y - 6, width: 12, height: 12,
                          background: hot ? '#22c55e' : ROLE_DOT[role], border: '2px solid #fff', cursor: 'crosshair',
                          transform: hot ? 'scale(1.35)' : 'none',
                          boxShadow: draft?.fromPinId === pinId ? '0 0 0 3px #22c55e'
                            : target ? '0 0 0 3px rgb(34 197 94 / 0.35)'
                            : '0 1px 3px rgb(0 0 0 / 0.35)',
                        }}
                      />
                      <span className="absolute text-[8.5px] font-mono font-semibold pointer-events-none whitespace-nowrap"
                        style={{
                          left: LABEL_PAD + x + lx, top: LABEL_PAD + y + ly,
                          transform: side === 'left' ? 'translate(-100%, -50%)' : side === 'right' ? 'translate(0, -50%)' : 'translate(-50%, -50%)',
                          color: INK.label,
                        }}>
                        {label ?? pin}
                      </span>
                    </div>
                  )
                })}
              </div>
            )
          })}

          {/* Wires — above the parts, clickable only on the stroke */}
          <svg className="absolute inset-0" width={extent.w} height={extent.h} style={{ pointerEvents: 'none', overflow: 'visible' }}>
            {connList.map(([id, c]) => {
              const a = pinIdXY(c.fromPinId), b = pinIdXY(c.toPinId)
              if (!a || !b) return null
              const st = wireStyle(id, c)
              const d = wirePath(a, b, c.points)
              const on = id === selWire
              return (
                <g key={id} style={{ pointerEvents: draft ? 'none' : 'stroke', cursor: 'pointer' }}
                  onMouseDown={wireDown(id)} onDoubleClick={addBend(id, a, b)} onContextMenu={openMenu(id)}>
                  <title>{`${st.label} wire — click to select · double-click to add a bend · right-click for more`}</title>
                  <path d={d} fill="none" stroke="transparent" strokeWidth="14" />
                  {on && <path d={d} fill="none" stroke="#22c55e" strokeOpacity="0.35" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />}
                  <path d={d} fill="none" stroke="#0f172a" strokeOpacity="0.22" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
                  <path d={d} fill="none" stroke={st.color} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
                </g>
              )
            })}

            {/* Selected wire: its ends + draggable bend handles */}
            {sel && selA && selB && (
              <g>
                {[selA, selB].map((q, i) => <circle key={i} cx={q.x} cy={q.y} r="8" fill="none" stroke="#22c55e" strokeWidth="2" />)}
                {(sel.points ?? []).map((q, i) => (
                  <circle key={i} cx={q.x} cy={q.y} r="5.5" fill="#fff" stroke="#22c55e" strokeWidth="2.5"
                    style={{ pointerEvents: 'all', cursor: 'move' }}
                    onMouseDown={(e) => { e.stopPropagation(); if (e.button === 0) drag.current = { type: 'bend', connId: selWire, idx: i, moved: false } }}
                    onDoubleClick={(e) => { e.stopPropagation(); setWirePoints(selWire, sel.points.filter((_, j) => j !== i), 'remove wire bend') }}>
                    <title>Drag to move this bend · double-click to remove it</title>
                  </circle>
                ))}
              </g>
            )}

            {/* Wire being drawn: pin → bends → cursor */}
            {draft && (() => {
              const a = pinIdXY(draft.fromPinId); if (!a) return null
              const pts = [a, ...draft.points, draft.cursor]
              return (
                <g>
                  <path d={polyPath(pts)} fill="none" stroke="#22c55e" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="7 5" />
                  {draft.points.map((q, i) => <circle key={i} cx={q.x} cy={q.y} r="4" fill="#22c55e" />)}
                </g>
              )
            })()}
          </svg>
        </div>

        {/* Empty state */}
        {comps.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-sm pointer-events-none" style={{ color: INK.hint }}>
            Add electronics (Arduino, motors, sensors…) from Electronics to wire them here.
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
          <div className="absolute top-3 right-3 w-64 rounded-2xl p-3 shadow-2xl" style={{ background: 'rgb(var(--g-900))', border: '1px solid rgb(var(--g-700) / 0.6)', zIndex: 6 }}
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
                onClick={() => setWirePoints(selWire, [], 'straighten wire')} title="Remove every bend">Straighten</button>
              <button className="ui-btn flex-1 !px-1 flex items-center justify-center gap-1" style={{ color: '#dc2626' }}
                onClick={() => deleteWire(selWire)} title="Delete wire (Del)"><Icon name="trash" size={13} /> Delete</button>
            </div>
            <div className="text-[10px] mt-2" style={{ color: 'rgb(var(--g-500))' }}>Double-click the wire to add a bend · drag a bend to route it</div>
          </div>
        )}
      </div>

      {menu && <ConnectionMenu {...menu} onClose={() => setMenu(null)} onReconnect={(connId, end) => setReconnect({ connId, end })} />}
    </div>
  )
}

function Dot({ c, l }) {
  return <span className="flex items-center gap-1"><span className="w-4 h-[3px] rounded-full" style={{ background: c }} />{l}</span>
}
