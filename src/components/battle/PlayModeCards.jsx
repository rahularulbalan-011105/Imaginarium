import { useGameStore } from '../../stores/gameStore.js'
import { useSceneStore } from '../../stores/sceneStore.js'
import { fixAction } from './battleNav.js'
import { useBattleRobots } from './useBattleRobots.js'
import { plainName, robotName } from '../../combat/robotName.js'
import './playMode.css'

// Pieces shared by the bot setup and the friend battle: the dark side cards,
// the ‹ › steppers, the bar meters and the robot check with its fix button.
export { plainName }

/** What the lobby calls your robot (its project's name when it is the only one). */
export function useRobotTitle(robotId, rootName) {
  const projectName = useSceneStore(s => s.projectName)
  const count = useBattleRobots().length
  return robotId ? robotName({ rootName, projectName, robotCount: count }) : 'No robot yet'
}

/** A dark card on one side of the stage. `side` = 'you' (orange) or 'foe' (teal). */
export function Card({ side = 'you', label, children, testid, className = '' }) {
  return (
    <section className={`pm-card pm-card-${side} ${className}`} aria-label={label} data-testid={testid}>
      {children}
    </section>
  )
}

export const Chevron = ({ left }) => (
  <svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true"><path d={left ? 'M8 2 2 8l6 6' : 'M2 2l6 6-6 6'} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
)

/** ‹ › with a word beside them: change robot, change difficulty. */
export function Stepper({ onPrev, onNext, prevOff, nextOff, children, testid, label }) {
  return (
    <div className="pm-stepper" data-testid={testid}>
      <button className="pm-arrow" onClick={onPrev} disabled={prevOff} aria-label={`Previous ${label}`} data-testid={testid && `${testid}-prev`}><Chevron left /></button>
      <button className="pm-arrow" onClick={onNext} disabled={nextOff} aria-label={`Next ${label}`} data-testid={testid && `${testid}-next`}><Chevron /></button>
      {children}
    </div>
  )
}

// The bars run to these values; ten blocks each.
const SCALE = { speed: 50, damage: 55, weight: 60 }
const blocks = (v, max) => Math.max(v > 0 ? 1 : 0, Math.min(10, Math.floor((v / max) * 10)))

/** Speed, damage and weight as a number and ten blocks. */
export function Meters({ speed = 0, damage = 0, weight = 0 }) {
  const rows = [
    ['Speed', speed, `${Math.round(speed)} cm/s`, SCALE.speed],
    ['Damage', damage, damage >= 0.5 ? `${Math.round(damage)} /s` : 'None', SCALE.damage],
    ['Weight', weight, `${weight.toFixed(1)} kg`, SCALE.weight],
  ]
  return (
    <dl className="pm-meters" data-testid="lobby-stats">
      {rows.map(([k, v, text, max]) => (
        <div key={k}>
          <dt>{k}</dt><dd>{text}</dd>
          <span className="pm-blocks" role="meter" aria-label={k} aria-valuemin={0} aria-valuemax={10} aria-valuenow={blocks(v, max)}>
            {Array.from({ length: 10 }, (_, i) => <i key={i} data-on={i < blocks(v, max)} />)}
          </span>
        </div>
      ))}
    </dl>
  )
}

/** Your robot's numbers for the meters, from the lobby's rating. */
export const myNumbers = (rating, mass) => rating ? { speed: rating.numbers.topSpeed || 0, damage: rating.numbers.damagePerSecond || 0, weight: mass || 0 } : null

/** "Weapon" and what it is. */
export function WeaponLine({ names, testid = 'lobby-weapons' }) {
  return (
    <div className="pm-weapon" data-testid={testid}>
      <span>{names.length > 1 ? 'Weapons' : 'Weapon'}</span>
      <b>{names.length ? names.join(' + ') : 'None: it rams'}</b>
    </div>
  )
}

/** ‹ › through your robots; "Change" opens the ready-made ones. */
export function RobotStepper({ robots, value, onChoose, onChange }) {
  const n = robots.length, i = Math.max(0, robots.findIndex(r => r.id === value))
  const go = (d) => n > 1 && onChoose(robots[(i + d + n) % n].id)
  return (
    <Stepper testid="robot-step" label="robot" onPrev={() => go(-1)} onNext={() => go(1)} prevOff={n < 2} nextOff={n < 2}>
      <button className="pm-word" onClick={onChange} data-testid="change-robot" title="Pick a ready-made robot">Change</button>
    </Stepper>
  )
}

/**
 * Whether your robot can fight, and the button that takes you to fix
 * it (Add a motor, Add a weapon…). Nothing when the robot is ready.
 */
export function ReadyNote({ ready }) {
  const busy = useGameStore(s => s.lobbyOpen)
  if (!ready || ready.fix === 'none' || ready.fix === 'pick') return null
  const fix = fixAction(ready.fix)
  return (
    <div className="pm-note pm-fix" data-bad={ready.blocking ? 'true' : undefined} data-testid="lobby-ready">
      <p><b>{ready.headline}</b>{ready.detail ? ` ${ready.detail}` : ''}</p>
      {fix && busy && <button className="pm-btn" onClick={fix.run} data-testid="lobby-fix">{fix.label}</button>}
    </div>
  )
}
