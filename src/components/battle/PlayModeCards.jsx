import { useState } from 'react'
import RobotPreview from './RobotPreview.jsx'
import OpponentPreview from './OpponentPreview.jsx'
import { B, head, goStyle } from './battleTheme.js'

/** One half of the screen. The whole half is the button. */
function Half({ testid, ink, title, line, cta, note, onClick, disabled, divide, children }) {
  const [hot, setHot] = useState(false)
  const lit = hot && !disabled
  return (
    <button data-testid={testid} onClick={onClick} disabled={disabled}
      onMouseEnter={() => setHot(true)} onMouseLeave={() => setHot(false)} onFocus={() => setHot(true)} onBlur={() => setHot(false)}
      style={{ flex: '1 1 340px', minHeight: 360, position: 'relative', display: 'flex', flexDirection: 'column', padding: 0, border: 0, borderLeft: divide ? `3px solid ${B.paint}` : 0, textAlign: 'center', color: B.ink, cursor: disabled ? 'not-allowed' : 'pointer', background: lit ? '#D6D4CE' : B.floor, transition: 'background .15s', outlineOffset: -4 }}>
      <span style={{ flex: 1, position: 'relative', width: '100%', pointerEvents: 'none' }}>{children}</span>
      <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '0 24px 44px' }}>
        <span style={{ ...head(52), color: ink }}>{title}</span>
        <span style={{ fontSize: 15, color: B.inkDim }}>{line}</span>
        <span style={{ ...goStyle(!disabled), display: 'inline-block', marginTop: 8 }}>{disabled ? note || 'Not available' : cta}</span>
      </span>
    </button>
  )
}

/** The first screen of the Battle Lobby: pick how you want to fight. */
export default function PlayModeCards({ onBot, onFriend, friendOk, friendNote, foe, playerId, front }) {
  return (
    <div data-testid="lobby-choose" style={{ flex: 1, display: 'flex', flexWrap: 'wrap' }}>
      <Half testid="lobby-mode-bot" ink={B.tealInk} title="AI bot" line="Play against the computer." cta="Play vs AI" onClick={onBot}>
        <OpponentPreview kind={foe} color={B.teal} label="AI bot" />
      </Half>
      <Half testid="lobby-mode-friend" divide ink={B.orangeInk} title="Multiplayer" line="Play a friend online." cta="Play a friend" onClick={onFriend} disabled={!friendOk} note={friendNote}>
        {playerId && <RobotPreview key={playerId} robotId={playerId} front={front} />}
      </Half>
    </div>
  )
}
