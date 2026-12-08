// The sketch's delay()/millis() run on SIMULATED time while a robot is
// simulated (snapshot.clock, ms — DriveManager advances it), so a slow computer
// slows the sketch down together with the robot. Without a robot they stay on
// the wall clock. Real sandbox runtime, in a VM.
import { describe, it, expect } from 'vitest'
import vm from 'node:vm'
import { bootstrapHtml } from '../../src/managers/sketchSandbox.js'

function sandbox() {
  const js = bootstrapHtml('', '').match(/<script>([\s\S]*)<\/script>/)[1]
  let onMsg = null
  const ctx = vm.createContext({
    parent: { postMessage: () => {} },
    addEventListener: (_t, fn) => { onMsg = fn }, performance, setTimeout, console,
  })
  vm.runInContext(js, ctx)
  const push = (clock) => onMsg({ data: { t: 'in', s: { dread: {}, aread: {}, quad: {}, uno: true, clock } } })
  return { ctx, push, stop: () => onMsg({ data: { t: 'stop' } }) }
}
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('sketch time follows the simulation clock', () => {
  it('delay(1000) ends after 1000 ms of SIMULATED time, however long that takes', async () => {
    const { ctx, push, stop } = sandbox()
    push(0)
    vm.runInContext('var done = false; delay(1000).then(function () { done = true })', ctx)
    push(400); await flush()
    expect(vm.runInContext('done', ctx)).toBe(false)
    await new Promise((r) => setTimeout(r, 1100))          // a whole wall second: still not done
    expect(vm.runInContext('done', ctx)).toBe(false)
    push(999); await flush()
    expect(vm.runInContext('done', ctx)).toBe(false)
    push(1000); await flush()
    expect(vm.runInContext('done', ctx)).toBe(true)
    stop()
  })

  it('millis() reads the simulated clock and never runs backwards across a switch', () => {
    const { ctx, push, stop } = sandbox()
    push(null)
    const wall = vm.runInContext('millis()', ctx)
    push(0)                                                // a robot starts: clock from 0
    const a = vm.runInContext('millis()', ctx)
    push(250)
    const b = vm.runInContext('millis()', ctx)
    expect(a).toBeGreaterThanOrEqual(wall)                 // no jump back to 0
    expect(b - a).toBe(250)                                // 250 simulated ms passed
    push(null)                                             // simulation over: wall clock again
    expect(vm.runInContext('millis()', ctx)).toBeGreaterThanOrEqual(b)
    stop()
  })

  it('a delay waiting on the simulation carries on if the simulation ends', async () => {
    const { ctx, push, stop } = sandbox()
    push(0)
    vm.runInContext('var done = false; delay(5000).then(function () { done = true })', ctx)
    push(null); await flush()
    expect(vm.runInContext('done', ctx)).toBe(true)
    stop()
  })

  it('without a robot, delay() is plain wall-clock time', async () => {
    const { ctx, push, stop } = sandbox()
    push(null)
    vm.runInContext('var done = false; delay(30).then(function () { done = true })', ctx)
    await new Promise((r) => setTimeout(r, 80))
    expect(vm.runInContext('done', ctx)).toBe(true)
    stop()
  })
})
