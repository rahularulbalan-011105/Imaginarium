import { useSceneStore } from '../stores/sceneStore.js'
import { usePlacement, placeCardProps } from '../managers/placement.js'

// ─────────────────────────────────────────────────────────────────────────────
// MechanicalLibrary — the dedicated "Mechanical" section of the right workspace.
// Where mechanical parts are CREATED (moved out of the floating toolbox and the
// Library so there's no duplication). PRESENTATION ONLY: each part calls the
// same sceneStore.addObject action the old UI used.
// ─────────────────────────────────────────────────────────────────────────────

// `desc` is plain language for beginners; `thumb` = public/thumbs/<thumb>.webp,
// rendered from the real part (tools/thumbs/render-thumbs.cjs, keys mech_*).
const PARTS = [
  { type: 'wheel',  thumb: 'mech_wheel',  label: 'Robot Wheel', desc: 'Push it onto a motor. Bigger wheels go faster.' },
  // Mecanum: the Wheel part with rollers (utils/mecanum.js). Two hands, as sold:
  // a robot needs two A and two B, A on front-left + rear-right.
  { type: 'wheel', key: 'mecanum-A', thumb: 'mech_mecanum-A', label: 'Mecanum Wheel A', desc: 'Sideways-driving wheel. Use on the front-left and back-right.', overrides: { wheelStyle: 'mecanum', rollerHand: 'A', color: '#ffd23f', tyreColor: '#1c1d21' } },
  { type: 'wheel', key: 'mecanum-B', thumb: 'mech_mecanum-B', label: 'Mecanum Wheel B', desc: 'Sideways-driving wheel. Use on the front-right and back-left.', overrides: { wheelStyle: 'mecanum', rollerHand: 'B', color: '#ffd23f', tyreColor: '#1c1d21' } },
  { type: 'caster', thumb: 'mech_caster', label: 'Ball Caster', desc: 'A rolling ball that holds up the back of a 2-wheel robot.' },
  { type: 'gear',  thumb: 'mech_gear',  label: 'Spur Gear', desc: 'Put two side by side so one turns the other.' },
  { type: 'bolt',  thumb: 'mech_bolt',  label: 'Bolt',      desc: 'Holds parts together.' },
  { type: 'screw', thumb: 'mech_screw', label: 'Screw',     desc: 'Holds parts together.' },
  { type: 'star',  thumb: 'mech_star',  label: 'Star Knot', desc: 'Decoration.' },
]

const THUMB = (k) => `${import.meta.env.BASE_URL}thumbs/${k}.webp`

// Rendered as a section of Design → Library (it used to be its own tab).
export default function MechanicalLibrary({ query = '' }) {
  const addObject = useSceneStore((s) => s.addObject)
  const pendingKey = usePlacement((st) => st.pending?.key)

  const parts = PARTS.filter(p => !query || `${p.label} mechanical`.toLowerCase().includes(query))
  if (!parts.length) return null

  return (
    <section data-tour="lib-mechanical">
      <div className="ui-lib-head">Mechanical parts</div>
      {/* Same picture grid as Library and Electronics (was a text-only list). */}
      <div className="grid grid-cols-3 gap-0.5">
        {parts.map(({ type, key, thumb, label, desc, overrides }) => (
          <button
            key={key ?? type}
            {...placeCardProps({ key: `mech:${key ?? type}`, label: label.toLowerCase(), create: () => addObject(type, undefined, overrides) }, pendingKey)}
            title={`${label}: ${desc}\n\nClick, then click the grid to place it, or drag it onto the grid.`}
            className="ui-lib-card"
          >
            <span className="ui-lib-glyph"><img src={THUMB(thumb)} alt="" loading="lazy" draggable={false} /></span>
            <span className="ui-lib-label">{label}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
