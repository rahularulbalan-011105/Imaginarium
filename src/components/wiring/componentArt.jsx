// Realistic 2D top-view art for the Wiring Workbench (Tinkercad-Circuits style):
// every part is drawn like the real thing — Arduino UNO with its USB-B / DC jack /
// ATmega / headers, SG90 servo with horn and lead, silver DC motor, 5 mm LED,
// HC-SR04, OLED, DHT11 … — with its terminals exactly where the real pins are.
//
// Each builder returns { w, h, title, pins:[{pin,x,y,side,label?,silk?}], art }.
// Pin NAMES come from PIN_DEFS (utils/wiring.js) and never change here — only
// their drawn position — so simulation, code and the pin list are unaffected.
import { PIN_DEFS } from '../../utils/wiring.js'
import { SPRITE_PINS } from './spritePins.jsx'

// Gradients shared by every part (rendered once by <ArtDefs/>).
export function ArtDefs() {
  const lg = (id, a, b, c) => (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor={a} />{c && <stop offset=".5" stopColor={b} />}<stop offset="1" stopColor={c ?? b} />
    </linearGradient>
  )
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        {lg('gMetal', '#f6f8fa', '#c5cbd2', '#8c939b')}
        {lg('gPcbBlue', '#2f86cf', '#1b5fa6')}
        {lg('gPcbDark', '#24508f', '#173a6d')}
        {lg('gPcbPurple', '#8b5cf6', '#5b32b4')}
        {lg('gPcbGreen', '#2e9d57', '#1b6e3a')}
        {lg('gBlack', '#4a4d53', '#17181b')}
        {lg('gGold', '#fbe9a0', '#d4a52c')}
        {lg('gServo', '#3b82f6', '#1d4ed8')}
        {lg('gServoDark', '#3a3d44', '#1c1d21')}
        {lg('gYellow', '#fde047', '#d9a406')}
        {lg('gSky', '#7fd3f2', '#1c93c2')}
        <radialGradient id="gLedRed" cx=".38" cy=".3" r=".8"><stop offset="0" stopColor="#ffb4b4" /><stop offset=".45" stopColor="#ef4444" /><stop offset="1" stopColor="#991b1b" /></radialGradient>
        {lg('gCanBlue', '#2b6cb8', '#16406f')}
        {lg('gEpoxy', '#34363c', '#0e0f12')}
        {lg('gLabel', '#f6b73c', '#c9791a')}
        {lg('gPinGold', '#ffe9a6', '#b88a1e')}
        {/* One lighting model for every part: soft edge highlight + shade (bevelled plastic / metal look). */}
        <filter id="fxPlastic" x="-4%" y="-4%" width="108%" height="108%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceAlpha" stdDeviation="1.6" result="blur" />
          <feSpecularLighting in="blur" surfaceScale="2.6" specularConstant="0.6" specularExponent="18" lightingColor="#ffffff" result="spec">
            <feDistantLight azimuth="235" elevation="52" />
          </feSpecularLighting>
          <feComposite in="spec" in2="SourceAlpha" operator="in" result="specIn" />
          <feComposite in="SourceGraphic" in2="specIn" operator="arithmetic" k1="0" k2="1" k3="0.55" k4="0" />
        </filter>
        <linearGradient id="gUnoBlue" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3877ab" /><stop offset=".55" stopColor="#2d6a9f" /><stop offset="1" stopColor="#265f92" /></linearGradient>
        <linearGradient id="gUsbB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f3f4f6" /><stop offset=".6" stopColor="#d4d7dc" /><stop offset="1" stopColor="#b9bec5" /></linearGradient>
        <linearGradient id="gChip" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#34363b" /><stop offset="1" stopColor="#15161a" /></linearGradient>
        <linearGradient id="gTkGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fdd94a" /><stop offset="1" stopColor="#efb90e" /></linearGradient>
        <radialGradient id="gGlow" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#ff5a5a" stopOpacity=".95" /><stop offset=".45" stopColor="#ff3030" stopOpacity=".45" /><stop offset="1" stopColor="#ff3030" stopOpacity="0" /></radialGradient>
        <radialGradient id="gDome" cx=".4" cy=".35" r=".75"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#cfd6de" /></radialGradient>
      </defs>
    </svg>
  )
}

function edge(pins, side, w, h, from = 0.12, to = 0.88) {
  const n = pins.length
  return pins.map((pin, i) => {
    const t = n === 1 ? 0.5 : from + (to - from) * (i / (n - 1))
    if (side === 'top')    return { pin, x: w * t, y: 0, side }
    if (side === 'bottom') return { pin, x: w * t, y: h, side }
    if (side === 'left')   return { pin, x: 0, y: h * t, side }
    return { pin, x: w, y: h * t, side }
  })
}

const OUT = 'rgb(0 0 0 / 0.28)'
const Hole = ({ x, y, r = 2.3 }) => <circle cx={x} cy={y} r={r} fill="#0b0c0e" stroke="url(#gGold)" strokeWidth="1" />
const Mount = ({ x, y }) => <circle cx={x} cy={y} r="3.4" fill="#e8ecf1" stroke="#9aa3ad" strokeWidth="1" />
const Silk = ({ children, ...p }) => <text fontFamily="Arial, sans-serif" fill="#fff" {...p}>{children}</text>

// A black pin-header strip at the given x positions (row at y). `male` = gold square pins (modules);
// otherwise dark socket holes (the Arduino's female headers).
function HeaderStrip({ xs, y, pad = 7, male = false }) {
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad
  return (
    <g>
      <rect x={x0} y={y - 7} width={x1 - x0} height="14" rx="2" fill="url(#gBlack)" stroke="#000" strokeOpacity=".5" />
      {xs.map((x, i) => male
        ? <g key={i}><rect x={x - 2.4} y={y - 2.4} width="4.8" height="4.8" fill="url(#gPinGold)" stroke="#7a5a10" strokeWidth=".6" /><rect x={x - 1.2} y={y - 1.8} width="1.4" height="3" fill="#fff" opacity=".55" /></g>
        : <Hole key={i} x={x} y={y} />)}
    </g>
  )
}

// Plugged USB-B cable like Tinkercad's: black moulded plug with the USB trident, ribbed grips, strain relief
// and a tapering cable. `cy` = where the jack's centre sits, as a fraction of the board height.
function UsbBCable({ cy = 0.37, h = 282 }) {
  const y = h * cy
  return (
    <g>
      <path d={`M-168 ${y - 12} L-216 ${y - 5} Q-236 ${y} -216 ${y + 5} L-168 ${y + 12} Z`} fill="url(#gBlack)" stroke="#000" />
      <rect x="-176" y={y - 18} width="52" height="36" rx="9" fill="url(#gBlack)" stroke="#000" />
      {[0, 1, 2, 3, 4, 5].map(i => <rect key={i} x={-170 + i * 8} y={y - 17} width="3.4" height="34" rx="1.4" fill="#050506" opacity=".8" />)}
      <rect x="-124" y={y - 30} width="108" height="60" rx="8" fill="url(#gBlack)" stroke="#000" />
      <rect x="-122" y={y - 28} width="104" height="9" rx="4" fill="#fff" opacity=".07" />
      {[0, 1, 2, 3].map(i => <rect key={i} x={-116 + i * 7} y={y - 29} width="3.2" height="58" rx="1.2" fill="#050506" opacity=".75" />)}
      {/* USB trident */}
      <g stroke="#9aa0a8" strokeWidth="2.4" fill="#9aa0a8" strokeLinecap="round" transform={`translate(-72 ${y})`}>
        <line x1="-22" y1="0" x2="20" y2="0" /><circle cx="-24" cy="0" r="4.2" />
        <path d="M-6 0 L2 -12 H11" fill="none" /><rect x="11" y="-15" width="7" height="6" stroke="none" />
        <path d="M2 0 L10 11 H16" fill="none" /><circle cx="19" cy="11" r="3.6" stroke="none" />
        <path d="M22 -2 l9 2 l-9 2 z" stroke="none" />
      </g>
    </g>
  )
}

// ─────────────────────────── Arduino UNO R3 ───────────────────────────────
// Digital header along the TOP (D0 on the right, as on the real board), power
// header (…5V GND GND Vin) and analog header (A0–A5; A4 = SDA, A5 = SCL) along
// the bottom. Only the pins the app wires are active terminals; the rest of
// the header is drawn as silk-screened holes, like Tinkercad's board.
export function arduinoShape() {
  const w = 372, h = 264
  const X = (f) => f * w, Y = (f) => f * h
  const P = 0.0338                                                         // 2.54 mm header pitch as a fraction of board length
  const dxf = (n) => (n <= 7 ? 0.924 - n * P : 0.924 - 7 * P - 1.6 * P - (n - 8) * P)
  const topXs = Array.from({ length: 18 }, (_, i) => (i <= 13 ? dxf(i) : dxf(13) - (i - 13) * P))   // D0…D13 GND AREF SDA SCL
  const topLabels = ['RX-0', 'TX-1', '2', '~3', '4', '~5', '~6', '7', '8', '~9', '~10', '~11', '12', '13', 'GND', 'AREF', '', '']
  const powXs = Array.from({ length: 8 }, (_, j) => 0.452 + j * 0.0345)
  const powLabels = ['', 'IOREF', 'RESET', '3.3V', '5V', 'GND', 'GND', 'Vin']
  const anaXs = Array.from({ length: 6 }, (_, k) => 0.756 + k * 0.033)
  const topY = 0.055, botY = 0.94
  // terminals come from the ONE measured table (spritePins.js) so the drawing and the wiring layer can never disagree
  const tf = SPRITE_PINS.arduino.pins
  const label = { '5V': '5V', GND1: 'GND1', GND2: 'GND2', SDA: 'A4 (SDA)', SCL: 'A5 (SCL)' }
  const pins = Object.keys(tf).map((pin) => ({ pin, x: X(tf[pin][0]), y: Y(tf[pin][1]), side: tf[pin][1] < 0.5 ? 'top' : 'bottom', label: label[pin] ?? pin, silk: true }))
  const silk = '#f4f8fc'
  const T = (props) => <text fontFamily="Arial, Helvetica, sans-serif" fill={silk} {...props} />
  // header strip: black body + one small dark socket per hole, with a light lower edge (Tinkercad's "hole" look)
  const Header = ({ xs, yf }) => {
    const x0 = X(Math.min(...xs)) - 7, x1 = X(Math.max(...xs)) + 7, y = Y(yf)
    return (
      <g>
        <rect x={x0} y={y - 9} width={x1 - x0} height="18" rx="1.6" fill="#16171a" />
        <rect x={x0} y={y - 9} width={x1 - x0} height="3" fill="#fff" opacity=".1" />
        {xs.map((f, i) => <g key={i}><rect x={X(f) - 3.2} y={y - 4.2} width="6.4" height="8.4" rx="0.8" fill="#07080a" /><rect x={X(f) - 3.2} y={y + 3} width="6.4" height="1.2" fill="#9aa1aa" opacity=".55" /></g>)}
      </g>
    )
  }
  const Hole = ({ fx, fy, r = 0.02 }) => <g><circle cx={X(fx)} cy={Y(fy)} r={X(r)} fill="#f4f6f8" /><circle cx={X(fx)} cy={Y(fy)} r={X(r) - 1.2} fill="#e3e8ee" /></g>
  const rot = (txt, f, y, a = 'end') => <T key={txt + f} fontSize="6.3" fontWeight="700" textAnchor={a} transform={`translate(${X(f) - 2.1} ${Y(y)}) rotate(-90)`}>{txt}</T>
  const Led = ({ fx, fy }) => <rect x={X(fx)} y={Y(fy) - 3} width="12" height="6" rx="1.4" fill="#e9eef3" stroke="#aab4be" strokeWidth=".5" />
  const art = (
    <>
      {/* USB-B jack (light metal) and DC jack (black) hanging off the left edge */}
      <rect x={X(0.002)} y={Y(0.215)} width={X(0.225)} height={Y(0.225)} rx="2" fill="url(#gUsbB)" stroke="#9aa3ad" strokeWidth=".8" />
      <rect x={X(0.002)} y={Y(0.215)} width={X(0.225)} height="2.4" fill="#fff" opacity=".7" />
      <rect x={X(0.052)} y={Y(0.765)} width={X(0.19)} height={Y(0.205)} rx="3" fill="url(#gBlack)" stroke="#000" strokeWidth=".8" />
      <rect x={X(0.1)} y={Y(0.79)} width={X(0.13)} height={Y(0.14)} rx="2" fill="#3a3d44" opacity=".9" />
      {/* PCB with Tinkercad's blue, sloped corners on the right */}
      <path d={`M${X(0.1)} 0 H${X(0.935)} L${X(0.965)} ${Y(0.075)} V${Y(0.925)} L${X(0.945)} ${h} H${X(0.1)} Z`} fill="url(#gUnoBlue)" stroke="#1f4f7a" strokeWidth="1" />
      <path d={`M${X(0.1)} 2 H${X(0.934)} L${X(0.962)} ${Y(0.077)}`} fill="none" stroke="#fff" strokeOpacity=".18" strokeWidth="1.2" />
      {/* mounting holes */}
      <Hole fx={0.275} fy={0.052} r={0.019} /><Hole fx={0.955} fy={0.32} r={0.019} /><Hole fx={0.962} fy={0.85} r={0.019} /><Hole fx={0.262} fy={0.94} r={0.019} />
      {/* reset button */}
      <rect x={X(0.128)} y={Y(0.046)} width={X(0.09)} height={Y(0.115)} rx="3" fill="#e9eaec" stroke="#b7bcc3" strokeWidth=".8" />
      <circle cx={X(0.168)} cy={Y(0.103)} r={X(0.022)} fill="#c8402e" stroke="#8c261a" strokeWidth=".8" /><circle cx={X(0.162)} cy={Y(0.093)} r={X(0.008)} fill="#fff" opacity=".35" />
      {/* ICSP headers (2×3, white pads on grey) */}
      {[[0.3, 0.135], [0.955, 0.455]].map(([fx, fy], k) => (
        <g key={k}><rect x={X(fx) - X(0.04)} y={Y(fy) - Y(0.055)} width={X(0.08)} height={Y(0.11)} rx="2" fill="#6d747d" opacity=".85" />
          {[0, 1].map(c => [0, 1, 2].map(r => <circle key={`${c}${r}`} cx={X(fx) - (k ? Y(0.028) : X(0.016)) + (k ? r : c) * (k ? Y(0.028) : X(0.032))} cy={Y(fy) - (k ? X(0.016) : Y(0.036)) + (k ? c : r) * (k ? X(0.032) : Y(0.036))} r="3.4" fill="#f4f6f8" />))}
        </g>
      ))}
      {/* digital header + labels */}
      <Header xs={topXs.slice(0, 8)} yf={topY} /><Header xs={topXs.slice(8)} yf={topY} />
      {topXs.map((f, i) => topLabels[i] ? rot(topLabels[i], f, topY + 0.058, 'end') : null)}
      <T x={X(0.80)} y={Y(0.225)} fontSize="6.8" fontWeight="700" textAnchor="middle">DIGITAL (PWM ~)</T>
      <rect x={X(0.665)} y={Y(0.198)} width={X(0.27)} height="0.9" fill={silk} opacity=".75" />
      {/* status LEDs */}
      <Led fx={0.358} fy={0.235} /><T x={X(0.345)} y={Y(0.248)} fontSize="6" fontWeight="700" textAnchor="end">L</T>
      <Led fx={0.358} fy={0.325} /><T x={X(0.345)} y={Y(0.338)} fontSize="6" fontWeight="700" textAnchor="end">TX</T>
      <Led fx={0.358} fy={0.375} /><T x={X(0.345)} y={Y(0.388)} fontSize="6" fontWeight="700" textAnchor="end">RX</T>
      <Led fx={0.875} fy={0.378} /><T x={X(0.915)} y={Y(0.391)} fontSize="6" fontWeight="700">ON</T>
      {/* logo + UNO */}
      <g transform={`translate(${X(0.555)} ${Y(0.325)}) scale(1.35)`}>
        <path d="M-24 0 C-24 -11 -11 -11 0 0 C11 11 24 11 24 0 C24 -11 11 -11 0 0 C-11 11 -24 11 -24 0 Z" fill="none" stroke={silk} strokeWidth="4.2" strokeLinejoin="round" />
        <rect x="-19" y="-1.6" width="8" height="3.2" fill={silk} /><rect x="11" y="-1.6" width="8" height="3.2" fill={silk} /><rect x="14.4" y="-5" width="3.2" height="10" fill={silk} />
        <T x="0" y="25" fontSize="8.4" fontWeight="900" textAnchor="middle" letterSpacing="0.5">ARDUINO</T>
      </g>
      <rect x={X(0.69)} y={Y(0.275)} width={X(0.15)} height={Y(0.115)} rx="6" fill="none" stroke={silk} strokeOpacity=".8" strokeWidth="1.3" />
      <T x={X(0.765)} y={Y(0.368)} fontSize="19" fontWeight="500" textAnchor="middle">UNO</T>
      {/* ATmega16U2 (QFP), crystal, regulator, small SMD */}
      <rect x={X(0.215)} y={Y(0.315)} width={X(0.085)} height={Y(0.12)} rx="1.4" fill="#1b1c20" stroke="#000" strokeWidth=".6" />
      {[0, 1, 2, 3, 4, 5].map(i => <g key={i}><rect x={X(0.215) + 3 + i * 6.2} y={Y(0.315) - 2.4} width="3" height="2.4" fill="#c9cdd3" /><rect x={X(0.215) + 3 + i * 6.2} y={Y(0.435)} width="3" height="2.4" fill="#c9cdd3" /></g>)}
      <rect x={X(0.265)} y={Y(0.47)} width={X(0.175)} height={Y(0.085)} rx={Y(0.042)} fill="url(#gMetal)" stroke="#9aa3ad" strokeWidth=".8" /><rect x={X(0.275)} y={Y(0.485)} width={X(0.155)} height={Y(0.055)} rx={Y(0.028)} fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth=".8" />
      <rect x={X(0.11)} y={Y(0.505)} width={X(0.04)} height={Y(0.095)} rx="1" fill="#d9b86a" stroke="#a8884a" strokeWidth=".6" />
      <rect x={X(0.16)} y={Y(0.62)} width={X(0.05)} height={Y(0.12)} rx="1" fill="#2a2c31" />{[0, 1, 2].map(i => <rect key={i} x={X(0.213)} y={Y(0.635) + i * 11} width="8" height="6" fill="#dfe3e8" />)}
      <rect x={X(0.325)} y={Y(0.6)} width={X(0.04)} height={Y(0.08)} rx="1" fill="#26282d" />
      <rect x={X(0.37)} y={Y(0.7)} width={X(0.02)} height={Y(0.04)} fill="#26282d" /><rect x={X(0.2)} y={Y(0.525)} width="9" height="6" fill="#26282d" />
      {/* ATmega328P (DIP-28) */}
      <rect x={X(0.455)} y={Y(0.585)} width={X(0.49)} height={Y(0.14)} rx="1.6" fill="url(#gChip)" stroke="#000" strokeWidth=".8" />
      {Array.from({ length: 14 }, (_, i) => <g key={i}><rect x={X(0.463) + i * (X(0.475) / 13) - 1.5} y={Y(0.585) - 3} width="3.4" height="3" fill="#d3d7dd" /><rect x={X(0.463) + i * (X(0.475) / 13) - 1.5} y={Y(0.725)} width="3.4" height="3" fill="#d3d7dd" /></g>)}
      <circle cx={X(0.485)} cy={Y(0.655)} r="5" fill="#111216" /><circle cx={X(0.915)} cy={Y(0.655)} r="5" fill="#111216" />
      {/* electrolytic capacitors */}
      {[0.31, 0.405].map(f => <g key={f}><circle cx={X(f)} cy={Y(0.84)} r={X(0.045)} fill="#e7eaee" stroke="#8d96a0" strokeWidth="1" /><path d={`M${X(f) - X(0.045)} ${Y(0.84)} a${X(0.045)} ${X(0.045)} 0 0 0 ${X(0.09)} 0 Z`} fill="#8e97a2" /></g>)}
      {/* bottom headers + labels */}
      <Header xs={powXs} yf={botY} /><Header xs={anaXs} yf={botY} />
      {powLabels.map((t, j) => t ? rot(t, powXs[j], botY - 0.052, 'start') : null)}
      {['A0', 'A1', 'A2', 'A3', 'A4', 'A5'].map((t, k) => rot(t, anaXs[k], botY - 0.052, 'start'))}
      <T x={X(0.58)} y={Y(0.775)} fontSize="6.8" fontWeight="700" textAnchor="middle">POWER</T><rect x={X(0.44)} y={Y(0.79)} width={X(0.27)} height="0.9" fill={silk} opacity=".75" />
      <T x={X(0.845)} y={Y(0.775)} fontSize="6.8" fontWeight="700" textAnchor="middle">ANALOG IN</T><rect x={X(0.73)} y={Y(0.79)} width={X(0.21)} height="0.9" fill={silk} opacity=".75" />
    </>
  )
  return { w, h, title: 'ARDUINO UNO', pins, art, decor: <UsbBCable cy={0.328} h={h} />, bleed: 235 }
}

// ─────────────────────────── SUBO (ESP32-S3) ──────────────────────────────
export function suboShape() {
  const w = 340, h = 170, pins = PIN_DEFS.subo
  const top = edge(pins.slice(0, 12), 'top', w, h, 0.07, 0.93)
  const bot = edge(pins.slice(12), 'bottom', w, h, 0.07, 0.93)
  const art = (
    <>
      <rect x="1" y="1" width={w - 2} height={h - 2} rx="12" fill="url(#gPcbPurple)" stroke={OUT} strokeWidth="1.5" />
      <HeaderStrip xs={top.map(q => q.x)} y={11} pad={8} /><HeaderStrip xs={bot.map(q => q.x)} y={h - 11} pad={8} />
      <rect x="-4" y={h * 0.36} width="36" height="38" rx="3" fill="url(#gMetal)" stroke="#7b838c" />
      <rect x={w * 0.34} y={h * 0.36} width="86" height="52" rx="3" fill="url(#gBlack)" stroke="#000" />
      <rect x={w * 0.62} y={h * 0.4} width="52" height="44" rx="3" fill="#2b2f6b" stroke="#111" />
      {Array.from({ length: 5 }, (_, i) => Array.from({ length: 5 }, (_, j) => <circle key={`${i}${j}`} cx={w * 0.62 + 8 + j * 9} cy={h * 0.4 + 8 + i * 8.5} r="2.6" fill={(i + j) % 3 === 0 ? '#fbbf24' : '#1f2352'} />))}
      <Silk x={w * 0.42} y={h * 0.36 - 8} fontSize="18" fontWeight="800" textAnchor="middle" letterSpacing="3">SUBO</Silk>
      <Silk x={w * 0.34 + 43} y={h * 0.36 + 31} fontSize="8" fontWeight="700" textAnchor="middle" fill="#e5e7eb">ESP32-S3</Silk>
      <Mount x="12" y="32" /><Mount x={w - 12} y="32" /><Mount x="12" y={h - 32} /><Mount x={w - 12} y={h - 32} />
    </>
  )
  return { w, h, title: 'SUBO', pins: [...top, ...bot], art }
}

// ─────────────────────────── Servo (SG90) ─────────────────────────────────
// Body + mounting ears + white horn, and the 3-wire lead (orange signal, red
// +5 V, brown GND) running down to its connector — the terminals sit there.
export function servoShape(cr = false) {
  const w = 176, h = 138
  const body = cr ? 'url(#gServoDark)' : 'url(#gServo)'
  const cols = ['#f59e0b', '#dc2626', '#7c3f12']
  const pins = edge(PIN_DEFS.servo, 'bottom', w, h, 0.28, 0.72)
  const art = (
    <>
      {pins.map((q, i) => <path key={i} d={`M${w * 0.5 + (i - 1) * 7} 72 C ${w * 0.5 + (i - 1) * 7} 100, ${q.x} 96, ${q.x} ${h - 12}`} fill="none" stroke={cols[i]} strokeWidth="4.5" strokeLinecap="round" />)}
      <rect x={w * 0.28 - 8} y={h - 18} width={w * 0.44 + 16} height="14" rx="2" fill="url(#gBlack)" stroke="#000" />
      <rect x="6" y="38" width={w - 12} height="12" rx="2" fill={cr ? '#2a2c31' : '#1f4fc4'} stroke={OUT} />
      <rect x="1" y="14" width={w - 2} height="58" rx="7" fill={body} stroke={OUT} strokeWidth="1.5" />
      {[16, w - 16].map(cx => <circle key={cx} cx={cx} cy="44" r="4.2" fill="#e8ecf1" stroke="#7b838c" />)}
      <rect x={w * 0.68 - 14} y="6" width="28" height="30" rx="14" fill={cr ? '#3a3d44' : '#2560e0'} stroke={OUT} />
      <circle cx={w * 0.68} cy="20" r="11" fill="url(#gDome)" stroke="#8a929b" />
      <rect x={w * 0.68 - 28} y="16" width="56" height="9" rx="4.5" fill="url(#gDome)" stroke="#8a929b" />
      <circle cx={w * 0.68} cy="20" r="2.6" fill="#64748b" />
      <Silk x={w * 0.3} y="49" fontSize="13" fontWeight="800" textAnchor="middle" letterSpacing="1.5">{cr ? 'FS90R' : 'SERVO'}</Silk>
      <Silk x={w * 0.3} y="62" fontSize="7.5" fontWeight="700" textAnchor="middle" fill="#dbeafe">{cr ? '360° · SPEED' : 'SG90 · 9 g'}</Silk>
    </>
  )
  return { w, h, title: cr ? '360° SERVO' : 'SERVO', pins, art }
}

// ─────────────────────────── DC / BO / encoder motor ──────────────────────
export function motorShape(type) {
  const enc = type === 'motor_enc'
  const bo = type === 'motor_bo' || enc
  const w = 190, h = enc ? 104 : 84, bx = enc ? 56 : 40, by = 12, bh = h - 24
  const pins = enc
    ? [...edge(['TERM_A', 'TERM_B'], 'left', w, h, 0.3, 0.7), ...edge(['ENC_A', 'ENC_B', 'VCC', 'GND'], 'bottom', w, h, 0.3, 0.72)]
    : edge(PIN_DEFS[type], 'left', w, h, 0.32, 0.68)
  const lead = ['#dc2626', '#1f2937']
  const bodyW = w * 0.5
  const art = (
    <>
      {pins.filter(q => q.side === 'left').map((q, i) => <path key={q.pin} d={`M${q.x} ${q.y} H ${bx - 6}`} stroke={lead[i]} strokeWidth="4" strokeLinecap="round" fill="none" />)}
      {enc && <rect x="26" y="6" width="22" height={h - 12} rx="3" fill="url(#gPcbBlue)" stroke="#12396b" />}
      <rect x={w - 38} y={h / 2 - 4.5} width="30" height="9" rx="2" fill="url(#gMetal)" stroke="#7b838c" />
      {bo
        ? <>
            <rect x={bx} y={by} width={bodyW + 22} height={bh} rx="6" fill="url(#gYellow)" stroke={OUT} strokeWidth="1.5" />
            <rect x={bx + bodyW - 4} y={by + 4} width="30" height={bh - 8} rx="4" fill="#d9a406" stroke={OUT} />
            {[0, 1, 2].map(i => <circle key={i} cx={bx + bodyW + 8} cy={by + 14 + i * ((bh - 28) / 2)} r="3" fill="#8a6500" />)}
          </>
        : <>
            <rect x={bx} y={by} width={bodyW} height={bh} rx="9" fill="url(#gMetal)" stroke="#7b838c" strokeWidth="1.5" />
            {[0.3, 0.45, 0.6, 0.75].map(t => <line key={t} x1={bx + bodyW * t} y1={by + 3} x2={bx + bodyW * t} y2={by + bh - 3} stroke="#9aa2ab" strokeWidth="1" />)}
            <rect x={bx + bodyW} y={by + 10} width="14" height={bh - 20} rx="3" fill="#8f979f" stroke="#6b737c" />
            <circle cx={bx + 9} cy={h / 2 - 10} r="3.2" fill="#d4a52c" stroke="#7a5a10" /><circle cx={bx + 9} cy={h / 2 + 10} r="3.2" fill="#d4a52c" stroke="#7a5a10" />
          </>}
      <Silk x={bx + bodyW * 0.45} y={h / 2 + 4} fontSize="10" fontWeight="800" textAnchor="middle" fill="#1f2937">{enc ? 'TT + ENC' : bo ? 'BO MOTOR' : 'DC MOTOR'}</Silk>
    </>
  )
  return { w, h, title: enc ? 'ENCODER MOTOR' : bo ? 'BO MOTOR' : 'DC MOTOR', pins, art }
}

// ─────────────────────────── 5 mm LED ─────────────────────────────────────
export function ledShape() {
  const w = 92, h = 118
  const pins = [{ pin: 'ANODE', x: w * 0.36, y: h, side: 'bottom' }, { pin: 'CATHODE', x: w * 0.64, y: h, side: 'bottom' }]
  const art = (
    <>
      <path d={`M${w * 0.36} ${h} V 86 L ${w * 0.36} 70`} stroke="#b8bfc7" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d={`M${w * 0.64} ${h} V 96 L ${w * 0.64} 70`} stroke="#b8bfc7" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d={`M${w * 0.2} 58 V 32 a${w * 0.28} ${w * 0.28} 0 0 1 ${w * 0.56} 0 V 58 Z`} fill="url(#gLedRed)" stroke="rgb(0 0 0 / 0.3)" strokeWidth="1.5" />
      <rect x={w * 0.14} y="56" width={w * 0.72} height="10" rx="3" fill="#dc2626" stroke="rgb(0 0 0 / 0.3)" />
      <path d={`M${w * 0.32} 28 q4 -9 12 -7`} stroke="#fff" strokeOpacity="0.75" strokeWidth="3.5" fill="none" strokeLinecap="round" />
      <Silk x={w * 0.36 - 8} y={h - 22} fontSize="10" fontWeight="800" fill="#334155">+</Silk>
    </>
  )
  return { w, h, title: 'LED', pins, art }
}

// ─────────────────────────── sensor / output modules ──────────────────────
export function moduleShape(type) {
  const pinNames = PIN_DEFS[type]
  const w = Math.max(130, 36 + pinNames.length * 26)
  const T = { ultrasonic: 'HC-SR04', ir_sensor: 'IR SENSOR', oled: 'OLED 0.96"', buzzer: 'BUZZER', gas_sensor: 'MQ GAS', color_sensor: 'TCS3200', ldr_sensor: 'LDR', dht11: 'DHT11' }[type] ?? type.toUpperCase()
  const cx = w / 2

  if (type === 'buzzer') {
    const h = 124
    const pins = [{ pin: 'SIGNAL', x: cx - 16, y: h, side: 'bottom' }, { pin: 'GND', x: cx + 16, y: h, side: 'bottom' }]
    return { w: 110, h, title: T, pins: pins.map(q => ({ ...q, x: q.x - cx + 55 })), art: (
      <>
        <path d={`M${39} ${h} V 98`} stroke="#b8bfc7" strokeWidth="3" fill="none" strokeLinecap="round" /><path d={`M${71} ${h} V 98`} stroke="#b8bfc7" strokeWidth="3" fill="none" strokeLinecap="round" />
        <circle cx="55" cy="52" r="44" fill="url(#gBlack)" stroke="#000" strokeWidth="1.5" />
        <circle cx="55" cy="52" r="36" fill="none" stroke="#2c2e33" strokeWidth="1" />
        <circle cx="55" cy="52" r="6" fill="#0b0c0e" stroke="#3a3d42" />
        <Silk x="30" y="34" fontSize="13" fontWeight="800" fill="#e5e7eb">+</Silk>
        <Silk x="55" y="86" fontSize="7" fontWeight="700" textAnchor="middle" fill="#9ca3af">BUZZER</Silk>
      </>
    ) }
  }
  if (type === 'dht11') {
    const h = 132
    const pins = edge(pinNames, 'bottom', 104, h, 0.25, 0.75)
    return { w: 104, h, title: T, pins, art: (
      <>
        {pins.map(q => <line key={q.pin} x1={q.x} y1="86" x2={q.x} y2={h} stroke="#b8bfc7" strokeWidth="3" strokeLinecap="round" />)}
        <rect x="12" y="4" width="80" height="86" rx="5" fill="url(#gSky)" stroke="#0b6f96" strokeWidth="1.5" />
        {Array.from({ length: 6 }, (_, i) => <rect key={i} x="22" y={14 + i * 8.5} width="60" height="4.5" rx="2.2" fill="#0b6f96" fillOpacity=".55" />)}
        <Silk x="52" y="82" fontSize="8" fontWeight="800" textAnchor="middle">DHT11</Silk>
      </>
    ) }
  }

  const h = type === 'oled' ? 128 : type === 'ultrasonic' ? 104 : 100
  const pins = edge(pinNames, 'bottom', w, h, 0.14, 0.86)
  const pcbFill = type === 'oled' ? 'url(#gPcbDark)' : 'url(#gPcbBlue)'
  const faces = {
    ultrasonic: <>
      {[cx - w * 0.26, cx + w * 0.26].map(x => (
        <g key={x}>
          <circle cx={x} cy="42" r="30" fill="url(#gMetal)" stroke="#7b838c" strokeWidth="1.5" />
          <circle cx={x} cy="42" r="23" fill="#2a2d33" stroke="#555a62" />
          {[16, 11, 6].map(r => <circle key={r} cx={x} cy="42" r={r} fill="none" stroke="#454a52" strokeWidth="1.4" />)}
        </g>
      ))}
      <rect x={cx - 14} y="40" width="28" height="11" rx="5" fill="url(#gMetal)" stroke="#8a929b" />
      <rect x={cx - 11} y="22" width="22" height="9" rx="1.5" fill="#15171a" />
    </>,
    ir_sensor: <>
      <circle cx={cx - w * 0.22} cy="26" r="12" fill="url(#gDome)" stroke="#9aa3ad" /><circle cx={cx - w * 0.22} cy="26" r="5" fill="#cbd5e1" />
      <circle cx={cx + w * 0.22} cy="26" r="12" fill="#1a1c20" stroke="#3a3d42" /><circle cx={cx + w * 0.22} cy="26" r="5" fill="#2c2f35" />
      <rect x={cx - 14} y="48" width="28" height="22" rx="2" fill="#1d4ed8" stroke="#12318a" /><circle cx={cx} cy="59" r="7" fill="url(#gGold)" stroke="#8a6a10" />
      <rect x={cx - 3} y="52" width="6" height="14" fill="#8a6a10" opacity=".5" />
      <rect x="12" y="50" width="9" height="5" rx="1" fill="#ef4444" /><rect x={w - 21} y="50" width="9" height="5" rx="1" fill="#22c55e" />
    </>,
    oled: <>
      <rect x="10" y="8" width={w - 20} height="68" rx="3" fill="#020617" stroke="#475569" strokeWidth="1.5" />
      <rect x="16" y="14" width={w - 32} height="56" rx="1.5" fill="#05080f" />
      <Silk x="22" y="30" fontSize="8" fontWeight="700" fill="#7dd3fc" fontFamily="monospace">Constructa</Silk>
      <rect x="22" y="40" width={w * 0.45} height="2" fill="#38bdf8" /><rect x="22" y="48" width={w * 0.3} height="2" fill="#38bdf8" /><rect x="22" y="56" width={w * 0.55} height="2" fill="#38bdf8" />
    </>,
    gas_sensor: <>
      <circle cx={cx - 18} cy="42" r="34" fill="url(#gMetal)" stroke="#7b838c" strokeWidth="1.5" />
      <circle cx={cx - 18} cy="42" r="27" fill="#a9b0b8" stroke="#8a929b" />
      {Array.from({ length: 6 }, (_, i) => <line key={i} x1={cx - 18 - 22} y1={26 + i * 6.5} x2={cx - 18 + 22} y2={26 + i * 6.5} stroke="#7d858d" strokeWidth="1.2" />)}
      {Array.from({ length: 6 }, (_, i) => <line key={'v' + i} y1={42 - 22} x1={cx - 18 - 22 + i * 8.8} y2={42 + 22} x2={cx - 18 - 22 + i * 8.8} stroke="#7d858d" strokeWidth="1.2" />)}
      <rect x={w - 46} y="30" width="22" height="22" rx="2" fill="#1d4ed8" stroke="#12318a" /><circle cx={w - 35} cy="41" r="6" fill="url(#gGold)" stroke="#8a6a10" />
    </>,
    color_sensor: <>
      <rect x={cx - 24} y="14" width="48" height="48" rx="3" fill="#1a1c20" stroke="#3a3d42" />
      {[[-14, -14], [14, -14], [-14, 14], [14, 14]].map(([dx, dy], i) => <rect key={i} x={cx + dx - 6} y={38 + dy - 6} width="12" height="12" rx="1.5" fill="#e0f2fe" stroke="#94a3b8" />)}
      <rect x={cx - 8} y="30" width="16" height="16" rx="1.5" fill="#0b0c0e" stroke="#475569" />
      {[[16, 20], [w - 16, 20], [16, 56], [w - 16, 56]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="6" fill="#fff" stroke="#94a3b8" />)}
    </>,
    ldr_sensor: <>
      <circle cx={cx - 16} cy="40" r="26" fill="#d6a864" stroke="#8a5a1c" strokeWidth="1.5" />
      <path d={`M${cx - 34} 36 q6 -14 12 0 t12 0 t12 0 M${cx - 34} 46 q6 14 12 0 t12 0 t12 0`} stroke="#6b3f0e" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <rect x={w - 46} y="28" width="22" height="22" rx="2" fill="#1d4ed8" stroke="#12318a" /><circle cx={w - 35} cy="39" r="6" fill="url(#gGold)" stroke="#8a6a10" />
    </>,
  }
  const art = (
    <>
      <rect x="1" y="1" width={w - 2} height={h - 2} rx="7" fill={pcbFill} stroke={OUT} strokeWidth="1.5" />
      <Mount x="9" y="9" /><Mount x={w - 9} y="9" />
      {faces[type]}
      <HeaderStrip xs={pins.map(q => q.x)} y={h - 9} pad={7} male />
      <Silk x={cx} y={h - 24} fontSize="8.5" fontWeight="800" textAnchor="middle" letterSpacing="1">{T}</Silk>
    </>
  )
  return { w, h, title: T, pins, art }
}

// ─────────────────────────── Basics: breadboard · resistor · button · pot ──
// Breadboard: the same geometry utils/nets.js resolves — 30 columns of two 5-hole
// strips split by the centre groove, and four power-rail rows (− + at the top,
// + − at the bottom). Every hole is a real terminal; a wire plugged into one is
// electrically joined to the rest of its strip (see expandConnections).
import { BB_COLS, BB_RAIL, BB_ROWS_TOP, BB_ROWS_BOT, BB_RAILS, resistorBandsFor } from './basicsGeo.js'

export function breadboardShape() {
  const p = 13, x0 = 26, w = x0 * 2 + (BB_COLS - 1) * p, h = 262
  const topY = (i) => 66 + i * p, botY = (i) => 150 + i * p
  const colX = (c) => x0 + c * p
  const railY = { TM: 16, TP: 30, BP: 232, BM: 246 }
  const railX = (i) => x0 + 6 + i * ((w - 2 * x0 - 12) / (BB_RAIL - 1))
  const pins = []
  for (let c = 0; c < BB_COLS; c++) {
    BB_ROWS_TOP.forEach((r, i) => pins.push({ pin: `${r}${c + 1}`, x: colX(c), y: topY(i), side: 'top', hole: true, silk: true, label: `${r}${c + 1}` }))
    BB_ROWS_BOT.forEach((r, i) => pins.push({ pin: `${r}${c + 1}`, x: colX(c), y: botY(i), side: 'bottom', hole: true, silk: true, label: `${r}${c + 1}` }))
  }
  for (const r of BB_RAILS) for (let i = 0; i < BB_RAIL; i++) pins.push({ pin: `${r}${i + 1}`, x: railX(i), y: railY[r], side: r[0] === 'T' ? 'top' : 'bottom', hole: true, silk: true, label: `${r}${i + 1}` })
  const art = (
    <>
      <rect x="1" y="1" width={w - 2} height={h - 2} rx="5" fill="#ece8dc" stroke="#b9b3a0" strokeWidth="1.5" />
      <rect x="2" y="124" width={w - 4} height="16" fill="#dcd7c8" /><rect x="2" y="127" width={w - 4} height="1.4" fill="#c9c3af" /><rect x="2" y="136" width={w - 4} height="1.4" fill="#c9c3af" />
      {/* rail stripes */}
      {[['TM', '#2563eb', -8], ['TP', '#dc2626', 8], ['BP', '#dc2626', -8], ['BM', '#2563eb', 8]].map(([r, col, dy]) => (
        <g key={r}>
          <rect x="12" y={railY[r] + dy - 0.8} width={w - 24} height="1.6" fill={col} opacity=".85" />
          <Silk x="6" y={railY[r] + 3} fontSize="9" fontWeight="800" fill={col} textAnchor="middle">{r.endsWith('P') ? '+' : '−'}</Silk>
        </g>
      ))}
      {/* strips: a–e and f–j; letters on the left, numbers every 5th column */}
      {BB_ROWS_TOP.map((r, i) => <Silk key={r} x="12" y={topY(i) + 3} fontSize="8" fill="#6b6657" textAnchor="middle">{r}</Silk>)}
      {BB_ROWS_BOT.map((r, i) => <Silk key={r} x="12" y={botY(i) + 3} fontSize="8" fill="#6b6657" textAnchor="middle">{r}</Silk>)}
      {Array.from({ length: BB_COLS }, (_, c) => (c === 0 || (c + 1) % 5 === 0) ? <Silk key={c} x={colX(c)} y="54" fontSize="8" fill="#6b6657" textAnchor="middle">{c + 1}</Silk> : null)}
      {Array.from({ length: BB_COLS }, (_, c) => (
        <g key={c}>
          {BB_ROWS_TOP.map((_, i) => <rect key={'t' + i} x={colX(c) - 2.6} y={topY(i) - 2.6} width="5.2" height="5.2" rx="1" fill="#2b2b2b" />)}
          {BB_ROWS_BOT.map((_, i) => <rect key={'b' + i} x={colX(c) - 2.6} y={botY(i) - 2.6} width="5.2" height="5.2" rx="1" fill="#2b2b2b" />)}
        </g>
      ))}
      {BB_RAILS.map(r => Array.from({ length: BB_RAIL }, (_, i) => <rect key={r + i} x={railX(i) - 2.6} y={railY[r] - 2.6} width="5.2" height="5.2" rx="1" fill="#2b2b2b" />))}
    </>
  )
  return { w, h, title: 'BREADBOARD', pins, art }
}

export function resistorShape(ohms = 220) {
  const w = 150, h = 40, bands = resistorBandsFor(ohms)
  const bx = 38, bw = 74
  const art = (
    <>
      <line x1="0" y1={h / 2} x2={bx + 6} y2={h / 2} stroke="#b4bac2" strokeWidth="4" strokeLinecap="round" />
      <line x1={bx + bw - 6} y1={h / 2} x2={w} y2={h / 2} stroke="#b4bac2" strokeWidth="4" strokeLinecap="round" />
      <path d={`M${bx} ${h / 2 - 10} q-8 0 -8 10 q0 10 8 10 H ${bx + bw} q8 0 8 -10 q0 -10 -8 -10 Z`} fill="#dcc08e" stroke="#9c7f45" strokeWidth="1.5" />
      <rect x={bx} y={h / 2 - 10} width={bw} height="7" fill="#fff" opacity=".18" />
      {bands.map((c, i) => <rect key={i} x={bx + 10 + i * 15 + (i === 3 ? 6 : 0)} y={h / 2 - 10} width="6.5" height="20" fill={c} stroke="rgb(0 0 0 / .25)" strokeWidth=".6" />)}
    </>
  )
  return { w, h, title: `RESISTOR ${fmtOhms(ohms)}`, pins: [{ pin: 'A', x: 0, y: h / 2, side: 'left' }, { pin: 'B', x: w, y: h / 2, side: 'right' }], art }
}
export const fmtOhms = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(2)} MΩ` : v >= 1e3 ? `${+(v / 1e3).toFixed(2)} kΩ` : `${v} Ω`)

export function pushbuttonShape() {
  const w = 74, h = 86
  const pins = edge(['PIN1', 'PIN2'], 'bottom', w, h, 0.22, 0.78)
  const art = (
    <>
      {pins.flatMap(q => [<line key={q.pin + 'a'} x1={q.x} y1="52" x2={q.x} y2={h} stroke="#b4bac2" strokeWidth="3.5" strokeLinecap="round" />])}
      <rect x="6" y="4" width={w - 12} height="56" rx="6" fill="url(#gBlack)" stroke="#000" />
      {[[12, 10], [w - 12, 10], [12, 54], [w - 12, 54]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.6" fill="#9ca3af" />)}
      <circle cx={w / 2} cy="32" r="18" fill="url(#gLedRed)" stroke="rgb(0 0 0 / .4)" strokeWidth="1.5" />
      <circle cx={w / 2 - 5} cy="26" r="5" fill="#fff" opacity=".35" />
    </>
  )
  return { w, h, title: 'PUSH BUTTON', pins, art }
}

export function potentiometerShape() {
  const w = 100, h = 112
  const pins = edge(['VCC', 'WIPER', 'GND'], 'bottom', w, h, 0.22, 0.78)
  const art = (
    <>
      {pins.map(q => <line key={q.pin} x1={q.x} y1="70" x2={q.x} y2={h} stroke="#b4bac2" strokeWidth="3.5" strokeLinecap="round" />)}
      <rect x="8" y="6" width={w - 16} height="70" rx="8" fill="url(#gServo)" stroke={OUT} strokeWidth="1.5" />
      <circle cx={w / 2} cy="38" r="24" fill="url(#gMetal)" stroke="#7b838c" strokeWidth="1.5" />
      <circle cx={w / 2} cy="38" r="17" fill="#d7dce2" stroke="#9aa2ab" />
      <rect x={w / 2 - 14} y="35" width="28" height="6" rx="2" fill="#6b7280" />
      <Silk x={w / 2} y="72" fontSize="7" fontWeight="800" textAnchor="middle" fill="#dbeafe">10K</Silk>
    </>
  )
  return { w, h, title: 'POTENTIOMETER', pins, art }
}

// ─────────────────────────── Basics 2: capacitor · diode · transistor · battery · switch ──
export const fmtFarads = (uf) => (uf >= 1000 ? `${uf / 1000} mF` : uf < 1 ? `${Math.round(uf * 1000)} nF` : `${uf} µF`)

export function capacitorShape(uf = 100) {
  const w = 84, h = 136
  const pins = [{ pin: 'POS', x: w * 0.36, y: h, side: 'bottom' }, { pin: 'NEG', x: w * 0.64, y: h, side: 'bottom' }]
  const art = (
    <>
      <line x1={w * 0.36} y1="92" x2={w * 0.36} y2={h} stroke="#b4bac2" strokeWidth="3.4" strokeLinecap="round" />
      <line x1={w * 0.64} y1="92" x2={w * 0.64} y2={h} stroke="#b4bac2" strokeWidth="3.4" strokeLinecap="round" />
      <path d="M10 24 a32 9 0 0 1 64 0 V86 a32 9 0 0 1 -64 0 Z" fill="url(#gCanBlue)" stroke={OUT} strokeWidth="1.5" />
      <ellipse cx={w / 2} cy="24" rx="32" ry="9" fill="url(#gMetal)" stroke="#7b838c" />
      <path d={`M${w / 2 - 14} 24 L${w / 2 + 14} 24 M${w / 2} 17 L${w / 2} 31`} stroke="#8a929b" strokeWidth="1.4" />
      <rect x="52" y="30" width="14" height="52" fill="#e5e7eb" opacity=".92" />
      {[40, 54, 68].map(y => <rect key={y} x="56" y={y} width="6" height="2.4" fill="#1f2937" />)}
      <Silk x="30" y="56" fontSize="9" fontWeight="800" textAnchor="middle" transform="rotate(-90 30 56)">{fmtFarads(uf)}</Silk>
      <Silk x={w * 0.36 - 9} y={h - 22} fontSize="10" fontWeight="800" fill="#334155">+</Silk>
    </>
  )
  return { w, h, title: `CAPACITOR ${fmtFarads(uf)}`, pins, art }
}

export function diodeShape() {
  const w = 150, h = 34
  const art = (
    <>
      <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="#b4bac2" strokeWidth="3.6" strokeLinecap="round" />
      <rect x="44" y="6" width="62" height="22" rx="7" fill="url(#gEpoxy)" stroke="#000" />
      <rect x="92" y="6" width="9" height="22" rx="2" fill="#d1d5db" />
      <rect x="50" y="9" width="40" height="3" rx="1.5" fill="#fff" opacity=".18" />
      <Silk x="68" y="21" fontSize="7" fontWeight="800" textAnchor="middle" fill="#9ca3af">1N4007</Silk>
    </>
  )
  return { w, h, title: 'DIODE', pins: [{ pin: 'A', x: 0, y: h / 2, side: 'left' }, { pin: 'K', x: w, y: h / 2, side: 'right' }], art }
}

export function transistorShape() {
  const w = 76, h = 118
  const pins = edge(['C', 'B', 'E'], 'bottom', w, h, 0.09, 0.91)      // 2.54 mm pitch at the part's real scale
  const art = (
    <>
      {pins.map(q => <line key={q.pin} x1={q.x} y1="64" x2={q.x} y2={h} stroke="#b4bac2" strokeWidth="3" strokeLinecap="round" />)}
      <path d="M10 70 V34 a28 28 0 0 1 56 0 V70 Z" fill="url(#gEpoxy)" stroke="#000" strokeWidth="1.5" />
      <path d="M14 34 a24 24 0 0 1 20 -22" stroke="#fff" strokeOpacity=".25" strokeWidth="3" fill="none" strokeLinecap="round" />
      <Silk x={w / 2} y="44" fontSize="8" fontWeight="800" textAnchor="middle" fill="#cbd5e1">2N2222</Silk>
      <Silk x={w / 2} y="56" fontSize="6.5" fontWeight="700" textAnchor="middle" fill="#94a3b8">NPN</Silk>
    </>
  )
  return { w, h, title: 'NPN TRANSISTOR', pins, art }
}

export function batteryShape() {
  const w = 104, h = 196
  const pins = [{ pin: 'BAT_V', x: w * 0.3, y: 20, side: 'top', label: '+' }, { pin: 'BAT_G', x: w * 0.7, y: 20, side: 'top', label: '−' }]
  const art = (
    <>
      <rect x="2" y="2" width={w - 4} height={h - 4} rx="9" fill="url(#gBlack)" stroke="#000" strokeWidth="1.5" />
      <rect x="4" y="46" width={w - 8} height={h - 92} fill="url(#gLabel)" />
      <rect x="4" y="46" width={w - 8} height="5" fill="#111" opacity=".5" /><rect x="4" y={h - 50} width={w - 8} height="5" fill="#111" opacity=".5" />
      <Silk x={w / 2} y="96" fontSize="26" fontWeight="900" textAnchor="middle" fill="#1f1300">9V</Silk>
      <Silk x={w / 2} y="112" fontSize="8" fontWeight="800" textAnchor="middle" fill="#3d2300" letterSpacing="1">ALKALINE</Silk>
      <path d={`M${w * 0.3 - 9} 20 l4.5 -8 h9 l4.5 8 l-4.5 8 h-9 Z`} fill="url(#gMetal)" stroke="#6b737c" />
      <circle cx={w * 0.7} cy="20" r="10" fill="url(#gMetal)" stroke="#6b737c" /><circle cx={w * 0.7} cy="20" r="4.5" fill="#9aa2ab" />
      <Silk x={w * 0.3 - 4} y="44" fontSize="13" fontWeight="900" fill="#ef4444">+</Silk><Silk x={w * 0.7 - 4} y="44" fontSize="13" fontWeight="900" fill="#e5e7eb">−</Silk>
    </>
  )
  return { w, h, title: '9V BATTERY', pins, art }
}

export function slideswitchShape() {
  const w = 110, h = 86
  const pins = edge(['A', 'MID', 'B'], 'bottom', w, h, 0.2, 0.8)
  const art = (
    <>
      {pins.map(q => <rect key={q.pin} x={q.x - 2.5} y="46" width="5" height={h - 46} fill="url(#gMetal)" stroke="#7b838c" strokeWidth=".6" />)}
      <rect x="6" y="8" width={w - 12} height="44" rx="4" fill="url(#gBlack)" stroke="#000" />
      <rect x="22" y="22" width={w - 44} height="14" rx="3" fill="#0a0a0b" stroke="#000" />
      {[16, w - 16].map(x => <circle key={x} cx={x} cy="30" r="3" fill="#9ca3af" />)}
    </>
  )
  // knob positions for state 0 (MID–A) and 1 (MID–B); the Workbench draws the knob from the live state
  return { w, h, title: 'SLIDE SWITCH', pins, art, knob: { y: 18, w: 26, h: 22, x0: 24, x1: w - 24 - 26 } }
}

// ─────────────────────────── BBC micro:bit (V2 form factor, 52 × 43 mm) ───────────────────────────
// Black PCB with the red top-left decal, micro-USB port (plugged cable drawn above it), 5×5 LED
// matrix, A / B tact buttons and the gold edge connector with its five big rings: 0, 1, 2, 3V, GND.
// Those five are the terminals; they map to GPIO P0/P1/P2 for the Arduino-style sketch runner.
export function microbitShape() {
  const w = 292, h = 242
  const ringY = h - 32
  const xs = [w * 0.085, w * 0.27, w * 0.485, w * 0.71, w * 0.91]
  const names = [['P0', '0'], ['P1', '1'], ['P2', '2'], ['3V', '3V'], ['GND', 'GND']]
  const pins = names.map(([pin, label], i) => ({ pin, x: xs[i], y: ringY, side: 'bottom', label, silk: true }))
  const ledX = (c) => w * 0.5 + (c - 2) * 19, ledY = (r) => h * 0.5 + (r - 2) * 20 - 14
  const art = (
    <>
      {/* plugged micro-USB cable (decor, like the reference) */}
      <rect x={w / 2 - 22} y="-38" width="44" height="46" rx="5" fill="url(#gBlack)" stroke="#000" />
      <rect x={w / 2 - 12} y="-6" width="24" height="12" rx="2" fill="url(#gMetal)" stroke="#7b838c" />
      <path d={`M${w / 2 - 9} -38 L${w / 2 - 7} -96 Q${w / 2} -112 ${w / 2 + 7} -96 L${w / 2 + 9} -38 Z`} fill="url(#gBlack)" stroke="#000" />
      <rect x={w / 2 - 17} y="-30" width="34" height="3" fill="#000" opacity=".45" /><rect x={w / 2 - 17} y="-22" width="34" height="3" fill="#000" opacity=".45" />
      {/* PCB */}
      <rect x="1" y="1" width={w - 2} height={h - 2} rx="14" fill="#141519" stroke="#000" strokeWidth="1.5" />
      <rect x="4" y="4" width={w - 8} height={h - 8} rx="11" fill="none" stroke="#fff" strokeOpacity=".06" />
      <path d="M1 16 Q1 1 16 1 H118 L88 52 L66 1 H52 L1 86 Z" fill="#e11d48" />
      <path d="M1 16 Q1 1 16 1 H52 L1 86 Z" fill="#be123c" opacity=".55" />
      <rect x={w / 2 - 15} y="10" width="30" height="16" rx="3" fill="#2a2c31" />
      {/* face logo + status dots */}
      <rect x={w / 2 - 22} y="34" width="44" height="26" rx="13" fill="none" stroke="#e11d48" strokeWidth="4" />
      <circle cx={w / 2 - 8} cy="47" r="3" fill="#e5e7eb" /><circle cx={w / 2 + 8} cy="47" r="3" fill="#e5e7eb" />
      <Silk x={w - 54} y="22" fontSize="7" fill="#9ca3af">micro:bit</Silk>
      {/* 5 × 5 LED matrix */}
      {Array.from({ length: 5 }, (_, r) => Array.from({ length: 5 }, (_, c) => (
        <rect key={`${r}${c}`} x={ledX(c) - 3} y={ledY(r) - 7} width="6" height="14" rx="1.6" fill="#c9ccd3" stroke="#6b6f78" strokeWidth=".6" />
      )))}
      {/* buttons A / B */}
      {[[w * 0.1, 'A'], [w * 0.9, 'B']].map(([x, t]) => (
        <g key={t}>
          <rect x={x - 15} y={h * 0.5 - 15} width="30" height="30" rx="3" fill="url(#gMetal)" stroke="#7b838c" />
          <circle cx={x} cy={h * 0.5} r="9" fill="url(#gBlack)" stroke="#000" /><circle cx={x - 2} cy={h * 0.5 - 2} r="3" fill="#fff" opacity=".25" />
          <Silk x={x} y={h * 0.5 + 30} fontSize="10" fontWeight="800" textAnchor="middle" fill="#e11d48">{t}</Silk>
          {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([dx, dy], i) => <circle key={i} cx={x + dx * 12} cy={h * 0.5 + dy * 12} r="1.6" fill="#8a929b" />)}
        </g>
      ))}
      {/* a few SMD parts near the USB port and under the matrix */}
      {[[w * 0.2, 22], [w * 0.2 + 12, 22], [w * 0.74, 20], [w * 0.74 + 11, 20]].map(([x, y], i) => <rect key={i} x={x} y={y} width="7" height="4" fill="#caa86a" />)}
      <rect x={w * 0.4} y={h * 0.77 - 22} width="30" height="18" rx="2" fill="#26282d" /><rect x={w * 0.55} y={h * 0.77 - 22} width="20" height="12" rx="2" fill="#26282d" />
      {/* gold edge connector: tick marks + rings */}
      <path d={`M1 ${h - 44} H${w - 1} V${h - 15} Q${w - 1} ${h - 1} ${w - 15} ${h - 1} H15 Q1 ${h - 1} 1 ${h - 15} Z`} fill="url(#gTkGold)" stroke="#c28a06" strokeWidth="1" />
      {Array.from({ length: 58 }, (_, i) => <line key={i} x1={8 + i * 4.8} y1={h - 5} x2={8 + i * 4.8} y2={h - 44 + 14} stroke="#a67c14" strokeWidth="1.1" opacity=".75" />)}
      {xs.map((x, i) => (
        <g key={i}>
          <circle cx={x} cy={ringY} r="17" fill="url(#gTkGold)" stroke="#c28a06" strokeWidth="1.2" />
          <circle cx={x} cy={ringY} r="9" fill="#fbf1c4" stroke="#d99a0a" strokeWidth="1.2" />
          <Silk x={x} y={h - 6} fontSize="10" fontWeight="900" textAnchor="middle" fill="#2b1f00">{names[i][1]}</Silk>
        </g>
      ))}
    </>
  )
  return { w, h, title: 'MICRO:BIT', pins, art, bleed: 115 }
}
