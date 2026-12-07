import { lazy, Suspense } from 'react'
import { useOnboardingStore } from '../../onboarding/onboardingStore.js'

// The lesson (GuidedCoach + its steps) is downloaded only when someone starts it,
// so it adds nothing to the app's startup.
const GuidedCoach = lazy(() => import('./GuidedCoach.jsx'))

export default function CoachGate() {
  const active = useOnboardingStore((s) => s.coachActive)
  return active ? <Suspense fallback={null}><GuidedCoach /></Suspense> : null
}
