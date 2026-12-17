import { useEffect, useMemo, useState } from 'react'
import { useSceneStore } from '../../stores/sceneStore.js'
import { useRigidStore } from '../../stores/rigidStore.js'
import { useGameStore } from '../../stores/gameStore.js'
import { useUiStore } from '../../stores/uiStore.js'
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
import RobotPreview from './RobotPreview.jsx'
import OpponentPreview from './OpponentPreview.jsx'
import BattleControls from './BattleControls.jsx'
import FriendRoom from './FriendRoom.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import { Screen, Floor, Side, Versus, Chip } from './BattleScreen.jsx'
import PlayModeCards from './PlayModeCards.jsx'
import { DEFAULT_MODE } from '../../combat/battleModes.js'
import { BALANCE } from '../../combat/battleBalance.js'
import { B, head, btnStyle, goStyle } from './battleTheme.js'

const recall = (k, d) => { try { return localStorage.getItem(k) || d } catch { return d } }
const keep = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

function Stat({ kind, label, value, unit, frac, hint }) {
  return (
    <div data-testid={`lobby-stat-${kind}`} title={hint} style={{ minWidth: 118 }}>
      <div style={{ fontSize: 13, color: B.dim }}>{label}</div>
      <div style={{ ...head(36), fontVariantNumeric: 'tabular-nums' }}>{value} <span style={{ fontSize: 16, color: B.dim }}>{unit}</span></div>
      <div aria-hidden="true" style={{ height: 3, background: B.raised, marginTop: 6 }}>
        <div style={{ height: '100%', width: `${Math.round(Math.max(0.03, Math.min(1, frac)) * 100)}%`, background: B.text }} />
      </div>
    </div>
  )
}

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
  const [controls, setControls] = useState(false)
  const [stage, setStage] = useState('choose')   // 'choose' = the two cards · 'bot' = set up a match vs the AI
  const [friend, setFriend] = useState(() => !!(onlineAvailable() && (onlineBattle.constructor.codeFromUrl?.() || useOnlineStore.getState().room?.code || lastRoom())))

  const match = useMemo(() => assessMatch(playerId, 'stock', null), [playerId, objects, bonds, ruleset])   // eslint-disable-line react-hooks/exhaustive-deps
  const me = match.player
  const ready = useMemo(() => battleReadiness(me), [me])
  const weapons = useMemo(() => (playerId ? contactWeaponsOn(playerId) : []), [playerId, objects, bonds])   // eslint-disable-line react-hooks/exhaustive-deps
  const guns = (me?.weapons || []).filter(w => !w.contact)
  const can = !!playerId && match.level !== 'invalid'

  useEffect(() => {
    const on = (e) => { if (e.key === 'Escape' && !controls && !friend) { if (stage === 'bot') setStage('choose'); else close() } }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [controls, friend, stage])

  const fight = () => combatManager.startArena([playerId], { difficulty, stock: true, opponentWeapon: foe, mode: DEFAULT_MODE })
  const train = () => combatManager.startArena([playerId], { difficulty: 'easy', practice: { behaviour: 'stationary', cls: 'medium', material: 'aluminium', infiniteAmmo: true } })
  const workshop = () => {
    close()
    useUiStore.getState().setActivePanel('library')
    window.setTimeout(() => document.getElementById('battle-weapons')?.scrollIntoView({ block: 'start' }), 250)
  }
  const s = me?.stats

  const thumb = (id) => `${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${weaponById(id).model.thumb}.webp`
  const level = DIFFICULTIES.find(d => d[0] === difficulty)?.[1]
  const warn = !!ready.headline && ready.fix !== 'none'

  return (
    <div data-theme="dark" data-testid="battle-lobby" style={{ position: 'fixed', inset: 0, zIndex: 110, background: B.bg, color: B.text, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      {friend && <FriendRoom playerId={playerId} onClose={() => setFriend(false)} onControls={() => setControls(true)} onEdit={close} />}
      {!friend && stage === 'choose' && (
        <Screen title="Choose your fight" back={close} backLabel="Back to editor" backTestid="lobby-back">
          <PlayModeCards onBot={() => setStage('bot')} onFriend={() => setFriend(true)} foe={foe} playerId={playerId} front={front}
            friendOk={!!playerId && onlineAvailable()}
            friendNote={!playerId ? 'Build a robot first' : 'Online battles are not switched on yet'} />
        </Screen>
      )}
      {!friend && stage === 'bot' && (
        <Screen title="Fight the AI" back={() => setStage('choose')} backLabel="Back" backTestid="lobby-back-modes"
          footer={<>
            {s && (
              <div style={{ display: 'flex', gap: 28 }} data-testid="lobby-stats">
                <Stat kind="speed" label="Speed" value={Math.round(s.maxSpeed)} unit="cm/s" frac={s.maxSpeed / 45} hint="Faster motors and less weight make a faster robot." />
                <Stat kind="weight" label="Weight" value={s.mass.toFixed(1)} unit={`/ ${WEIGHT_LIMIT_KG} kg`} frac={s.mass / WEIGHT_LIMIT_KG} hint="Heavier robots are slower but harder to break." />
              </div>
            )}
            <div role="radiogroup" aria-label="Difficulty" style={{ display: 'flex', background: B.bg, border: `1px solid ${B.line}`, borderRadius: 8, padding: 3 }}>
              {DIFFICULTIES.map(([id, text, hint]) => {
                const on = difficulty === id
                return (
                  <button key={id} role="radio" aria-checked={on} title={hint} data-testid={`level-${id}`} onClick={() => { setDifficulty(id); keep('arena.difficulty', id) }}
                    style={{ ...btnStyle(), border: 0, padding: '10px 18px', background: on ? B.text : 'transparent', color: on ? B.ink : B.dim }}>{text}</button>
                )
              })}
            </div>
            <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <button style={btnStyle()} onClick={() => setControls(true)} data-testid="lobby-controls">Controls</button>
              <button style={{ ...btnStyle(), opacity: can ? 1 : 0.4 }} disabled={!can} onClick={train} data-testid="lobby-train">Training</button>
              <button style={goStyle(can)} disabled={!can} onClick={fight} data-testid="lobby-fight">Start battle</button>
            </div>
          </>}>
          <Floor middle={<Versus />}>
            <Side name={me?.name?.replace(/_\d+$/, '') || 'No robot yet'}
              note={<span data-testid="lobby-ready">{can ? 'Ready' : 'Setup required'}</span>}
              top={<div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {robots.length > 1 && (
                  <select value={playerId || ''} onChange={e => { setPicked(e.target.value); keep('arena.robot', e.target.value) }} aria-label="Choose your robot"
                    style={{ background: B.bg, color: B.text, border: `1px solid ${B.line}`, borderRadius: 6, padding: '8px 10px', fontSize: 14, maxWidth: 260 }}>
                    {robots.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                )}
                <FrontPicker rootId={playerId} style={{ padding: '8px 14px' }} />
              </div>}
              bottom={<div style={{ display: 'contents' }} data-testid="lobby-weapons">
                {weapons.map((w, i) => <Chip key={w.rootId} img={thumb(w.weaponId)}>{w.name}{weapons.length > 1 ? `, key ${i + 1}` : ''}</Chip>)}
                {guns.map(w => <Chip key={w.id}>{w.name}</Chip>)}
                {!weapons.length && !guns.length && playerId && <button style={btnStyle()} onClick={workshop}>Add a weapon</button>}
              </div>}>
              {playerId
                ? <RobotPreview key={`${playerId}:${objects.length}`} robotId={playerId} front={front} facing={1.05} />
                : <p style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: B.inkDim }}>Build a robot in the editor first.</p>}
            </Side>
            <Side right name={foeInfo?.name} note={`AI, ${level?.toLowerCase()}`} data-testid="lobby-foe"
              bottom={<Chip>{foeInfo?.hint}</Chip>}>
              <OpponentPreview key={foe} kind={foe} color={B.teal} label={`Opponent: ${foeInfo?.name || ''}`} />
            </Side>
          </Floor>
          <div style={{ padding: '8px 20px', background: warn && ready.blocking ? '#3A1418' : B.bg, fontSize: 14, color: warn && ready.blocking ? '#FECACA' : B.dim, display: 'flex', flexWrap: 'wrap', gap: '4px 20px' }}>
            {warn && <span><b style={{ color: B.text }}>{ready.headline}.</b> {ready.detail}</span>}
            <span data-testid="adaptive-arena">Win by knockout or pit. {Math.round(BALANCE.matchSeconds / 60)} minutes. The arena fits both robots.</span>
            {battleError && <span role="alert" style={{ color: '#FECACA' }}>{battleError}</span>}
          </div>
        </Screen>
      )}
      {controls && <BattleControls rootId={playerId} weapons={weapons.map(w => w.weaponId)} onClose={() => setControls(false)} />}
    </div>
  )
}
