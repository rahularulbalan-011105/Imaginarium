// ─────────────────────────────────────────────────────────────────────────────
// The battle weapons, as the last section of Design → Library. Same picture
// cards as every other part; tapping one opens its page, dragging one drops it
// into the 3D view.
//
// Adding a weapon MERGES it into the selected robot (mergePreset.js). It never
// takes the `constructa:load-project` path, which would replace the project.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useMemo, useRef, useLayoutEffect } from 'react'
import {
  WEAPONS_CATALOGUE, WEAPON_CATEGORIES, WEAPON_STATUS, WEAPON_PRESET_DIR, WEAPON_THUMB_DIR,
} from '../../combat/weaponCatalogue.js'
import { mountFrameFor } from '../../utils/weaponMount.js'
import { mergePresetIntoScene } from '../../utils/mergePreset.js'
import * as THREE from 'three'
import { useSceneStore } from '../../stores/sceneStore.js'
import { robotOptions, buildAssemblies, assemblyMembers } from '../../utils/robotAssembly.js'
import { objectManager } from '../../managers/ObjectManager.js'
import { usePlacement, cancelPlacement } from '../../managers/placement.js'
import { trackEvent } from '../../utils/utmTracking.js'

const BASE = import.meta.env.BASE_URL
const thumbUrl = (t) => `${BASE}${WEAPON_THUMB_DIR}/${t}.webp`
const presetUrl = (f) => `${BASE}${WEAPON_PRESET_DIR}/${f}.json`

/** The weapons a search finds ("weapon" and "battle" find them all). */
export function matchingWeapons(query = '') {
  if (!query) return WEAPONS_CATALOGUE
  return WEAPONS_CATALOGUE.filter(w => `${w.name} ${WEAPON_CATEGORIES[w.category].label} weapon battle`.toLowerCase().includes(query))
}

/**
 * The robot (assembly) the ground point is on, or the nearest one within a hand's width of it
 * (a drop that just misses the edge still means "this robot", not "leave it on the floor"), or null.
 * Of several, the bigger robot wins a tie: loose one-part pieces are not what anyone aims at.
 */
const DROP_REACH = 4
function robotAtPoint(pt) {
  const box = new THREE.Box3(), tmp = new THREE.Box3()
  let best = null, bestD = Infinity
  for (const a of buildAssemblies()) {
    box.makeEmpty()
    for (const id of a.memberIds) { const m = objectManager.getMesh(id); if (m) { m.updateWorldMatrix(true, false); box.union(tmp.setFromObject(m)) } }
    if (box.isEmpty()) continue
    const dx = Math.max(box.min.x - pt.x, 0, pt.x - box.max.x), dz = Math.max(box.min.z - pt.z, 0, pt.z - box.max.z)
    const d = Math.hypot(dx, dz) - a.memberIds.length * 1e-3
    if (d < bestD) { bestD = d; best = a.rootId }
  }
  return bestD <= DROP_REACH ? best : null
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
    title: `${w.name}. ${w.blurb} Click for details, or drag it onto your robot.`,
    onDragStart: (e) => {
      usePlacement.setState({ pending: { key: `weapon:${w.id}`, label: w.name, create: (pt) => dropWeapon(w, pt) } })
      try { e.dataTransfer.setData('text/plain', w.name); e.dataTransfer.effectAllowed = 'copy' } catch { /* ignore */ }
    },
    onDragEnd: (e) => { if (e.dataTransfer?.dropEffect === 'none') cancelPlacement() },
  }
  return (
    <button onClick={() => onOpen(w)} data-testid={`weapon-card-${w.id}`} {...dragProps} className="ui-lib-card">
      <span className="ui-lib-glyph"><img src={thumbUrl(w.model.thumb)} alt="" loading="lazy" draggable={false} style={{ borderRadius: 6 }} /></span>
      <span className="ui-lib-label">{w.name}</span>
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
      const sizeOf = (id) => assemblyMembers(id).length
      const biggest = robots.reduce((m, r) => Math.max(m, sizeOf(r.id)), 0)
      if (out.ok && target && sizeOf(target) * 2 < biggest) {
        out.warnings = [...(out.warnings || []), `This went onto a small group of ${sizeOf(target)} parts, not your main robot (${biggest} parts). Parts that are not attached to each other count as separate robots in a battle: pick your main robot in "Add to", or attach the loose parts first.`]
      }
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
      <button onClick={onBack} className="ui-btn self-start">All weapons</button>

      <div className="rounded-lg overflow-hidden border" style={{ borderColor: 'rgb(var(--g-700))', background: '#F4F7F5' }}>
        <img src={thumbUrl(pick.thumb)} alt={w.name} className="w-full aspect-[4/3] object-contain" />
      </div>

      <div className="text-[13px] font-semibold" style={{ color: 'rgb(var(--g-100))' }}>{w.name}</div>
      <div className="text-[12px] leading-snug" style={{ color: 'rgb(var(--g-400))' }}>
        {w.behaviour || w.blurb} {WEAPON_STATUS[w.status].hint}
      </div>

      {/* One weapon, two ways to add it, not two weapons. */}
      {w.powered && (
        <div className="ui-seg" data-testid="variant-switch">
          {[['model', 'Just the shape'], ['powered', 'With motor + board']].map(([k, lbl]) => (
            <button key={k} onClick={() => setVariant(k)} data-testid={`variant-${k}`} aria-selected={variant === k}>{lbl}</button>
          ))}
        </div>
      )}

      <label className="text-[12px]" style={{ color: 'rgb(var(--g-400))' }}>
        Add to
        <select value={target || ''} onChange={e => setTarget(e.target.value || null)}
          data-testid="weapon-target"
          className="mt-1 w-full h-8 px-2 rounded-md text-[13px] focus:outline-none"
          style={{ background: 'rgb(var(--g-900))', border: '1px solid rgb(var(--g-600))', color: 'rgb(var(--g-100))' }}>
          {robots.length === 0 && <option value="">No robot yet, so it is just dropped in</option>}
          {robots.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>

      <button onClick={add} disabled={busy} data-testid="weapon-add" className="ui-btn ui-btn-primary w-full justify-center">
        {busy ? 'Adding…' : 'Add to robot'}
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
                  Its own program used pin{result.pins.length > 1 ? 's' : ''} {result.pins.join(', ')}.
                  Your code was left alone, so wire it and add those lines yourself.
                </div>
              )}
            </>
          ) : result.reason}
        </div>
      )}
    </div>
  )
}

export default function WeaponWorkshop({ query = '' }) {
  const [open, setOpen] = useState(null)
  const list = matchingWeapons(query)

  // The list and a weapon's page share one scrolling panel. Opening a weapon
  // brings its page to the top; going back returns to the same place in the list.
  const top = useRef(null), listAt = useRef(null)
  const panel = () => { for (let n = top.current?.parentElement; n; n = n.parentElement) if (n.scrollHeight > n.clientHeight && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return n; return null }
  const pick = (w) => { const p = panel(); if (w) listAt.current = p?.scrollTop ?? null; setOpen(w) }
  useLayoutEffect(() => {
    const p = panel()
    if (!p) return
    if (open) p.scrollTop += top.current.getBoundingClientRect().top - p.getBoundingClientRect().top - 48
    else if (listAt.current != null) p.scrollTop = listAt.current
  }, [open])   // eslint-disable-line react-hooks/exhaustive-deps

  if (open) return <div ref={top}><Detail w={open} onBack={() => pick(null)} /></div>

  return (
    <div ref={top} className="grid grid-cols-3 gap-0.5" data-testid="weapon-workshop">
      {list.map(w => <WeaponCard key={w.id} w={w} onOpen={pick} />)}
    </div>
  )
}
