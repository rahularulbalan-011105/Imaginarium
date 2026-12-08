import { useRef, useState } from 'react'
import { CODE_EXTENSIONS } from '../stores/codeLibraryStore.js'
import { importCodeFiles, openInEditor, showCodeLibrary } from '../managers/codeLibraryActions.js'

/** The C++ editor toolbar's "Import to Library": pick files, then open one. */
export default function CodeImport({ onOpened }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)   // { imported, errors } of the last import

  const handlePick = async (e) => {
    const picked = Array.from(e.target.files || [])
    e.target.value = ''                        // so the same file can be picked again
    if (!picked.length) return
    setBusy(true); setResult(null)
    try { setResult(await importCodeFiles(picked)) }
    finally { setBusy(false) }
  }

  const open = async (file) => { if (await openInEditor(file)) { setResult(null); onOpened?.() } }

  const imported = result?.imported ?? []
  const errors = result?.errors ?? []

  return (
    <div className="flex items-center justify-end gap-2 flex-1 min-w-0">
      {errors.length > 0 && (
        <span role="alert" className="text-[12px] truncate min-w-0" style={{ color: '#B91C1C' }} title={errors.join('\n')}>
          {errors[0]}{errors.length > 1 ? ` (+${errors.length - 1} more)` : ''}
        </span>
      )}
      {imported.length > 0 && (
        <>
          <span role="status" className="text-[12px] truncate min-w-0" style={{ color: '#006468' }}>
            Imported {imported.length === 1 ? imported[0].filename : `${imported.length} files`}
          </span>
          {imported.length === 1 && (
            <button type="button" className="ide-lib-btn" onClick={() => open(imported[0])}>Open in editor</button>
          )}
        </>
      )}
      <button type="button" className="ide-lib-btn" onClick={showCodeLibrary} title="See the code files in your Library">
        View Library
      </button>
      <button type="button" className="ide-lib-btn" disabled={busy} onClick={() => inputRef.current?.click()}
        title={`Add ${CODE_EXTENSIONS.join(', ')} files from your computer to the Library`}>
        {busy ? 'Importing…' : 'Import to Library'}
      </button>
      <input ref={inputRef} type="file" accept={CODE_EXTENSIONS.join(',')} multiple className="hidden"
        aria-label="Choose code files to import" onChange={handlePick} />
    </div>
  )
}
