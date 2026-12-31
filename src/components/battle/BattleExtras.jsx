// Two small fight-screen read-outs: what on your robot is hurt, and what just
// hit what.

import { useEffect, useState } from 'react'
import { useCombatStore } from '../../stores/combatStore.js'
import { B } from './battleTheme.js'

function useTick(ms) {
  const [, set] = useState(0)
  useEffect(() => { const t = setInterval(() => set(n => n + 1), ms); return () => clearInterval(t) }, [ms])
}

const panel = { background: 'rgba(16,19,23,.86)', borderRadius: 12, color: B.text }

// ── Damage map ───────────────────────────────────────────────────────────────

const ORDER = ['Body', 'Board', 'Battery', 'Driver', 'Left motor', 'Right motor', 'Motor', 'Left wheel', 'Right wheel', 'Wheel', 'Weapon', 'Plates', 'Other']

function groupOf(p) {
  const side = p.side > 0 ? 'Left ' : p.side < 0 ? 'Right ' : ''
  const sided = (word) => (side ? side + word : word.charAt(0).toUpperCase() + word.slice(1))
  if (p.role === 'chassis') return 'Body'
  if (p.critical === 'controller') return 'Board'
  if (p.critical === 'battery') return 'Battery'
  if (p.critical === 'driver') return 'Driver'
  if (p.role === 'drive') return sided(p.critical === 'motor' ? 'motor' : 'wheel')
  if (p.role === 'weapon') return 'Weapon'
  return p.role === 'armor' ? 'Plates' : 'Other'
}

// 1 = like new, 0 = dead. A part about to tear off counts as badly hurt.
const left = (p) => (p.detached || p.wrecked ? 0 : 1 - Math.max(p.wear ?? 0, (p.mountWear ?? 0) * 0.9))

export function damageRows(parts) {
  const groups = new Map()
  for (const p of parts || []) {
    const k = groupOf(p)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(p)
  }
  return [...groups].sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0])).map(([label, list]) => {
    const on = list.filter(p => !p.detached)
    const health = on.length ? on.reduce((n, p) => n + left(p), 0) / on.length : 0
    const word = !on.length ? 'Gone' : health <= 0.001 ? 'Dead' : health < 0.35 ? 'Critical' : health < 0.7 ? 'Damaged' : ''
    return { label, health, word, count: on.length, total: list.length }
  })
}

const toneOf = (h) => (h <= 0.001 ? '#64748B' : h < 0.35 ? '#F87171' : h < 0.7 ? '#FBBF24' : '#4ADE80')

export function DamageMap({ parts }) {
  const rows = damageRows(parts)
  if (!rows.length) return null
  return (
    <div data-testid="damage-map" style={{ ...panel, width: 214, padding: '9px 12px 10px', marginBottom: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 6 }}>Your robot</div>
      {rows.map(r => (
        <div key={r.label} style={{ display: 'flex', alignItems: 'center', gap: 8, height: 17, fontSize: 12 }}>
          <span style={{ width: 82, color: r.count ? B.text : B.dim, textDecoration: r.count ? 'none' : 'line-through', whiteSpace: 'nowrap' }}>
            {r.label}{r.total > 1 ? ` ${r.count}/${r.total}` : ''}
          </span>
          <span style={{ flex: 1, height: 6, borderRadius: 3, background: 'rgba(255,255,255,.12)', overflow: 'hidden' }}>
            <span style={{ display: 'block', height: '100%', width: `${r.health * 100}%`, background: toneOf(r.health), transition: 'width 250ms ease, background 250ms ease' }} />
          </span>
          <span style={{ width: 52, textAlign: 'right', fontSize: 11, fontWeight: 700, color: r.word ? (r.health <= 0.001 ? '#F87171' : toneOf(r.health)) : B.dim }}>{r.word || 'OK'}</span>
        </div>
      ))}
    </div>
  )
}

// ── Hit message ──────────────────────────────────────────────────────────────

export function HitLine({ id }) {
  useTick(200)
  const hit = useCombatStore(s => s.hits?.[id])
  const age = hit ? performance.now() - hit.at : Infinity
  return (
    <div data-testid="hit-line" style={{ minHeight: 24, marginTop: 4, opacity: age < 2600 ? Math.min(1, (2600 - age) / 500) : 0 }}>
      {hit && (
        <span style={{ ...panel, display: 'inline-block', borderRadius: 8, padding: '3px 10px', fontSize: 13, fontWeight: 700 }}>
          {hit.text} <span style={{ color: '#FCA5A5', fontVariantNumeric: 'tabular-nums' }}>−{Math.round(hit.damage)}</span>
        </span>
      )}
    </div>
  )
}
