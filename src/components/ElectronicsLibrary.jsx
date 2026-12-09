import WeaponWorkshop from './battle/WeaponWorkshop.jsx'
import { useState } from 'react'
import { ensureModels, isModelLoaded, hasModel, loadModel } from '../utils/modelLoader.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { surfaceMountManager, isSurfaceMountable, PART_DRAG_MIME } from '../managers/SurfaceMountManager.js'

// Transparent drag image: the 3D ghost in the viewport is the drag feedback.
const EMPTY_DRAG_IMAGE = typeof Image !== 'undefined' ? Object.assign(new Image(), {
  src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
}) : null

// ─────────────────────────────────────────────────────────────────────────────
// ElectronicsLibrary — the dedicated "Electronics" section of the right
// workspace. This is where electronics parts are CREATED (previously duplicated
// in the floating toolbox + Library). PRESENTATION ONLY: each part calls the
// same existing store action (sceneStore.addObject) the old UI used. Carries the
// `elec-*` tutorial anchors the guided coach spotlights.
// ─────────────────────────────────────────────────────────────────────────────

const CATEGORIES = [
  {
    key: 'mcu', label: 'MCUs', color: '#3b82f6', icon: '🧠', blurb: 'Controllers that run your code.',
    items: [
      { type: 'arduino', label: 'Arduino', icon: '🟢', desc: 'Microcontroller board', purpose: 'The programmable “brain”. Runs your code and controls everything wired to it.', usage: 'robot brains · automation · reading sensors' },
      { type: 'subo',    label: 'SUBO',    icon: '🟣', desc: 'ESP32 board (AtumX)', purpose: 'AtumX SUBO — an ESP32 board with an on-board 48-LED matrix, buzzer, 2 buttons and IO1–IO21 header pins. Programmed with the official Subo library.', usage: 'robotics · 48-LED matrix · buzzer · buttons · motor expansion' },
      { type: 'esp32',   label: 'ESP32',   icon: '🔵', desc: 'ESP32 DevKit V1', purpose: 'ESP32-WROOM-32 on the 30-pin DevKit V1 header. 3.3 V logic, 12-bit analog inputs, LEDC PWM on any output pin, plus simulated Wi-Fi and BLE. Programmed with the Arduino-ESP32 API.', usage: 'Wi-Fi · Bluetooth · sensors · motors · more GPIO than an Uno' },
    ],
  },
  {
    key: 'sensors', label: 'Sensors', color: '#14b8a6', icon: '📡', blurb: 'Measure the world and report back.',
    items: [
      { type: 'ultrasonic',   label: 'Ultrasonic',   icon: '📡', desc: 'HC-SR04 distance', purpose: 'Measures distance.', usage: 'obstacle avoidance · range finding' },
      { type: 'ir_sensor',    label: 'IR Sensor',    icon: '👁', desc: 'Obstacle detect',  purpose: 'Detects nearby obstacles.', usage: 'line following · edge/obstacle detection' },
      { type: 'gas_sensor',   label: 'Gas Sensor',   icon: '💨', desc: 'MQ combustible',    purpose: 'Detects combustible gases.', usage: 'gas-leak alarms · air quality' },
      { type: 'color_sensor', label: 'Color Sensor', icon: '🎨', desc: 'TCS3200 RGB',       purpose: 'Detects the dominant reflected colour.', usage: 'colour sorting · line following' },
      { type: 'ldr_sensor',   label: 'LDR Sensor',   icon: '🔆', desc: 'Light level',       purpose: 'Measures ambient light intensity.', usage: 'auto night-lights · light following' },
      { type: 'dht11',        label: 'DHT11',        icon: '🌡', desc: 'Temp + humidity',   purpose: 'Measures temperature and humidity.', usage: 'weather stations · climate logging' },
    ],
  },
  {
    key: 'displays', label: 'Displays', color: '#8b5cf6', icon: '📺', blurb: 'Show text and graphics.',
    items: [
      { type: 'oled', label: 'OLED', icon: '📺', desc: 'I²C 128×64', purpose: 'Displays text and graphics.', usage: 'readouts · menus · debugging' },
    ],
  },
  {
    key: 'actuators', label: 'Actuators', color: '#22c55e', icon: '⚙', blurb: 'Create movement, light or sound.',
    items: [
      { type: 'servo',    label: 'Servo Motor', icon: '🔩', desc: 'Angle control actuator', purpose: 'Rotates to a specified angle (0–180°).', usage: 'robot arms · steering · camera gimbals' },
      { type: 'motor_dc', label: 'DC Motor',    icon: '🔧', desc: 'Continuous rotation',     purpose: 'Spins continuously at a set speed.', usage: 'wheels · fans · propellers' },
      { type: 'motor_bo', label: 'BO Motor',    icon: '⚙',  desc: 'Geared drive motor',      purpose: 'A geared DC motor — high torque at low speed.', usage: 'driving robot wheels' },
      { type: 'led',      label: 'LED',         icon: '💡', desc: 'Light output',            purpose: 'A light you can switch on/off or dim from code.', usage: 'status indicators · signals' },
      { type: 'buzzer',   label: 'Buzzer',      icon: '🔔', desc: 'Tone output',            purpose: 'Plays tones and beeps from code.', usage: 'alarms · feedback · melodies' },
    ],
  },
  // The four guns (cannon, shotgun, rockets, flamethrower) were taken out of the
  // library. Robots already carrying one still load and fight; the battle
  // weapons are in "Battle Weapons" below.
]

const SOON = [
  { key: 'power', label: 'Power',         icon: '🔋', note: 'Batteries · supplies · regulators — coming soon.' },
  { key: 'comms', label: 'Communication', icon: '📶', note: 'WiFi · Bluetooth · RF — coming soon.' },
]

export default function ElectronicsLibrary() {
  const addObject = useSceneStore((s) => s.addObject)
  const { snapshot } = useHistory()
  const [openCats, setOpenCats] = useState({ mcu: true, sensors: true, displays: true, actuators: true, weapons: true })
  // Collapsed by default: twelve thumbnails are a lot of pictures to meet
  // before you have even looked for a motor.
  const [showWeapons, setShowWeapons] = useState(false)
  const toggleCat = (key) => setOpenCats((o) => ({ ...o, [key]: !o[key] }))
  // Models load on demand: fetch this part's GLB (usually already prefetched
  // on hover/idle) before creating it, so its pins anchor to the real board.
  const [loadingType, setLoadingType] = useState(null)

  // Mountable parts (weapons): a click starts a placement session - the part
  // follows the pointer over the viewport, snaps to robot surfaces, Q/E/Z/C
  // rotate it, a click confirms. Everything else is added as before. Either
  // way the model must be in hand first, or the part is placed with no mesh.
  const addPart = async (type) => {
    if (!isModelLoaded(type) && hasModel(type)) {
      setLoadingType(type)
      await ensureModels([type])
      setLoadingType(null)
    }
    if (isSurfaceMountable(type)) { surfaceMountManager.startPlacement(type); return }
    addObject(type); snapshot()
  }

  // Mountable parts (weapons) can also be DRAGGED onto a robot surface; the
  // viewport routes the drag to SurfaceMountManager. A click starts a
  // pointer placement session (see addPart).
  const dragProps = (type) => isSurfaceMountable(type) ? {
    draggable: true,
    onDragStart: (e) => {
      e.dataTransfer.setData(PART_DRAG_MIME, type)
      e.dataTransfer.effectAllowed = 'copy'
      if (EMPTY_DRAG_IMAGE) e.dataTransfer.setDragImage(EMPTY_DRAG_IMAGE, 0, 0)
      surfaceMountManager.prepare(type)
    },
    onDragEnd: () => surfaceMountManager.cancel(),
  } : {}

  return (
    <div className="flex flex-col h-full overflow-y-auto p-2">
      {/* The supplied battle weapons sit in the SAME library as everything else
          a robot is built from, as a collapsible section rather than a second
          parallel parts browser. */}
      <div id="battle-weapons" data-tour="battle-weapons" className="mb-2">
        <button onClick={() => setShowWeapons(v => !v)} aria-expanded={showWeapons}
          data-testid="battle-weapons-toggle"
          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg border transition-colors"
          style={{ borderColor: 'rgb(var(--a-600) / 0.5)', background: 'rgb(var(--a-500) / 0.08)' }}>
          <span className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'rgb(var(--a-400))' }}>
            ⚔ Battle Weapons — 12 designs
          </span>
          <span className="text-[10px]" style={{ color: 'rgb(var(--g-500))' }}>{showWeapons ? '▾' : '▸'}</span>
        </button>
        {showWeapons && <div className="mt-2"><WeaponWorkshop /></div>}
      </div>

      <div className="text-[9px] text-orange-500 uppercase tracking-wider mb-1.5 font-semibold px-1">Electronics</div>
      <div className="space-y-1">
        {CATEGORIES.map((cat) => {
          const open = !!openCats[cat.key]
          return (
            // Each category carries its own colour (--cat) so the groups are told
            // apart at a glance: edge bar, tinted header, count and item hover.
            <div key={cat.key} className="elec-cat rounded-lg border border-gray-700/40 overflow-hidden bg-gray-800/40" style={{ '--cat': cat.color }}>
              <button
                onClick={() => toggleCat(cat.key)}
                aria-expanded={open}
                className="elec-cat-head w-full flex items-center gap-2 px-2.5 py-2 transition-colors"
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cat.color }} aria-hidden="true" />
                <span className="text-[12px] font-semibold" style={{ color: 'rgb(var(--g-200))' }}>{cat.label}</span>
                <span className="text-[10px] font-semibold" style={{ color: cat.color }}>{cat.items.length}</span>
                <span className="ml-auto text-[10px]" style={{ color: 'rgb(var(--g-500))' }}>{open ? '▾' : '▸'}</span>
              </button>
              {open && (
                <div className="px-1.5 pb-1.5">
                  {cat.blurb && <div className="text-[9px] mb-1 px-1" style={{ color: 'rgb(var(--g-500))' }}>{cat.blurb}</div>}
                  <div className="flex flex-col gap-1">
                    {cat.items.map(({ type, label, desc, purpose, usage }) => (
                      <button
                        key={type}
                        data-tour={`elec-${type}`}
                        onClick={() => addPart(type)}
                        onPointerEnter={() => { if (hasModel(type)) loadModel(type) }}
                        disabled={loadingType === type}
                        {...dragProps(type)}
                        title={`${label}\n${purpose}\nCommonly used for: ${usage}${isSurfaceMountable(type) ? '\nClick, then point at a robot surface (Q/E spin · Z/C tilt) and click to mount — or drag it onto the robot.' : ''}`}
                        className="elec-item group flex items-center gap-2.5 w-full px-2 py-1.5 rounded-lg bg-gray-800/70 border border-transparent transition-all duration-150 text-left"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12px] font-medium leading-tight truncate" style={{ color: 'rgb(var(--g-200))' }}>{label}</span>
                          <span className="block text-[10px] leading-tight truncate" style={{ color: 'rgb(var(--g-400))' }}>{desc}</span>
                        </span>
                        <span className={`text-[14px] ${loadingType === type ? 'opacity-100 animate-pulse' : 'opacity-0 group-hover:opacity-100'} transition-opacity shrink-0`} style={{ color: cat.color }}>{loadingType === type ? '…' : '＋'}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )
        })}

        {SOON.map((cat) => {
          const open = !!openCats[cat.key]
          return (
            <div key={cat.key} className="rounded-lg border border-gray-800/60 overflow-hidden bg-gray-900/40">
              <button
                onClick={() => toggleCat(cat.key)}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 hover:bg-gray-800/40 transition-colors"
                title={cat.note}
              >
                <span className="text-[11px] font-medium text-gray-500">{cat.label}</span>
                <span className="text-[9px] text-gray-600">(0)</span>
                <span className="ml-auto text-[8px] uppercase tracking-wider text-gray-600">soon</span>
              </button>
              {open && <div className="px-2.5 pb-2 text-[9px] text-gray-600 leading-snug">{cat.note}</div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
