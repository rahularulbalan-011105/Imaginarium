import { memo, useId } from 'react'

// The Constructa tile icons: one orange symbol, slightly raised, on a warm white
// rounded tile. Used ONLY by the three rail buttons and the design tool grid;
// the insides of Electronics and Code keep their own icons.
// Orange, white and off-white only. Symbols sit inside 24..76 of a 100 box.

const L = (d) => <path d={d} fill="none" />                       // bold rounded stroke
const F = (d) => <path d={d} strokeWidth="4" />                   // solid shape
const R = (x, y, w, h, rx = 5) => <rect x={x} y={y} width={w} height={h} rx={rx} strokeWidth="3" />
const O = (cx, cy, r) => <circle cx={cx} cy={cy} r={r} fill="none" />
const D = (cx, cy, r) => <circle cx={cx} cy={cy} r={r} stroke="none" />

const GLYPHS = {
  // ── rail ──
  cad: <>{L('M50 24 L74 37 V63 L50 76 L26 63 V37 Z')}{L('M26 37 L50 50 L74 37 M50 50 V76')}</>,
  electronics: <><rect x="31" y="31" width="38" height="38" rx="7" fill="none" /><path d="M40 28v-8M50 28v-8M60 28v-8M40 72v8M50 72v8M60 72v8M28 40h-8M28 50h-8M28 60h-8M72 40h8M72 50h8M72 60h8" fill="none" strokeWidth="5" /><path d="M43 57V45M43 57l14-13M43 57h13" fill="none" strokeWidth="3.5" />{D(43, 43, 3.6)}{D(58, 43, 3.6)}{D(58, 57, 3.6)}</>,
  code: <>{L('M37 35 L23 50 L37 65')}{L('M63 35 L77 50 L63 65')}{L('M55 27 L45 73')}</>,
  battle: <>{L('M27 27 L66 66 M27 27 H40 M27 27 V40')}{L('M73 27 L34 66 M73 27 H60 M73 27 V40')}{L('M58 74 L74 58 M26 58 L42 74')}{L('M70 78 L78 70 M22 70 L30 78')}</>,
  // ── tool grid ──
  move: <>{L('M50 26v48M26 50h48')}{L('M42 31l8-8 8 8M42 69l8 8 8-8M31 42l-8 8 8 8M69 42l8 8-8 8')}</>,
  rotate: <>{L('M73 50a23 23 0 1 1-8-17.5')}{L('M70 20v15H55')}</>,
  scale: <>{R(23, 55, 22, 22)}{L('M50 50 L74 26 M57 24h19v19')}{L('M23 42V28q0-5 5-5h12M77 58v14q0 5-5 5H60')}</>,
  cutShapes: <>{R(23, 23, 38, 38, 8)}<rect x="41" y="41" width="36" height="36" rx="8" fill="#FFFBF6" strokeDasharray="9 8" strokeWidth="6" /></>,
  hole: <>{R(22, 30, 56, 40, 8)}<circle cx="50" cy="50" r="11" fill="#FFFBF6" strokeWidth="4" /></>,
  slice: <>{F('M24 28 H46 L34 72 H24 Z')}{F('M66 28 H76 V72 H54 Z')}{L('M62 22 L38 78')}</>,
  attach: <>{R(22, 32, 24, 36, 7)}{R(54, 32, 24, 36, 7)}{L('M46 50h8')}</>,
  unstick: <>{R(20, 32, 20, 36, 7)}{R(60, 32, 20, 36, 7)}{L('M50 24v12M50 46v8M50 64v12')}</>,
  ruler: <g transform="rotate(-45 50 50)">{R(18, 38, 64, 24, 6)}<path d="M30 40v9M40 40v13M50 40v9M60 40v13M70 40v9" fill="none" stroke="#fff" strokeWidth="4" /></g>,
  copy: <>{L('M60 25H31q-6 0-6 6v29')}{R(39, 39, 37, 37, 8)}<path d="M57.5 49v17M49 57.5h17" fill="none" stroke="#fff" strokeWidth="6" /></>,
  sliders: <>{L('M25 33h50M25 50h50M25 67h50')}{D(61, 33, 9)}{D(37, 50, 9)}{D(56, 67, 9)}</>,
  magnet: <>{L('M31 27v24a19 19 0 0 0 38 0V27')}<path d="M24 39h14M62 39h14" fill="none" stroke="#fff" strokeWidth="4" /></>,
  gear: <>{O(50, 50, 16)}{L('M50 23v9M50 68v9M23 50h9M68 50h9M31 31l6.5 6.5M62.5 62.5L69 69M31 69l6.5-6.5M62.5 37.5L69 31')}</>,
  paste: <>{L('M38 29h-6q-5 0-5 5v37q0 5 5 5h36q5 0 5-5V34q0-5-5-5h-6')}{R(39, 23, 22, 12)}{L('M39 51h22M39 63h22')}</>,
  trash: <>{L('M25 34h50M41 33v-9h18v9')}{L('M32 36l4 40h28l4-40')}{L('M50 48v16')}</>,
  eye: <>{L('M22 50q28-34 56 0q-28 34-56 0z')}{D(50, 50, 10)}</>,
  scissors: <>{O(32, 66, 9)}{O(68, 66, 9)}{L('M38 59 L68 25M62 59 L32 25')}</>,
  wheelAttach: <>{O(61, 50, 17)}{D(61, 50, 5)}{L('M21 50h15M29 41l9 9-9 9')}</>,
  hornAttach: <>{D(35, 65, 11)}{L('M35 65 L68 32')}{D(68, 32, 9)}{L('M70 61v16M62 69h16')}</>,
  edit: <>{F('M61 25l14 14-34 34-18 4 4-18z')}</>,
  takeoff: <>{O(37, 63, 15)}{L('M54 46 L74 26M57 25h18v18')}</>,
  layers: <>{F('M50 24 L76 38 L50 52 L24 38 Z')}{L('M26 51 L50 64 L74 51M26 64 L50 77 L74 64')}</>,
  flip: <>{L('M50 23v54')}{F('M37 33 L22 50 L37 67 Z')}{L('M63 33 L78 50 L63 67 Z')}</>,
}

function CxIcon({ glyph, size = 28, className, style }) {
  const id = 'cx' + useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={className} style={style} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="20" x2="0" y2="80">
          <stop offset="0" stopColor="#FF8A1E" />
          <stop offset="1" stopColor="#FF7200" />
        </linearGradient>
      </defs>
      {/* tile: soft contact shadow, then the off-white face */}
      <rect x="4" y="6" width="92" height="92" rx="24" fill="#E8D9C8" opacity="0.55" />
      <rect x="4" y="3" width="92" height="92" rx="24" fill="#FFFBF6" stroke="#F3E8DA" strokeWidth="1.5" />
      {/* the symbol's shadow, then the symbol */}
      <g transform="translate(0 2.5)" opacity="0.22" fill="#C85A00" stroke="#C85A00" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round">{GLYPHS[glyph]}</g>
      <g fill={`url(#${id})`} stroke={`url(#${id})`} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round">{GLYPHS[glyph]}</g>
    </svg>
  )
}

export default memo(CxIcon)
