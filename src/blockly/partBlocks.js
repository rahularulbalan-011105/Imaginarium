import { arduinoGenerator } from './arduinoGenerator.js'
import { BLOCK_COLOURS, trixCategory } from './trixTheme.js'

// ──────────────────────────────────────────────────────────────────────────
// Blocks for every part in the Electronics library, plus the extra
// logic / condition / math / timing blocks a beginner needs.
//
// Each block = a JSON definition + a C++ generator that emits ONLY code the
// in-browser simulator already runs (the same calls as each part's example
// sketch in utils/*.js — Servo, Stepper.h, Adafruit_PWMServoDriver,
// Adafruit_SSD1306, pulseIn, tone, Encoder, IMU, walk/turn…), so a block
// program also reads as normal Arduino code in the C++ tab.
// Helpers that need one-time setup (OLED begin, PCA9685 begin…) initialise
// themselves on first use, so no block depends on another being in setup().
// ──────────────────────────────────────────────────────────────────────────

const pin = (name = 'PIN', def = 13) => ({ type: 'field_number', name, value: def, min: 0, max: 48, precision: 1 })
const num = (name, check = 'Number') => ({ type: 'input_value', name, check })
const stmt = { previousStatement: null, nextStatement: null, inputsInline: true }
const C = BLOCK_COLOURS

const Order = { ATOMIC: 0, UNARY: 4, MULTIPLICATIVE: 5, ADDITIVE: 6, RELATIONAL: 7, EQUALITY: 7, LOGICAL_AND: 9, CONDITIONAL: 11, NONE: 99 }
const G = arduinoGenerator.forBlock
const v = (gen, block, name, fallback = '0', order = Order.NONE) => gen.valueToCode(block, name, order) || fallback

// Common notes for the buzzer (Hz).
const NOTES = [['C4', '262'], ['D4', '294'], ['E4', '330'], ['F4', '349'], ['G4', '392'], ['A4', '440'], ['B4', '494'], ['C5', '523'], ['D5', '587'], ['E5', '659']]

// ── Block definitions ────────────────────────────────────────────────────────
export const PART_BLOCKS = [
  // Motors ───────────────────────────────────────────────────────────────────
  { type: 'part_motor_speed', message0: 'motor on pin %1 speed %2', args0: [pin('PIN', 5), num('SPEED')], ...stmt, colour: C.motors,
    tooltip: 'DC / BO motor speed, 0 (stop) to 255 (full). Uses analogWrite on a PWM pin (~).' },
  { type: 'part_car_drive', message0: 'car %1 speed %2 left pins %3 %4 right pins %5 %6',
    args0: [{ type: 'field_dropdown', name: 'DIR', options: [['forward', 'F'], ['backward', 'B'], ['turn left', 'L'], ['turn right', 'R'], ['stop', 'S']] }, num('SPEED'), pin('L1', 5), pin('L2', 6), pin('R1', 10), pin('R2', 11)], ...stmt, colour: C.motors,
    tooltip: 'Drives a two-side robot car, speed 0 to 255. The pins go to IN1, IN2 (left) and IN3, IN4 (right) on the motor driver. The ready-made cars use 5, 6, 10, 11.' },
  { type: 'part_motor_driver', message0: 'motor on driver pins %1 %2 %3 speed %4',
    args0: [pin('A', 5), pin('B', 6), { type: 'field_dropdown', name: 'DIR', options: [['forward', 'F'], ['backward', 'B'], ['stop', 'S']] }, num('SPEED')], ...stmt, colour: C.motors,
    tooltip: 'One motor through a motor driver, both ways. The pins go to IN1 and IN2 (or IN3 and IN4). Speed 0 to 255.' },
  { type: 'part_l298n_drive', message0: 'L298N drive  left %1  right %2', args0: [num('LEFT'), num('RIGHT')], ...stmt, colour: C.motors,
    tooltip: 'Both motors through an L298N driver: -255 (full reverse) to 255 (full forward). Pins: ENA 5, IN1 7, IN2 8, ENB 6, IN3 9, IN4 10.' },
  { type: 'part_l298n_stop', message0: 'L298N stop both motors', ...stmt, colour: C.motors, tooltip: 'Stops both motors on the L298N driver.' },
  { type: 'part_stepper_speed', message0: 'stepper on pins %1 %2 %3 %4 speed %5 RPM', args0: [pin('IN1', 8), pin('IN2', 9), pin('IN3', 10), pin('IN4', 11), num('RPM')], ...stmt, colour: C.motors,
    tooltip: '28BYJ-48 stepper through a ULN2003 board (IN1–IN4). The 28BYJ-48 tops out near 15 RPM.' },
  { type: 'part_stepper_turn', message0: 'stepper turn %1 degrees', args0: [num('DEG')], ...stmt, colour: C.motors,
    tooltip: 'Turns the stepper by this many degrees (negative = backwards). Waits until the turn is done.' },
  { type: 'part_encoder_count', message0: 'encoder count on pins A %1 B %2', args0: [pin('A', 2), pin('B', 4)], output: 'Number', inputsInline: true, colour: C.motors,
    tooltip: 'Counts of the Hall encoder on a TT motor (pin A should be 2 or 3).' },
  { type: 'part_encoder_reset', message0: 'reset encoder on pins A %1 B %2', args0: [pin('A', 2), pin('B', 4)], ...stmt, colour: C.motors,
    tooltip: 'Sets the encoder count back to 0.' },

  // Servos ───────────────────────────────────────────────────────────────────
  { type: 'part_servo_cr_drive', message0: '360° servo on pin %1 speed %2', args0: [pin('PIN', 9), num('SPEED')], ...stmt, colour: C.servo,
    tooltip: 'Continuous-rotation servo: -100 (full backwards) … 0 (stop) … 100 (full forwards).' },
  { type: 'part_gripper', message0: 'claw on pin %1 %2', args0: [pin('PIN', 9), { type: 'field_dropdown', name: 'STATE', options: [['open', 'OPEN'], ['close', 'CLOSE']] }], ...stmt, colour: C.servo,
    tooltip: 'Opens or closes the servo claw (gripper).' },
  { type: 'part_pca_servo', message0: 'PCA9685 servo channel %1 angle %2', args0: [{ type: 'field_number', name: 'CH', value: 0, min: 0, max: 15, precision: 1 }, num('ANGLE')], ...stmt, colour: C.servo,
    tooltip: 'Moves a servo plugged into the 16-channel PCA9685 board (channel 0–15) to 0–180°.' },

  // Sensors ──────────────────────────────────────────────────────────────────
  { type: 'part_ultrasonic_cm', message0: 'distance (cm)  TRIG %1  ECHO %2', args0: [pin('TRIG', 9), pin('ECHO', 10)], output: 'Number', inputsInline: true, colour: C.sensor,
    tooltip: 'HC-SR04 ultrasonic distance sensor, in centimetres.' },
  { type: 'part_ir_sees', message0: 'IR sensor on pin %1 sees something', args0: [pin('PIN', 2)], output: 'Boolean', colour: C.sensor,
    tooltip: 'True when the IR sensor detects an object close in front of it.' },
  { type: 'part_gas_level', message0: 'gas level on pin %1', args0: [pin('PIN', 0)], output: 'Number', colour: C.sensor,
    tooltip: 'MQ gas sensor analog reading, 0 (clean air) to 1023. Pin 0 means A0.' },
  { type: 'part_imu_tilt', message0: 'robot tilt %1', args0: [{ type: 'field_dropdown', name: 'AXIS', options: [['roll (side)', 'Roll'], ['pitch (front/back)', 'Pitch'], ['yaw (turn)', 'Yaw']] }], output: 'Number', colour: C.sensor,
    tooltip: 'Tilt angle in degrees from the robot’s IMU (motion sensor).' },

  { type: 'part_color_is', message0: 'colour sensor on pin %1 sees %2', args0: [pin('PIN', 8), { type: 'field_dropdown', name: 'COLOR', options: ['Red', 'Green', 'Blue', 'Yellow', 'Orange', 'White', 'Black'].map((c) => [c.toLowerCase(), c]) }], output: 'Boolean', colour: C.sensor,
    tooltip: 'True when the colour sensor (OUT on this pin) sees this colour.' },

  // Lights & sound ───────────────────────────────────────────────────────────
  { type: 'part_led_set', message0: 'LED on pin %1 %2', args0: [pin('PIN', 13), { type: 'field_dropdown', name: 'STATE', options: [['on', 'HIGH'], ['off', 'LOW']] }], ...stmt, colour: C.lights,
    tooltip: 'Turns an LED on or off.' },
  { type: 'part_led_brightness', message0: 'LED on pin %1 brightness %2', args0: [pin('PIN', 9), num('LEVEL')], ...stmt, colour: C.lights,
    tooltip: 'LED brightness, 0 (off) to 255 (full). Needs a PWM pin (~).' },
  { type: 'part_buzzer_tone', message0: 'buzzer on pin %1 play %2 Hz for %3 ms', args0: [pin('PIN', 8), num('FREQ'), num('MS')], ...stmt, colour: C.lights,
    tooltip: 'Plays a tone on the buzzer, then carries on.' },
  { type: 'part_buzzer_note', message0: 'buzzer on pin %1 play note %2 for %3 ms', args0: [pin('PIN', 8), { type: 'field_dropdown', name: 'NOTE', options: NOTES }, num('MS')], ...stmt, colour: C.lights,
    tooltip: 'Plays a musical note on the buzzer.' },
  { type: 'part_buzzer_off', message0: 'buzzer on pin %1 off', args0: [pin('PIN', 8)], ...stmt, colour: C.lights, tooltip: 'Stops the buzzer.' },

  // Screen (OLED) ────────────────────────────────────────────────────────────
  { type: 'part_oled_clear', message0: 'screen clear', ...stmt, colour: C.display, tooltip: 'Clears the OLED screen. Use “screen show” to update it.' },
  { type: 'part_oled_text', message0: 'screen write %1 on line %2 size %3', args0: [num('TEXT', null), { type: 'field_number', name: 'LINE', value: 0, min: 0, max: 7, precision: 1 }, { type: 'field_dropdown', name: 'SIZE', options: [['small', '1'], ['big', '2']] }], ...stmt, colour: C.display,
    tooltip: 'Writes text or a number on the OLED (line 0 is the top). Use “screen show” to update it.' },
  { type: 'part_oled_show', message0: 'screen show', ...stmt, colour: C.display, tooltip: 'Sends everything you drew to the OLED screen.' },

  // SUBO ─────────────────────────────────────────────────────────────────────
  { type: 'subo_button', message0: 'SUBO %1 button is pressed', args0: [{ type: 'field_dropdown', name: 'BTN', options: [['left', 'SUBO_BUTTONL'], ['right', 'SUBO_BUTTONR']] }], output: 'Boolean', colour: C.subo,
    tooltip: 'True while this button on the SUBO board is held.' },

  // Walking robot ────────────────────────────────────────────────────────────
  { type: 'part_walk', message0: 'walk at speed %1', args0: [num('SPEED')], ...stmt, colour: C.robot,
    tooltip: 'Legged robot: walk forward (negative = backwards). 0 = stand still.' },
  { type: 'part_turn', message0: 'turn at rate %1', args0: [num('RATE')], ...stmt, colour: C.robot,
    tooltip: 'Legged robot: turn while walking (positive = left, negative = right).' },
  { type: 'part_stop_walking', message0: 'stop walking', ...stmt, colour: C.robot, tooltip: 'Legged robot: stop and stand.' },

  // Timing / logic / math extras ────────────────────────────────────────────
  { type: 'arduino_millis', message0: 'time since start (ms)', output: 'Number', colour: C.timing, tooltip: 'Milliseconds since the program started (millis()).' },
  { type: 'arduino_delay_seconds', message0: 'wait %1 seconds', args0: [num('S')], ...stmt, colour: C.timing, tooltip: 'Pauses the program for this many seconds.' },
  { type: 'logic_between', message0: '%1 is between %2 and %3', args0: [num('X'), num('LO'), num('HI')], output: 'Boolean', inputsInline: true, colour: C.logic,
    tooltip: 'True when the first number is between the other two (inclusive).' },
  { type: 'math_map_range', message0: 'map %1 from %2 – %3 to %4 – %5', args0: [num('X'), num('A'), num('B'), num('C'), num('D')], output: 'Number', inputsInline: true, colour: C.math,
    tooltip: 'Re-scales a number from one range to another (Arduino map()). e.g. a 0–1023 sensor to 0–255 brightness.' },
  { type: 'math_constrain_range', message0: 'keep %1 between %2 and %3', args0: [num('X'), num('LO'), num('HI')], output: 'Number', inputsInline: true, colour: C.math,
    tooltip: 'Limits a number to a range (Arduino constrain()).' },
]

// ── Generators ───────────────────────────────────────────────────────────────
const def = (gen, key, code) => { gen.definitions_[key] = code }
const ensureServoObj = (gen, p) => { gen.includes_.add('<Servo.h>'); def(gen, 'servo_pin' + p, `Servo servo_pin${p};`) }
const servoAttach = (p) => `if (!servo_pin${p}.attached()) servo_pin${p}.attach(${p});\n`

G['part_motor_speed'] = (b, gen) => { const p = b.getFieldValue('PIN'); return `pinMode(${p}, OUTPUT);\nanalogWrite(${p}, constrain(${v(gen, b, 'SPEED')}, 0, 255));\n` }

// PWM on the driver's IN pins sets speed and direction (its ENA / ENB jumpers stay on).
const DRIVE_HELPER = `// One motor: -255 (full backward) to 255 (full forward).
void driveMotor(int in1, int in2, int speed) {
  speed = constrain(speed, -255, 255);
  pinMode(in1, OUTPUT); pinMode(in2, OUTPUT);
  analogWrite(in1, speed > 0 ? speed : 0);
  analogWrite(in2, speed < 0 ? -speed : 0);
}`
G['part_car_drive'] = (b, gen) => {
  def(gen, 'drive_motor', DRIVE_HELPER)
  const s = v(gen, b, 'SPEED', '200'), dir = b.getFieldValue('DIR'), f = (n) => b.getFieldValue(n)
  const side = (sign) => (sign === 0 ? '0' : sign < 0 ? `-(${s})` : s)
  const [l, r] = { F: [1, 1], B: [-1, -1], L: [-1, 1], R: [1, -1] }[dir] ?? [0, 0]
  return `driveMotor(${f('L1')}, ${f('L2')}, ${side(l)});\ndriveMotor(${f('R1')}, ${f('R2')}, ${side(r)});\n`
}
G['part_motor_driver'] = (b, gen) => {
  def(gen, 'drive_motor', DRIVE_HELPER)
  const s = v(gen, b, 'SPEED', '200'), dir = b.getFieldValue('DIR')
  return `driveMotor(${b.getFieldValue('A')}, ${b.getFieldValue('B')}, ${dir === 'S' ? '0' : dir === 'B' ? `-(${s})` : s});\n`
}
G['part_color_is'] = (b, gen) => {
  const [read] = G['arduino_read_color'](b, gen)
  return [`(${read} == "${b.getFieldValue('COLOR')}")`, Order.ATOMIC]
}
G['subo_button'] = (b, gen) => {
  gen.includes_.add('<Subo.h>')
  const p = b.getFieldValue('BTN')
  gen.setups_[p] = `pinMode(${p}, INPUT_PULLUP);`
  return [`(digitalRead(${p}) == LOW)`, Order.ATOMIC]
}

const L298N_HELPER = `// L298N: ENA 5, IN1 7, IN2 8 (left) · ENB 6, IN3 9, IN4 10 (right). -255…255 per side.
void l298nDrive(int left, int right) {
  pinMode(5, OUTPUT); pinMode(7, OUTPUT); pinMode(8, OUTPUT);
  pinMode(6, OUTPUT); pinMode(9, OUTPUT); pinMode(10, OUTPUT);
  digitalWrite(7, left > 0);  digitalWrite(8, left < 0);
  digitalWrite(9, right > 0); digitalWrite(10, right < 0);
  analogWrite(5, constrain(abs(left), 0, 255));
  analogWrite(6, constrain(abs(right), 0, 255));
}`
G['part_l298n_drive'] = (b, gen) => { def(gen, 'l298n', L298N_HELPER); return `l298nDrive(${v(gen, b, 'LEFT')}, ${v(gen, b, 'RIGHT')});\n` }
G['part_l298n_stop'] = (b, gen) => { def(gen, 'l298n', L298N_HELPER); return 'l298nDrive(0, 0);\n' }

// Arduino's Stepper takes the coils in the order IN1, IN3, IN2, IN4 for a 28BYJ-48.
G['part_stepper_speed'] = (b, gen) => {
  const [a, bb, c, d] = ['IN1', 'IN2', 'IN3', 'IN4'].map((k) => b.getFieldValue(k))
  gen.includes_.add('<Stepper.h>')
  def(gen, 'stepper', `const int STEPS_PER_REV = 2048;\nStepper stepper(STEPS_PER_REV, ${a}, ${c}, ${bb}, ${d});`)
  return `stepper.setSpeed(${v(gen, b, 'RPM', '12')});\n`
}
G['part_stepper_turn'] = (b, gen) => {
  gen.includes_.add('<Stepper.h>')
  if (!gen.definitions_.stepper) def(gen, 'stepper', 'const int STEPS_PER_REV = 2048;\nStepper stepper(STEPS_PER_REV, 8, 10, 9, 11);')
  return `stepper.step((${v(gen, b, 'DEG')}) * STEPS_PER_REV / 360);\n`
}
const ensureEncoder = (gen, a, bb) => { def(gen, `enc_${a}_${bb}`, `Encoder enc_${a}_${bb}(${a}, ${bb});`); return `enc_${a}_${bb}` }
G['part_encoder_count'] = (b, gen) => [`${ensureEncoder(gen, b.getFieldValue('A'), b.getFieldValue('B'))}.read()`, Order.ATOMIC]
G['part_encoder_reset'] = (b, gen) => `${ensureEncoder(gen, b.getFieldValue('A'), b.getFieldValue('B'))}.write(0);\n`

G['part_servo_cr_drive'] = (b, gen) => {
  const p = b.getFieldValue('PIN'); ensureServoObj(gen, p)
  return servoAttach(p) + `servo_pin${p}.write(constrain(90 + (${v(gen, b, 'SPEED')}) * 90 / 100, 0, 180));\n`
}
G['part_gripper'] = (b, gen) => {
  const p = b.getFieldValue('PIN'); ensureServoObj(gen, p)
  return servoAttach(p) + `servo_pin${p}.write(${b.getFieldValue('STATE') === 'OPEN' ? 10 : 170});\n`
}
G['part_pca_servo'] = (b, gen) => {
  gen.includes_.add('<Wire.h>'); gen.includes_.add('<Adafruit_PWMServoDriver.h>')
  def(gen, 'pca', `Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();   // address 0x40
bool pcaReady = false;
void pcaServo(int channel, int angle) {
  if (!pcaReady) { pwm.begin(); pwm.setPWMFreq(50); pcaReady = true; }
  pwm.setPWM(channel, 0, map(constrain(angle, 0, 180), 0, 180, 110, 500));
}`)
  return `pcaServo(${b.getFieldValue('CH')}, ${v(gen, b, 'ANGLE')});\n`
}

G['part_ultrasonic_cm'] = (b, gen) => {
  def(gen, 'ultrasonic', `// HC-SR04: a 10 µs pulse on TRIG, then time the echo (58 µs per cm).
long readDistanceCm(int trig, int echo) {
  pinMode(trig, OUTPUT); pinMode(echo, INPUT);
  digitalWrite(trig, LOW);  delayMicroseconds(2);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  return pulseIn(echo, HIGH) / 58;
}`)
  return [`readDistanceCm(${b.getFieldValue('TRIG')}, ${b.getFieldValue('ECHO')})`, Order.ATOMIC]
}
// In the simulator the IR module reads HIGH while something is within ~30 cm.
G['part_ir_sees'] = (b) => [`(digitalRead(${b.getFieldValue('PIN')}) == HIGH)`, Order.ATOMIC]
G['part_gas_level'] = (b) => [`analogRead(${b.getFieldValue('PIN')})`, Order.ATOMIC]
G['part_imu_tilt'] = (b, gen) => {
  def(gen, 'imu', `IMU imu;
// Tilt in degrees: axis 0 = roll, 1 = pitch, 2 = yaw.
float readTilt(int axis) {
  imu.update();
  if (axis == 0) return imu.getRoll();
  if (axis == 1) return imu.getPitch();
  return imu.getYaw();
}`)
  return [`readTilt(${{ Roll: 0, Pitch: 1, Yaw: 2 }[b.getFieldValue('AXIS')]})`, Order.ATOMIC]
}

G['part_led_set'] = (b) => { const p = b.getFieldValue('PIN'); return `pinMode(${p}, OUTPUT);\ndigitalWrite(${p}, ${b.getFieldValue('STATE')});\n` }
G['part_led_brightness'] = (b, gen) => { const p = b.getFieldValue('PIN'); return `pinMode(${p}, OUTPUT);\nanalogWrite(${p}, constrain(${v(gen, b, 'LEVEL')}, 0, 255));\n` }
G['part_buzzer_tone'] = (b, gen) => `tone(${b.getFieldValue('PIN')}, ${v(gen, b, 'FREQ', '440')}, ${v(gen, b, 'MS', '200')});\n`
G['part_buzzer_note'] = (b, gen) => `tone(${b.getFieldValue('PIN')}, ${b.getFieldValue('NOTE')}, ${v(gen, b, 'MS', '200')});\n`
G['part_buzzer_off'] = (b) => `noTone(${b.getFieldValue('PIN')});\n`

const ensureOled = (gen) => {
  gen.includes_.add('<Wire.h>'); gen.includes_.add('<Adafruit_SSD1306.h>')
  def(gen, 'oled', `Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT);
bool oledReady = false;
void oledStart() {
  if (!oledReady) { display.begin(SSD1306_SWITCHCAPVCC, 0x3C); display.clearDisplay(); display.setTextColor(SSD1306_WHITE); oledReady = true; }
}`)
}
G['part_oled_clear'] = (b, gen) => { ensureOled(gen); return 'oledStart();\ndisplay.clearDisplay();\n' }
G['part_oled_text'] = (b, gen) => {
  ensureOled(gen)
  const size = b.getFieldValue('SIZE'), line = b.getFieldValue('LINE')
  return `oledStart();\ndisplay.setTextSize(${size});\ndisplay.setCursor(0, ${line * 8});\ndisplay.println(${v(gen, b, 'TEXT', '""')});\n`
}
G['part_oled_show'] = (b, gen) => { ensureOled(gen); return 'oledStart();\ndisplay.display();\n' }

G['part_walk'] = (b, gen) => `walk(${v(gen, b, 'SPEED', '1')});\n`
G['part_turn'] = (b, gen) => `turn(${v(gen, b, 'RATE', '0')});\n`
G['part_stop_walking'] = () => 'stopWalking();\n'

G['arduino_millis'] = () => ['millis()', Order.ATOMIC]
G['arduino_delay_seconds'] = (b, gen) => `delay((${v(gen, b, 'S', '1')}) * 1000);\n`
G['logic_between'] = (b, gen) => {
  const x = v(gen, b, 'X', '0', Order.RELATIONAL)
  return [`(${x} >= ${v(gen, b, 'LO', '0', Order.RELATIONAL)} && ${x} <= ${v(gen, b, 'HI', '0', Order.RELATIONAL)})`, Order.ATOMIC]
}
G['math_map_range'] = (b, gen) => [`map(${['X', 'A', 'B', 'C', 'D'].map((k) => v(gen, b, k)).join(', ')})`, Order.ATOMIC]
G['math_constrain_range'] = (b, gen) => [`constrain(${v(gen, b, 'X')}, ${v(gen, b, 'LO')}, ${v(gen, b, 'HI')})`, Order.ATOMIC]

// Built-in Blockly blocks we now offer (logic / loops / math) that had no
// Arduino generator yet.
G['logic_ternary'] = (b, gen) => [`(${v(gen, b, 'IF', 'false', Order.CONDITIONAL)} ? ${v(gen, b, 'THEN', '0', Order.CONDITIONAL)} : ${v(gen, b, 'ELSE', '0', Order.CONDITIONAL)})`, Order.ATOMIC]
const LOOPS = new Set(['controls_repeat_ext', 'controls_repeat', 'controls_whileUntil', 'controls_for', 'controls_forEach'])
G['controls_flow_statements'] = (b) => {
  // Only valid inside a loop; elsewhere a bare break would stop the sketch from running at all.
  let p = b.getSurroundParent()
  while (p && !LOOPS.has(p.type)) p = p.getSurroundParent()
  const word = b.getFieldValue('FLOW') === 'BREAK' ? 'break' : 'continue'
  return p ? `${word};\n` : `// "${word}" only works inside a repeat block\n`
}
G['math_single'] = (b, gen) => {
  const op = b.getFieldValue('OP'), x = v(gen, b, 'NUM', '0')
  const f = { ROOT: `sqrt(${x})`, ABS: `abs(${x})`, NEG: `-(${x})`, LN: `log(${x})`, LOG10: `(log(${x}) / log(10))`, EXP: `exp(${x})`, POW10: `pow(10, ${x})` }[op] ?? x
  return [f, Order.UNARY]
}
G['math_round'] = (b, gen) => {
  const x = v(gen, b, 'NUM', '0')
  return [{ ROUND: `round(${x})`, ROUNDUP: `ceil(${x})`, ROUNDDOWN: `floor(${x})` }[b.getFieldValue('OP')] ?? x, Order.ATOMIC]
}
G['math_modulo'] = (b, gen) => [`(${v(gen, b, 'DIVIDEND', '0', Order.MULTIPLICATIVE)} % ${v(gen, b, 'DIVISOR', '1', Order.MULTIPLICATIVE)})`, Order.ATOMIC]
G['math_random_int'] = (b, gen) => [`random(${v(gen, b, 'FROM', '0')}, (${v(gen, b, 'TO', '100')}) + 1)`, Order.ATOMIC]
G['math_number_property'] = (b, gen) => {
  const x = v(gen, b, 'NUMBER_TO_CHECK', '0', Order.MULTIPLICATIVE), p = b.getFieldValue('PROPERTY')
  const c = { EVEN: `(${x} % 2 == 0)`, ODD: `(${x} % 2 != 0)`, POSITIVE: `(${x} > 0)`, NEGATIVE: `(${x} < 0)`, WHOLE: `(${x} == floor(${x}))` }[p]
    ?? (p === 'DIVISIBLE_BY' ? `(${x} % ${v(gen, b, 'DIVISOR', '1', Order.MULTIPLICATIVE)} == 0)` : 'false')
  return [c, Order.ATOMIC]
}
// sin / cos / tan of an angle in degrees (the simulator has no asin/acos/atan).
G['math_trig3'] = (b, gen) => [`${b.getFieldValue('OP')}((${v(gen, b, 'NUM', '0')}) * PI / 180.0)`, Order.ATOMIC]
PART_BLOCKS.push({ type: 'math_trig3', message0: '%1 of %2 °', args0: [{ type: 'field_dropdown', name: 'OP', options: [['sin', 'sin'], ['cos', 'cos'], ['tan', 'tan']] }, num('NUM')], output: 'Number', inputsInline: true, colour: C.math, tooltip: 'Sine, cosine or tangent of an angle in degrees.' })
G['math_minmax2'] = (b, gen) => [`${b.getFieldValue('OP') === 'MIN' ? 'min' : 'max'}(${v(gen, b, 'A')}, ${v(gen, b, 'B')})`, Order.ATOMIC]
PART_BLOCKS.push({ type: 'math_minmax2', message0: '%1 of %2 and %3', args0: [{ type: 'field_dropdown', name: 'OP', options: [['smaller', 'MIN'], ['bigger', 'MAX']] }, num('A'), num('B')], output: 'Number', inputsInline: true, colour: C.math, tooltip: 'The smaller (min) or bigger (max) of two numbers.' })

// ── Toolbox categories ───────────────────────────────────────────────────────
const n = (NUM) => ({ shadow: { type: 'math_number', fields: { NUM } } })
const b = (type, inputs) => (inputs ? { kind: 'block', type, inputs } : { kind: 'block', type })
const label = (text) => ({ kind: 'label', text })

export const MOTOR_CATEGORY = {
  kind: 'category', name: 'Motors', ...trixCategory('motors'),
  contents: [
    label('Robot car'), b('part_car_drive', { SPEED: n(200) }),
    label('One motor'), b('part_motor_driver', { SPEED: n(200) }), b('part_motor_speed', { SPEED: n(200) }),
    label('L298N driver with speed pins'), b('part_l298n_drive', { LEFT: n(200), RIGHT: n(200) }), b('part_l298n_stop'),
    label('Stepper (28BYJ-48 + ULN2003)'), b('part_stepper_speed', { RPM: n(12) }), b('part_stepper_turn', { DEG: n(90) }),
    label('Encoder motor'), b('part_encoder_count'), b('part_encoder_reset'),
  ],
}
export const SERVO_EXTRAS = [
  label('360° servo'), b('part_servo_cr_drive', { SPEED: n(50) }),
  label('Claw (gripper)'), b('part_gripper'),
  label('PCA9685 (16 servos)'), b('part_pca_servo', { ANGLE: n(90) }),
]
export const SENSOR_BLOCKS = [
  label('Distance & movement'), b('part_ultrasonic_cm'), b('part_ir_sees'), b('sensor_pir_motion'),
  label('Light & colour'), b('arduino_read_ldr'), b('part_color_is'), b('arduino_read_color'), b('sensor_flame_detected'),
  label('Weather & air'), b('arduino_dht_temperature'), b('arduino_dht_humidity'), b('sensor_soil_moisture'), b('sensor_rain_detected'), b('part_gas_level'),
  label('Touch, sound & magnet'), b('sensor_touch'), b('sensor_sound_detected'), b('sensor_sound_level'), b('sensor_hall_magnet'),
  label('Tilt'), b('part_imu_tilt'), b('sensor_mpu6050_begin'), b('sensor_mpu6050_update'), b('sensor_mpu6050_read'),
  label('Pressure (BMP280)'), b('sensor_bmp280_begin'), b('sensor_bmp280_read'),
]
export const LIGHTS_CATEGORY = {
  kind: 'category', name: 'Lights & Sound', ...trixCategory('lights'),
  contents: [
    b('part_led_set'), b('part_led_brightness', { LEVEL: n(128) }),
    b('part_buzzer_note', { MS: n(300) }), b('part_buzzer_tone', { FREQ: n(440), MS: n(300) }), b('part_buzzer_off'),
  ],
}
export const SCREEN_CATEGORY = {
  kind: 'category', name: 'Screen', ...trixCategory('display'),
  contents: [
    b('part_oled_clear'),
    b('part_oled_text', { TEXT: { shadow: { type: 'text', fields: { TEXT: 'Hello!' } } } }),
    b('part_oled_show'),
  ],
}
export const ROBOT_CATEGORY = {
  kind: 'category', name: 'Walking', ...trixCategory('robot'),
  contents: [b('part_walk', { SPEED: n(1) }), b('part_turn', { RATE: n(0.5) }), b('part_stop_walking')],
}
export const TIMING_EXTRAS = [b('arduino_delay_seconds', { S: n(1) }), b('arduino_millis')]
export const LOGIC_EXTRAS = [
  { kind: 'block', type: 'controls_if', extraState: { hasElse: true } },
  { kind: 'block', type: 'controls_if', extraState: { elseIfCount: 1, hasElse: true } },
  b('logic_between', { X: n(50), LO: n(0), HI: n(100) }),
  b('logic_ternary'),
]
export const LOOP_EXTRAS = [b('controls_flow_statements')]
export const MATH_EXTRAS = [
  b('math_modulo', { DIVIDEND: n(10), DIVISOR: n(3) }),
  b('math_random_int', { FROM: n(1), TO: n(10) }),
  b('math_map_range', { X: n(512), A: n(0), B: n(1023), C: n(0), D: n(255) }),
  b('math_constrain_range', { X: n(300), LO: n(0), HI: n(255) }),
  b('math_minmax2', { A: n(3), B: n(7) }),
  b('math_single', { NUM: n(9) }),
  b('math_round', { NUM: n(3.6) }),
  b('math_number_property', { NUMBER_TO_CHECK: n(4) }),
  b('math_trig3', { NUM: n(45) }),
]
