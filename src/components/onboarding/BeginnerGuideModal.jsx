import { useOnboardingStore } from '../../onboarding/onboardingStore.js'
import Sheet from '../ui/Sheet.jsx'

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

  if (!open) return null

  return (
    <Sheet title="Beginner guide" size="md" onClose={close}
      foot={<button className="pop-btn pop-btn-primary" onClick={() => { close(); startCoach() }}>Build your first robot</button>}>
      <ol className="space-y-3">
        {SECTIONS.map((s, i) => (
          <li key={s.title}>
            <h3 className="pop-label">{i + 1}. {s.title}</h3>
            {s.body.map((line) => <p key={line} className="pop-text">{line}</p>)}
          </li>
        ))}
      </ol>
    </Sheet>
  )
}
