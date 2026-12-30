import { useState } from 'react'
import { ARENAS } from '../../combat/battleModes.js'

// A small top view of each arena: drawn when its picture has not loaded.
function Plan({ id }) {
  return id === 'cage' ? (
    <svg viewBox="0 0 64 44" aria-hidden="true">
      <rect x="2" y="2" width="60" height="40" fill="#37393b" stroke="#e0b912" strokeWidth="2.5" />
      <rect x="8" y="16" width="12" height="12" fill="#3f9fc4" /><rect x="44" y="16" width="12" height="12" fill="#a81f2d" />
      {[[4, 5], [4, 30], [56, 5], [56, 30]].map(([x, y]) => <rect key={`${x}${y}`} x={x} y={y} width="4" height="9" fill="#9aa0a6" />)}
      <path d="M32 18h-6v8h6M32 18h6v8h-6" fill="none" stroke="#d9dcdd" strokeWidth="2" />
    </svg>
  ) : (
    <svg viewBox="0 0 64 44" aria-hidden="true">
      <rect x="2" y="2" width="60" height="40" fill="#efede8" stroke="#15171a" strokeWidth="1.5" />
      {[[2, 2], [51, 2], [2, 32], [51, 32]].map(([x, y]) => <rect key={`${x}${y}`} x={x} y={y} width="11" height="10" fill="#0c0d0f" />)}
      <circle cx="32" cy="22" r="8" fill="none" stroke="#d8261c" strokeWidth="1.5" />
    </svg>
  )
}

function Picture({ id }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <Plan id={id} />
  return <img src={`${import.meta.env.BASE_URL}thumbs/arena_${id}.webp`} alt="" draggable={false} onError={() => setFailed(true)} />
}

/** Choose the arena: a picture of each. Each arena has one battle mode, so `value` / `onChange` are mode ids. */
export default function ArenaPicker({ value, onChange, disabled = false }) {
  return (
    <div className="pm-arenas" role="radiogroup" aria-label="Arena">
      {ARENAS.map(a => (
        <button key={a.id} role="radio" aria-checked={value === a.mode} data-on={value === a.mode} disabled={disabled} title={a.hint}
          className="pm-arena" data-testid={`arena-${a.id}`} onClick={() => value !== a.mode && onChange(a.mode)}>
          <span className="pm-arena-pic"><Picture id={a.id} /></span>
          <span className="pm-arena-name">{a.name}</span>
        </button>
      ))}
    </div>
  )
}
