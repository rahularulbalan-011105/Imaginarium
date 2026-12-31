// Design > Library > Ready-made parts: working kits you add to your project
// (utils/partKits.js). Click a card and then the grid, or drag the card in.
import { useState } from 'react'
import { PART_KITS, addKit, addSketchToMine, useKitNotice } from '../utils/partKits.js'
import { presetThumb } from '../utils/presets.js'
import { usePlacement, placeCardProps } from '../managers/placement.js'
import { useUiStore } from '../stores/uiStore.js'
import { trackEvent } from '../utils/utmTracking.js'

export const matchingKits = (q = '') => PART_KITS.filter((k) => !q || `${k.label} ${k.blurb} ready-made parts`.toLowerCase().includes(q))

const GROUPS = [['electronics', 'With electronics and code'], ['shapes', 'Shapes only']]

export default function PartKits({ query = '' }) {
  const pendingKey = usePlacement((s) => s.pending?.key)
  const notice = useKitNotice((s) => s.notice)
  const [error, setError] = useState(null)
  const kits = matchingKits(query)
  if (!kits.length) return null

  const add = (kit) => async (pt) => {
    setError(null)
    try {
      const made = await addKit(kit, pt)
      trackEvent('kit_added', { kit: kit.file })
      return made
    } catch (e) {
      setError(`Could not add ${kit.label}: ${e.message}`)
      return null
    }
  }

  return (
    <section data-tour="part-kits" data-testid="part-kits">
      <div className="ui-lib-head">Ready-made parts</div>
      {error && <div className="px-1 mb-2 text-[12px]" style={{ color: '#dc2626' }}>{error}</div>}
      {notice && <KitNotice key={notice.id} {...notice} />}
      {GROUPS.map(([group, title]) => {
        const list = kits.filter((k) => k.group === group)
        return list.length > 0 && (
          <div key={group}>
            <div className="px-1 mt-1 mb-1 text-[12px]" style={{ color: 'rgb(var(--g-400))' }}>{title}</div>
            <div className="grid grid-cols-2 gap-2 mb-2">
              {list.map((k) => (
                <button key={k.file} className="starter-card" data-testid={k.file}
                  title={`${k.blurb} Click, then click the grid to add it to your project (or drag it onto the grid).`}
                  {...placeCardProps({ key: `kit:${k.file}`, label: k.label, create: add(k) }, pendingKey)}
                  style={pendingKey === `kit:${k.file}` ? { borderColor: 'rgb(var(--a-600))' } : undefined}>
                  <img src={presetThumb(k.file)} alt="" loading="lazy" decoding="async" draggable={false} />
                  <span className="starter-card-label">{k.label}</span>
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </section>
  )
}

/** What to do with the kit that was just added. */
function KitNotice({ kit, sketch, codeUsed, notes }) {
  const [state, setState] = useState(null)   // null | 'done' | error text
  const done = codeUsed || state === 'done'
  return (
    <div className="mb-2 rounded-md px-3 py-2 text-[12px] leading-relaxed" role="status" data-testid="kit-notice"
      style={{ border: '1px solid rgb(var(--g-700))', background: 'rgb(var(--g-800))', color: 'rgb(var(--g-200))' }}>
      <div className="font-semibold">{kit.label} added</div>
      {(!sketch || done) && <div>{kit.tip}</div>}
      {notes.map((n) => <div key={n}>{n}</div>)}
      {sketch && !done && <div>You have your own code. Add this part's code to it, or it will not move.</div>}
      {state && state !== 'done' && <div style={{ color: '#dc2626' }}>Could not add the code. {state}</div>}
      <div className="flex gap-2 mt-1.5">
        {sketch && !done && <button className="ui-btn ui-btn-primary" onClick={() => setState(addSketchToMine(sketch) ?? 'done')}>Add it to my code</button>}
        {sketch && done && <button className="ui-btn" onClick={() => useUiStore.getState().setActivePanel('code')}>Open code</button>}
        <button className="ui-btn ui-btn-quiet" onClick={() => useKitNotice.setState({ notice: null })}>Close</button>
      </div>
    </div>
  )
}
