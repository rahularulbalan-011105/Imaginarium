// Procedural 3D bodies for the "basics" parts — breadboard, resistor, push button,
// potentiometer. Their pins live only in the Wiring Workbench / pin list (a 400-hole
// breadboard would drown the 3D view in pin spheres), so no PIN_DEFS entry exists in
// electronicsFactory and no pin spheres are created. Scale: 1 scene unit = 1 cm.
import * as THREE from 'three'
import { BB_COLS, BB_RAIL } from './nets.js'

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, ...o })

export const BAND_COLORS = ['#000000', '#8b4513', '#ef4444', '#f97316', '#facc15', '#22c55e', '#3b82f6', '#8b5cf6', '#9ca3af', '#ffffff']
/** Four-band resistor colours for a value in ohms: [digit1, digit2, multiplier, tolerance(gold)]. */
export function resistorBands(ohms) {
  let v = Math.max(1, Math.round(Number(ohms) || 220)), mult = 0
  while (v >= 100) { v = Math.round(v / 10); mult++ }
  if (v < 10 && mult === 0 && ohms < 10) return [BAND_COLORS[Math.floor(ohms)] ?? '#000', '#000000', '#d4a52c', '#d4a52c']  // <10 Ω approximation
  const d1 = Math.floor(v / 10), d2 = v % 10
  return [BAND_COLORS[d1], BAND_COLORS[d2], BAND_COLORS[mult] ?? '#000', '#d4a52c']
}

function breadboardTexture() {
  const S = 6, W = 830, H = 550
  const c = document.createElement('canvas'); c.width = W * S / 3; c.height = H * S / 3
  const ctx = c.getContext('2d'); const k = c.width / 8.3 / 10                       // px per mm /… (board is 83 × 55 mm)
  ctx.fillStyle = '#efece3'; ctx.fillRect(0, 0, c.width, c.height)
  const mm = c.width / 83
  const hole = (x, y) => { ctx.fillStyle = '#2b2b2b'; ctx.fillRect((x - 0.55) * mm, (y - 0.55) * mm, 1.1 * mm, 1.1 * mm) }
  const x0 = (83 - (BB_COLS - 1) * 2.54) / 2
  // centre groove
  ctx.fillStyle = '#d9d5c9'; ctx.fillRect(0, 27.5 * mm - 1.6 * mm, c.width, 3.2 * mm)
  for (let col = 0; col < BB_COLS; col++) for (let r = 0; r < 5; r++) { hole(x0 + col * 2.54, 27.5 - 4.5 - r * 2.54 + 0.1); hole(x0 + col * 2.54, 27.5 + 4.5 + r * 2.54 - 0.1) }
  const rx0 = (83 - (BB_RAIL - 1) * 2.54 * 1.2) / 2
  const rails = [[4.2, '#2563eb'], [7.2, '#dc2626'], [47.8, '#dc2626'], [50.8, '#2563eb']]
  for (const [y, col] of rails) {
    ctx.fillStyle = col; ctx.fillRect(2 * mm, (y - 1.9) * mm, 79 * mm, 0.35 * mm)
    for (let i = 0; i < BB_RAIL; i++) hole(rx0 + i * 2.54 * 1.2 + (i >= 5 ? 0 : 0), y)
  }
  void k; void W; void H
  const tex = new THREE.CanvasTexture(c); tex.anisotropy = 4
  return tex
}

export function createBreadboardGroup() {
  const g = new THREE.Group()
  const body = new THREE.Mesh(new THREE.BoxGeometry(8.3, 0.85, 5.5), [std('#e4dfd2'), std('#e4dfd2'), new THREE.MeshStandardMaterial({ map: breadboardTexture(), roughness: 0.7 }), std('#cfc9b8'), std('#e4dfd2'), std('#e4dfd2')])
  body.position.y = 0.425
  g.add(body)
  g.traverse(c => { c.castShadow = true; c.receiveShadow = true })
  return g
}

export function createResistorGroup(ohms = 220) {
  const g = new THREE.Group()
  const lead = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.9, 8), std('#c8ccd2', { metalness: 0.9, roughness: 0.3 }))
  lead.rotation.z = Math.PI / 2; lead.position.y = 0.3; g.add(lead)
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.62, 16), std('#d9b98a'))
  body.rotation.z = Math.PI / 2; body.position.y = 0.3; g.add(body)
  for (const [bandColor, dx] of resistorBands(ohms).map((c, i) => [c, -0.21 + i * 0.14])) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.178, 0.178, 0.05, 16), std(bandColor))
    band.rotation.z = Math.PI / 2; band.position.set(dx + (dx > 0.1 ? 0.06 : 0), 0.3, 0); g.add(band)
  }
  g.userData.isResistor = true
  g.traverse(c => { c.castShadow = true })
  return g
}

export function createPushbuttonGroup() {
  const g = new THREE.Group()
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.35, 1.2), std('#1f2937')); base.position.y = 0.175; g.add(base)
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.28, 20), std('#ef4444')); cap.position.y = 0.49; cap.name = 'cap'; g.add(cap)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.4, 0.2), std('#c8ccd2', { metalness: 0.9 })); leg.position.set(sx * 0.66, 0.05, sz * 0.3); g.add(leg)
  }
  g.traverse(c => { c.castShadow = true })
  return g
}

export function createPotentiometerGroup() {
  const g = new THREE.Group()
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.5, 0.95), std('#2563eb')); body.position.y = 0.25; g.add(body)
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.3, 20), std('#c8ccd2', { metalness: 0.8, roughness: 0.3 })); shaft.position.y = 0.65; g.add(shaft)
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, 0.05), std('#4b5563')); slot.position.y = 0.81; g.add(slot)
  for (const dx of [-0.25, 0, 0.25]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.5, 8), std('#c8ccd2', { metalness: 0.9 })); leg.position.set(dx, -0.0, 0.3); g.add(leg)
  }
  g.traverse(c => { c.castShadow = true })
  return g
}

// ── More basics: capacitor · diode · NPN transistor · 9 V battery · slide switch ──
const metal = () => std('#c8ccd2', { metalness: 0.9, roughness: 0.3 })

export function createCapacitorGroup() {            // radial electrolytic, 6.3 mm can
  const g = new THREE.Group()
  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.8, 24), std('#1d4e89')); can.position.y = 0.55; g.add(can)
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.02, 24), std('#b8bec6', { metalness: 0.8, roughness: 0.35 })); top.position.y = 0.96; g.add(top)
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.01), std('#e5e7eb')); stripe.position.set(0.0, 0.55, 0.325); g.add(stripe)
  for (const dx of [-0.125, 0.125]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 8), metal()); l.position.set(dx, -0.0, 0); g.add(l) }
  g.traverse(c => { c.castShadow = true })
  return g
}
export function createDiodeGroup() {                // axial glass/epoxy diode, black body + silver band
  const g = new THREE.Group()
  const lead = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.9, 8), metal()); lead.rotation.z = Math.PI / 2; lead.position.y = 0.2; g.add(lead)
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.5, 16), std('#1f2024')); body.rotation.z = Math.PI / 2; body.position.y = 0.2; g.add(body)
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.104, 0.104, 0.07, 16), std('#d1d5db')); band.rotation.z = Math.PI / 2; band.position.set(0.17, 0.2, 0); g.add(band)
  g.traverse(c => { c.castShadow = true })
  return g
}
export function createTransistorGroup() {           // TO-92: half-round epoxy body with a flat face
  const g = new THREE.Group()
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.5, 20, 1, false, 0, Math.PI), std('#1c1d21')); body.rotation.x = 0; body.position.y = 0.55; g.add(body)
  const flat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.01), std('#202127')); flat.position.set(0, 0.55, 0); g.add(flat)
  for (const dx of [-0.127, 0, 0.127]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.6, 8), metal()); l.position.set(dx, 0.0, 0); g.add(l) }
  g.traverse(c => { c.castShadow = true })
  return g
}
export function createBatteryGroup() {              // 9 V PP3: 48.5 × 26.5 × 17.5 mm
  const g = new THREE.Group()
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.65, 1.75, 4.85), std('#1f2937')); body.position.y = 0.875; g.add(body)
  const label = new THREE.Mesh(new THREE.BoxGeometry(2.67, 1.2, 3.6), std('#d97706')); label.position.set(0, 0.875, -0.3); g.add(label)
  for (const dx of [-0.55, 0.55]) { const t = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.18, 16), metal()); t.position.set(dx, 1.84, 2.1); g.add(t) }
  g.traverse(c => { c.castShadow = true })
  return g
}
export function createSlideSwitchGroup() {         // SPDT slide switch
  const g = new THREE.Group()
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.45, 0.45), std('#2b2d33')); body.position.y = 0.3; g.add(body)
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.04, 0.12), std('#0b0b0c')); slot.position.y = 0.53; g.add(slot)
  const knob = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.25, 0.22), std('#e5e7eb')); knob.position.set(-0.15, 0.62, 0); knob.name = 'knob'; g.add(knob)
  for (const dx of [-0.35, 0, 0.35]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.4, 0.12), metal()); l.position.set(dx, 0.0, 0); g.add(l) }
  g.traverse(c => { c.castShadow = true })
  return g
}

// ── BBC micro:bit (52 × 43 mm): black board, gold edge strip, 5×5 LEDs, A/B buttons ──
export function createMicrobitGroup() {
  const g = new THREE.Group()
  const pcb = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.16, 4.3), std('#17181c', { roughness: 0.55 })); pcb.position.y = 0.08; g.add(pcb)
  const gold = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.17, 0.62), std('#d4a52c', { metalness: 0.8, roughness: 0.35 })); gold.position.set(0, 0.085, 1.84); g.add(gold)
  const decal = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.165, 0.7), std('#e11d48')); decal.position.set(-1.8, 0.083, -1.8); g.add(decal)
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) { const led = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.26), std('#c9ccd3')); led.position.set((c - 2) * 0.34, 0.19, (r - 2) * 0.36 - 0.1); g.add(led) }
  for (const sx of [-1, 1]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.2, 0.55), std('#b9bfc7', { metalness: 0.7, roughness: 0.35 })); b.position.set(sx * 2.0, 0.26, 0); g.add(b) }
  const usb = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.25, 0.5), std('#b9bfc7', { metalness: 0.8, roughness: 0.3 })); usb.position.set(0, 0.28, -2.05); g.add(usb)
  g.traverse(c => { c.castShadow = true; c.receiveShadow = true })
  return g
}
