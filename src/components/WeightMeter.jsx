import { useEffect, useMemo, useRef, useState } from 'react'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { buildAssemblies } from '../utils/robotAssembly.js'
import { combatTotalMass } from '../managers/physics/MassCalculator.js'
import { WEIGHT_LIMIT_KG, WEIGHT_COLOR, weightState, fmtWeight } from '../combat/battleSpec.js'
import { onModelLoaded } from '../utils/modelLoader.js'

/** The robot's weight against the limit: always on screen while building. */
export function WeightBar({ kg }) {
  const state = weightState(kg), color = WEIGHT_COLOR[state]
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12, fontWeight: 700 }}>
        <span style={{ color: '#6B7280' }}>Robot weight</span>
        <span style={{ color }}>{fmtWeight(kg)} / {WEIGHT_LIMIT_KG} kg</span>
      </div>
      <div style={{ height: 8, marginTop: 4, borderRadius: 4, background: '#E5E7EB', overflow: 'hidden' }}>
        <div style={{ width: `${Math.min(100, (kg / WEIGHT_LIMIT_KG) * 100)}%`, height: '100%', background: color, transition: 'width 140ms ease' }} />
      </div>
      {state === 'over' && <div role="alert" style={{ fontSize: 11, marginTop: 4, color }}>Too heavy by {fmtWeight(kg - WEIGHT_LIMIT_KG)}. It cannot battle.</div>}
      {state === 'near' && <div style={{ fontSize: 11, marginTop: 4, color }}>Only {fmtWeight(WEIGHT_LIMIT_KG - kg)} left.</div>}
    </div>
  )
}

/** The assembly the selection belongs to, else the one with the most parts. */
export default function WeightMeter() {
  const objects = useSceneStore((s) => s.objects)
  const selectedId = useSceneStore((s) => s.selectedId)
  const bonds = useRigidStore((s) => s.bonds)
  const simActive = useUiStore((s) => s.simActive)

  // Weight is read off the meshes, and they are built a moment after the store
  // changes (later still when a model has to load), so read again once they are.
  const [built, setBuilt] = useState(0)
  useEffect(() => {
    let timer
    const again = () => { clearTimeout(timer); timer = setTimeout(() => setBuilt(n => n + 1), 250) }
    again()
    const off = onModelLoaded(again)
    return () => { clearTimeout(timer); off() }
  }, [objects])

  const kg = useMemo(() => {
    const all = buildAssemblies()
    const asm = all.find((a) => a.memberIds.includes(selectedId))
      ?? [...all].sort((a, b) => b.memberIds.length - a.memberIds.length)[0]
    if (!asm) return null
    const byId = new Map(objects.map((o) => [o.id, o]))
    return combatTotalMass(asm.memberIds.map((id) => byId.get(id)).filter((o) => o && o.type !== 'note'))
  }, [objects, selectedId, bonds, built])

  // The selected object's popup contains the same live robot weight bar.
  const shown = !(simActive || kg == null || !objects.length || selectedId)

  // The "Click an object to see its tools" pill sits at the same top-centre
  // spot: publish this card's height so the pill moves down below it.
  const box = useRef(null)
  useEffect(() => {
    const root = document.documentElement.style
    const el = box.current
    if (!shown || !el) { root.setProperty('--weight-meter-h', '0px'); return }
    const set = () => root.setProperty('--weight-meter-h', `${el.offsetHeight + 8}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => { ro.disconnect(); root.setProperty('--weight-meter-h', '0px') }
  }, [shown])

  if (!shown) return null
  return (
    <div ref={box} data-testid="weight-meter" style={{ position: 'absolute', left: '50%', top: 10, transform: 'translateX(-50%)', width: 240, zIndex: 20, pointerEvents: 'none', background: '#fff', borderRadius: 12, padding: '8px 12px', boxShadow: '0 6px 18px rgba(15,23,42,.14)' }}>
      <WeightBar kg={kg} />
    </div>
  )
}
