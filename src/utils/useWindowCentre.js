import { useEffect } from 'react'
import * as THREE from 'three'
import { sceneManager } from '../managers/SceneManager.js'

const ORIGIN = new THREE.Vector3(0, 0, 0)

// Centre an absolutely positioned, `translateX(-50%)` overlay horizontally over a
// reference point, kept inside its parent so it never spills over the side panel.
//   target 'window' → the middle of the whole window
//   target 'grid'   → the middle of the grid (the world origin on screen)
// It re-measures when the window or the parent resizes (e.g. the Design panel
// opening or closing) and on every render, but not while the camera orbits.
export function useWindowCentre(ref, margin = 12, target = 'window') {
  useEffect(() => {
    const place = () => {
      const el = ref.current, p = el?.offsetParent
      if (!el || !p) return
      const rect = p.getBoundingClientRect()
      let want = window.innerWidth / 2 - rect.left
      if (target === 'grid') {
        const cam = sceneManager.camera, canvas = sceneManager.renderer?.domElement
        if (cam && canvas) {
          const c = canvas.getBoundingClientRect()
          const v = ORIGIN.clone().project(cam)
          if (Number.isFinite(v.x) && v.z < 1) want = c.left - rect.left + ((v.x + 1) / 2) * c.width
        }
      }
      const half = el.offsetWidth / 2
      const hi = p.clientWidth - half - margin
      el.style.left = `${Math.max(half + margin, Math.min(want, hi))}px`
    }
    // The camera's aspect is updated by the Viewport's own resize observer, so
    // measure again a frame later to pick up the settled projection.
    const settle = () => { place(); requestAnimationFrame(place) }
    settle()
    window.addEventListener('resize', settle)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(settle) : null
    if (ro && ref.current?.offsetParent) { ro.observe(ref.current.offsetParent); ro.observe(ref.current) }
    return () => { window.removeEventListener('resize', settle); ro?.disconnect() }
  })
}
