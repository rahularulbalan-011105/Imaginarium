// Who may run robots without an account (src/utils/access.js).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

function storage(init = {}) {
  const m = { ...init }
  return new Proxy({
    getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = String(v) }, removeItem: (k) => { delete m[k] },
  }, { ownKeys: () => Object.keys(m), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) })
}
async function open(path, { host = 'constructa.atumx.in', store = storage() } = {}) {
  vi.resetModules()
  vi.doMock('../../src/lib/supabaseClient.js', () => ({ cloudConfigured: true }))
  const u = new URL(path, `https://${host}`)
  vi.stubGlobal('window', { location: { href: u.href, hostname: u.hostname, search: u.search, hash: u.hash, pathname: u.pathname } })
  vi.stubGlobal('localStorage', store)
  return import('../../src/utils/access.js')
}
const mode = (a) => a.useAccess.getState().mode
const wall = (a) => a.useAccess.getState().wall

describe('guest access', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.doUnmock('../../src/lib/supabaseClient.js') })

  it('only a trial or shared link opens without an account', async () => {
    expect(mode(await open('/?app=1'))).toBe('none')
    expect(mode(await open('/?app=1&project=abc'))).toBe('none')
    expect(mode(await open('/?app=1&preset=not-a-robot'))).toBe('none')
    expect(mode(await open('/?app=1&share='))).toBe('none')
    expect(mode(await open('/?app=1&preset=robot-dog'))).toBe('trial')
    expect(mode(await open('/?app=1&share=tok'))).toBe('shared')
    expect(mode(await open('/?app=1#share=g:abc'))).toBe('shared')
    expect(mode(await open('/?app=1', { host: 'localhost' }))).toBe('open')
  })

  it('a session opens everything; a stored token alone does not', async () => {
    const store = storage({ 'sb-x-auth-token': '{}' })
    const a = await open('/?app=1', { store })
    expect(a.useAccess.getState().checking).toBe(true)
    a.resolveAccess(null)
    expect(mode(a)).toBe('none')
    a.resolveAccess({ user: { email: 'a@school.in' } })
    expect(mode(a)).toBe('account')
    for (let i = 0; i < 5; i++) { expect(a.requestRun('sim')).toBe(true); a.runEnded() }
    expect(a.guestBlocked()).toBe(false)
    a.resolveAccess(null)                       // token refresh failed mid-work
    expect(mode(a)).toBe('account')
  })

  it('a shared robot runs once: Simulate plus its program is one run', async () => {
    const a = await open('/?app=1&share=tok')
    expect(a.requestRun('sim')).toBe(true)
    expect(a.requestRun('code')).toBe(true)     // started by Simulate
    expect(a.requestRun('code')).toBe(false)    // Stop code → Run code again
    a.closeWall(); a.runEnded()
    expect(wall(a)).toBe('run')
    a.closeWall()
    expect(a.requestRun('sim')).toBe(false)
    expect(a.requestRun('code')).toBe(false)
  })

  it('reloading or opening another shared link does not give another run', async () => {
    const store = storage()
    const a = await open('/?app=1&share=one', { store })
    a.requestRun('code'); a.runEnded()
    const b = await open('/?app=1&share=two', { store })
    expect(b.requestRun('sim')).toBe(false)
    vi.advanceTimersByTime(b.FORGET_MS + 1)     // the next class on this computer
    expect(b.requestRun('sim')).toBe(true)
  })

  it('the trial: stopped early may repeat (three starts), a watched run is the end', async () => {
    let a = await open('/?app=1&preset=robot-dog')
    expect(a.requestRun('sim')).toBe(true); vi.advanceTimersByTime(3000); a.runEnded()
    expect(wall(a)).toBe(null)
    expect(a.requestRun('sim')).toBe(true); vi.advanceTimersByTime(a.WATCHED_MS); a.runEnded()
    expect(wall(a)).toBe(null)                  // the arrow goes on to "pick another robot"
    expect(a.requestRun('sim')).toBe(false)
    expect(a.requestRun('code')).toBe(false)
    a = await open('/?app=1&preset=robot-dog')
    for (let i = 0; i < a.TRIAL_STARTS; i++) { expect(a.requestRun('sim')).toBe(true); a.runEnded() }
    expect(a.requestRun('sim')).toBe(false)
  })

  it('guests cannot build', async () => {
    const a = await open('/?app=1&preset=robot-dog')
    expect(a.guestBlocked('build')).toBe(true)
    expect(wall(a)).toBe('build')
  })
})
