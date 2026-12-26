import './playMode.css'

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
    { id: 'bot', tag: 'Offline', title: 'Play with bot', run: onBot },
    { id: 'friend', tag: 'Online', title: 'Play with friend', run: onFriend, off: !friendOk && (friendNote || 'Not available') },
  ]
  return (
    <>
      <RobotPlate robotId={robotId} name={name} rating={rating} mass={mass} />

      <nav className="pm-modes" aria-label="Choose an opponent">
        {modes.map((m) => (
          <button key={m.id} data-testid={`lobby-mode-${m.id}`} className="pm-mode pm-card" data-on={mode === m.id}
            onClick={m.run} disabled={!!m.off} title={m.off || undefined} onMouseEnter={() => onHover(m.id)} onFocus={() => onHover(m.id)}>
            <span className="pm-card-text">
              <small>{m.tag}</small>
              <b>{m.title}</b>
              {m.off && <span>{m.off}</span>}
            </span>
          </button>
        ))}
      </nav>
    </>
  )
}
