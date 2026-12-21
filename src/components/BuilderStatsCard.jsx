import { useMemo } from 'react'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useCombatStore } from '../stores/combatStore.js'
import { buildAssemblies } from '../utils/robotAssembly.js'
import { builderStats } from '../combat/CombatStats.js'
import { Z } from './ui/zIndex.js'
import { turnFront } from '../combat/robotFront.js'
import { frontIndicator } from '../managers/FrontIndicator.js'
import { recordSnapshot } from '../managers/history/editorDispatch.js'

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
const SIDES_ORDER = ['weight', 'speed']

const BAR_COLOR = {
  weight: '#f59e0b', speed: '#38bdf8', armor: '#94a3b8', power: '#ef4444', stability: '#22c55e',
}
const BAR_HELP = {
  weight: 'Total mass against the budget cap. Heavier robots shove harder but accelerate and turn more slowly.',
  speed: 'Top speed, from the motors you chose and the weight.',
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
  // Changing the ruleset changes every cap, so the card has to recompute.
  const ruleset    = useCombatStore((s) => s.ruleset)
  const showStats  = useUiStore((s) => s.showBuilderStats)

  // Recomputed only when the design or the selection changes — never per frame.
  const data = useMemo(() => {
    if (!selectedId || simActive || arenaActive || showStats === false) return null
    const asm = buildAssemblies().find(a => a.memberIds.includes(selectedId))
    if (!asm || asm.memberIds.length < 2) return null
    try { return { rootId: asm.rootId, ...builderStats(asm.rootId) } } catch { return null }
  }, [objects, selectedId, bonds, simActive, arenaActive, showStats, ruleset])

  if (!data) return null
  const { bars, budget, stats } = data
  // `budget.fairness` is the full verdict from fairnessRules — every cap, not
  // just mass and points.
  const fairness = budget?.fairness || null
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

      {/* Which way it drives. The cyan arrow and chevron on the robot show it. */}
      <div className="flex items-center justify-between gap-2 mb-2" data-testid="card-front">
        <span className="text-[10px]" style={{ color: 'rgb(var(--g-300))' }}>Front: <b style={{ color: '#06b6d4' }}>the cyan arrow</b></span>
        <button data-testid="card-turn-front" title="Turn which side of the robot is the front, a quarter turn each press"
          onClick={() => { turnFront(data.rootId); frontIndicator.flash(data.rootId); recordSnapshot('Robot front') }}
          className="text-[10px] font-semibold px-2 py-1 rounded" style={{ background: 'rgb(var(--g-800))', color: 'rgb(var(--g-100))', border: '1px solid rgb(var(--g-600))' }}>↻ Turn front</button>
      </div>

      {SIDES_ORDER.map(k => <Bar key={k} k={k} bar={bars[k]} />)}

      {fairness?.violations?.length > 0 && (
        <div className="text-[9px] mt-1 leading-snug" style={{ color: '#f87171' }}>{fairness.violations[0].msg}</div>
      )}
    </div>
  )
}
