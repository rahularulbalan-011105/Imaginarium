// ?preset=<file> deep links: the landing page's robot cards open a starter robot
// in the editor. Checks the lookup is whitelisted, the URL param is read and
// cleared, and every slug the landing page links to is a real preset file.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { findPreset, presetFromUrl, clearPresetParam, fetchPresetData } from '../../src/utils/presets.js'

// The slugs used by RobotGallery.tsx in the landing-page repo.
const LANDING_SLUGS = ['humanoid', 'mars-rover', 'robot-dog', '2-wheel-chassis', 'solarvision-rover']

function fakeWindow(href) {
  const loc = new URL(href)
  return {
    get location() { return { href: loc.href, search: loc.search, pathname: loc.pathname, hash: loc.hash } },
    history: {
      state: null,
      replaceState: (_s, _t, url) => { const n = new URL(url, loc); loc.href = n.href },
    },
  }
}

describe('preset deep links', () => {
  let saved
  beforeEach(() => { saved = globalThis.window })
  afterEach(() => { globalThis.window = saved; vi.unstubAllGlobals() })

  it('only resolves listed presets', () => {
    expect(findPreset('humanoid')?.label).toBe('Humanoid robot')
    expect(findPreset('weapon-hammer')).not.toBeNull()
    expect(findPreset('../secrets')).toBeNull()
    expect(findPreset('')).toBeNull()
    expect(findPreset(null)).toBeNull()
  })

  it('every landing-page robot card maps to a preset with a project file', () => {
    for (const slug of LANDING_SLUGS) {
      expect(findPreset(slug), slug).not.toBeNull()
      const file = resolve(__dirname, '../../public/presets', `${slug}.json`)
      expect(existsSync(file), file).toBe(true)
      const data = JSON.parse(readFileSync(file, 'utf8'))
      expect(Array.isArray(data.objects) && data.objects.length > 0, slug).toBe(true)
    }
  })

  it('reads ?preset= and clears it without touching other params', () => {
    globalThis.window = fakeWindow('https://constructa.atumx.in/?app=1&preset=mars-rover&utm_source=x')
    expect(presetFromUrl()?.file).toBe('mars-rover')
    clearPresetParam()
    expect(window.location.search).toBe('?app=1&utm_source=x')
    expect(presetFromUrl()).toBeNull()
  })

  it('ignores an unknown ?preset=', () => {
    globalThis.window = fakeWindow('https://constructa.atumx.in/?app=1&preset=nope')
    expect(presetFromUrl()).toBeNull()
  })

  it('fetchPresetData names the project and gives it a fresh id', async () => {
    const raw = JSON.parse(readFileSync(resolve(__dirname, '../../public/presets/robot-dog.json'), 'utf8'))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => raw })))
    const a = await fetchPresetData(findPreset('robot-dog'))
    const b = await fetchPresetData(findPreset('robot-dog'))
    expect(a.name).toBe('Robot dog')
    expect(a.objects.length).toBe(raw.objects.length)
    expect(a.electronics).toEqual(raw.electronics)
    expect(a.projectId).toBeTruthy()
    expect(a.projectId).not.toBe(b.projectId)
  })

  it('fetchPresetData rejects a failed or malformed response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })))
    await expect(fetchPresetData(findPreset('humanoid'))).rejects.toThrow('HTTP 404')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ hello: 1 }) })))
    await expect(fetchPresetData(findPreset('humanoid'))).rejects.toThrow()
  })
})
