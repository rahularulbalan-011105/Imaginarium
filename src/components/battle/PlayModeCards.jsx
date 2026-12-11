import { useState } from 'react'
import { B } from './battleTheme.js'

// Fighting-game mode select: two slanted posters that share one diagonal seam.
// The one you point at grows and lights up; the other steps back.

const SLANT = 56 // px the seam leans

// A chunky angular robot (cut corners, not rounded boxes). Faces right unless flip.
function Mech({ color, flip, scale = 1, eye = '#fff' }) {
  return (
    <g transform={`${flip ? 'translate(200 0) scale(-1 1)' : ''} scale(${scale})`}>
      <polygon points="30,70 150,70 168,92 168,150 150,168 30,168 12,150 12,92" fill="#1A2027" stroke={color} strokeWidth="4" strokeLinejoin="round" />
      <polygon points="44,84 136,84 150,100 150,138 136,152 44,152 30,138 30,100" fill="#262E37" />
      <rect x="52" y="104" width="22" height="10" rx="2" fill={eye} />
      <rect x="92" y="104" width="22" height="10" rx="2" fill={eye} />
      <rect x="60" y="128" width="60" height="6" rx="3" fill={color} opacity=".85" />
      <rect x="62" y="48" width="14" height="22" fill={color} />
      <circle cx="69" cy="42" r="6" fill={color} />
      <polygon points="168,100 206,86 206,144 168,132" fill={color} />
      <rect x="0" y="176" width="44" height="18" rx="4" fill="#0B0D10" />
      <rect x="136" y="176" width="44" height="18" rx="4" fill="#0B0D10" />
    </g>
  )
}

function BotArt({ color }) {
  return (
    <svg viewBox="0 0 420 220" width="100%" height="100%" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <g transform="translate(20 10)"><Mech color={color} scale={0.95} /></g>
      <g transform="translate(240 40)" opacity=".92"><Mech color="#8B95A1" flip scale={0.78} eye={color} /></g>
      <path d="M205 112 l16 -22 l-4 18 l16 4 l-18 24 l5 -18 z" fill={color} />
    </svg>
  )
}

function FriendArt({ color }) {
  return (
    <svg viewBox="0 0 420 220" width="100%" height="100%" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <g transform="translate(14 24)"><Mech color={B.orange} scale={0.82} /></g>
      <g transform="translate(250 24)"><Mech color={color} flip scale={0.82} /></g>
      <circle cx="210" cy="104" r="30" fill="none" stroke={color} strokeWidth="2" strokeDasharray="5 6" opacity=".8" />
      <circle cx="210" cy="104" r="5" fill={color} />
      <path d="M150 104 h20 M250 104 h20" stroke={color} strokeWidth="2" strokeDasharray="4 5" opacity=".7" />
    </svg>
  )
}

function Poster({ side, testid, accent, art, big, kicker, title, line, cta, onClick, disabled, note, dim }) {
  const [hot, setHot] = useState(false)
  const lit = hot && !disabled
  const left = side === 'left'
  const clip = left
    ? `polygon(0 0, 100% 0, calc(100% - ${SLANT}px) 100%, 0 100%)`
    : `polygon(${SLANT}px 0, 100% 0, 100% 100%, 0 100%)`
  return (
    <button data-testid={testid} onClick={onClick} disabled={disabled}
      onMouseEnter={() => setHot(true)} onMouseLeave={() => setHot(false)} onFocus={() => setHot(true)} onBlur={() => setHot(false)}
      style={{
        position: 'relative', textAlign: left ? 'left' : 'right', color: B.text, border: 0, padding: 0, overflow: 'hidden',
        cursor: disabled ? 'not-allowed' : 'pointer', clipPath: clip,
        flex: '1 1 0', minWidth: 0, minHeight: 440,
        opacity: disabled ? 0.55 : 1, transition: 'filter .25s ease',
        filter: lit ? 'brightness(1.08)' : dim ? 'brightness(.78) saturate(.8)' : 'none',
        background: `linear-gradient(${left ? '120deg' : '240deg'}, ${accent}33 0%, #14181D 55%, #0E1114 100%)`,
      }}>
      {/* diagonal hatching */}
      <div aria-hidden="true" style={{ position: 'absolute', inset: 0, opacity: .5, backgroundImage: `repeating-linear-gradient(115deg, transparent 0 14px, ${accent}12 14px 16px)` }} />
      {/* oversized outline word behind everything */}
      <div aria-hidden="true" style={{
        position: 'absolute', top: 6, [left ? 'left' : 'right']: left ? 36 : 50, fontSize: 190, lineHeight: 1, fontWeight: 900, fontStyle: 'italic',
        letterSpacing: '-0.04em', color: 'transparent', WebkitTextStroke: `2px ${accent}`, opacity: lit ? .34 : .18,
        transition: 'opacity .25s ease, transform .35s ease', transform: lit ? 'translateX(0)' : `translateX(${left ? '-10px' : '10px'})`, userSelect: 'none',
      }}>{big}</div>
      {/* the robots */}
      <div aria-hidden="true" style={{
        position: 'absolute', left: left ? 30 : 60, right: left ? 60 : 30, top: 96, height: 210,
        transform: lit ? 'scale(1.06) translateY(-4px)' : 'scale(1)', transition: 'transform .35s cubic-bezier(.2,.8,.2,1)',
        filter: `drop-shadow(0 18px 22px #000a) drop-shadow(0 0 ${lit ? 22 : 8}px ${accent}66)`,
      }}>{art}</div>
      {/* copy */}
      <div style={{ position: 'absolute', left: left ? 36 : 'auto', right: left ? 'auto' : 40, bottom: 28, maxWidth: '78%', display: 'flex', flexDirection: 'column', alignItems: left ? 'flex-start' : 'flex-end', gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.28em', textTransform: 'uppercase', color: accent }}>{kicker}</span>
        <b style={{ fontSize: 44, lineHeight: .95, fontWeight: 900, fontStyle: 'italic', textTransform: 'uppercase', letterSpacing: '-0.01em', textShadow: '0 3px 0 #000a' }}>{title}</b>
        <span style={{ fontSize: 14, color: B.dim, lineHeight: 1.45, maxWidth: 300 }}>{line}</span>
        <span style={{
          marginTop: 8, display: 'inline-block', padding: '11px 30px', fontSize: 14, fontWeight: 900, letterSpacing: '.12em', textTransform: 'uppercase',
          color: disabled ? B.dim : '#0B0D10', background: disabled ? B.line : accent,
          clipPath: 'polygon(12px 0, 100% 0, calc(100% - 12px) 100%, 0 100%)',
          boxShadow: lit ? `0 0 28px ${accent}` : 'none', transform: lit ? 'translateX(' + (left ? '6px' : '-6px') + ')' : 'none', transition: 'transform .2s ease',
        }}>{disabled ? (note || 'Not available') : cta}</span>
      </div>
      {/* lit edge along the seam */}
      <div aria-hidden="true" style={{
        position: 'absolute', top: 0, bottom: 0, width: 3, [left ? 'right' : 'left']: left ? SLANT / 2 - 2 : SLANT / 2 - 2,
        background: accent, opacity: lit ? .9 : .35, transform: `skewX(${left ? '-' : ''}${Math.round(Math.atan(SLANT / 440) * 57.3)}deg)`, transition: 'opacity .25s ease',
      }} />
    </button>
  )
}

/** The first screen of the Battle Lobby: pick how you want to fight. */
export default function PlayModeCards({ onBot, onFriend, friendOk, friendNote }) {
  const [side, setSide] = useState(null)
  return (
    <div data-testid="lobby-choose" style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 22, padding: '0 28px 36px' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: '.4em', textTransform: 'uppercase', color: B.orange }}>Select mode</div>
        <div style={{ fontSize: 34, fontWeight: 900, fontStyle: 'italic', textTransform: 'uppercase', marginTop: 4 }}>Choose your fight</div>
      </div>
      <div onMouseLeave={() => setSide(null)} style={{ display: 'flex', width: '100%', maxWidth: 1060, alignItems: 'stretch' }}>
        <div onMouseEnter={() => setSide('left')} style={{ display: 'flex', flex: side === 'left' ? 1.35 : side === 'right' ? 0.9 : 1, minWidth: 0, transition: 'flex .35s cubic-bezier(.2,.8,.2,1)' }}>
          <Poster side="left" testid="lobby-mode-bot" accent={B.orange} art={<BotArt color={B.orange} />}
            big="BOT" kicker="Single player" title="Play with Bot"
            line="An AI opponent, right now. Pick how tough it is and start."
            cta="Fight the bot" onClick={onBot} dim={false} />
        </div>
        <div onMouseEnter={() => setSide('right')} style={{ display: 'flex', flex: side === 'right' ? 1.35 : side === 'left' ? 0.9 : 1, minWidth: 0, marginLeft: -SLANT + 8, transition: 'flex .35s cubic-bezier(.2,.8,.2,1)' }}>
          <Poster side="right" testid="lobby-mode-friend" accent={B.teal} art={<FriendArt color={B.teal} />}
            big="PVP" kicker="Multiplayer" title="Play with Friend"
            line="Share a room code and fight a real player with their own robot."
            cta="Open a room" onClick={onFriend} disabled={!friendOk} note={friendNote} dim={false} />
        </div>
      </div>
    </div>
  )
}
