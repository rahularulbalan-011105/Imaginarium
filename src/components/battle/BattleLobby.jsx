import { useEffect, useMemo, useState } from 'react'
import { useSceneStore } from '../../stores/sceneStore.js'
import { useRigidStore } from '../../stores/rigidStore.js'
import { useGameStore } from '../../stores/gameStore.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { combatManager } from '../../managers/CombatManager.js'
import { contactWeaponsOn } from '../../managers/ContactWeaponManager.js'
import { assessMatch } from '../../combat/arenaReadiness.js'
import { battleReadiness } from '../../combat/battleReady.js'
import { rateRobot } from '../../combat/robotRating.js'
import { OPPONENTS } from '../../combat/stockOpponent.js'
import { DIFFICULTIES, foeFor, FOE_NUMBERS } from '../../combat/opponentDesigns.js'
import { onlineBattle, onlineAvailable, lastRoom } from '../../managers/net/onlineBattle.js'
import { onlineArena } from '../../managers/net/onlineArena.js'
import { useOnlineStore } from '../../stores/onlineStore.js'
import Hangar from './Hangar.jsx'
import FriendRoom from './FriendRoom.jsx'
import ArenaPicker from './ArenaPicker.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import StarterRobots from './StarterRobots.jsx'
import { plainName, Card, Stepper, Meters, myNumbers, WeaponLine, RobotStepper, ReadyNote, useRobotTitle, Chevron } from './PlayModeCards.jsx'
import { DEFAULT_MODE, arenaForMode } from '../../combat/battleModes.js'
import { useBattleRobots, defaultRobot, recall, keep } from './useBattleRobots.js'
import { closeBattle } from './battleNav.js'
import './playMode.css'

// ─────────────────────────────────────────────────────────────────────────────
// The battle screen. Two tabs over one stage: "Play with bot" (your robot on the
// orange side, the bot on the teal side, Fight) and "Play with friend" (invite,
// then both robots and I'm ready). The Battle tab opens it with everything
// already chosen (the last robot, opponent and arena), so Fight is the second click.
// ─────────────────────────────────────────────────────────────────────────────

export default function BattleLobby() {
  const open = useGameStore(s => s.lobbyOpen)
  const arena = useCombatStore(s => s.arenaActive)
  return !open || arena ? null : <Lobby />
}

/** Your robot for battle: which one, its check, its numbers and its weapons. */
export function useMyRobot() {
  const objects = useSceneStore(s => s.objects)
  const bonds = useRigidStore(s => s.bonds)
  const ruleset = useCombatStore(s => s.ruleset)
  const robots = useBattleRobots()
  const [picked, setPicked] = useState(() => recall('arena.robot', ''))
  const playerId = defaultRobot(robots, picked)
  const choose = (id) => { setPicked(id); keep('arena.robot', id) }
  const match = useMemo(() => assessMatch(playerId, 'stock', null), [playerId, objects, bonds, ruleset])   // eslint-disable-line react-hooks/exhaustive-deps
  const me = match.player
  const ready = useMemo(() => battleReadiness(me), [me])
  const rating = useMemo(() => (me?.stats ? rateRobot(me, me.armor) : null), [me])
  const weapons = useMemo(() => (playerId ? contactWeaponsOn(playerId) : []), [playerId, objects, bonds])   // eslint-disable-line react-hooks/exhaustive-deps
  const weaponNames = [...weapons.map(w => w.name), ...(me?.weapons || []).filter(w => !w.contact).map(w => w.name)]
  return { robots, playerId, choose, match, me, ready, rating, weapons, weaponNames, revision: objects.length }
}

const LOGO = `${import.meta.env.BASE_URL}constructa-logo.png`

function Lobby() {
  const mine = useMyRobot()
  const [friend, setFriend] = useState(() => !!(onlineAvailable() && (onlineBattle.constructor.codeFromUrl?.() || useOnlineStore.getState().room?.code || lastRoom())))
  const [changing, setChanging] = useState(false)   // "Change": the ready-made robots over your own
  useEffect(() => { setChanging(false) }, [mine.playerId, mine.revision])
  const inRoom = useOnlineStore(st => !!st.room?.code)

  // Escape closes "Change", else goes back to the editor. In a room it does nothing:
  // leaving is an explicit "Leave room".
  useEffect(() => {
    const on = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.app-dialog-backdrop')) return
      if (changing) { setChanging(false); return }
      if (friend && inRoom) return
      closeBattle()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [friend, inRoom, changing])

  const toBot = () => { if (inRoom) onlineArena.leave(); setFriend(false) }
  const online = onlineAvailable()

  return (
    <div data-theme="dark" data-testid="battle-lobby" className="pm-root">
      <div className="pm-backdrop" aria-hidden="true" />
      <header className="pm-head">
        <button className="pm-back" onClick={closeBattle} data-testid="lobby-back"><Chevron left /> Back to editor</button>
        <nav className="pm-tabs" role="tablist" aria-label="Who to fight">
          <button role="tab" aria-selected={!friend} className="pm-tab" onClick={toBot} data-testid="lobby-mode-bot">Play with bot</button>
          <button role="tab" aria-selected={friend} className="pm-tab" onClick={() => setFriend(true)} disabled={!online} data-testid="lobby-mode-friend"
            title={online ? 'Fight a friend online' : 'Online battles are not switched on yet'}>Play with friend</button>
        </nav>
        <span className="pm-logo"><img src={LOGO} alt="Constructa" /></span>
      </header>
      {friend
        ? <FriendRoom {...mine} changing={changing} setChanging={setChanging} onClose={toBot} />
        : <BotSetup {...mine} changing={changing} setChanging={setChanging} />}
    </div>
  )
}

function BotSetup({ robots, playerId, choose, match, me, ready, rating, weaponNames, revision, changing, setChanging }) {
  const battleError = useGameStore(s => s.battleError)
  const front = useFront(playerId)
  const title = useRobotTitle(playerId, me?.name)
  const [difficulty, setDifficulty] = useState(() => recall('arena.difficulty', 'normal'))
  const foe = foeFor(difficulty)   // difficulty picks the bot; the stage shows who it is
  const foeInfo = OPPONENTS.find(o => o.id === foe)
  const level = Math.max(0, DIFFICULTIES.findIndex(d => d[0] === difficulty))
  const stepLevel = (d) => {
    const id = DIFFICULTIES[Math.min(DIFFICULTIES.length - 1, Math.max(0, level + d))][0]
    setDifficulty(id); keep('arena.difficulty', id)
  }
  const [mode, setMode] = useState(() => { const m = recall('arena.mode', DEFAULT_MODE); return arenaForMode(m) ? m : DEFAULT_MODE })   // the arena picks the mode
  const can = !!playerId && match.level !== 'invalid'
  const fight = () => combatManager.startArena([playerId], { difficulty, stock: true, opponentWeapon: foe, mode })
  const nums = myNumbers(rating, me?.stats?.mass)

  return (
    <div className="pm" data-testid="lobby-bot">
      <Hangar robotId={playerId} revision={revision} mode="bot" rival={foe} front={playerId ? front : null} duel />
      <div className="pm-ui">
        <div className="pm-top">
          {!playerId || changing
            ? <StarterRobots className="pm-card pm-card-you pm-starters-card" onCancel={changing ? () => setChanging(false) : null} />
            : (
              <Card side="you" label="Your robot" testid="lobby-you">
                <h2 data-testid="lobby-robot-name">{title}</h2>
                <RobotStepper robots={robots} value={playerId} onChoose={choose} onChange={() => setChanging(true)} />
                {nums && <Meters {...nums} />}
                <WeaponLine names={weaponNames} />
                <FrontPicker rootId={playerId} className="pm-link" />
                <ReadyNote ready={ready} />
              </Card>
            )}
          <Card side="foe" label="Opponent" testid="lobby-foe">
            <h2>{foeInfo?.name}</h2>
            <Stepper testid="level-step" label="difficulty" onPrev={() => stepLevel(-1)} onNext={() => stepLevel(1)} prevOff={level === 0} nextOff={level === DIFFICULTIES.length - 1}>
              <span className="pm-word" data-testid="lobby-level" title={DIFFICULTIES[level][2]}>{DIFFICULTIES[level][1]}</span>
            </Stepper>
            <Meters {...(FOE_NUMBERS[foe] || {})} />
            <WeaponLine names={[foeInfo?.hint || 'Weapon']} testid="foe-weapons" />
          </Card>
        </div>
        <div key={foe} className="pm-vs" aria-hidden="true" data-testid="lobby-vs"><span>VS</span></div>
        <div className="pm-bottom">
          <ArenaPicker value={mode} onChange={m => { setMode(m); keep('arena.mode', m) }} />
          {battleError && <p role="alert" className="pm-note" data-bad="true">{battleError}</p>}
          <button className="pm-go" disabled={!can} onClick={fight} data-testid="lobby-fight" data-main autoFocus={can}>Fight</button>
        </div>
      </div>
    </div>
  )
}

export { plainName }
