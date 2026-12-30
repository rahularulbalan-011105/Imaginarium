import './playMode.css'
import ReadyRobots from './ReadyRobots.jsx'

// The editor names merged shapes "Subtract_Box_1_Box_2_copy…": not a name to show anyone.
export const plainName = (name) => {
  const n = (name || '').replace(/_\d+$/, '')
  return !n || n.length > 24 || /^(Subtract|Union|Intersect|CSG|Group|Box|Cylinder)(_|$)/i.test(n) ? 'My robot' : n.replace(/_/g, ' ')
}

/**
 * Your robot's name and numbers, or ready-made robots when there is none.
 * `label` is a small line over the name; children go under the numbers.
 */
export function RobotPlate({ robotId, name, rating, mass, label, onBuild, className = '', children }) {
  const stats = rating ? [
    ['Speed', `${Math.round(rating.numbers.topSpeed)} cm/s`],
    ['Damage', rating.numbers.damagePerSecond >= 0.5 ? `${Math.round(rating.numbers.damagePerSecond)} per second` : 'No weapon'],
    ['Weight', `${(mass || 0).toFixed(1)} kg`],
  ] : null
  return (
    <section className={`pm-plate ${className}`} aria-label="Your robot">
      {label && <small>{label}</small>}
      <h2 title={name}>{robotId ? plainName(name) : 'No robot yet'}</h2>
      {robotId
        ? stats && <dl data-testid="lobby-stats">{stats.map(([k, value]) => <div key={k}><dt>{k}</dt><dd>{value}</dd></div>)}</dl>
        : <><p>Pick a ready-made one to fight right away.</p><ReadyRobots onBuild={onBuild} /></>}
      {children}
    </section>
  )
}

/** What the robot check found, with the button that fixes it. */
export function RobotNote({ ready, fix, onFix }) {
  return (
    <div data-testid="lobby-ready">
      <p className="pm-note" data-bad={ready.blocking}><b>{ready.headline}</b> {ready.detail}</p>
      {fix && <div className="pm-tools"><button type="button" onClick={onFix} data-testid="lobby-fix">{fix.label}</button></div>}
    </div>
  )
}

/** "Change robot": another robot from the workspace, or a ready-made one. */
export function ChangeRobot({ robots, playerId, onPick, onBuild, onOpened }) {
  return (
    <div className="pm-change" data-testid="change-robot-list">
      {robots.length > 1 && (
        <select value={playerId || ''} onChange={(e) => onPick(e.target.value)} aria-label="Choose your robot">
          {robots.map((r, i) => <option key={r.id} value={r.id}>{plainName(r.name) === 'My robot' ? `Robot ${i + 1}` : plainName(r.name)}</option>)}
        </select>
      )}
      <ReadyRobots onBuild={onBuild} onOpened={onOpened} />
    </div>
  )
}
