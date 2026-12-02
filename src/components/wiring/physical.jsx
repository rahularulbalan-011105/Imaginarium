// ONE physical scale for the whole Workbench: every part is drawn at its real size, so an IR sensor looks
// as small next to an Arduino Uno as it really is (Tinkercad does the same).
//
//   PX_PER_CM = 54.7  →  an Uno (6.8 cm long, the app's own 3D model size) is 372 px wide.
//
// • PHYS_CM  : parts drawn from a 3D-model sprite — [width, height] in cm, measured from the app's own models
//              (the very same models the 3D view uses), after orienting them top-down.
// • PHYS_K   : parts drawn as hand-made SVG — the uniform factor that brings the drawing to its real size
//              (their 3D model size where one exists, else the datasheet size).
// Pin NAMES are never touched; only positions scale with the part.
export const PX_PER_CM = 54.7

export const PHYS_CM = {
  arduino:    [372 / PX_PER_CM, 264 / PX_PER_CM],      // 6.8 × 4.83 cm — the vector board is drawn at exactly this
  esp32:      [2.64, 5.1],
  ultrasonic: [4.5, 2.61],
  oled:       [2.68, 2.7],
  l298n:      [4.34, 4.32],
  pca9685:    [6.25, 2.54],
  uln2003:    [3.5, 3.2],
  gas_sensor: [1.68, 3.2],
  ir_sensor:  [0.91, 3.1],
  dht11:      [1.41, 2.8],
  motor_dc:   [3.5, 1.85],
}

export const PHYS_K = {
  led: 0.56, resistor: 0.37, capacitor: 0.53, diode: 0.44, transistor: 0.45, battery: 1.37, slideswitch: 0.6,
  pushbutton: 0.53, potentiometer: 0.78, breadboard: 1.06, buzzer: 0.97,
  motor_bo: 2.0, motor_enc: 2.09, stepper: 2.0, gripper: 2.6, tft28: 1.6, ldr_sensor: 1.17, color_sensor: 1.03,
}

/** Uniformly scale a shape ({w,h,pins,art,decor,bleed,knob}) by k. */
export function scaleShape(sh, k) {
  if (!k || k === 1) return sh
  return {
    ...sh,
    w: sh.w * k, h: sh.h * k,
    pins: sh.pins.map(q => ({ ...q, x: q.x * k, y: q.y * k })),
    art: <g transform={`scale(${k})`}>{sh.art}</g>,
    decor: sh.decor ? <g transform={`scale(${k})`}>{sh.decor}</g> : sh.decor,
    bleed: sh.bleed ? sh.bleed * k : sh.bleed,
    knob: sh.knob ? { y: sh.knob.y * k, w: sh.knob.w * k, h: sh.knob.h * k, x0: sh.knob.x0 * k, x1: sh.knob.x1 * k } : sh.knob,
  }
}

/** Smallest centre-to-centre distance between two terminals — used to size the terminal dots so dense parts stay clickable. */
export function minPinGap(pins) {
  let m = Infinity
  for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) {
    const d = Math.hypot(pins[i].x - pins[j].x, pins[i].y - pins[j].y)
    if (d > 0.5 && d < m) m = d
  }
  return m
}
