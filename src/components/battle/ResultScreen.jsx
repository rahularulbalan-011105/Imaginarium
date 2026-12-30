import { useState } from 'react'
import { combatManager } from '../../managers/CombatManager.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { useGameStore } from '../../stores/gameStore.js'
import { nextStep } from '../../combat/BattleAnalytics.js'
import { howItEnded, resultTitle } from '../../combat/resultText.js'
import { B, btnStyle } from './battleTheme.js'
import { useMainFocus } from './useMainFocus.js'
import { OnlineRematch } from './OnlineStatus.jsx'

// The scoreboard after a fight: a flat strip along the bottom, so the arena and
// the winning robot stay in view. Left to right: who won and how, the fight in
// numbers, what next.

const plain = (n) => (n || '').replace(/_\d+$/, '')
const ROWS = [['Damage dealt', 'dealt'], ['Hits landed', 'hits'], ['Parts lost', 'partsLost']]
const textBtn = { background: 'none', border: 0, padding: '6px 8px', color: '#fff', fontSize: 14, fontWeight: 600, cursor: 'pointer' }

const Square = ({ color }) => <span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, marginRight: 8, background: color }} />

export default function ResultScreen({ result, onLeave, onEdit }) {
  const online = combatManager.online
  const still = useGameStore((s) => s.fx?.reducedMotion)
  const difficulty = useCombatStore((s) => s.difficulty)
  const main = useMainFocus()
  const mine = result.stats?.[result.playerId], theirs = result.stats?.[result.enemyId]
  const [foe] = useState(() => plain(combatManager.netNames?.theirs || theirs?.name) || 'Opponent')
  // Online there is no match report, so there is nothing true to advise.
  const [tip] = useState(() => (online || !result.report ? null : nextStep(result.report[result.playerId]?.tips, {
    armed: combatManager.mountedSlots().length > 0, won: result.outcome === 'victory', partsLost: mine?.partsLost ?? 0, hardest: difficulty === 'hard',
  })))
  const num = { fontSize: 22, fontWeight: 700, textAlign: 'right', padding: '3px 0 3px 28px' }
  const col = { ...num, fontSize: 14, fontWeight: 600, maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
  return (
    <div data-hud-ui data-testid="result-screen" role="dialog" aria-label="Result" style={{
      position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '70%', overflow: 'auto', pointerEvents: 'auto', boxSizing: 'border-box',
      display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '18px 48px', padding: '24px 40px',
      background: '#15171a', color: '#fff', fontVariantNumeric: 'tabular-nums', animation: still ? 'none' : 'result-up 320ms ease-out',
    }}>
      <style>{'@keyframes result-up{from{transform:translateY(28px);opacity:0}}'}</style>
      <div style={{ flex: '1 1 340px', minWidth: 0 }}>
        <h2 data-testid="result-title" style={{ margin: 0, fontSize: 'clamp(40px, 4.8vw, 68px)', fontWeight: 800, lineHeight: 1.05, color: '#fff', overflowWrap: 'anywhere' }}>{resultTitle(result, foe)}</h2>
        <p data-testid="result-reason" style={{ margin: '8px 0 0', fontSize: 16 }}>{howItEnded(result)}</p>
        {tip && <p data-testid="result-tip" style={{ margin: '6px 0 0', fontSize: 16 }}>{tip}</p>}
      </div>
      {mine && theirs && (
        <table data-testid="result-numbers" style={{ borderCollapse: 'collapse' }}>
          <thead><tr><td /><th scope="col" style={col}><Square color={B.orange} />You</th><th scope="col" style={col} title={foe}><Square color={B.teal} />{foe}</th></tr></thead>
          <tbody>
            {ROWS.map(([label, key]) => (
              <tr key={key} data-testid={`result-${key}`}>
                <th scope="row" style={{ fontSize: 15, fontWeight: 400, textAlign: 'left' }}>{label}</th>
                <td style={num}>{Math.round(mine[key] ?? 0)}</td><td style={num}>{Math.round(theirs[key] ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, minWidth: 220 }}>
        {online ? <OnlineRematch focus={main} />
          : <button {...main} data-testid="rematch" onClick={() => combatManager.restart()} style={{ ...btnStyle('primary'), fontSize: 18, fontWeight: 700, padding: '12px 44px' }}>Rematch</button>}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
          {/* Opens the part that broke first, with its settings showing. */}
          <button data-testid="quick-rebuild" onClick={onEdit} style={textBtn}>Edit robot</button>
          <button data-testid="back-to-lobby" onClick={onLeave} style={textBtn}>{online ? 'Back to room' : 'Change opponent'}</button>
        </div>
      </div>
    </div>
  )
}
