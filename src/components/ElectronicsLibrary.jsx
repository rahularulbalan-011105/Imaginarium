import { useState, useEffect, useMemo } from 'react'
import WeaponWorkshop from './battle/WeaponWorkshop.jsx'
import { ensureModels, isModelLoaded, hasModel, loadModel, modelKeyOf } from '../utils/modelLoader.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { usePlacement, placeCardProps } from '../managers/placement.js'
import { variantOverrides } from '../utils/componentVariants.js'
import { allParts, loadParts, partsLoaded } from '../parts/registry.js'
import { PART_CATEGORIES } from '../parts/definePart.js'
import Icon from './ui/IconClassic.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// ElectronicsLibrary — the dedicated "Electronics" section of the right
// workspace. This is where electronics parts are CREATED (previously duplicated
// in the floating toolbox + Library). PRESENTATION ONLY: each part calls the
// same existing store action (sceneStore.addObject) the old UI used. Carries the
// `elec-*` tutorial anchors the guided coach spotlights.
// ─────────────────────────────────────────────────────────────────────────────

export const CATEGORIES = [
  {
    key: 'mcu', label: 'Boards', color: '#3b82f6', icon: '🧠', blurb: 'The brain that runs your code.',
    items: [
      { type: 'arduino', label: 'Arduino', icon: '🟢', desc: 'Microcontroller board', purpose: 'The programmable “brain”. Runs your code and controls everything wired to it.', usage: 'robot brains · automation · reading sensors' },
      { type: 'subo',    label: 'SUBO',    icon: '🟣', desc: 'ESP32 board (AtumX)', purpose: 'AtumX SUBO — an ESP32 board with an on-board 48-LED matrix, buzzer, 2 buttons and IO1–IO21 header pins. Programmed with the official Subo library.', usage: 'robotics · 48-LED matrix · buzzer · buttons · motor expansion' },
      { type: 'esp32',   label: 'ESP32',   icon: '🔵', desc: 'ESP32 DevKit V1', purpose: 'ESP32-WROOM-32 on the 30-pin DevKit V1 header. 3.3 V logic, 12-bit analog inputs, LEDC PWM on any output pin, plus simulated Wi-Fi and BLE. Programmed with the Arduino-ESP32 API.', usage: 'Wi-Fi · Bluetooth · sensors · motors · more GPIO than an Uno' },
    ],
  },
  {
    key: 'sensors', label: 'Sensors', color: '#14b8a6', icon: '📡', blurb: 'Measure the world and report back.',
    items: [
      { type: 'ultrasonic',   label: 'Distance sensor', icon: '📡', desc: 'HC-SR04 ultrasonic', purpose: 'Measures distance.', usage: 'obstacle avoidance · range finding' },
      { type: 'ir_sensor',    label: 'IR sensor',    icon: '👁', desc: 'Obstacle / line detect',  purpose: 'Detects nearby obstacles.', usage: 'line following · edge/obstacle detection' },
      { type: 'gas_sensor',   label: 'Gas sensor',   icon: '💨', desc: 'MQ combustible',    purpose: 'Detects combustible gases.', usage: 'gas-leak alarms · air quality' },
      { type: 'color_sensor', label: 'Colour sensor', icon: '🎨', desc: 'TCS3200 RGB',       purpose: 'Detects the dominant reflected colour.', usage: 'colour sorting · line following' },
      { type: 'ldr_sensor',   label: 'Light sensor', icon: '🔆', desc: 'LDR light level',       purpose: 'Measures ambient light intensity.', usage: 'auto night-lights · light following' },
      { type: 'dht11',        label: 'Temp & humidity', icon: '🌡', desc: 'DHT11',   purpose: 'Measures temperature and humidity.', usage: 'weather stations · climate logging' },
      { type: 'pir_sensor',    label: 'PIR motion sensor',     icon: '🚶', desc: 'HC-SR501 motion',     purpose: 'Detects people and animals moving in front of its dome (up to ~7 m, 110°). OUT goes HIGH when it sees motion and stays HIGH for a few seconds. Wire VCC → 5V, GND → GND, OUT → a digital pin.', usage: 'burglar alarms · auto lights · people counters' },
      { type: 'flame_sensor',  label: 'Flame sensor',   icon: '🔥', desc: 'IR flame · LM393',    purpose: 'Sees the infrared light of a flame. DO goes LOW when a flame is detected; AO gives the strength (lower = stronger flame).', usage: 'fire alarms · fire-fighting robots' },
      { type: 'soil_moisture', label: 'Soil moisture',  icon: '🌱', desc: 'YL-69 probe + YL-38', purpose: 'Push the fork into soil to measure how wet it is. AO ≈ 1023 when dry and drops as the soil gets wetter; DO goes LOW when wetter than the trim-pot threshold.', usage: 'plant watering · garden monitors' },
      { type: 'rain_sensor',   label: 'Rain sensor',    icon: '🌧', desc: 'FC-37 rain plate',    purpose: 'Water drops on the plate bridge its comb. AO falls as it gets wetter; DO goes LOW when rain is detected.', usage: 'weather stations · auto wipers · window closers' },
      { type: 'sound_sensor',  label: 'Sound sensor',   icon: '🎤', desc: 'KY-038 microphone',   purpose: 'An electret microphone with an amplifier. AO is the sound wave (≈512 when quiet, swings with loudness); DO goes HIGH on a loud sound like a clap.', usage: 'clap switches · noise meters' },
      { type: 'touch_sensor',  label: 'Touch sensor',   icon: '👆', desc: 'TTP223 capacitive',   purpose: 'A capacitive touch pad: OUT goes HIGH while a finger touches it, LOW otherwise. No moving parts.', usage: 'touch buttons · lamps · menus' },
      { type: 'bmp280',        label: 'Pressure sensor', icon: '🎈', desc: 'BMP280 · I²C',       purpose: 'Measures air pressure and temperature; altitude is worked out from the pressure. Wire SDA/SCL to the board’s I²C pins. Address 0x76 (SDO → VCC for 0x77). Use the Adafruit_BMP280 library.', usage: 'altimeters · weather stations · drones' },
      { type: 'accelerometer', label: 'Accelerometer',  icon: '📐', desc: 'MPU6050 · I²C',       purpose: 'Measures acceleration on X, Y and Z (gravity included), so it knows how it is tilted. A GY-521 board at 0x68 on I²C. Use the MPU6050_light library: getAccX/Y/Z() and getAngleX/Y().', usage: 'tilt sensing · self-balancing robots · step counters' },
      { type: 'gyroscope',     label: 'Gyroscope',      icon: '🌀', desc: 'MPU6050 · I²C',       purpose: 'Measures how fast it is rotating around X, Y and Z in °/s. The same GY-521 board as the accelerometer, read with getGyroX/Y/Z() from the MPU6050_light library.', usage: 'turn measurement · balancing · drone stabilising' },
      { type: 'hall_sensor',   label: 'Hall sensor',    icon: '🧲', desc: 'A3144 magnetic',      purpose: 'Detects a magnet’s south pole near the sensor face. OUT goes LOW when a magnet is close, HIGH otherwise.', usage: 'wheel-speed counting · door switches · limit switches' },
    ],
  },
  {
    key: 'displays', label: 'Displays', color: '#8b5cf6', icon: '📺', blurb: 'Show text and graphics.',
    items: [
      { type: 'oled', label: 'OLED screen', icon: '📺', desc: 'I²C 128×64', purpose: 'Displays text and graphics.', usage: 'readouts · menus · debugging' },
      { type: 'tft28', label: 'Touch screen', icon: '🖥', desc: 'SPI 240×320 · capacitive touch', purpose: 'Waveshare 2.8inch colour TFT with a capacitive touch panel. The screen (ST7789) talks SPI: MOSI, SCLK, LCD_CS, LCD_DC, LCD_RST, plus LCD_BL for backlight brightness. The touch chip (CST328) talks I2C on TP_SDA / TP_SCL, with TP_INT and TP_RST. Runs on 3.3 V or 5 V. MISO is not connected on this module.', usage: 'touch menus · dashboards · images' },
    ],
  },
  {
    key: 'actuators', label: 'Motors & outputs', color: '#22c55e', icon: '⚙', blurb: 'Create movement, light or sound.',
    items: [
      { type: 'servo',    label: 'Servo', spec: '2.2 kg·cm', icon: '🔩', desc: 'Angle control actuator', purpose: 'Rotates to a specified angle (0–180°).', usage: 'robot arms · steering · camera gimbals' },
      // Variant: a `servo` with the SG90's size, mass and torque (utils/componentVariants.js).
      { type: 'servo', variant: 'sg90', label: 'Micro servo', spec: '1.8 kg·cm', icon: '🔩', desc: 'Small · 9 g · 1.8 kg·cm', purpose: 'The classic blue micro servo. Light and cheap but weak — fine for small arms and grippers, too weak for walking-robot legs.', usage: 'pan/tilt · small grippers · flaps' },
      { type: 'servo', variant: 'mg996r', label: 'Strong servo', spec: '11 kg·cm', icon: '🔩', desc: 'Metal gear · 55 g · 11 kg·cm', purpose: 'A standard-size metal-gear servo, about 6× stronger than an SG90. The usual choice for robot-arm joints and small walking-robot legs.', usage: 'robot arms · quadruped legs · steering' },
      { type: 'servo', variant: 'ds3218', label: 'Extra-strong servo', spec: '21 kg·cm', icon: '🔩', desc: 'High torque · 60 g · 21 kg·cm', purpose: 'A high-torque digital servo, about twice as strong as an MG996R. For heavy legs and arm shoulders that carry the most load.', usage: 'heavy legs · arm shoulders · lifting' },
      { type: 'servo', variant: 'ds3235', label: 'Super-strong servo', spec: '35 kg·cm', icon: '🔩', desc: 'High torque · 66 g · 35 kg·cm', purpose: 'The strongest standard-size servo here, about 1.7× a DS3218. For humanoid hips, knees and ankles that carry the whole robot.', usage: 'humanoid legs · big arms · heavy lifting' },
      { type: 'motor_dc', label: 'DC motor',    icon: '🔧', desc: 'Continuous rotation',     purpose: 'Spins continuously at a set speed.', usage: 'wheels · fans · propellers' },
      { type: 'motor_bo', label: 'Wheel motor', icon: '⚙',  desc: 'BO geared motor',      purpose: 'A geared DC motor — high torque at low speed.', usage: 'driving robot wheels' },
      // Gear motors — variants of the BO / encoder motor (utils/componentVariants.js).
      { type: 'motor_bo', variant: 'n20', label: 'N20 gear motor', icon: '⚙', desc: 'Compact · Low speed · High torque', purpose: 'A tiny 12 mm metal-gearbox motor with a 3 mm D-shaft. Slow and strong for its size. Drive it like any DC motor: + and − to a motor driver (or a pin for testing).', usage: 'mini robots · small wheels · locks · pointers' },
      { type: 'motor_bo', variant: 'tt', label: 'TT gear motor', icon: '⚙', desc: 'Plastic gearbox · 3–6V · Robot drive', purpose: 'The yellow TT motor (1:48 plastic gearbox, 3–6 V) found in most robot-car kits, at its real 70 mm size. Shafts on both sides take the standard 65 mm wheels.', usage: '2WD / 4WD robot cars · line followers' },
      { type: 'motor_bo', variant: 'metal_gear', label: 'Metal gear motor', icon: '⚙', desc: 'Metal gearbox · High torque · Durable', purpose: 'A JGA25-370 motor: Ø25 mm steel gearbox and a 4 mm D-shaft. Much tougher than plastic gearboxes, for heavier robots. Mounts with two M3 screws on its front face.', usage: 'heavier robots · arms · conveyors' },
      { type: 'motor_enc', variant: 'n20_enc', label: 'N20 motor + encoder', icon: '🎯', desc: 'Hall encoder · Speed feedback', purpose: 'An N20 micro gear motor with a magnetic Hall encoder on its back. The 6-pin connector carries the motor (M1, M2), the encoder supply (VCC, GND) and its A/B outputs; count A/B with attachInterrupt() or the Encoder library to measure speed.', usage: 'small robots with speed control · PID' },
      { type: 'motor_enc', variant: 'tt_enc', label: 'TT motor + encoder', icon: '🎯', desc: 'Encoder · Wheel control', purpose: 'The TT gear motor with a Hall encoder board on its rear shaft, at its real size. A and B pulse 11 times per motor turn (528 per wheel turn on the 1:48 gearbox).', usage: 'exact distances · matching wheel speeds' },
      { type: 'motor_enc', variant: 'metal_gear_enc', label: 'Metal gear motor + encoder', icon: '🎯', desc: 'Quadrature encoder · Position feedback', purpose: 'A JGA25-370 metal gear motor with a quadrature Hall encoder (11 pulses per motor turn) on the back. Its connector order is M1 GND C1 C2 VCC M2 — C1/C2 are the A/B outputs.', usage: 'position control · odometry · robot arms' },
      { type: 'motor_enc', label: 'Motor + encoder', icon: '🎯', desc: 'TT gear motor + Hall encoder', purpose: 'A yellow TT gear motor with a magnetic encoder on its back. Besides turning, it reports how far and how fast it really turned: two outputs, A and B, pulse 11 times per motor turn (528 per wheel turn on the 1:48 gearbox). Count them with attachInterrupt() or the Encoder library.', usage: 'exact distances · matching wheel speeds · PID speed control' },
      // Its own type (not a servo variant): wired + coded like a servo, but it is a
      // drive MOTOR — write() sets speed (utils/continuousServo.js).
      { type: 'servo_cr', variant: 'fs90r', label: '360° servo', icon: '🔄', desc: 'Continuous rotation · 110 RPM', purpose: 'Looks and wires like a micro servo, but spins all the way round. write(90) stops it; towards 180 it spins faster one way, towards 0 the other way. Put a wheel on its horn and it drives a robot — no motor driver needed.', usage: 'small wheeled robots · turntables · winches' },
      { type: 'gripper', label: 'Gripper claw', icon: '🦾', desc: 'Claw · picks up parts', purpose: 'A parallel claw driven by one micro servo. write(0) opens it fully, write(180) closes it. It closes until the pads touch a part, and holds the part if the squeeze is strong enough for its weight. Mark the part as a Loose object first; mount the claw on an arm servo to lift things.', usage: 'robot arms · pick-and-place · sorting' },
      { type: 'stepper',  label: 'Stepper motor', icon: '🌀', desc: 'Exact steps · 2048 / turn', purpose: 'A geared stepper motor: it turns in exact steps instead of spinning freely, so code can move it to a precise angle and back. Needs a ULN2003 driver (Motor Drivers). Slow — about 15 RPM at most — but strong and accurate.', usage: 'turntables · pointers · camera sliders · clocks' },
      { type: 'led',      label: 'LED',         icon: '💡', desc: 'Light output',            purpose: 'A light you can switch on/off or dim from code.', usage: 'status indicators · signals' },
      { type: 'buzzer',   label: 'Buzzer',      icon: '🔔', desc: 'Tone output',            purpose: 'Plays tones and beeps from code.', usage: 'alarms · feedback · melodies' },
    ],
  },
  {
    key: 'drivers', label: 'Motor Drivers', color: '#f59e0b', icon: '🎛', blurb: 'Sit between the board and the motors.',
    items: [
      { type: 'l298n', label: 'Motor driver', icon: '🎛', desc: 'L298N · 2 motors', purpose: 'Lets the board drive two DC motors forwards and backwards with speed control. IN1/IN2 set motor A’s direction, ENA its speed (IN3/IN4 + ENB for motor B). Its GND must connect to the board’s GND. Motor power on 12V is assumed — battery parts are coming soon. Loses ≈2 V, so motors run ≈73 % as fast as wired straight to the battery.', usage: 'wheeled robots · reversing motors · speed control' },
      { type: 'pca9685', label: 'Servo driver', icon: '🎚', desc: 'PCA9685 · 16 servos', purpose: 'Runs up to 16 servos from just two board pins (SDA and SCL). The board tells the chip each channel’s pulse width over I2C and the chip keeps making the pulses, so the board is free for other work. Several boards can share the bus at different addresses.', usage: 'hexapods & quadrupeds · robot arms · animatronics' },
      { type: 'uln2003', label: 'Stepper driver', icon: '🟩', desc: 'ULN2003 · 4 coils', purpose: 'Drives a 28BYJ-48 stepper: IN1–IN4 from the board switch the four coils, and the LEDs A–D show which coils are on. Plug the stepper into its socket, then wire VCC → 5V and GND → GND. Program it with the Stepper library.', usage: 'stepper motors · precise rotation' },
    ],
  },
]
// Weapon parts (weapon_*) are no longer offered here. Their code stays, so
// projects that already have them still open.

// Sections not offered in the library. The parts themselves still exist, so
// projects that already use them open and simulate as before.
const HIDDEN_CATEGORIES = new Set(['basic', 'input', 'ics'])

// Catalogue parts (src/parts) join the built-in sections by key; new keys get
// their own section, in PART_CATEGORIES order.
function mergedCategories() {
  const cats = CATEGORIES.map(c => ({ ...c, items: [...c.items] }))
  for (const p of allParts()) {
    if (HIDDEN_CATEGORIES.has(p.category)) continue
    let cat = cats.find(c => c.key === p.category)
    if (!cat) {
      const meta = PART_CATEGORIES.find(c => c.key === p.category)
      cat = { key: p.category, label: meta.label, color: meta.color, blurb: meta.blurb, items: [] }
      cats.push(cat)
    }
    cat.items.push({ type: p.type, label: p.label, icon: p.icon ?? '◆', desc: p.desc, purpose: p.purpose, usage: p.usage ?? '', tinkercad: p.tinkercad })
  }
  const order = PART_CATEGORIES.map(c => c.key)
  return cats.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
}
const matches = (item, q) => !q || [item.label, item.desc, item.type, item.tinkercad, item.usage].some(t => t && t.toLowerCase().includes(q))

const SOON = [
  { key: 'power', label: 'Power',         note: 'Batteries, supplies and regulators are coming soon.' },
  { key: 'comms', label: 'Communication', note: 'Wi-Fi, Bluetooth and radio modules are coming soon.' },
]


const THUMB = (type) => `${import.meta.env.BASE_URL}thumbs/${type}.webp`

// A part's picture, rendered from its real 3D model (tools/thumbs). Parts with
// no picture yet get a plain lettered tile instead of a broken image.
function PartThumb({ type, variant, label }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="ui-lib-tile">{label.replace(/[^A-Za-z0-9 ]/g, '').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}</span>
  return <img src={THUMB(variant ?? type)} alt={`${label} component`} loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />
}

export default function ElectronicsLibrary() {
  const addObject = useSceneStore((s) => s.addObject)
  // The catalogue is a lazy chunk (registry.loadParts): re-render once it lands.
  const [ready, setReady] = useState(partsLoaded())
  useEffect(() => { if (!ready) loadParts().then(() => setReady(true)).catch(() => setReady(true)) }, [ready])
  const ALL_CATEGORIES = useMemo(() => mergedCategories(), [ready])
  const [cat, setCat] = useState('all')
  // Collapsed by default: twelve thumbnails are a lot to meet before you have looked for a motor.
  const [showWeapons, setShowWeapons] = useState(false)
  const [query, setQuery] = useState('')
  // Click picks the part up; a click on the grid places it (managers/placement.js).
  // Models load on demand: the GLB starts loading when the part is picked up and
  // is awaited before creating it, so its pins anchor to the real board.
  const pendingKey = usePlacement((s) => s.pending?.key)
  const partCard = (type, variant, label) => {
    const mk = modelKeyOf(type)          // e.g. a continuous servo is drawn with servo.glb
    return placeCardProps({
      key: `elec:${variant ?? type}`, label,
      prepare: () => { if (hasModel(mk)) loadModel(mk) },
      create: async () => {
        if (!isModelLoaded(mk) && hasModel(mk)) await ensureModels([mk])
        const overrides = variant ? variantOverrides(variant, useSceneStore.getState().objects) : undefined
        return addObject(type, undefined, overrides)
      },
    }, pendingKey)
  }

  const q = query.trim().toLowerCase()
  const groups = ALL_CATEGORIES
    .filter((c) => cat === 'all' || c.key === cat)
    .map((c) => ({ ...c, items: c.items.filter((it) => matches(it, q)) }))
    .filter((c) => c.items.length)

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-3 pt-3 pb-2 flex flex-col gap-2 shrink-0" style={{ borderBottom: '1px solid rgb(var(--g-700))' }}>
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Part category"
          className="h-8 px-2 rounded-md text-[13px] font-medium focus:outline-none"
          style={{ background: 'rgb(var(--g-900))', border: '1px solid rgb(var(--g-600))' }}>
          <option value="all">All parts</option>
          {ALL_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <label className="flex items-center gap-2 h-8 px-2 rounded-md" style={{ background: 'rgb(var(--g-800))', border: '1px solid rgb(var(--g-700))' }}>
          <Icon name="search" size={14} style={{ color: 'rgb(var(--g-500))' }} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search parts (e.g. resistor, 555, LCD)"
            aria-label="Search parts" data-tour="elec-search" className="flex-1 min-w-0 bg-transparent text-[13px] focus:outline-none" />
        </label>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-4">
        {/* The battle weapons sit in the same library as every other part. */}
        <div id="battle-weapons" data-tour="battle-weapons" className="mt-2 mb-2">
          <button onClick={() => setShowWeapons(v => !v)} aria-expanded={showWeapons}
            data-testid="battle-weapons-toggle"
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg border transition-colors"
            style={{ borderColor: 'rgb(var(--a-600) / 0.5)', background: 'rgb(var(--a-500) / 0.08)' }}>
            <span className="text-[12px] font-semibold" style={{ color: 'rgb(var(--a-400))' }}>⚔ Battle Weapons: 12 designs</span>
            <span className="text-[11px]" style={{ color: 'rgb(var(--g-500))' }}>{showWeapons ? '▾' : '▸'}</span>
          </button>
          {showWeapons && <div className="mt-2"><WeaponWorkshop /></div>}
        </div>
        {groups.map((g) => (
          <section key={g.key}>
            <div className="ui-lib-head">{g.label}</div>
            <div className="grid grid-cols-3 gap-0.5">
              {g.items.map(({ type, variant, label, spec, desc, purpose, usage }) => {
                const key = variant ?? type
                return (
                  <button
                    key={key}
                    data-tour={`elec-${key}`}
                    {...partCard(type, variant, label)}
                    onPointerEnter={() => { const mk = modelKeyOf(type); if (hasModel(mk)) loadModel(mk) }}
                    title={`${label} (${desc})\n${purpose}\nUsed for: ${usage}\n\nClick, then click the grid to place it, or drag it onto the grid.`}
                    className="ui-lib-card"
                  >
                    <span className="ui-lib-glyph"><PartThumb type={type} variant={variant} label={label} /></span>
                    <span className="ui-lib-label">{label}</span>
                    {spec && <span className="ui-lib-spec">{spec}</span>}
                  </button>
                )
              })}
            </div>
          </section>
        ))}
        {(
          <div className="mt-4 px-2 flex flex-col gap-1">
            {SOON.map((c) => (
              <div key={c.key} className="text-[12px]" style={{ color: 'rgb(var(--g-500))' }}>
                <span className="font-medium" style={{ color: 'rgb(var(--g-400))' }}>{c.label}:</span> {c.note}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
