import { describe, it, expect, beforeEach, vi } from 'vitest'

const data = new Map()
let full = false
vi.stubGlobal('localStorage', {
  getItem: (k) => data.get(k) ?? null,
  setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); data.set(k, String(v)) },
})

// A fresh import is what a page refresh does: the store reads storage again.
async function load() {
  vi.resetModules()
  return import('../../src/stores/codeLibraryStore.js')
}

const pick = (name, body) => new File([body], name)

describe('imported code files', () => {
  beforeEach(() => { data.clear(); full = false })

  it('reads the allowed types, keeping name and content exactly', async () => {
    const { readCodeFile } = await load()
    const body = '// température\r\nvoid setup() {}\r\n\tint x;  \r\n'
    for (const name of ['My Robot (v2).ino', 'drive.CPP', 'pins.h', 'notes.txt']) {
      expect(await readCodeFile(pick(name, body))).toEqual({ filename: name, content: body })
    }
  })

  it('refuses other types, binary, empty and oversized files', async () => {
    const { readCodeFile, MAX_FILE_BYTES } = await load()
    const bad = [
      pick('model.stl', 'solid'),
      pick('a.ino', new Uint8Array([0xff, 0xfe, 0x00, 0x41])),
      pick('b.txt', 'a\0b'),
      pick('c.h', '  \n'),
      pick('d.cpp', 'x'.repeat(MAX_FILE_BYTES + 1)),
    ]
    for (const file of bad) expect((await readCodeFile(file)).error).toContain(file.name)
  })

  it('keeps files after a refresh, replaces by name, and removes', async () => {
    let { useCodeLibraryStore: store } = await load()
    const first = store.getState().addFile({ filename: 'a.ino', content: '1' }).file
    store.getState().addFile({ filename: 'b.h', content: '2' })
    expect(store.getState().addFile({ filename: 'A.ino', content: '3' }).file.id).toBe(first.id)
    ;({ useCodeLibraryStore: store } = await load())
    expect(store.getState().files.map((f) => [f.filename, f.content])).toEqual([['A.ino', '3'], ['b.h', '2']])
    store.getState().removeFile(first.id)
    ;({ useCodeLibraryStore: store } = await load())
    expect(store.getState().files.map((f) => f.filename)).toEqual(['b.h'])
  })

  it('reports a full browser instead of pretending to save', async () => {
    const { useCodeLibraryStore: store } = await load()
    full = true
    expect(store.getState().addFile({ filename: 'a.ino', content: '1' }).ok).toBe(false)
    expect(store.getState().files).toEqual([])
  })

  it('sets unreadable data aside rather than losing it', async () => {
    data.set('constructa.codeLibrary.v1', '{broken')
    const { useCodeLibraryStore: store } = await load()
    store.getState().addFile({ filename: 'a.ino', content: '1' })
    expect(data.get('constructa.codeLibrary.v1.unreadable')).toBe('{broken')
  })
})
