import * as THREE from 'three'

// ─────────────────────────────────────────────────────────────────────────────
// DamageFlash — the screen telling you how a hit felt. A DOM overlay, owned and
// driven imperatively like DamageNumbers (no React state per hit):
//
//   hurt(rank, from)   YOU were hit: a red glow from the screen edges, stronger
//                      for a harder hit, plus a red marker on the edge pointing
//                      to where it came from. Heavy hits add a quick red tint.
//
// Presentation only: nothing here touches damage, physics or the clock.
// ─────────────────────────────────────────────────────────────────────────────

const _v = new THREE.Vector3()

export class DamageFlash {
  constructor() {
    this._layer = null
    this._edge = null
    this._tint = null
    this._arrows = []
  }

  mount() {
    if (this._layer) return
    const L = document.createElement('div')
    L.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:94;overflow:hidden'
    const edge = document.createElement('div')
    edge.style.cssText = 'position:absolute;inset:0;opacity:0;background:radial-gradient(ellipse at center, rgba(220,20,20,0) 52%, rgba(220,20,20,.55) 82%, rgba(150,0,0,.9) 100%);transition:opacity 520ms ease-out'
    const tint = document.createElement('div')
    tint.style.cssText = 'position:absolute;inset:0;opacity:0;background:rgba(255,40,40,.28);transition:opacity 260ms ease-out'
    L.append(edge, tint)
    document.body.appendChild(L)
    Object.assign(this, { _layer: L, _edge: edge, _tint: tint })
  }

  /** The player took a hit. rank 0 (light) … 4 (destructive); from = world point it came from. */
  hurt(rank, from = null, camera = null) {
    if (!this._layer) return
    const strength = [0.35, 0.5, 0.7, 0.9, 1][Math.max(0, Math.min(4, rank))]
    this._pulse(this._edge, strength, 520)
    if (rank >= 2) this._pulse(this._tint, rank >= 3 ? 1 : 0.55, 260)
    if (from && camera) this._pointer(from, camera, strength)
  }

  // Flash an element to `peak` opacity and let its CSS transition fade it.
  _pulse(el, peak, ms) {
    el.style.transition = 'none'
    el.style.opacity = String(Math.max(Number(el.style.opacity) || 0, peak))
    void el.offsetWidth
    el.style.transition = `opacity ${ms}ms ease-out`
    el.style.opacity = '0'
  }

  // A red chevron on the screen edge, on the side the hit came from.
  _pointer(from, camera, strength) {
    _v.set(from.x, from.y, from.z).project(camera)
    let x = _v.x, y = -_v.y
    if (_v.z > 1) { x = -x; y = -y }                 // behind the camera: mirror
    if (Math.abs(x) < 0.75 && Math.abs(y) < 0.75 && _v.z <= 1) return   // in plain view already
    const a = Math.atan2(y, x)
    const el = this._arrows.find(e => !e._busy) || this._makeArrow()
    el._busy = true
    const w = window.innerWidth, h = window.innerHeight
    const r = Math.min(w, h) * 0.42
    el.style.left = `${w / 2 + Math.cos(a) * r}px`
    el.style.top = `${h / 2 + Math.sin(a) * r}px`
    el.style.transform = `translate(-50%,-50%) rotate(${a}rad)`
    el.style.transition = 'none'
    el.style.opacity = String(0.55 + 0.45 * strength)
    void el.offsetWidth
    el.style.transition = 'opacity 900ms ease-in 250ms'
    el.style.opacity = '0'
    clearTimeout(el._t); el._t = setTimeout(() => { el._busy = false }, 1200)
  }

  _makeArrow() {
    const el = document.createElement('div')
    el.style.cssText = 'position:absolute;width:0;height:0;opacity:0;border-top:22px solid transparent;border-bottom:22px solid transparent;border-left:34px solid #FF3B3B;filter:drop-shadow(0 0 6px rgba(255,0,0,.8))'
    this._layer.appendChild(el)
    this._arrows.push(el)
    return el
  }

  clear() {
    for (const e of this._arrows) clearTimeout(e._t)
    this._arrows = []
    if (this._layer) { this._layer.remove(); this._layer = null }
    this._edge = this._tint = null
  }
}
