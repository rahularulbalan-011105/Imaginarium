import { useEffect } from 'react'
import { useOnboardingStore } from '../../onboarding/onboardingStore.js'

const SECTIONS = [
  { title: 'Build the shape', body: [
    'Open Design on the right, click a shape, then click the grid to place it.',
    'Click a part to select it. Drag it to move it; the tools at the top left change color, turn, resize, slice and attach.',
  ] },
  { title: 'Add electronics', body: [
    'Open Electronics and add a board (Arduino, SUBO or ESP32), then a motor, servo, light or sensor.',
    'To put a wheel on a motor, click the motor and choose Attach wheel.',
  ] },
  { title: 'Wire it', body: [
    'Open Electronics, then Wiring. Click a pin, then the pin it should join.',
    'Most parts need power (5V or 3V3) and ground (GND), plus a signal pin.',
  ] },
  { title: 'Tell it what to do', body: [
    'Open Code. Blocks lets you drag instructions together; C++ lets you type them.',
    'Press Run and watch the parts respond.',
  ] },
  { title: 'Try it out', body: [
    'Press Simulate at the top right. Press Stop to go back to editing.',
    'Use the arrow beside Simulate to pick a test field: lines, obstacles, a maze, a sumo ring or colours.',
  ] },
]

export default function BeginnerGuideModal() {
  const open  = useOnboardingStore((s) => s.guideOpen)
  const close = useOnboardingStore((s) => s.closeGuide)
  const startCoach = useOnboardingStore((s) => s.startCoach)

  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center p-4">
      <div className="absolute inset-0 sheet-dim" onClick={close} />
      <div className="relative w-full max-w-lg sheet overflow-hidden flex flex-col" style={{ maxHeight: '85vh' }}>
        <div className="cx-sheet-head">
          <h2 className="cx-pop-title">Beginner guide</h2>
          <button onClick={close} aria-label="Close" className="cx-sheet-close">×</button>
        </div>
        <ol className="px-5 pb-2 overflow-y-auto">
          {SECTIONS.map((s, i) => (
            <li key={s.title} className="cx-step">
              <span className="cx-step-num">{i + 1}</span>
              <div>
                <h3>{s.title}</h3>
                {s.body.map((line) => <p key={line}>{line}</p>)}
              </div>
            </li>
          ))}
        </ol>
        <div className="px-5 pb-5 pt-2 shrink-0">
          <button onClick={() => { close(); startCoach() }} className="cx-pop-main">Build your first robot</button>
        </div>
      </div>
    </div>
  )
}
