// ─────────────────────────────────────────────────────────────────────────────
// Weapon Workshop — the twelve supplied battle weapons, as a visual catalogue.
//
// It lives INSIDE the existing component library (a category alongside shapes
// and electronics), not as a second parallel library: a child should not have
// to learn two places where parts come from.
//
// It shows the supplied WebP thumbnails rather than drawing generic icons,
// because a picture of the actual weapon is the only description that needs no
// reading. And it prints each weapon's real status on its card — "Model only"
// means no motor and no damage, and saying so on the card is the difference
// between a child understanding why their hammer did nothing and concluding
// the game is broken.
//
// Adding a weapon MERGES it into the selected robot (mergePreset.js). It never
// takes the `constructa:load-project` path, which would replace the project.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useMemo, useRef, useLayoutEffect } from 'react'
import {
  WEAPONS_CATALOGUE, WEAPON_CATEGORIES, CATEGORY_ORDER, WEAPON_STATUS,
  WEAPON_PRESET_DIR, WEAPON_THUMB_DIR, weaponsIn,
} from '../../combat/weaponCatalogue.js'
import { mountFrameFor } from '../../utils/weaponMount.js'
import { mergePresetIntoScene } from '../../utils/mergePreset.js'
import * as THREE from 'three'
import { useSceneStore } from '../../stores/sceneStore.js'
import { robotOptions, buildAssemblies } from '../../utils/robotAssembly.js'
import { objectManager } from '../../managers/ObjectManager.js'
import { usePlacement, cancelPlacement } from '../../managers/placement.js'
import { trackEvent } from '../../utils/utmTracking.js'

const BASE = import.meta.env.BASE_URL
const thumbUrl = (t) => `${BASE}${WEAPON_THUMB_DIR}/${t}.webp`
const presetUrl = (f) => `${BASE}${WEAPON_PRESET_DIR}/${f}.json`

const TONE = {
  neutral: { bg: 'rgb(var(--g-700))', fg: 'rgb(var(--g-200))' },
  good:    { bg: '#1e3a2f', fg: '#86efac' },
  best:    { bg: '#3a2a08', fg: '#fcd34d' },
}

function StatusChip({ status }) {
  const s = WEAPON_STATUS[status]
  const t = TONE[s.tone] || TONE.neutral
  return (
    <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0"
      style={{ background: t.bg, color: t.fg }} title={s.hint}>
      {s.label}
    </span>
  )
}

/** The robot (assembly) whose footprint contains the ground point, or null. */
function robotAtPoint(pt) {
  const box = new THREE.Box3(), tmp = new THREE.Box3()
  for (const a of buildAssemblies()) {
    box.makeEmpty()
    for (const id of a.memberIds) { const m = objectManager.getMesh(id); if (m) { m.updateWorldMatrix(true, false); box.union(tmp.setFromObject(m)) } }
    if (!box.isEmpty() && pt.x >= box.min.x && pt.x <= box.max.x && pt.z >= box.min.z && pt.z <= box.max.z) return a.rootId
  }
  return null
}

/**
 * Drag-and-drop: drop a weapon card on the 3D view. Dropped on a robot it is
 * bolted onto that robot (like "Add to Robot"); dropped on empty floor it
 * stands there as a free weapon. Same merge path as the button — one undo step.
 */
async function dropWeapon(w, pt) {
  try {
    const res = await fetch(presetUrl(w.model.file))
    if (!res.ok) throw new Error(`could not load the weapon (HTTP ${res.status})`)
    const data = await res.json()
    const target = robotAtPoint(pt)
    const frame = target ? mountFrameFor(target) : null
    const out = mergePresetIntoScene(data, { label: w.name, weaponId: w.id, ...(target && frame ? { targetRootId: target, mountFrame: frame } : { dropAt: pt }) })
    if (!out.ok) { console.warn('[weapon drop]', out.reason); return null }
    trackEvent('weapon_added', { weapon: w.id, variant: 'model', how: 'drag' })
    return { id: out.rootId, placed: true }
  } catch (e) { console.warn('[weapon drop]', e); return null }
}

function WeaponCard({ w, onOpen }) {
  const dragProps = {
    draggable: true,
    title: 'Drag onto the 3D view to drop it in — onto a robot to bolt it on',
    onDragStart: (e) => {
      usePlacement.setState({ pending: { key: `weapon:${w.id}`, label: w.name, create: (pt) => dropWeapon(w, pt) } })
      try { e.dataTransfer.setData('text/plain', w.name); e.dataTransfer.effectAllowed = 'copy' } catch { /* ignore */ }
    },
    onDragEnd: (e) => { if (e.dataTransfer?.dropEffect === 'none') cancelPlacement() },
  }
  return (
    <button onClick={() => onOpen(w)} data-testid={`weapon-card-${w.id}`} {...dragProps}
      className="text-left rounded-xl border overflow-hidden transition-transform hover:-translate-y-[1px] focus:outline-none focus-visible:ring-2"
      style={{ borderColor: 'rgb(var(--g-700))', background: 'rgb(var(--g-800) / 0.5)' }}>
      {/* The supplied render, on a light bench so a dark metal weapon reads in
          both themes. */}
      <span className="block aspect-[4/3] w-full" style={{ background: '#F4F7F5' }}>
        <img src={thumbUrl(w.model.thumb)} alt={w.name} loading="lazy" draggable={false}
          className="w-full h-full object-contain" />
      </span>
      <span className="block p-2">
        <span className="flex items-start justify-between gap-1 mb-0.5">
          <span className="text-[11px] font-bold leading-tight" style={{ color: 'rgb(var(--g-100))' }}>{w.name}</span>
          <StatusChip status={w.status} />
        </span>
        <span className="block text-[9px] leading-snug" style={{ color: 'rgb(var(--g-400))' }}>
          {WEAPON_CATEGORIES[w.category].label.replace(/s$/, '')} · {w.blurb}
        </span>
      </span>
    </button>
  )
}

function Detail({ w, onBack }) {
  const objects = useSceneStore(s => s.objects)
  const robots = useMemo(() => robotOptions(), [objects])
  const [target, setTarget] = useState(() => robots[0]?.id || null)
  const [variant, setVariant] = useState('model')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  const pick = variant === 'powered' && w.powered ? w.powered : w.model

  const add = async () => {
    setBusy(true); setResult(null)
    try {
      const res = await fetch(presetUrl(pick.file))
      if (!res.ok) throw new Error(`could not load the weapon (HTTP ${res.status})`)
      const data = await res.json()
      const out = mergePresetIntoScene(data, { targetRootId: target, label: w.name, weaponId: w.id, mountFrame: target ? mountFrameFor(target) : null })
      setResult(out)
      if (out.ok) {
        trackEvent('weapon_added', { weapon: w.id, variant })
        useSceneStore.getState().selectObject?.(out.rootId)
      }
    } catch (e) {
      setResult({ ok: false, reason: e.message })
    }
    setBusy(false)
  }

  return (
    <div className="flex flex-col gap-2" data-testid="weapon-detail">
      <button onClick={onBack} className="self-start text-[11px]" style={{ color: 'rgb(var(--g-400))' }}>← All weapons</button>

      <div className="rounded-xl overflow-hidden border" style={{ borderColor: 'rgb(var(--g-700))' }}>
        <div style={{ background: '#F4F7F5' }}>
          <img src={thumbUrl(pick.thumb)} alt={w.name} className="w-full aspect-[4/3] object-contain" />
        </div>
      </div>

      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-bold" style={{ color: 'rgb(var(--g-100))' }}>{w.name}</div>
        <StatusChip status={w.status} />
      </div>
      <div className="text-[11px] leading-snug" style={{ color: 'rgb(var(--g-300))' }}>{w.blurb}</div>
      {w.behaviour && (
        <div className="text-[10px] leading-snug" style={{ color: 'rgb(var(--g-400))' }}>
          <b>In a battle:</b> {w.behaviour}
        </div>
      )}

      {/* One weapon, two ways to add it — not two weapons. */}
      {w.powered && (
        <div className="flex gap-1" data-testid="variant-switch">
          {[['model', 'Just the shape'], ['powered', 'With motor + board']].map(([k, lbl]) => (
            <button key={k} onClick={() => setVariant(k)} data-testid={`variant-${k}`}
              className="flex-1 py-1.5 rounded-lg text-[10px] font-semibold border transition-colors"
              style={variant === k
                ? { borderColor: 'rgb(var(--a-500))', background: 'rgb(var(--a-500) / 0.15)', color: 'rgb(var(--a-400))' }
                : { borderColor: 'rgb(var(--g-700))', color: 'rgb(var(--g-400))' }}>
              {lbl}
            </button>
          ))}
        </div>
      )}

      <div className="text-[10px] leading-snug rounded-lg px-2 py-1.5"
        style={{ background: 'rgb(var(--g-900) / 0.6)', color: 'rgb(var(--g-400))' }}>
        {WEAPON_STATUS[w.status].hint}
        
      </div>

      <label className="text-[10px] uppercase tracking-wider" style={{ color: 'rgb(var(--g-400))' }}>
        Add to
        <select value={target || ''} onChange={e => setTarget(e.target.value || null)}
          data-testid="weapon-target"
          className="mt-1 w-full bg-gray-800 border border-gray-600/50 rounded px-2 py-1.5 text-[11px] text-slate-800 normal-case tracking-normal">
          {robots.length === 0 && <option value="">Nothing to attach to — it will be dropped in</option>}
          {robots.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>

      <button onClick={add} disabled={busy} data-testid="weapon-add"
        className="w-full py-2.5 rounded-lg text-sm font-bold text-white disabled:opacity-50"
        style={{ background: 'linear-gradient(90deg, rgb(var(--a-500)), rgb(var(--a-600)))' }}>
        {busy ? 'Adding…' : '＋ Add to Robot'}
      </button>

      {result && (
        <div className="text-[10px] leading-snug rounded-lg px-2 py-1.5" data-testid="weapon-add-result"
          style={result.ok
            ? { background: '#052e16', color: '#86efac' }
            : { background: '#450a0a', color: '#fca5a5' }}>
          {result.ok ? (
            <>
              {result.mounted ? <>Bolted onto your robot and ready to use. Drag it to move it.</> : <>Added {result.parts} part{result.parts > 1 ? 's' : ''} next to your robot. Use <b>Surface attach</b> to bolt it on.</>}
              {!!result.warnings?.length && <div className="mt-1" style={{ color: '#fcd34d' }}>{result.warnings.join(' ')}</div>}
              {!!result.pins?.length && (
                <div className="mt-1" style={{ color: 'rgb(var(--g-300))' }}>
                  Its own program used pin{result.pins.length > 1 ? 's' : ''} {result.pins.join(', ')} —
                  your code was left alone, so wire it and add those lines yourself.
                </div>
              )}
            </>
          ) : result.reason}
        </div>
      )}
    </div>
  )
}

export default function WeaponWorkshop() {
  const [cat, setCat] = useState('all')
  const [open, setOpen] = useState(null)
  const list = useMemo(() => weaponsIn(cat), [cat])

  // The list and a weapon's page share one scrolling panel. Opening a weapon
  // brings its page to the top; going back returns to the same place in the list.
  const top = useRef(null), listAt = useRef(null)
  const panel = () => { for (let n = top.current?.parentElement; n; n = n.parentElement) if (n.scrollHeight > n.clientHeight && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return n; return null }
  const pick = (w) => { const p = panel(); if (w) listAt.current = p?.scrollTop ?? null; setOpen(w) }
  useLayoutEffect(() => {
    const p = panel()
    if (!p) return
    if (open) p.scrollTop += top.current.getBoundingClientRect().top - p.getBoundingClientRect().top - 12
    else if (listAt.current != null) p.scrollTop = listAt.current
  }, [open])   // eslint-disable-line react-hooks/exhaustive-deps

  if (open) return <div ref={top}><Detail w={open} onBack={() => pick(null)} /></div>

  return (
    <div ref={top} className="flex flex-col gap-2" data-testid="weapon-workshop">
      <div>
        <div className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'rgb(var(--g-400))' }}>
          Battle Weapons
        </div>
        <div className="text-[10px] leading-snug" style={{ color: 'rgb(var(--g-500))' }}>
          {WEAPONS_CATALOGUE.length} designs. Tap one to see what it does, or drag it onto the 3D view.
        </div>
      </div>

      <div className="flex flex-wrap gap-1" data-testid="weapon-filters">
        {[['all', 'All'], ...CATEGORY_ORDER.map(k => [k, WEAPON_CATEGORIES[k].label])].map(([k, lbl]) => (
          <button key={k} onClick={() => setCat(k)} data-testid={`weapon-filter-${k}`}
            className="px-2 py-1 rounded-full text-[10px] font-semibold border transition-colors"
            style={cat === k
              ? { borderColor: 'rgb(var(--a-500))', background: 'rgb(var(--a-500) / 0.15)', color: 'rgb(var(--a-400))' }
              : { borderColor: 'rgb(var(--g-700))', color: 'rgb(var(--g-400))' }}>
            {lbl}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        {list.map(w => <WeaponCard key={w.id} w={w} onOpen={pick} />)}
      </div>

    </div>
  )
}
