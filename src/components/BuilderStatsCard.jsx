import { useMemo } from 'react'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useCombatStore } from '../stores/combatStore.js'
import { buildAssemblies } from '../utils/robotAssembly.js'
import { builderStats } from '../combat/CombatStats.js'
import { SIDES, SIDE_LABEL, SIDE_GLYPH, ARMOR_MATERIALS } from '../combat/armorSides.js'
import { Z } from './ui/zIndex.js'

// ─────────────────────────────────────────────────────────────────────────────
// BuilderStatsCard — what the robot you are building is actually worth.
//
// Five bars (weight · speed · armour · power · stability), the five armour
// sides, and the budget it has to fit inside. It updates as you build, because
// the whole point is to see a trade happen: bolt on steel and watch Armour rise
// while Speed and Weight fall.
//
// Read-only. It recomputes from the stores on change, never per frame, and only
// while a multi-part robot is selected in the editor — it is a builder's tool,
// so it stays out of the way in simulation and battle.
// ─────────────────────────────────────────────────────────────────────────────

// The five builder stats, in the order they are read.
const SIDES_ORDER = ['weight', 'speed', 'armor', 'power', 'stability']

const BAR_COLOR = {
  weight: '#f59e0b', speed: '#38bdf8', armor: '#94a3b8', power: '#ef4444', stability: '#22c55e',
}
const BAR_HELP = {
  weight: 'Total mass against the budget cap. Heavier robots shove harder but accelerate and turn more slowly.',
  speed: 'Top speed, including wheel size and gearing.',
  armor: 'The robot’s armour layer, plus how well its five sides are plated.',
  power: 'Sustained damage per second from the weapons you have mounted (reloads included).',
  stability: 'How hard this robot is to shove, stagger or tip — mass plus grip.',
}

function Bar({ k, bar }) {
  const pct = Math.round(Math.max(0, Math.min(1, bar.frac)) * 100)
  const over = !!bar.over
  const value = bar.unit === 'kg' ? bar.value.toFixed(2)
    : bar.unit === 'su/s' || bar.unit === 'dps' ? bar.value.toFixed(1)
    : Math.round(bar.value)
  return (
    <div className="mb-1.5" title={BAR_HELP[k]}>
      <div className="flex justify-between text-[9px] uppercase tracking-wider mb-0.5">
        <span style={{ color: over ? '#f87171' : 'rgb(var(--g-400))' }}>{k}</span>
        <span style={{ color: over ? '#f87171' : 'rgb(var(--g-300))', fontWeight: 600 }}>
          {value}<span className="opacity-60"> {bar.unit}</span>{over && ' · OVER'}
        </span>
      </div>
      <div style={{ height: 5, borderRadius: 3, background: 'rgb(var(--g-800))', overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 3, background: over ? '#ef4444' : BAR_COLOR[k], transition: 'width 140ms ease' }} />
      </div>
    </div>
  )
}

export default function BuilderStatsCard() {
  const objects    = useSceneStore((s) => s.objects)
  const selectedId = useSceneStore((s) => s.selectedId)
  const bonds      = useRigidStore((s) => s.bonds)
  const simActive  = useUiStore((s) => s.simActive)
  const arenaActive = useCombatStore((s) => s.arenaActive)
  const showStats  = useUiStore((s) => s.showBuilderStats)

  // Recomputed only when the design or the selection changes — never per frame.
  const data = useMemo(() => {
    if (!selectedId || simActive || arenaActive || showStats === false) return null
    const asm = buildAssemblies().find(a => a.memberIds.includes(selectedId))
    if (!asm || asm.memberIds.length < 2) return null
    try { return { rootId: asm.rootId, ...builderStats(asm.rootId) } } catch { return null }
  }, [objects, selectedId, bonds, simActive, arenaActive, showStats])

  if (!data) return null
  const { bars, budget, armor, stats } = data
  const name = objects.find(o => o.id === data.rootId)?.name || 'Robot'

  return (
    <div
      data-testid="builder-stats-card"
      style={{
        position: 'absolute', right: 12, bottom: 12, zIndex: Z.toolbox, width: 208,
        background: 'rgb(var(--g-900) / 0.94)', border: '1px solid rgb(var(--g-700))',
        borderRadius: 12, padding: '10px 11px', backdropFilter: 'blur(6px)',
        boxShadow: '0 6px 22px rgba(0,0,0,.35)',
      }}
    >
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-semibold truncate" style={{ color: 'rgb(var(--g-100))' }}>{name}</span>
        <span className="text-[8px] font-bold uppercase px-1.5 py-0.5 rounded"
          style={{ background: 'rgb(var(--g-800))', color: 'rgb(var(--a-500))' }}>{stats.class}</span>
      </div>

      {SIDES_ORDER.map(k => <Bar key={k} k={k} bar={bars[k]} />)}

      {/* Armour by side — the same five pips the battle HUD shows. */}
      <div className="flex gap-1 mt-2" title="Armour by side — plate a side to protect it">
        {SIDES.map(sd => {
          const rec = armor.sides[sd]
          const stops = Math.max(0, Math.min(1, 1 - (rec.resist ?? 1)))
          return (
            <div key={sd} className="flex-1 text-center" title={`${SIDE_LABEL[sd]}: ${rec.material ? `${ARMOR_MATERIALS[rec.material].label}, stops ${Math.round(stops * 100)}%` : 'bare'}`}>
              <div style={{
                height: 4, borderRadius: 2, marginBottom: 2,
                background: `linear-gradient(90deg, ${rec.material ? ARMOR_MATERIALS[rec.material].color : '#64748b'} ${stops * 100}%, rgb(var(--g-800)) ${stops * 100}%)`,
              }} />
              <span className="text-[7px] font-bold" style={{ color: rec.plates ? 'rgb(var(--g-400))' : 'rgb(var(--g-600))' }}>
                {SIDE_GLYPH[sd]}
              </span>
            </div>
          )
        })}
      </div>

      {/* Budget. The editor only warns — arenaReadiness is what actually blocks
          an over-budget robot from entering a match. */}
      <div className="mt-2 pt-2" style={{ borderTop: '1px solid rgb(var(--g-800))' }}>
        <div className="flex justify-between text-[9px]">
          <span style={{ color: 'rgb(var(--g-500))' }}>Budget</span>
          <span style={{ color: budget.legal ? 'rgb(var(--g-400))' : '#f87171', fontWeight: 600 }}>
            {budget.mass.toFixed(1)}/{budget.cap.massKg} kg · {budget.points}/{budget.cap.points} pts
          </span>
        </div>
        {!budget.legal && (
          <div className="text-[9px] mt-1 leading-snug" style={{ color: '#f87171' }}>
            Over {budget.over.join(' and ')} — you can keep building, but this robot can’t enter a match.
          </div>
        )}
      </div>
    </div>
  )
}
