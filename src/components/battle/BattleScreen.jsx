// ─────────────────────────────────────────────────────────────────────────────
// The frame every battle screen shares: a top bar, the arena floor with the two
// sides on it, and a bottom bar with what you can do.
// ─────────────────────────────────────────────────────────────────────────────

import { B, head, btnStyle } from './battleTheme.js'

export function Screen({ back, backLabel, backTestid, title, right, footer, children, testid }) {
  return (
    <div data-testid={testid} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: 12, padding: '12px 20px', borderBottom: `1px solid ${B.line}` }}>
        <div><button style={btnStyle()} onClick={back} data-testid={backTestid}>{backLabel}</button></div>
        <h1 style={{ ...head(28), color: B.text, textAlign: 'center' }}>{title}</h1>
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>{right}</div>
      </header>
      {children}
      {footer && <footer style={{ padding: '14px 20px', background: B.panel, borderTop: `1px solid ${B.line}`, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 28px' }}>{footer}</footer>}
    </div>
  )
}

/** The arena floor seen from the side: you on the left, them on the right. */
export function Floor({ children, middle }) {
  return (
    <div style={{ flex: 1, minHeight: 320, position: 'relative', display: 'grid', gridTemplateColumns: '1fr 1fr', background: B.floor }}>
      <div aria-hidden="true" style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 3, marginLeft: -1.5, background: B.paint }} />
      {children}
      {middle && <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', zIndex: 2 }}>{middle}</div>}
    </div>
  )
}

/** One side of the floor: who, on top; the robot; what it carries, below. */
export function Side({ right = false, name, note, top, bottom, children, ...rest }) {
  const color = right ? B.tealInk : B.orangeInk
  const align = right ? 'flex-end' : 'flex-start'
  return (
    <section style={{ position: 'relative', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: align, textAlign: right ? 'right' : 'left', color: B.ink }} {...rest}>
      <div style={{ position: 'absolute', inset: '8% 0' }}>{children}</div>
      <div style={{ position: 'relative', zIndex: 1, padding: '20px 28px', display: 'flex', flexDirection: 'column', alignItems: align, gap: 8 }}>
        <h2 style={{ ...head(44), color }}>{name}</h2>
        {note && <div style={{ fontSize: 14, color: B.inkDim, fontWeight: 600 }}>{note}</div>}
        {top}
      </div>
      {bottom && <div style={{ position: 'relative', zIndex: 1, marginTop: 'auto', padding: '20px 28px', display: 'flex', flexWrap: 'wrap', justifyContent: align, gap: 8 }}>{bottom}</div>}
    </section>
  )
}

export const Versus = () => (
  <div aria-hidden="true" data-testid="lobby-vs" style={{ ...head(34), color: B.text, background: B.bg, width: 76, height: 76, borderRadius: '50%', display: 'grid', placeItems: 'center' }}>VS</div>
)

/** A weapon, or any one thing a side carries. */
export const Chip = ({ img, children }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: '#F4F5F6', color: B.ink, borderRadius: 6, padding: img ? '4px 12px 4px 4px' : '8px 12px', fontSize: 14, fontWeight: 600 }}>
    {img && <img src={img} alt="" width={44} height={33} style={{ objectFit: 'contain' }} />}
    {children}
  </span>
)
