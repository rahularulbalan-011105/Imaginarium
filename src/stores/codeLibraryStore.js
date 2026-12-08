// Code files the user imported into the Library from their computer. They live in
// this browser's localStorage (like saved parts), apart from any project, so
// they survive refreshes and show up in every project.
import { create } from 'zustand'
import { v4 as uuidv4 } from 'uuid'

export const CODE_LIBRARY_KEY = 'constructa.codeLibrary.v1'
export const CODE_EXTENSIONS = ['.ino', '.cpp', '.h', '.txt']
export const MAX_FILE_BYTES = 500 * 1024   // browser storage is only a few MB in all

/** A picked File as { filename, content }, or { error } saying why it can't be imported. */
export async function readCodeFile(file) {
  const filename = file.name
  const lower = filename.toLowerCase()
  if (!CODE_EXTENSIONS.some((ext) => lower.endsWith(ext))) return { error: `${filename}: only ${CODE_EXTENSIONS.join(', ')} files can be imported.` }
  if (file.size > MAX_FILE_BYTES) return { error: `${filename}: larger than ${MAX_FILE_BYTES / 1024} KB.` }
  let content
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) }
  catch { return { error: `${filename}: not a readable UTF-8 text file.` } }
  if (content.includes('\0')) return { error: `${filename}: not a text file.` }
  if (!content.trim()) return { error: `${filename}: the file is empty.` }
  return { filename, content }
}

const isEntry = (e) => !!e && typeof e.id === 'string' && typeof e.filename === 'string' && typeof e.content === 'string'

function readStored() {
  let text
  try { text = localStorage.getItem(CODE_LIBRARY_KEY) } catch { return { error: 'This browser is blocking storage, so files cannot be kept.' } }
  if (!text) return { list: [] }
  try {
    const list = JSON.parse(text)
    if (Array.isArray(list)) return { list: list.filter(isEntry) }
  } catch { /* handled below */ }
  // Unreadable data is set aside, never silently overwritten.
  try { localStorage.setItem(`${CODE_LIBRARY_KEY}.unreadable`, text) } catch { return { error: 'The saved files cannot be read, and there is no room to back them up.' } }
  return { list: [] }
}

/** The library file with this name (ignoring case), if any. */
export const findByFilename = (files, filename) => files.find((f) => f.filename.toLowerCase() === filename.toLowerCase())

export const useCodeLibraryStore = create((set) => {
  // Every change starts from what is stored now, so a second tab is not undone.
  const change = (edit) => {
    const stored = readStored()
    if (stored.error) return { ok: false, error: stored.error }
    const { list, file } = edit(stored.list)
    try { localStorage.setItem(CODE_LIBRARY_KEY, JSON.stringify(list)) }
    catch { return { ok: false, error: 'The browser has no room left to keep this file. Remove a library file or saved part and try again.' } }
    set({ files: list })
    return { ok: true, file }
  }

  return {
    files: readStored().list ?? [],
    // Set by "View in Library" in the editor so the Library panel scrolls to the list.
    revealRequested: false,
    requestReveal: () => set({ revealRequested: true }),
    clearReveal: () => set({ revealRequested: false }),

    reload: () => set({ files: readStored().list ?? [] }),

    /** Keep a file exactly as given. A file with the same name is replaced. */
    addFile: ({ filename, content }) => change((list) => {
      const existing = findByFilename(list, filename)
      const file = { id: existing?.id ?? uuidv4(), filename, content, importedAt: new Date().toISOString() }
      return { file, list: existing ? list.map((f) => (f.id === existing.id ? file : f)) : [...list, file] }
    }),

    removeFile: (id) => change((list) => ({ list: list.filter((f) => f.id !== id) })),
  }
})

// Files imported or removed in another tab appear here too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === CODE_LIBRARY_KEY || e.key === null) useCodeLibraryStore.getState().reload()
  })
}
