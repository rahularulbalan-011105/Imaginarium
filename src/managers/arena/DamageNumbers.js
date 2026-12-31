import * as THREE from 'three'
import { useCombatStore } from '../../stores/combatStore.js'

// ─────────────────────────────────────────────────────────────────────────────
// DamageNumbers — floating damage numbers, rendered as a lightweight DOM overlay.
//
// Kept OUT of the React HUD on purpose: numbers spawn many times per second
// (autocannon) and updating a Zustand store each frame would thrash React. Instead
// this owns its own absolutely-positioned layer and updates pooled <div>s
// imperatively, projecting each number's world anchor to screen every frame.
//
// Calm by design: each robot has at most ONE badge on screen. Every hit while
// it is up adds to it (so a flurry reads as one growing total), and small
// chips (a scrape, a nudge) stay hidden until they add up to something. No
// numbers during an instant replay.
//
// Whose number is it? The badge is the colour of the robot that TOOK the hit —
// the same colour as its health bar (orange = you, teal = the opponent) — and
// floats above that robot. A critical one is yellow and says so.
// ─────────────────────────────────────────────────────────────────────────────

const LIFE = 1.1           // seconds a badge lives after its last hit
const RISE = 2.0           // world-units it drifts up over its life
const MIN_SHOW = 6         // damage a badge must add up to before it shows

// Pick dark or white text for a badge colour.
function isLight(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return false
  const v = parseInt(m[1], 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255
  return 0.299 * r + 0.587 * g + 0.114 * b > 150
}

export class DamageNumbers {
  constructor() {
    this._layer = null
    this._items = []        // { anchor:Vector3, amount, crit, kind, born, el, byTarget }
    this._pool = []
    this._byTarget = new Map()
    this._v = new THREE.Vector3()
  }

  mount() {
    if (this._layer) return
    const el = document.createElement('div')
    el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:95;overflow:hidden;font-family:ui-sans-serif,system-ui,sans-serif'
    document.body.appendChild(el)
    this._layer = el
  }

  // Spawn/merge a number. worldPos = Vector3-like anchor; kind: 'core'|'armor'|'burn';
  // color = the hit robot's own colour (its health bar's).
  add(targetId, worldPos, amount, { crit = false, kind = 'core', color = '#F4F5F6' } = {}) {
    if (!this._layer || amount <= 0) return
    const now = performance.now() / 1000
    const live = this._byTarget.get(targetId)
    if (live && now - live.born < LIFE) {
      live.amount += amount
      live.crit = live.crit || crit
      live.born = now                                  // refresh: one badge keeps counting
      live.anchor.set(worldPos.x, worldPos.y, worldPos.z)
      return
    }
    const el = this._pool.pop() || this._makeEl()
    el.style.display = 'block'
    const item = {
      anchor: new THREE.Vector3(worldPos.x, worldPos.y, worldPos.z),
      amount, crit, kind, color, born: now, first: now, el, targetId,
      jitterX: (Math.random() - 0.5) * 24,
    }
    this._items.push(item)
    this._byTarget.set(targetId, item)
  }

  _makeEl() {
    const el = document.createElement('div')
    el.style.cssText = "position:absolute;transform:translate(-50%,-50%);font-family:'Bahnschrift','Roboto Condensed','Arial Narrow',system-ui,sans-serif;font-weight:800;line-height:1;white-space:nowrap;padding:.12em .42em .16em;border-radius:.35em;border:2px solid rgba(0,0,0,.55);box-shadow:0 2px 8px rgba(0,0,0,.4);will-change:transform,opacity"
    this._layer.appendChild(el)
    return el
  }

  // Project + animate every number. Call each frame with the arena camera + canvas.
  update(camera, canvas) {
    if (!this._layer || !camera || !canvas) return
    const now = performance.now() / 1000
    const w = canvas.clientWidth || window.innerWidth
    const h = canvas.clientHeight || window.innerHeight
    const replay = !!useCombatStore.getState().cinematic   // a replay is on: numbers wait
    for (let i = this._items.length - 1; i >= 0; i--) {
      const it = this._items[i]
      const age = now - it.born
      const k = age / LIFE
      if (k >= 1) {
        it.el.style.display = 'none'
        this._pool.push(it.el)
        if (this._byTarget.get(it.targetId) === it) this._byTarget.delete(it.targetId)
        this._items.splice(i, 1)
        continue
      }
      // Too small to bother with yet, a replay running, or behind the camera.
      if (replay || (!it.crit && it.amount < MIN_SHOW)) { it.el.style.display = 'none'; continue }
      this._v.copy(it.anchor); this._v.y += RISE * Math.min(1, (now - it.first) / LIFE)
      this._v.project(camera)
      if (this._v.z > 1) { it.el.style.display = 'none'; continue }
      it.el.style.display = 'block'
      const sx = (this._v.x * 0.5 + 0.5) * w + it.jitterX
      const sy = (-this._v.y * 0.5 + 0.5) * h
      const pop = k < 0.12 ? 1 + (0.12 - k) * 2 : 1          // pops on every hit it adds
      it.el.style.left = `${sx}px`
      it.el.style.top = `${sy}px`
      it.el.style.opacity = String(Math.max(0, 1 - Math.max(0, k - 0.55) / 0.45))
      // Size grows with the hit: a scratch stays small, a big blow is big.
      const base = 16 + Math.min(12, Math.log2(1 + it.amount) * 2)
      const size = it.crit ? Math.max(28, base * 1.25) : base
      it.el.style.fontSize = `${size * pop}px`
      it.el.style.background = it.crit ? '#FDE047' : it.color
      it.el.style.color = it.crit || isLight(it.color) ? '#14171B' : '#FFFFFF'
      const n = Math.round(it.amount)
      it.el.textContent = it.crit ? `CRIT −${n}` : `−${n}`
    }
  }

  clear() {
    for (const it of this._items) it.el.remove()
    for (const el of this._pool) el.remove()
    this._items = []; this._pool = []; this._byTarget.clear()
    if (this._layer) { this._layer.remove(); this._layer = null }
  }
}
