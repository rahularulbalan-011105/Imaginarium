import { useEffect, useRef, useState } from 'react'
import Icon from './ui/IconClassic.jsx'
import { askConfirm } from './ui/dialog.jsx'
import { useCodeLibraryStore } from '../stores/codeLibraryStore.js'
import { openInEditor } from '../managers/codeLibraryActions.js'

/** Design → Library → Code files: the files imported from the C++ editor. */
export default function CodeLibrary() {
  const files = useCodeLibraryStore((s) => s.files)
  const removeFile = useCodeLibraryStore((s) => s.removeFile)
  const reveal = useCodeLibraryStore((s) => s.revealRequested)
  const clearReveal = useCodeLibraryStore((s) => s.clearReveal)
  const [error, setError] = useState(null)
  const sectionRef = useRef(null)

  useEffect(() => {
    if (!reveal) return
    sectionRef.current?.scrollIntoView({ block: 'start' })
    clearReveal()
  }, [reveal, clearReveal])

  const remove = async (file) => {
    if (!(await askConfirm({ title: `Remove "${file.filename}"?`, message: 'It is removed from the Library. The file on your computer is not touched.', ok: 'Remove', danger: true }))) return
    const result = removeFile(file.id)
    setError(result.ok ? null : result.error)
  }

  const newestFirst = [...files].sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)))

  return (
    <section ref={sectionRef} aria-label="Code files">
      <div className="ui-lib-head">Code files</div>
      {error && <div className="mb-1 text-[12px] px-1" role="alert" style={{ color: '#dc2626' }}>{error}</div>}
      {newestFirst.length === 0 ? (
        <div className="px-1 text-[12px] leading-relaxed" style={{ color: 'rgb(var(--g-500))' }}>
          Files you add with “Import to Library” in Code → C++ appear here.
        </div>
      ) : (
        <ul className="m-0 p-0 list-none space-y-1.5">
          {newestFirst.map((file) => (
            <li key={file.id} className="ui-card flex items-center gap-2 py-1.5 pl-2.5 pr-1.5">
              <span className="flex-1 min-w-0 truncate text-[12.5px] font-medium" style={{ color: 'rgb(var(--g-100))' }} title={file.filename}>{file.filename}</span>
              <button className="ui-btn !h-7 !px-2.5" onClick={() => openInEditor(file)} aria-label={`Open ${file.filename} in the C++ editor`}>Open</button>
              <button className="w-7 h-7 shrink-0 flex items-center justify-center ui-icon-btn" onClick={() => remove(file)} title="Remove from Library" aria-label={`Remove ${file.filename}`}>
                <Icon name="trash" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
