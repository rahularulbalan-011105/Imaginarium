import { describe, it, expect, beforeAll } from 'vitest'
import R from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import { CONTACT_WEAPONS, makeChannels, command, stepChannel } from '../../src/combat/contactWeapons.js'
import { WeaponPhysics } from '../../src/combat/weaponPhysics.js'
import HULLS from '../../src/combat/weaponHulls.json'
import { chassisDesc, GROUPS, GRAVITY, SUBSTEP, tiltOf, upright, drive, traction } from '../../src/combat/robotDynamics.js'

beforeAll(() => R.init())

// A real two-robot arena: floor, two chassis, one weapon bolted to the first.
function arena({ weapon = 'flipper', scale = 0.5, mass = 9, foeMass = 9, gap = 0, foeHalf = { x: 2.2, y: 0.8, z: 2.6 } } = {}) {
  const world = new R.World({ x: 0, y: -GRAVITY, z: 0 })
  world.timestep = SUBSTEP
  world.createCollider(R.ColliderDesc.cuboid(60, 1, 60).setTranslation(0, -1, 0).setFriction(0.8).setCollisionGroups(GROUPS.floor))
  const robot = (half, m, z) => {
    const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, half.y + 0.02, z).setLinearDamping(0.6).setAngularDamping(1.6).setCanSleep(false))
    world.createCollider(chassisDesc(R, half).setMass(m).setCollisionGroups(GROUPS.chassis), body)
    const I = (m / 3) * (Math.min(half.x, half.z) ** 2 + half.y ** 2)
    return { body, half, mass: m, comFrac: 0.4, stance: 1, tipInertia: I, inertiaY: (m / 3) * (half.x ** 2 + half.z ** 2) }
  }
  const half = { x: 2.6, y: 0.9, z: 3 }
  const me = robot(half, mass, 0)
  const def = CONTACT_WEAPONS[weapon]
  // Author −X → robot +Z; weapon's rear against the nose, as mergePreset mounts it.
  const roles = Object.keys(HULLS[weapon])
  let rear = -Infinity, front = Infinity
  for (const r of roles) for (const h of HULLS[weapon][r]) for (let i = 0; i < h.length; i += 3) { rear = Math.max(rear, h[i]); front = Math.min(front, h[i]) }
  const top = def.mount === 'top'
  const z0 = top ? 3.5 * scale : half.z + rear * scale
  const F = new THREE.Matrix4().makeTranslation(0, top ? half.y : -half.y + 0.12, z0)
    .multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)).multiply(new THREE.Matrix4().makeScale(scale, scale, scale))
  const tip = Math.max(half.z, z0 - front * scale)
  const foe = robot(foeHalf, foeMass, tip + foeHalf.z + gap)
  const phys = new WeaponPhysics({ R, world, body: me.body, weaponId: weapon, def, frames: Object.fromEntries(roles.map(r => [r, F])), mass })
  const ch = makeChannels(def)
  let t = 0
  const s = { world, me, foe, phys, ch, def, F, maxTilt: 0, maxY: 0, myTilt: 0, touched: false, angles: {} }
  s.run = (sec, input = { fwd: 0, turn: 0 }) => {
    for (const end = t + sec; t < end - 1e-9; t += SUBSTEP) {
      const now = t * 1000
      const touch = phys.touch(foe.body)
      if (touch) { s.touched = true; phys.load = foe.mass; if (def.kind === 'flipper' || def.kind === 'lifter') foe.carriedUntil = now + 80 }
      for (const r of [me, foe]) {
        upright(r.body, r, SUBSTEP, now, { k: 26, c: 7.5, min: 0.06 })
        const grip = traction(r.body, r, now)
        if (grip) drive(r.body, r, r === me ? input : { fwd: 0, turn: 0 }, { maxSpeed: 14, accel: 0.38 * grip, turn: 5, turnGain: 0.68 * grip })
      }
      for (const c of Object.values(ch)) stepChannel(c, SUBSTEP)
      phys.drive(ch)
      world.step()
      s.angles = phys.read()
      s.maxTilt = Math.max(s.maxTilt, tiltOf(foe.body.rotation())); s.myTilt = Math.max(s.myTilt, tiltOf(me.body.rotation()))
      s.maxY = Math.max(s.maxY, foe.body.translation().y - foeHalf.y)
      for (const b of [me.body, foe.body]) { const p = b.translation(); if (![p.x, p.y, p.z].every(Number.isFinite)) throw new Error('NaN') }
    }
    return s
  }
  return s
}
const DRIVE = { fwd: 0.6, turn: 0 }

// How far one convex shape is sunk into another, at worst.
function sunk(s) {
  let deep = 0
  for (const col of s.phys.working) s.world.contactPairsWith(col, (o) => {
    if (o.parent()?.handle !== s.foe.body.handle) return
    s.world.contactPair(col, o, (m) => { for (let i = 0; i < m.numContacts(); i++) deep = Math.max(deep, -m.contactDist(i)) })
  })
  return deep
}

describe('the flipper is solid and really lifts', () => {
  it('moves freely with nobody there, and leaves everybody alone', () => {
    const s = arena({ gap: 12 }); s.run(0.3)
    command(s.ch.strike, 'strike'); s.run(0.3)
    expect(s.angles.strike).toBeLessThan(-0.9)          // the joint itself went up
    s.run(2)
    expect(s.angles.strike).toBeGreaterThan(-0.06)      // …and came back down
    expect(s.touched).toBe(false)
    expect(s.maxTilt).toBeLessThan(0.02)
    expect(s.myTilt).toBeLessThan(0.3)                  // a missed flip does not vault its own robot
  })
  it('is met, not passed through', () => {
    const s = arena({ gap: 2 })
    let worst = 0
    for (let i = 0; i < 40; i++) { s.run(0.03, DRIVE); worst = Math.max(worst, sunk(s)) }
    command(s.ch.strike, 'strike')
    for (let i = 0; i < 20; i++) { s.run(0.02); worst = Math.max(worst, sunk(s)) }
    expect(s.touched).toBe(true)
    expect(worst).toBeLessThan(0.35)                    // su (1.7 cm on a 25 cm robot)
  })
  it('turns an equal opponent over, and it lies where it lands', () => {
    const s = arena({ gap: 2 }); s.run(1.2, DRIVE)
    command(s.ch.strike, 'strike'); s.run(3)
    expect(s.maxY).toBeGreaterThan(1)
    expect(tiltOf(s.foe.body.rotation())).toBeGreaterThan(1.2)
    expect(s.foe.body.translation().y).toBeLessThan(4)  // gravity brought it down
  })
  it('depends on the load: heavier rises less', () => {
    const rise = [5, 9, 18, 40].map(foeMass => { const s = arena({ gap: 2, foeMass }); s.run(1.2, DRIVE); command(s.ch.strike, 'strike'); s.run(1.5); return s.maxY })
    for (let i = 1; i < rise.length; i++) expect(rise[i], rise.join()).toBeLessThan(rise[i - 1])
    expect(rise[3]).toBeLessThan(2)
  })
  it('cannot be restarted mid-swing', () => {
    const s = arena({ gap: 12 })
    command(s.ch.strike, 'strike')
    for (let i = 0; i < 20; i++) { s.run(0.03); expect(command(s.ch.strike, 'strike')).toBe(false) }
    expect(s.ch.strike.cycle).toBe(1)
  })
  for (const scale of [0.3, 0.5, 0.8]) it(`works at size ${scale}, with solids exactly where the parts are`, () => {
    const s = arena({ scale, gap: 2 })
    // Every hull corner, carried by the joint, against the same corner posed by
    // the angle the screen draws.
    command(s.ch.strike, 'strike'); s.run(0.1)
    const a = s.phys.arms[0], t = a.body.translation(), q = a.body.rotation(), bt = s.me.body.translation(), bq = s.me.body.rotation()
    const turn = new THREE.Quaternion().setFromAxisAngle(a.axis, s.angles.strike)
    for (const h of HULLS.flipper.plate) for (let i = 0; i < h.length; i += 3) {
      const rest = new THREE.Vector3(h[i], h[i + 1], h[i + 2]).applyMatrix4(s.F)
      const solid = rest.clone().applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).add(new THREE.Vector3(t.x, t.y, t.z))
      const drawn = rest.clone().sub(a.pivot).applyQuaternion(turn).add(a.pivot).applyQuaternion(new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w)).add(new THREE.Vector3(bt.x, bt.y, bt.z))
      expect(solid.distanceTo(drawn)).toBeLessThan(0.05)
    }
    const s2 = arena({ scale, gap: 2 }); s2.run(1.2, DRIVE); command(s2.ch.strike, 'strike'); s2.run(1)
    expect(s2.touched).toBe(true); expect(s2.maxY).toBeGreaterThan(0.8)
  })
})

describe('the forks', () => {
  it('lift, hold, let down, and never stick', () => {
    const s = arena({ weapon: 'lifter-forks', gap: 1.5 }); s.run(1.2, DRIVE)
    command(s.ch.arm, 'min'); s.run(1.2)
    expect(s.maxY).toBeGreaterThan(1)
    expect(s.foe.body.translation().y).toBeGreaterThan(1.3)       // held up, not flicked
    command(s.ch.arm, 'max'); s.run(1.5)
    s.run(1.5, { fwd: -1, turn: 0 })
    expect(s.foe.body.translation().y).toBeLessThan(0.95)
    expect(s.foe.body.translation().z - s.me.body.translation().z).toBeGreaterThan(12)   // drove off, left it behind
  })
})

describe('every weapon', () => {
  for (const w of Object.keys(CONTACT_WEAPONS)) it(`${w}: solid, reaches the opponent, stays stable`, () => {
    const s = arena({ weapon: w, gap: 1.5 })
    expect(s.phys.working.length).toBeGreaterThan(0)
    let worst = 0
    const spins = s.def.kind === 'spinner', go = () => command(s.ch[s.def.actions[0].channel], s.def.actions[0].op)
    if (spins) { go(); s.run(1.5) }
    for (let i = 0; i < 40; i++) { s.run(0.03, DRIVE); worst = Math.max(worst, sunk(s)) }
    if (!spins) go()
    if (w === 'hammer-saw') command(s.ch.arm, 'max')
    for (let i = 0; i < 50; i++) { s.run(0.03, { fwd: 0.2, turn: 0 }); worst = Math.max(worst, sunk(s)) }
    expect(s.touched).toBe(true)
    expect(worst).toBeLessThan(0.45)
    for (const b of [s.me.body, s.foe.body]) expect(b.translation().y).toBeGreaterThan(0.3)
  })
  it('the hammer saw carries its blade on the arm, and both stop against a robot', () => {
    const s = arena({ weapon: 'hammer-saw', gap: 1.5 }); s.run(1.2, DRIVE)
    command(s.ch.arm, 'max'); s.run(1.5)
    expect(s.touched).toBe(true)
    expect(s.angles.arm).toBeLessThan(s.ch.arm.c.max - 0.1)       // held up by what it landed on
    const free = arena({ weapon: 'hammer-saw', gap: 12 }); command(free.ch.arm, 'max'); free.run(1.5)
    expect(free.angles.arm).toBeGreaterThan(free.ch.arm.c.max - 0.06)
  })
})
