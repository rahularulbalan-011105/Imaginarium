import { useEffect, useMemo, useState } from 'react'
import { useSceneStore } from '../../stores/sceneStore.js'
import { useRigidStore } from '../../stores/rigidStore.js'
import { useGameStore } from '../../stores/gameStore.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { combatManager } from '../../managers/CombatManager.js'
import { contactWeaponsOn } from '../../managers/ContactWeaponManager.js'
import { robotOptions, assemblyMembers } from '../../utils/robotAssembly.js'
import { assessMatch } from '../../combat/arenaReadiness.js'
import { battleReadiness } from '../../combat/battleReady.js'
import { WEIGHT_LIMIT_KG } from '../../combat/battleSpec.js'
import { OPPONENTS } from '../../combat/stockOpponent.js'
import { DIFFICULTIES, foeFor } from '../../combat/opponentDesigns.js'
import { weaponById, WEAPON_THUMB_DIR } from '../../combat/weaponCatalogue.js'
import { onlineBattle, onlineAvailable, lastRoom } from '../../managers/net/onlineBattle.js'
import { useOnlineStore } from '../../stores/onlineStore.js'
import Hangar from './Hangar.jsx'
import FriendRoom from './FriendRoom.jsx'
import ArenaPicker from './ArenaPicker.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import PlayModeCards, { plainName, RobotPlate } from './PlayModeCards.jsx'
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
  const ruleset = useCombatStore(s => s.ruleset)
  const battleError = useGameStore(s => s.battleError)
  const close = () => useGameStore.getState().sync({ lobbyOpen: false })
  const robots = useMemo(() => robotOptions().filter(o => !objects.find(x => x.id === o.id)?.transient), [objects, bonds])
  const [picked, setPicked] = useState(() => recall('arena.robot', ''))
  const playerId = robots.find(r => r.id === picked)?.id
    || [...robots].sort((a, b) => assemblyMembers(b.id).length - assemblyMembers(a.id).length)[0]?.id || null
  const front = useFront(playerId)
  const [difficulty, setDifficulty] = useState(() => recall('arena.difficulty', 'normal'))
  const foe = foeFor(difficulty)   // difficulty picks the bot; the picture shows who it is
  const foeInfo = OPPONENTS.find(o => o.id === foe)
  const stars = { easy: 1, normal: 2, hard: 3 }[difficulty] || 2
  const [mode, setMode] = useState(() => { const m = recall('arena.mode', DEFAULT_MODE); return arenaForMode(m) ? m : DEFAULT_MODE })   // the arena picks the mode
  const [hover, setHover] = useState('bot')   // the match type pointed at on the first screen
  const [stage, setStage] = useState('choose')   // 'choose' = bot or friend · 'bot' = set up a match vs the AI
  const [friend, setFriend] = useState(() => !!(onlineAvailable() && (onlineBattle.constructor.codeFromUrl?.() || useOnlineStore.getState().room?.code || lastRoom())))

  const match = useMemo(() => assessMatch(playerId, 'stock', null), [playerId, objects, bonds, ruleset])   // eslint-disable-line react-hooks/exhaustive-deps
  const me = match.player
  const ready = useMemo(() => battleReadiness(me), [me])
  const weapons = useMemo(() => (playerId ? contactWeaponsOn(playerId) : []), [playerId, objects, bonds])   // eslint-disable-line react-hooks/exhaustive-deps
  const guns = (me?.weapons || []).filter(w => !w.contact)
  const can = !!playerId && match.level !== 'invalid'

  const inRoom = useOnlineStore(st => !!st.room?.code)
  // in a room, Escape does nothing: leaving is an explicit "Leave room"
  const back = friend ? (inRoom ? null : () => setFriend(false)) : stage === 'bot' ? () => setStage('choose') : null
  useEffect(() => {
    const on = (e) => { if (e.key === 'Escape' && !(friend && inRoom)) (back || close)() }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [friend, stage, inRoom])   // eslint-disable-line react-hooks/exhaustive-deps

  const fight = () => combatManager.startArena([playerId], { difficulty, stock: true, opponentWeapon: foe, mode })
  const s = me?.stats

  const thumb = (id) => `${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${weaponById(id).model.thumb}.webp`
  const level = DIFFICULTIES.find(d => d[0] === difficulty)?.[1]
  const warn = !!ready.headline && ready.fix !== 'none'

  return (
    <div data-theme="dark" data-testid="battle-lobby" style={{ position: 'fixed', inset: 0, zIndex: 110, background: B.bg, color: B.text, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px', position: 'relative', zIndex: 2, pointerEvents: 'none' }}>
        <h1 style={{ pointerEvents: 'auto', fontSize: 30, fontWeight: 900, letterSpacing: '-0.01em', color: B.text }}>Robot Battle</h1>
        {back
          ? <button style={{ ...btnStyle(), pointerEvents: 'auto' }} onClick={back} data-testid="lobby-back-modes">← Back</button>
          : <button style={{ ...btnStyle(), pointerEvents: 'auto' }} onClick={close} data-testid="lobby-back">Back to Editor</button>}
      </header>
      {friend && <FriendRoom playerId={playerId} name={me?.name} rating={rating} mass={s?.mass} onClose={() => setFriend(false)} />}
      {!friend && (
        <div className="pm" data-testid={stage === 'choose' ? 'lobby-choose' : 'lobby-bot'}>
          <Hangar robotId={playerId} revision={objects.length} mode={stage === 'bot' ? 'bot' : hover} rival={stage === 'bot' ? foe : null} front={stage === 'bot' ? front : null} duel={stage === 'bot'} />
          <div className="pm-ui">
            {stage === 'choose' ? (
              <PlayModeCards mode={hover} onHover={setHover} onBot={() => setStage('bot')} onFriend={() => setFriend(true)}
                friendOk={!!playerId && onlineAvailable()}
                friendNote={!playerId ? 'Build a robot first' : 'Online battles are not switched on yet'}
                robotId={playerId} name={me?.name} rating={rating} mass={s?.mass} />
            ) : (
              <>
                <div className="pm-top">
                  <RobotPlate className="pm-you" label="You" robotId={playerId} name={me?.name} rating={rating} mass={s?.mass}>
                    {robots.length > 1 && (
                      <select value={playerId || ''} onChange={e => { setPicked(e.target.value); keep('arena.robot', e.target.value) }} aria-label="Choose your robot">
                        {robots.map((r, i) => <option key={r.id} value={r.id}>{plainName(r.name) === 'My robot' ? `Robot ${i + 1}` : plainName(r.name)}</option>)}
                      </select>
                    )}
                    <div className="pm-tools">
                      <FrontPicker rootId={playerId} className="pm-btn" />
                    </div>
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
                    {ready.blocking && <p className="pm-note" data-bad="true" data-testid="lobby-ready"><b>{ready.headline}</b> {ready.detail}</p>}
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
                      <button className="pm-go" disabled={!can} onClick={fight} data-testid="lobby-fight">Start simulation</button>
                    </div>
                  </div>
                  <div aria-hidden="true" />
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
