// Lesson help for the Wiring view, set by the guided lesson's wiring steps:
//   pins  → [fromPinId, toPinId] of the next wire: a click near either snaps onto it,
//           so a child can't start (or end) a wire on the pin next door
//   focus → part ids the view zooms in on (the eye and the Arduino)
// Empty outside the lesson, so the Wiring view behaves as normal.
import { create } from 'zustand'

export const useWiringHint = create((set) => ({
  pins: null,
  focus: null,
  setHint: (pins, focus) => set((s) =>
    (same(s.pins, pins) && same(s.focus, focus)) ? s : { pins, focus }),
  clear: () => set({ pins: null, focus: null }),
}))
const same = (a, b) => (a?.join('|') ?? '') === (b?.join('|') ?? '')
