import { useEffect, useMemo, useState } from 'react'
import { useSceneStore } from '../../stores/sceneStore.js'
import { useRigidStore } from '../../stores/rigidStore.js'
import { useElectronicsStore } from '../../stores/electronicsStore.js'
import { useGameStore } from '../../stores/gameStore.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { combatManager } from '../../managers/CombatManager.js'
import { contactWeaponsOn } from '../../managers/ContactWeaponManager.js'
import { builtRobots, assemblyMembers } from '../../utils/robotAssembly.js'
import { assessMatch } from '../../combat/arenaReadiness.js'
import { battleReadiness, FIX_TARGET } from '../../combat/battleReady.js'
import { rateRobot } from '../../combat/robotRating.js'
import { OPPONENTS } from '../../combat/stockOpponent.js'
import { DIFFICULTIES, foeFor } from '../../combat/opponentDesigns.js'
import { weaponById, WEAPON_THUMB_DIR } from '../../combat/weaponCatalogue.js'
import { onlineBattle, onlineAvailable, lastRoom } from '../../managers/net/onlineBattle.js'
import { useOnlineStore } from '../../stores/onlineStore.js'
import Hangar from './Hangar.jsx'
import FriendRoom from './FriendRoom.jsx'
import ArenaPicker from './ArenaPicker.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import { ChangeRobot, RobotNote, RobotPlate } from './PlayModeCards.jsx'
import { closeBattle, leaveToEditor } from './battleNav.js'
import { DEFAULT_MODE, arenaForMode } from '../../combat/battleModes.js'
import { B, btnStyle } from './battleTheme.js'

const recall = (k, d) => { try { return localStorage.getItem(k) || d } catch { return d } }
const keep = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }


export default function BattleLobby() {
  const open = useGameStore(s => s.lobbyOpen)
  const arena = useCombatStore(s => s.arenaActive)
  return !open || arena ? null : <Lobby />
}

function Lobby() {
  const objects = useSceneStore(s => s.objects)
  const bonds = useRigidStore(s => s.bonds)
  const attachments = useElectronicsStore(s => s.attachments)
  const ruleset = useCombatStore(s => s.ruleset)
  const battleError = useGameStore(s => s.battleError)
  const robots = useMemo(() => builtRobots(), [objects, bonds, attachments])   // eslint-disable-line react-hooks/exhaustive-deps
  const [picked, setPicked] = useState(() => recall('arena.robot', ''))
  const playerId = robots.find(r => r.id === picked)?.id
    || [...robots].sort((a, b) => assemblyMembers(b.id).length - assemblyMembers(a.id).length)[0]?.id || null
  const front = useFront(playerId)
  const [difficulty, setDifficulty] = useState(() => recall('arena.difficulty', 'normal'))
  const foe = foeFor(difficulty)   // difficulty picks the bot; the picture shows who it is
  const foeInfo = OPPONENTS.find(o => o.id === foe)
  const stars = { easy: 1, normal: 2, hard: 3 }[difficulty] || 2
  const [mode, setMode] = useState(() => { const m = recall('arena.mode', DEFAULT_MODE); return arenaForMode(m) ? m : DEFAULT_MODE })   // the arena picks the mode
  const [friend, setFriend] = useState(() => !!(onlineAvailable() && (useGameStore.getState().backToBattle === 'friend' || onlineBattle.constructor.codeFromUrl?.() || useOnlineStore.getState().room?.code || lastRoom())))

  const match = useMemo(() => assessMatch(playerId, 'stock', null), [playerId, objects, bonds, attachments, ruleset])   // eslint-disable-line react-hooks/exhaustive-deps
  const me = match.player
  const ready = useMemo(() => battleReadiness(me), [me])
  const rating = useMemo(() => (me?.stats ? rateRobot(me, me.armor) : null), [me])
  const weapons = useMemo(() => (playerId ? contactWeaponsOn(playerId) : []), [playerId, objects, bonds])   // eslint-disable-line react-hooks/exhaustive-deps
  const guns = (me?.weapons || []).filter(w => !w.contact)
  const can = !!playerId && match.level !== 'invalid'

  // Changing or fixing the robot, the same way in both kinds of battle.
  const [changing, setChanging] = useState(false)
  const toEditor = (panel) => leaveToEditor(panel, { from: friend ? 'friend' : 'bot', robotId: playerId })
  const build = () => toEditor(FIX_TARGET.pick.panel)
  const fix = FIX_TARGET[ready.fix]
  const note = playerId && ready.fix !== 'none' && <RobotNote ready={ready} fix={fix} onFix={() => toEditor(fix.panel)} />
  const changeButton = <button type="button" aria-expanded={changing} onClick={() => setChanging(v => !v)} data-testid="change-robot">Change robot</button>
  const changer = playerId && changing && (
    <ChangeRobot robots={robots} playerId={playerId} onBuild={build} onOpened={() => setChanging(false)}
      onPick={(id) => { setPicked(id); keep('arena.robot', id); setChanging(false) }} />
  )
  useEffect(() => { useGameStore.getState().sync({ backToBattle: null }) }, [])   // back in battle

  const inRoom = useOnlineStore(st => !!st.room?.code)
  // in a room, Escape does nothing: leaving is an explicit "Leave room"
  const back = friend ? (inRoom ? null : () => setFriend(false)) : null
  useEffect(() => {
    const on = (e) => { if (e.key === 'Escape' && !(friend && inRoom)) (back || closeBattle)() }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [friend, inRoom])   // eslint-disable-line react-hooks/exhaustive-deps

  const fight = () => combatManager.startArena([playerId], { difficulty, stock: true, opponentWeapon: foe, mode })
  const s = me?.stats

  return (
    <div data-theme="dark" data-testid="battle-lobby" style={{ position: 'fixed', inset: 0, zIndex: 110, background: B.bg, color: B.text, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px', position: 'relative', zIndex: 2, pointerEvents: 'none' }}>
        <h1 style={{ pointerEvents: 'auto', fontSize: 16, fontWeight: 700, color: B.text }}>Robot Battle</h1>
        {back
          ? <button style={{ ...btnStyle(), pointerEvents: 'auto' }} onClick={back} data-testid="lobby-back-modes">← Back</button>
          : <button style={{ ...btnStyle(), pointerEvents: 'auto' }} onClick={closeBattle} data-testid="lobby-back">Back to editor</button>}
      </header>
      {friend && <FriendRoom playerId={playerId} name={me?.name} rating={rating} mass={s?.mass} onClose={() => setFriend(false)}
        note={note} changeButton={changeButton} changer={changer} onBuild={build} />}
      {!friend && (
        <div className="pm" data-testid="lobby-bot">
          <Hangar robotId={playerId} revision={objects.length} mode="bot" rival={foe} front={front} duel />
          <div className="pm-ui">
            <div className="pm-top">
              <RobotPlate className="pm-you" label="You" robotId={playerId} name={me?.name} rating={rating} mass={s?.mass} onBuild={build}>
                {playerId && <div className="pm-tools"><FrontPicker rootId={playerId} className="pm-turn" />{changeButton}</div>}
                {changer}
              </RobotPlate>
              <section className="pm-plate pm-foe" aria-label="Opponent" data-testid="lobby-foe">
                <small>Opponent</small>
                <h2>{foeInfo?.name}</h2>
                <p className="pm-stars" title={`${DIFFICULTIES.find(d => d[0] === difficulty)?.[1]} difficulty`}>{'★'.repeat(stars)}<span>{'★'.repeat(3 - stars)}</span></p>
                <p>{foeInfo?.hint}</p>
              </section>
            </div>
            <div key={foe} className="pm-vs" aria-hidden="true" data-testid="lobby-vs"><span>VS</span></div>

            <div className="pm-bottom">
              <div className="pm-mine">
                {note}
                <div className="pm-chips" data-testid="lobby-weapons">
                  {weapons.map((w, i) => (
                    <span key={w.rootId}>
                      <img src={`${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${weaponById(w.weaponId).model.thumb}.webp`} alt="" width={44} height={33} />
                      {w.name}{weapons.length > 1 ? ` (key ${i + 1})` : ''}
                    </span>
                  ))}
                  {guns.map(w => <span key={w.id}>{w.name}</span>)}
                </div>
              </div>

              <div className="pm-setup">
                <ArenaPicker value={mode} onChange={m => { setMode(m); keep('arena.mode', m) }} />
                <div className="pm-levels" role="radiogroup" aria-label="Difficulty">
                  {DIFFICULTIES.map(([id, text, hint]) => (
                    <button key={id} role="radio" aria-checked={difficulty === id} title={hint} className="pm-level" data-on={difficulty === id} data-testid={`level-${id}`}
                      onClick={() => { setDifficulty(id); keep('arena.difficulty', id) }}>{text}</button>
                  ))}
                </div>
                {battleError && <p role="alert" className="pm-note" data-bad="true">{battleError}</p>}
                <div className="pm-acts">
                  <button className="pm-go" disabled={!can} onClick={fight} data-testid="lobby-fight">Fight</button>
                  <button className="pm-second" disabled={!onlineAvailable()} title={onlineAvailable() ? undefined : 'Online battles are not switched on yet'}
                    onClick={() => setFriend(true)} data-testid="lobby-mode-friend">Play with friend</button>
                </div>
              </div>
              <div aria-hidden="true" />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}