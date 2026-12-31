import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { sceneManager } from '../managers/SceneManager.js'
import { visibleBox } from '../managers/attach.js'
import { shaftOf } from '../managers/shaftAdjust.js'
import { useAttachAdjust, finishAttachAdjust, slideAttached, turnAttached, slideOnShaft, turnAboutShaft, jointNormal } from '../managers/attachAdjust.js'

// The "Slide / Rotate" card that opens beside two parts that were just attached
// (faces joined, or a part put on a motor shaft). It lives over the parts
// themselves, not in a toolbar. OK fixes them.
export default function AttachAdjust() {
  const job = useAttachAdjust((s) => s.job)
  const first = useSceneStore((s) => s.objects.find((o) => o.id === job?.first))
  const second = useSceneStore((s) => s.objects.find((o) => o.id === job?.second))
  useRigidStore((s) => s.bonds)
  const onMotor = useElectronicsStore((s) => s.attachments[job?.second])
  const step = useUiStore((s) => (s.snapTranslate > 0 ? s.snapTranslate : 0.25))
  const [open, setOpen] = useState(true)
  const [mode, setMode] = useState('slide')
  const [pick, setPick] = useState(null)
  const ref = useRef(null)
  const alive = !!(job && first && second && (job.shaft ? onMotor === job.first && shaftOf(job.second) : jointNormal(job)))

  useEffect(() => { setOpen(true); setPick(null); setMode('slide') }, [job?.key])
  // Split apart, deleted or undone: nothing left to adjust.
  useEffect(() => { if (job && !alive) useAttachAdjust.setState({ job: null }) }, [job, alive])

  // Only an offer: choosing anything else (or nothing) accepts the joint and
  // takes the button away.
  useEffect(() => {
    if (!job) return
    const check = ({ selectedId }) => { if (selectedId !== job.first && selectedId !== job.second) finishAttachAdjust() }
    check(useSceneStore.getState())
    return useSceneStore.subscribe(check)
  }, [job?.first, job?.second])

  // Beside the parts, never over them: clear of the move arrows and size labels.
  // Once a button has moved a part it only follows the VIEW, so the arrow
  // buttons don't run away from the pointer as the part slides.
  useEffect(() => {
    if (!alive) return
    let frame, lastView = '', lastBox = ''
    const place = () => {
      frame = requestAnimationFrame(place)
      const el = ref.current, host = el?.parentElement
      if (!el || !host) return
      const box = visibleBox([job.first, job.second])
      if (box.isEmpty()) return
      const cam = sceneManager.camera, w = host.clientWidth, h = host.clientHeight
      // Keep off the settings card and the Clear all button.
      const origin = host.getBoundingClientRect()
      const avoid = ['[data-inspector]', '[data-tour="tool-clear"]'].map((q) => {
        const node = document.querySelector(q)
        if (!node || getComputedStyle(node).visibility === 'hidden') return null
        const r = node.getBoundingClientRect()
        return { left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top }
      }).filter(Boolean)
      const view = [...cam.matrixWorld.elements, ...cam.projectionMatrix.elements, w, h, el.offsetWidth, el.offsetHeight,
        ...avoid.flatMap((r) => [r.left, r.top, r.right, r.bottom])].map((v) => v.toFixed(3)).join()
      const at = [...box.min.toArray(), ...box.max.toArray()].map((v) => v.toFixed(3)).join()
      if (view === lastView && (at === lastBox || useAttachAdjust.getState().job?.moved)) return
      lastView = view; lastBox = at
      let left = Infinity, right = -Infinity
      const corner = new THREE.Vector3()
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam)
        const x = ((corner.x + 1) / 2) * w
        left = Math.min(left, x); right = Math.max(right, x)
      }
      const mid = box.getCenter(new THREE.Vector3()).project(cam)
      const cx = ((mid.x + 1) / 2) * w, cy = ((1 - mid.y) / 2) * h
      const GAP = 110, REACH = 160          // room for size labels and move arrows
      const RAIL = 220                      // the tool column on the left
      let x = Math.max(right + GAP, cx + REACH)
      if (x + el.offsetWidth > w - 8) x = Math.min(left - GAP, cx - REACH) - el.offsetWidth
      // Zoomed in close: hug a side that is still clear of the parts, else the
      // lower right corner.
      if (x < RAIL && left - el.offsetWidth - 14 >= RAIL) x = left - el.offsetWidth - 14
      else if (x < RAIL && right + el.offsetWidth + 14 <= w - 8) x = right + 14
      const squeezed = x < RAIL
      if (squeezed) x = w - el.offsetWidth - 12
      let y = squeezed ? h - el.offsetHeight - 40 : Math.min(Math.max(cy - el.offsetHeight / 2, 8), h - el.offsetHeight - 8)
      for (const r of avoid) {
        if (x + el.offsetWidth <= r.left || x >= r.right || y + el.offsetHeight <= r.top || y >= r.bottom) continue
        if (r.left - el.offsetWidth - 8 >= 8) x = r.left - el.offsetWidth - 8
        else y = Math.max(8, r.top - el.offsetHeight - 8)
      }
      el.style.left = `${x}px`
      el.style.top = `${y}px`
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [alive, job?.key, open])

  if (!alive) return null
  const id = pick ?? job.second
  const Arrow = ({ label, name, onClick }) => (
    <button className="hud-btn !w-9 !px-0 !text-[15px]" aria-label={name} title={name} onClick={onClick}>{label}</button>
  )
  return (
    <div ref={ref} data-attach-adjust className="absolute z-30 select-none" style={{ left: -9999, top: 0 }} onPointerDown={(e) => e.stopPropagation()}>
      {!open ? (
        <button className="hud-btn hud-btn-primary !h-8 !px-3 !text-[12px] whitespace-nowrap shadow-md" onClick={() => setOpen(true)}>Slide / Rotate</button>
      ) : (
        <div className="hud-card w-[236px] flex flex-col gap-2.5">
          {job.shaft ? (   // only the part moves; the motor stays
            <div className="text-[12px] truncate text-center" title={`${second.name} on ${first.name}`}>{second.name} on {first.name}</div>
          ) : (
            <div className="ui-seg" role="radiogroup" aria-label="Which part">
              {[first, second].map((o) => (
                <button key={o.id} role="radio" aria-checked={id === o.id} aria-selected={id === o.id} title={o.name}
                  onClick={() => { setPick(o.id); useSceneStore.getState().selectObject(o.id) }}><span className="block truncate">{o.name}</span></button>
              ))}
            </div>
          )}
          <div className="ui-seg" role="radiogroup" aria-label="Slide or rotate">
            {[['slide', 'Slide'], ['turn', 'Rotate']].map(([m, label]) => (
              <button key={m} role="radio" aria-checked={mode === m} aria-selected={mode === m} onClick={() => setMode(m)}>{label}</button>
            ))}
          </div>
          <div className="flex justify-center gap-1.5">
            {mode === 'slide' ? (job.shaft ? (
              <>
                <button className="hud-btn flex-1" title="Slide along the shaft, toward the motor" onClick={() => slideOnShaft(-1, step)}>← In</button>
                <button className="hud-btn flex-1" title="Slide along the shaft, away from the motor" onClick={() => slideOnShaft(1, step)}>Out →</button>
              </>
            ) : (
              <>
                <Arrow label="←" name="Slide left" onClick={() => slideAttached(id, -1, 0, step)} />
                <Arrow label="→" name="Slide right" onClick={() => slideAttached(id, 1, 0, step)} />
                <Arrow label="↑" name="Slide up" onClick={() => slideAttached(id, 0, 1, step)} />
                <Arrow label="↓" name="Slide down" onClick={() => slideAttached(id, 0, -1, step)} />
              </>
            )) : (
              <>
                <Arrow label="↺" name="Rotate left" onClick={() => (job.shaft ? turnAboutShaft(15) : turnAttached(id, 15))} />
                <Arrow label="↻" name="Rotate right" onClick={() => (job.shaft ? turnAboutShaft(-15) : turnAttached(id, -15))} />
              </>
            )}
          </div>
          <button className="hud-btn hud-btn-primary w-full" onClick={finishAttachAdjust}>OK</button>
        </div>
      )}
    </div>
  )
}
