import * as THREE from 'three'

// ─────────────────────────────────────────────────────────────────────────────
// One look per contact weapon — all twelve.
//
//   weaponHit()   what you see when that weapon lands
//
// Cosmetic only. `fx` is HitEffects; nothing here reads or writes damage.
// ─────────────────────────────────────────────────────────────────────────────

const UP = new THREE.Vector3(0, 1, 0)
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _side = new THREE.Vector3()

const floorAt = (P, out = _a) => out.set(P.x, 0.02, P.z)
const sideOf = (dir) => {
  _side.crossVectors(dir, UP)
  return _side.lengthSq() < 1e-6 ? _side.set(1, 0, 0) : _side.normalize()
}
const dust = (fx, P, { n = 4, size = 0.45, spread = 1, speed = 2.5, color = 0x8b8378, opacity = 0.32 } = {}) => {
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2 + Math.random() * 0.6
    fx.smoke(_b.set(P.x + Math.cos(t) * spread * 0.6, 0.2, P.z + Math.sin(t) * spread * 0.6), {
      size, rise: 0.4, life: 0.75, color, opacity, grow: 2.6,
      vel: new THREE.Vector3(Math.cos(t) * speed, 0.3, Math.sin(t) * speed),
    })
  }
}

// s = strength, 1 for a middling hit, about 2 for the worst.
const HIT = {
  // A tall fan thrown up off the rim.
  'vertical-spinner': (fx, P, N, dir, s) => {
    fx.shower(P, N, { count: Math.round(30 * s), speed: 34, bias: new THREE.Vector3(0, 2.2, 0).addScaledVector(dir, -0.5) })
    fx.flash(P, { size: 0.55 * s, color: 0xfff1b8, life: 0.08 })
    fx.debris(P, _b.set(0, 1, 0).addScaledVector(dir, 0.3), { count: Math.round(3 * s), speed: 11, size: 0.11, life: 1.1 })
  },
  // Two flat sheets of long streaks, out to both sides.
  'horizontal-bar-spinner': (fx, P, N, dir, s) => {
    const side = sideOf(dir)
    for (const k of [1, -1]) fx.sparks(P, N, { count: Math.round(14 * s), speed: 34, spread: 0.16, bias: _b.copy(side).multiplyScalar(2.4 * k), color: 0xffc400, life: 0.42, size: 0.06, grav: 0.25 })
    fx.debris(P, side, { count: Math.round(3 * s), speed: 12, size: 0.1, life: 1.1, up: 2 })
  },
  // One flat stream thrown off the rim, like a grinding wheel.
  'horizontal-disc-spinner': (fx, P, N, dir, s) => {
    fx.sparks(P, N, { count: Math.round(30 * s), speed: 30, spread: 0.3, bias: _b.copy(sideOf(dir)).multiplyScalar(3), color: 0xff9500, life: 0.4, size: 0.055, grav: 0.3 })
  },
  // Picks the other robot up: chunks and dust go high.
  'drum-spinner': (fx, P, N, dir, s) => {
    fx.sparks(P, UP, { count: Math.round(22 * s), speed: 22, spread: 0.55, color: 0xff7a00, life: 0.5, size: 0.075 })
    fx.debris(P, UP, { count: Math.round(6 * s), speed: 12, size: 0.14, life: 1.4, up: 7 })
    dust(fx, P, { n: 5, size: 0.5 * s })
  },
  // Bites from every angle: a ball of white and gold.
  eggbeater: (fx, P, N, dir, s) => {
    for (const color of [0xffffff, 0xffd000]) fx.sparks(P, UP, { count: Math.round(16 * s), speed: 19, spread: 3, color, life: 0.3, size: 0.04, grav: 0.5 })
    fx.flash(P, { size: 0.45 * s, color: 0xffffff, life: 0.07 })
  },
  // A slam: the floor rings and dust rolls out.
  hammer: (fx, P, N, dir, s) => {
    fx.flash(P, { size: 1.1 * s, color: 0xfff4dc, life: 0.12 })
    dust(fx, P, { n: 8, size: 0.6 * s, spread: 1.6, speed: 4 })
    fx.debris(P, UP, { count: Math.round(4 * s), speed: 8, size: 0.14, life: 1.2 })
  },
  // One small hole punched clean through: a thin jet straight back out.
  'pickaxe-sting': (fx, P, N, dir, s) => {
    fx.flash(P, { size: 0.7 * s, color: 0xffffff, life: 0.06 })
    fx.sparks(P, N, { count: Math.round(20 * s), speed: 30, spread: 0.07, color: 0xff4d00, life: 0.34, size: 0.035, grav: 0.2 })
  },
  // Cutting: a hot narrow stream that keeps coming, and a little smoke.
  'hammer-saw': (fx, P, N, dir, s) => {
    const side = sideOf(dir)
    fx.sparks(P, N, { count: Math.round(24 * s), speed: 26, spread: 0.14, bias: _b.copy(side).add(UP), color: 0xffb000, life: 0.4, size: 0.032, grav: 0.8 })
    fx.smoke(P, { size: 0.25, rise: 1.4, life: 0.55, color: 0x9a9da3, opacity: 0.3 })
  },
  // A kick of air under the other robot.
  flipper: (fx, P, N, dir, s) => {
    fx.sparks(P, UP, { count: Math.round(18 * s), speed: 24, spread: 0.2, color: 0xffd86a, life: 0.34, size: 0.05 })
    dust(fx, P, { n: 6, size: 0.55 * s, color: 0xe8eef2, opacity: 0.45 })
  },
  // Scrapes along the floor as it lifts.
  'lifter-forks': (fx, P, N, dir, s) => {
    fx.sparks(floorAt(P), UP, { count: Math.round(10 * s), speed: 11, spread: 1.4, color: 0xffb000, life: 0.35, size: 0.04 })
    dust(fx, P, { n: 4, size: 0.35 * s })
  },
  // A crunch: plating splits and pieces drop.
  'crusher-jaw': (fx, P, N, dir, s) => {
    fx.flash(P, { size: 0.6 * s, color: 0xffb27a, life: 0.09 })
    fx.debris(P, N, { count: Math.round(7 * s), speed: 4.5, size: 0.13, life: 1.3, up: 3.5 })
    fx.sparks(P, N, { count: Math.round(12 * s), speed: 9, spread: 1.2, color: 0xff6a00, life: 0.3, size: 0.05 })
    fx.smoke(P, { size: 0.5 * s, rise: 0.9, life: 0.7, color: 0x4f545c, opacity: 0.4 })
  },
  // Pinched from both sides.
  'grabber-claws': (fx, P, N, dir, s) => {
    const side = sideOf(dir)
    for (const k of [1, -1]) fx.sparks(_a.copy(P).addScaledVector(side, 0.55 * k), _b.copy(side).multiplyScalar(-k), { count: Math.round(9 * s), speed: 11, spread: 0.25, color: 0xffd000, life: 0.3, size: 0.045 })
    fx.flash(P, { size: 0.35 * s, color: 0xfff0c0, life: 0.06 })
  },
}

export const hasWeaponFx = (id) => !!HIT[id]

export function weaponHit(id, fx, P, N, dir, rank = 1) {
  HIT[id]?.(fx, P, N, dir, 0.75 + rank * 0.3)
}
