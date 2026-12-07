// "Why isn't it moving?" — the simulator's diagnosis, in the sim HUD.
// Each issue says WHERE the problem is (CAD / Electronics / Code), what is
// wrong, and how to fix it, with a button that opens that workspace.
import { useState } from 'react'
import { usePhysicsStore } from '../stores/physicsStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { CATEGORY_LABEL } from '../managers/physics/robotics/diagnosis.js'

const ORDER = { error: 0, warning: 1 }

/** Which right-panel section fixes it. */
function panelFor(issue) {
  if (issue.category === 'electronics') return 'wiring'
  if (issue.category === 'code') return 'code'
  return /Physics →/.test(issue.fix) ? 'physics' : 'properties'   // Design → Edit (the Objects tab was removed)
}

export function SimModeBadge() {
  const mode = usePhysicsStore(s => s.simMode)
  if (!mode) return null
  const look = {
    real:       ['Real physics', 'Servo torque, joints, contacts and friction move the robot.'],
    simplified: ['Simplified walk', 'You chose Physics model = kinematic: the body is moved at the commanded speed, not by the feet.'],
    blocked:    ['Not simulated', "The physics engine couldn't model this robot, so it won't move."],
  }[mode]
  if (!look) return null
  return <span title={look[1]} className="sim-chip" data-tone={mode === 'blocked' ? 'alert' : undefined}>{look[0]}</span>
}

export default function SimIssues() {
  const issues = usePhysicsStore(s => s.simIssues)
  const setActivePanel = useUiStore(s => s.setActivePanel)
  const [open, setOpen] = useState({})
  if (!issues.length) return null
  const sorted = [...issues].sort((a, b) => (ORDER[a.severity] ?? 2) - (ORDER[b.severity] ?? 2))
  return (
    <div className="px-4 pt-3 space-y-2" data-testid="sim-issues">
      {sorted.map(i => (
        <div key={i.id} className="sim-issue" data-severity={i.severity}>
          <span className="sim-issue-mark" aria-label={i.severity === 'error' ? 'Error' : 'Warning'}>!</span>
          <div className="flex-1 min-w-0">
            <div className="sim-issue-title">{i.title}</div>
            <div className="sim-issue-fix">{i.fix}</div>
            {open[i.id] && <div className="sim-issue-why">{i.detail}</div>}
            <button onClick={() => setOpen(o => ({ ...o, [i.id]: !o[i.id] }))}
              className="sim-issue-more" aria-expanded={!!open[i.id]}>{open[i.id] ? 'Hide' : 'Why?'}</button>
          </div>
          <button onClick={() => setActivePanel(panelFor(i))} className="sim-issue-go">
            Open {CATEGORY_LABEL[i.category] ?? i.category}
          </button>
        </div>
      ))}
    </div>
  )
}
