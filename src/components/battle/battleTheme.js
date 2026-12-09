// The battle screens' own palette. Used only here; the editor keeps its theme.
export const B = {
  bg: '#101317', panel: '#191E24', raised: '#242B33', line: '#374151',
  orange: '#F97316', orangeLt: '#FB923C', teal: '#2DD4BF', text: '#F8FAFC', dim: '#B8C2CC',
}
export const btnStyle = (kind = 'plain') => ({
  padding: '11px 18px', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer',
  border: `1px solid ${kind === 'primary' ? B.orange : B.line}`,
  background: kind === 'primary' ? B.orange : B.raised,
  color: kind === 'primary' ? '#1A0B02' : B.text,
})
