// What the user can do with library code files, shared by the C++ editor's
// toolbar and Design → Library so both behave the same.
import { useCodeLibraryStore, readCodeFile, findByFilename } from '../stores/codeLibraryStore.js'
import { useElectronicsStore, DEFAULT_CODE } from '../stores/electronicsStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { askConfirm } from '../components/ui/dialog.jsx'

// The editor's text box works in \n line endings (the library keeps the original).
const forEditor = (content) => content.replace(/\r\n?/g, '\n')

/**
 * Read the picked files into the library. The editor's code is not touched.
 * Resolves to { imported: [file], errors: [message] }.
 */
export async function importCodeFiles(picked) {
  const imported = [], errors = []
  for (const source of picked) {
    const read = await readCodeFile(source)
    if (read.error) { errors.push(read.error); continue }
    const existing = findByFilename(useCodeLibraryStore.getState().files, read.filename)
    if (existing && existing.content !== read.content && !(await askConfirm({
      title: `Replace "${existing.filename}"?`,
      message: 'The Library already has a file with this name and different content.',
      ok: 'Replace', cancel: 'Keep the old one', danger: true,
    }))) continue
    const result = useCodeLibraryStore.getState().addFile(read)
    if (result.ok) imported.push(result.file)
    else errors.push(`${read.filename}: ${result.error}`)
  }
  return { imported, errors }
}

/**
 * Put a library file's code in the C++ editor and show it. Asks first when that
 * would lose a program that isn't in the library. Resolves to false if declined.
 */
export async function openInEditor(file) {
  const current = useElectronicsStore.getState().code
  const next = forEditor(file.content)
  const kept = !current.trim() || current === DEFAULT_CODE || current === next ||
    useCodeLibraryStore.getState().files.some((f) => forEditor(f.content) === current)
  if (!kept && !(await askConfirm({
    title: `Open "${file.filename}"?`,
    message: 'It replaces the program in the C++ editor.',
    ok: 'Replace program', danger: true,
  }))) return false
  useElectronicsStore.getState().setCode(next)
  const ui = useUiStore.getState()
  ui.setCodePane({ collapsed: false })
  ui.setActivePanel('code')
  return true
}

/** Show Design → Library, scrolled to the code files. */
export function showCodeLibrary() {
  useCodeLibraryStore.getState().requestReveal()
  const ui = useUiStore.getState()
  ui.setPanelOpen(true)
  ui.setActivePanel('library')
}
