import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { sceneManager } from '../managers/SceneManager.js'
import { visibleBox, confirmShaftPick, cancelShaftPick } from '../managers/attach.js'

// "Attach part" on a servo / stepper: the hint, and the Attach / Cancel buttons
// floating beside the object — the motor at first, then the part that was clicked.
export default function ShaftPickCard() {
  const pick = useUiStore((s) => s.shaftPick)
  const word = useSceneStore((s) => (s.objects.find((o) => o.id === pick?.motorId)?.type === 'stepper' ? 'stepper' : 'servo'))
  const ref = useRef(null)
  const target = pick?.hit?.partId ?? pick?.motorId

  useEffect(() => {
    if (!target) return
    let frame
    const place = () => {
      frame = requestAnimationFrame(place)
      const el = ref.current, host = el?.parentElement
      if (!el || !host) return
      const box = visibleBox([target])
      if (box.isEmpty()) return
      const cam = sceneManager.camera, w = host.clientWidth, h = host.clientHeight
      let left = Infinity, right = -Infinity
      const corner = new THREE.Vector3()
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam)
        const x = ((corner.x + 1) / 2) * w
        left = Math.min(left, x); right = Math.max(right, x)
      }
      const mid = box.getCenter(new THREE.Vector3()).project(cam)
      const GAP = 24
      let x = right + GAP
      if (x + el.offsetWidth > w - 8) x = left - GAP - el.offsetWidth
      el.style.left = `${Math.min(Math.max(x, 8), w - el.offsetWidth - 8)}px`
      el.style.top = `${Math.min(Math.max(((1 - mid.y) / 2) * h - el.offsetHeight / 2, 8), h - el.offsetHeight - 8)}px`
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [target])

  if (!pick) return null
  return (
    <>
      <span className="pick-banner" role="status">{pick.hit ? `Good! Now press “Attach to ${word}”` : 'Now click a spot on a glowing part'}</span>
      <div ref={ref} data-shaft-pick className="absolute z-30 select-none" style={{ left: -9999, top: 0 }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="hud-card w-[180px] flex flex-col gap-2">
          {pick.hit && <button className="hud-btn hud-btn-primary w-full" onClick={confirmShaftPick}>Attach to {word}</button>}
          <button className="hud-btn w-full" onClick={cancelShaftPick}>Cancel</button>
        </div>
      </div>
    </>
  )
}
