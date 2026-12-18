import './playMode.css'
import Icon from '../ui/Icon.jsx'

// The text laid over the hangar on the lobby's first screen: your robot's plate
// on the left, the two kinds of match below. The lobby draws the hangar itself.

// The editor names merged shapes "Subtract_Box_1_Box_2_copy…": not a name to show anyone.
export const plainName = (name) => {
  const n = (name || '').replace(/_\d+$/, '')
  return !n || n.length > 24 || /^(Subtract|Union|Intersect|CSG|Group|Box|Cylinder)(_|$)/i.test(n) ? 'My robot' : n.replace(/_/g, ' ')
}

/** Your robot's name and numbers; `label` is a small line over the name; children go under them. */
export function RobotPlate({ robotId, name, rating, mass, label, className = '', children }) {
  const stats = rating ? [
    ['Speed', `${Math.round(rating.numbers.topSpeed)} cm/s`],
    ['Damage', rating.numbers.damagePerSecond >= 0.5 ? `${Math.round(rating.numbers.damagePerSecond)} per second` : 'No weapon'],
    ['Weight', `${(mass || 0).toFixed(1)} kg`],
  ] : null
  return (
    <section className={`pm-plate ${className}`} aria-label="Your robot">
      {label && <small>{label}</small>}
      <h2 title={name}>{robotId ? plainName(name) : 'No robot yet'}</h2>
      {stats
        ? <dl data-testid="lobby-stats">{stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        : <p>Build a robot and it will stand here.</p>}
      {children}
    </section>
  )
}

/** Pick who to run the simulation against. `mode` is the one pointed at; the hangar shows its rival. */
export default function PlayModeCards({ mode, onHover, onBot, onFriend, friendOk, friendNote, robotId, name, rating, mass }) {
  const modes = [
    { id: 'bot', icon: 'robot', title: 'Play with bot', line: 'Simulate a match against a computer-driven robot.', run: onBot },
    { id: 'friend', icon: 'link', title: 'Play with friend', line: 'Share a room code and simulate online together.', run: onFriend, off: !friendOk && (friendNote || 'Not available') },
  ]
  return (
    <>
      <RobotPlate robotId={robotId} name={name} rating={rating} mass={mass} />

      <nav className="pm-modes" aria-label="Choose an opponent">
        {modes.map((m) => (
          <button key={m.id} data-testid={`lobby-mode-${m.id}`} className="pm-mode pm-card" data-on={mode === m.id}
            onClick={m.run} disabled={!!m.off} onMouseEnter={() => onHover(m.id)} onFocus={() => onHover(m.id)}>
            <i className="pm-card-icon" aria-hidden="true"><Icon name={m.icon} size={26} /></i>
            <span className="pm-card-text">
              <b>{m.title}</b>
              <span>{m.off || m.line}</span>
            </span>
            <i className="pm-card-go" aria-hidden="true"><Icon name="chevronRight" size={20} /></i>
          </button>
        ))}
      </nav>
    </>
  )
}
