import { useEffect, useState } from 'react'
import { useGameStore } from '../../stores/gameStore.js'
import { CONTACT_WEAPONS } from '../../combat/contactWeapons.js'
import { weaponById, WEAPON_THUMB_DIR } from '../../combat/weaponCatalogue.js'
import { BASE_LABELS, battleKeys, conflicts, keyFor, keyLabel, modeFor, modesFor, normKey, rejectKey } from '../../combat/battleControls.js'
import { arenaAudio } from '../../managers/arena/ArenaAudio.js'
import { arenaCameraManager } from '../../managers/arena/ArenaCameraManager.js'
import FrontPicker from './FrontPicker.jsx'
import { B, btnStyle } from './battleTheme.js'
import { useMainFocus } from './useMainFocus.js'

const MODE = { toggle: 'Press on / off', hold: 'Hold down', press: 'One press' }

function KeyButton({ label, value, recording, onRecord, clash, onClear, own }) {
  return (
    <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
      <button onClick={onRecord} aria-label={`${label}: ${keyLabel(value)}. Change key`}
        style={{ minWidth: 86, padding: '8px 12px', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer', background: B.raised, color: B.text, border: `1px solid ${clash ? '#F87171' : recording ? B.orange : B.line}` }}>
        {recording ? 'Press a key' : keyLabel(value)}{clash && !recording ? ' (used twice)' : ''}
      </button>
      {own && <button onClick={onClear} title="Go back to the shared key" aria-label={`Clear ${label} key`} style={{ background: 'none', border: 0, color: B.dim, cursor: 'pointer', fontSize: 16, padding: 4 }}>×</button>}
    </span>
  )
}

const Row = ({ label, children }) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '6px 0' }}>
    <span style={{ fontSize: 14, color: B.text }}>{label}</span>
    <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{children}</span>
  </div>
)

/** The battle controls. Shows only the weapons that are on the robot. */
export default function BattleControls({ rootId = null, weapons = [], onClose }) {
  const controls = useGameStore(s => s.controls)
  const fx = useGameStore(s => s.fx)
  const { setBattleKey, setWeaponKey, setWeaponMode, resetBattleKeys, setFx } = useGameStore.getState()
  const [rec, setRec] = useState(null)      // { base } | { weapon, action }
  const [msg, setMsg] = useState('')
  const main = useMainFocus()
  const ids = [...new Set(weapons)]
  const keys = battleKeys(controls)
  const bad = conflicts(controls, ids)
  const clash = (k) => bad.some(c => c.key === normKey(k))

  useEffect(() => {
    if (!rec) return
    const on = (e) => {
      e.preventDefault(); e.stopImmediatePropagation()
      if (e.key === 'Escape') { setRec(null); return }
      const why = rejectKey(e.key)
      if (why) { setMsg(why); return }
      const k = normKey(e.key)
      if (rec.base) setBattleKey(rec.base, k)
      else setWeaponKey(rec.weapon, rec.action, k)
      setMsg(''); setRec(null)
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [rec])   // eslint-disable-line react-hooks/exhaustive-deps

  const setOption = (k, v) => {
    if (k === 'reducedMotion') setFx({ reducedMotion: v, shake: v ? 0 : 1, ...(v ? { cinematics: false } : {}) })
    else setFx({ [k]: v })
    if (k === 'reducedMotion' || k === 'shake') arenaCameraManager.shake?.setScale(useGameStore.getState().fx?.shake ?? 1)
    if (k === 'audio') arenaAudio.setEnabled(v)
  }

  return (
    <div data-hud-ui role="dialog" aria-label="Battle controls" data-testid="battle-controls"
      style={{ position: 'fixed', inset: 0, zIndex: 140, background: 'rgba(8,10,13,.8)', display: 'grid', placeItems: 'center', padding: 16, pointerEvents: 'auto' }}>
      <div style={{ width: 'min(760px, 100%)', maxHeight: '90vh', overflow: 'auto', background: B.panel, border: `1px solid ${B.line}`, borderRadius: 14, padding: 22, color: B.text }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, color: B.text }}>Controls</h2>
          <button {...main} style={{ ...btnStyle('primary'), fontSize: 16, fontWeight: 700 }} onClick={onClose} data-testid="controls-done">Done</button>
        </div>
        {(msg || bad.length > 0) && (
          <div role="alert" data-testid="controls-conflict" style={{ background: '#3A1418', border: '1px solid #F87171', color: '#FECACA', borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 10 }}>
            {msg || bad.map(c => `${keyLabel(c.key)} is used for ${c.labels.join(' and ')}.`).join(' ')}
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '4px 32px' }}>
          <section>
            <h3 style={{ color: B.text, fontWeight: 700, fontSize: 14, margin: '6px 0' }}>Robot</h3>
            {Object.keys(BASE_LABELS).map(id => (
              <Row key={id} label={BASE_LABELS[id]}>
                <KeyButton label={BASE_LABELS[id]} value={keys[id]} clash={clash(keys[id])} recording={rec?.base === id} onRecord={() => setRec({ base: id })} />
              </Row>
            ))}
            <Row label="Which way is forward"><FrontPicker rootId={rootId} onTurned={onClose} style={{ padding: '8px 12px', fontSize: 13 }} /></Row>
            <Row label="Pick a weapon"><span style={{ color: B.dim, fontSize: 13 }}>1 to 4</span></Row>
            <Row label="Menu"><span style={{ color: B.dim, fontSize: 13 }}>Esc</span></Row>
          </section>
          <section>
            <h3 style={{ color: B.text, fontWeight: 700, fontSize: 14, margin: '6px 0' }}>Weapons on this robot</h3>
            {!ids.length && <p style={{ color: B.dim, fontSize: 14 }}>No contact weapon yet. Add one in Design, under Weapons.</p>}
            {ids.map(id => (
              <div key={id} style={{ marginBottom: 12 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', margin: '4px 0' }}>
                  <img src={`${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${weaponById(id).model.thumb}.webp`} alt="" width={44} height={34} style={{ objectFit: 'contain', background: '#F4F7F5', borderRadius: 6 }} />
                  <b style={{ fontSize: 14 }}>{weaponById(id).name}</b>
                </div>
                {CONTACT_WEAPONS[id].actions.map(a => {
                  const b = keyFor(controls, id, a), modes = modesFor(id, a)
                  return (
                    <Row key={a.id} label={a.label}>
                      {modes.length > 0 && (
                        <select value={modeFor(controls, id, a)} onChange={e => setWeaponMode(id, a.id, e.target.value)} aria-label={`${a.label} style`}
                          style={{ background: B.raised, color: B.text, border: `1px solid ${B.line}`, borderRadius: 8, padding: '7px 6px', fontSize: 12 }}>
                          {modes.map(m => <option key={m} value={m}>{MODE[m]}</option>)}
                        </select>
                      )}
                      <KeyButton label={a.label} value={b.key} own={b.direct} clash={b.direct && clash(b.key)}
                        recording={rec?.weapon === id && rec?.action === a.id}
                        onRecord={() => setRec({ weapon: id, action: a.id })} onClear={() => setWeaponKey(id, a.id, undefined)} />
                    </Row>
                  )
                })}
              </div>
            ))}
            <p style={{ color: B.dim, fontSize: 12, lineHeight: 1.5 }}>The attack keys work the weapon you have picked. A weapon with its own key works at any time.</p>
          </section>
        </div>
        <div style={{ borderTop: `1px solid ${B.line}`, marginTop: 12, paddingTop: 12, display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center', fontSize: 13 }}>
          {[['audio', 'Sound'], ['reducedMotion', 'Less camera movement'], ['hints', 'Show key hints'], ['cinematics', 'Final replay']].map(([k, l]) => (
            <label key={k} style={{ display: 'flex', gap: 7, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={k === 'cinematics' ? fx[k] !== false : !!fx[k]} onChange={e => setOption(k, e.target.checked)} />{l}
            </label>
          ))}
          <label style={{ display: 'flex', gap: 7, alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={fx.effects === 'reduced'} onChange={e => setOption('effects', e.target.checked ? 'reduced' : 'standard')} />Fewer effects
          </label>
          <label style={{ display: 'flex', gap: 7, alignItems: 'center' }}>Camera shake
            <select value={String(fx.shake ?? 1)} onChange={e => setOption('shake', Number(e.target.value))} aria-label="Camera shake"
              style={{ background: B.panel, color: B.text, border: `1px solid ${B.line}`, borderRadius: 6, padding: '3px 6px' }}>
              <option value="1">On</option><option value="0.5">Reduced</option><option value="0">Off</option>
            </select>
          </label>
          <button style={{ ...btnStyle(), padding: '8px 12px', fontSize: 13, marginLeft: 'auto' }} onClick={() => { resetBattleKeys(); setMsg('') }}>Reset all keys</button>
        </div>
      </div>
    </div>
  )
}
