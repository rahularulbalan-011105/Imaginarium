// The Arduino code of ready-made parts (utils/partKits.js). Each kit brings one BLOCK:
// its own pins, state, `<prefix>Setup()` and `<prefix>Loop()`. No block ever waits
// (they count time with millis()), so any number of them run side by side from one
// loop(): add a gate and a dial, and both work.
//   block = { prefix, title, includes: [], helpers: [names], pins: { CONST: 'D3' }, body }
// Pure, no imports: the generator (tools/presets/make-part-kits.mjs) uses it too.

const HELPERS = {
  stepTowards: `// Move an angle a little closer to where it should be, so servos turn smoothly.
int stepTowards(int now, int target) {
  if (abs(target - now) <= 3) return target;
  if (target > now) return now + 3;
  return now - 3;
}
`,
  distanceFrom: `// How far away is the nearest thing, in centimetres?
long distanceFrom(int trigPin, int echoPin) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);
  long echo = pulseIn(echoPin, HIGH, 30000);
  if (echo == 0) return 999;         // no echo: nothing there
  return echo / 58;
}
`,
}

const has = (code, word) => new RegExp(`\\b${word}\\b`).test(code)

/** The block under a prefix nothing in `code` uses yet: a second gate becomes gate2. */
export function renamed(block, code) {
  if (!has(code, `${block.prefix}Setup`)) return block
  let n = 2
  while (has(code, `${block.prefix}${n}Setup`)) n++
  const upper = block.prefix.toUpperCase()
  const swap = (s) => s.replace(new RegExp(`\\b${block.prefix}(?=[A-Z])`, 'g'), `${block.prefix}${n}`).replace(new RegExp(`\\b${upper}_`, 'g'), `${upper}${n}_`)
  return { ...block, prefix: `${block.prefix}${n}`, title: `${block.title} (${n})`, body: swap(block.body), pins: Object.fromEntries(Object.entries(block.pins).map(([k, v]) => [swap(k), v])) }
}

/** The block with its pin constants set to `pins` ({ CONST: 'D7' }). */
export function withPins(block, pins) {
  let body = block.body
  for (const [name, pin] of Object.entries(pins)) body = body.replace(new RegExp(`(const int ${name} = )\\w+;`), `$1${pin.replace(/^D/, '')};`)
  return { ...block, pins: { ...block.pins, ...pins }, body }
}

/** A whole sketch that runs every block. */
export function assemble(blocks) {
  if (!blocks.length) return ''
  const uniq = (key) => [...new Set(blocks.flatMap((b) => b[key]))]
  return [
    blocks.map((b) => `// ${b.title}`).join('\n'),
    uniq('includes').map((i) => `#include <${i}>`).join('\n'),
    ...uniq('helpers').map((h) => HELPERS[h].trimEnd()),
    ...blocks.map((b) => b.body.trim()),
    `void setup() {\n  Serial.begin(9600);\n${blocks.map((b) => `  ${b.prefix}Setup();`).join('\n')}\n}`,
    `void loop() {\n${blocks.map((b) => `  ${b.prefix}Loop();`).join('\n')}\n  delay(15);\n}`,
  ].filter(Boolean).join('\n\n') + '\n'
}

// A sketch of someone's own usually waits with delay(), and nothing else runs meanwhile.
// Its delays become waitFor(), which waits just as long but keeps the kits going.
const WAIT = (call) => `// Wait like delay(), but keep the ready-made parts moving.
void waitFor(unsigned long ms) {
  unsigned long started = millis();
  while (millis() - started < ms) {
    ${call}
    delay(5);  // short tick
  }
}
`
const OWN_DELAY = /\bdelay\s*\((?!5\);  \/\/ short tick)/g

/** A person's own sketch with the block added, or null when it has no plain setup() and loop(). */
export function addToSketch(code, block) {
  const setup = /void\s+setup\s*\(\s*(?:void)?\s*\)\s*\{/, loop = /void\s+loop\s*\(\s*(?:void)?\s*\)\s*\{/
  if (!setup.test(code) || !loop.test(code)) return null
  const b = renamed(block, code)
  const includes = b.includes.filter((i) => !new RegExp(`#include\\s*[<"]${i.replace('.', '\\.')}[>"]`).test(code)).map((i) => `#include <${i}>\n`).join('')
  const helpers = b.helpers.filter((h) => !has(code, h)).map((h) => `${HELPERS[h]}\n`).join('')
  const serial = /Serial\.begin/.test(code) ? '' : '\n  Serial.begin(9600);'
  const call = `${b.prefix}Loop();`
  let mine = code.replace(OWN_DELAY, 'waitFor('), wait = ''
  if (has(code, 'waitFor')) mine = mine.replace(/(void waitFor\([^)]*\) \{[\s\S]*?while [^\n]*\{\n)/, `$1    ${call}\n`)
  else if (mine !== code) wait = `${WAIT(call)}\n`
  const out = mine
    .replace(loop, (m) => `${m}\n  ${call}`)
    .replace(setup, (m) => `// ── ${b.title} ──\n${helpers}${b.body.trim()}\n\n${wait}${m}${serial}\n  ${b.prefix}Setup();`)
  return includes + out
}
