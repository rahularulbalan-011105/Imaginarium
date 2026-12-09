// ─────────────────────────────────────────────────────────────────────────────
// Scale Weapon — resize a whole weapon assembly from the Properties panel.
//
// Shown only when the selected object belongs to an imported weapon. It drives
// `scaleAssembly`, which resizes every part and every gap between them about
// the assembly root, so the weapon shrinks as one object rather than coming
// apart.
//
// Uniform only, deliberately: a weapon has joints, colliders and a mount, and
// "half as wide" has no sane meaning for a spinning disc. The ordinary CAD
// scale gizmo is untouched for everything else.
// ─────────────────────────────────────────────────────────────────────────────

import { useState } from 'react'
import { useSceneStore } from '../../stores/sceneStore.js'
import { scaleAssembly, resetAssemblyScale, assemblyScaleOf, weaponRootFor } from '../../utils/scaleAssembly.js'
import { assemblyMembers } from '../../utils/robotAssembly.js'
import { WEAPON_SCALE_PRESETS, WEAPON_SCALE_RANGE, weaponById } from '../../combat/weaponCatalogue.js'

const pct = (v) => `${Math.round(v * 100)}%`

export default function WeaponScalePanel({ selectedId }) {
  const objects = useSceneStore(s => s.objects)
  const [editing, setEditing] = useState(false)

  const rootId = weaponRootFor(selectedId)
  if (!rootId) return null

  const root = objects.find(o => o.id === rootId)
  const scale = assemblyScaleOf(rootId)
  const cat = root?.weaponId ? weaponById(root.weaponId) : null
  const name = cat?.name || root?.name || 'Weapon'
  const isRoot = selectedId === rootId
  const partCount = assemblyMembers(rootId).length

  const set = (v) => scaleAssembly(rootId, v)

  return (
    <div className="mb-3" data-testid="weapon-scale">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10px] uppercase tracking-wider" style={{ color: 'rgb(var(--g-400))' }}>
          Weapon size
        </span>
        <span className="text-[10px] tabular-nums font-semibold" style={{ color: 'rgb(var(--a-400))' }}
          data-testid="weapon-scale-value">{pct(scale)}</span>
      </div>

      <div className="text-[11px] font-bold mb-1.5 truncate" style={{ color: 'rgb(var(--g-200))' }}>{name}</div>

      {/* Always stated, not just when a child is selected: the thing being
          resized is the whole assembly, and a player should never have to
          work out whether they happened to click the root. */}
      <div className="text-[9px] leading-snug mb-1.5" style={{ color: 'rgb(var(--g-500))' }}>
        Resizes the whole weapon — all {partCount} parts{isRoot ? '' : ', not just this one'}.
      </div>

      <div className="flex gap-1 mb-1.5">
        {WEAPON_SCALE_PRESETS.map(v => (
          <button key={v} onClick={() => set(v)} data-testid={`weapon-scale-${Math.round(v * 100)}`}
            className="flex-1 py-1 rounded text-[10px] font-semibold border transition-colors"
            style={Math.abs(scale - v) < 1e-6
              ? { borderColor: 'rgb(var(--a-500))', background: 'rgb(var(--a-500) / 0.15)', color: 'rgb(var(--a-400))' }
              : { borderColor: 'rgb(var(--g-700))', color: 'rgb(var(--g-400))' }}>
            {pct(v)}
          </button>
        ))}
      </div>

      <input type="range" min={WEAPON_SCALE_RANGE.min} max={WEAPON_SCALE_RANGE.max} step={0.05}
        value={scale} data-testid="weapon-scale-slider"
        onChange={e => scaleAssembly(rootId, +e.target.value, { silent: true })}
        // One history entry per completed resize — dragging must not leave a
        // hundred undo steps behind.
        onPointerUp={e => scaleAssembly(rootId, +e.target.value)}
        onKeyUp={e => scaleAssembly(rootId, +e.target.value)}
        className="w-full" />

      <div className="flex gap-1 mt-1.5">
        <button onClick={() => resetAssemblyScale(rootId)} data-testid="weapon-scale-reset"
          className="flex-1 py-1 rounded text-[10px] font-semibold border"
          style={{ borderColor: 'rgb(var(--g-700))', color: 'rgb(var(--g-300))' }}>
          ↺ Reset size
        </button>
        <button onClick={() => setEditing(v => !v)} data-testid="weapon-edit-parts"
          className="flex-1 py-1 rounded text-[10px] font-semibold border"
          style={{ borderColor: 'rgb(var(--g-700))', color: 'rgb(var(--g-300))' }}>
          {editing ? '✓ Done' : '✎ Edit parts'}
        </button>
      </div>

      {editing && (
        <div className="text-[9px] leading-snug mt-1.5 rounded px-2 py-1.5"
          style={{ background: 'rgb(var(--g-900) / 0.6)', color: 'rgb(var(--g-400))' }}>
          Pick a single part in <b>Overview</b> to move or resize it on its own.
          The usual gizmo works there — come back here to resize the whole weapon again.
        </div>
      )}
    </div>
  )
}
