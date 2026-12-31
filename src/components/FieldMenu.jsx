// Test field picker, opened from the arrow beside Simulate: a picture of each
// field (drawn from the field's own data), one tip, and Battle.
import { useEffect, useRef, useState } from 'react'
import { FIELDS, FIELD_KINDS, INKS, drawField } from '../utils/fields.js'
import { useFieldStore, pickField, robotToStart } from '../managers/testField.js'

export const FIELD_NAMES = {
  'line-oval': 'Oval', 'line-curvy': 'Curves', 'line-figure8': 'Figure 8',
  obstacles: 'Obstacles', maze: 'Maze', sumo: 'Sumo ring', 'color-sort': 'Colours', 'ldr-greys': 'Light & dark',
}

function Preview({ kind }) {
  const ref = useRef(null)
  useEffect(() => {
    const c = ref.current, ctx = c?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, c.width, c.height)
    const f = FIELDS[kind]
    if (!f) return
    const px = Math.min((c.width - 12) / f.w, (c.height - 12) / f.d)
    ctx.save()
    ctx.translate((c.width - f.w * px) / 2, (c.height - f.d * px) / 2)
    drawField(ctx, f, px)
    ctx.fillStyle = INKS.brown.hex
    for (const w of f.walls) ctx.fillRect((w.x - w.w / 2 + f.w / 2) * px, (w.z - w.d / 2 + f.d / 2) * px, Math.max(2, w.w * px), Math.max(2, w.d * px))
    ctx.restore()
  }, [kind])
  return <canvas ref={ref} width={184} height={140} aria-hidden="true" />
}

export default function FieldMenu() {
  const kind = useFieldStore((s) => s.kind)
  const [note, setNote] = useState('')
  return (
    <div className="menu menu-drop field-menu" role="dialog" aria-label="Test field">
      <div className="pop-title menu-title">Test field</div>
      <div className="field-grid">
        {[null, ...FIELD_KINDS].map((k) => (
          <button key={k ?? 'none'} className="field-tile" aria-pressed={kind === k} data-field={k ?? 'none'} data-tour={`field-${k ?? 'none'}`}
            onClick={() => { setNote(''); pickField(k) }}>
            {k ? <Preview kind={k} /> : <span className="field-empty" />}
            <span>{k ? FIELD_NAMES[k] : 'Empty floor'}</span>
          </button>
        ))}
      </div>
      {kind && (
        <div className="field-foot">
          <p className="pop-small">{FIELDS[kind].hint}</p>
          <button className="pop-btn pop-btn-primary" data-tour="field-start" onClick={() => setNote(robotToStart() ? 'Your robot is at the start.' : 'Build a robot first.')}>Robot to start</button>
        </div>
      )}
      {note && <div className="field-note" role="status">{note}</div>}
      <button className="pop-btn w-full mt-2" onClick={() => setNote('Battle is coming soon.')}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 4l11 11M4 4v4l9.5 9.5M4 4h4l9.5 9.5M20 4L9 15M20 4v4l-9.5 9.5M20 4h-4L6.5 13.5M5 19l3-3M19 19l-3-3" />
        </svg>
        Battle
      </button>
    </div>
  )
}
