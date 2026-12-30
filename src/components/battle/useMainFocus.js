import { useEffect, useRef } from 'react'

/**
 * Keyboard focus on a window's main button when it opens. Spread the result on
 * the button. Keys still held or mashed from the fight must not press it, so
 * Space and Enter count only after a moment, and never from a held key.
 */
export function useMainFocus(key) {
  const ref = useRef(null), since = useRef(0)
  useEffect(() => { since.current = performance.now(); ref.current?.focus({ preventScroll: true }) }, [key])
  return {
    ref,
    onKeyDown: (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && (e.repeat || performance.now() - since.current < 500)) e.preventDefault()
    },
  }
}
