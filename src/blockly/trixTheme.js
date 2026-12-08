import * as Blockly from 'blockly'
import { TRIX_ICONS } from '../components/ui/trixIcons.js'
import { PART_CATEGORIES } from '../parts/definePart.js'

// ──────────────────────────────────────────────────────────────────────────
// Trix look for the Blocks workspace (the AtumX house style):
//  • every block family gets a Trix palette colour (custom + built-in blocks),
//  • the toolbox becomes the Trix category sidebar — a coloured tile per
//    category, the Trix "-selected" (white) tile when it is open,
//  • a white workspace, bold type. Paired with the chunky 'zelos' renderer.
// ──────────────────────────────────────────────────────────────────────────

export const BLOCK_COLOURS = {
  setup:     '#8726F6',  // Arduino setup/loop hat — Trix purple
  basic:     '#8726F6',  // Basic — Trix basic purple
  io:        '#B515D9',  // Pins / IO — Trix IO icon
  servo:     '#19BCCF',  // Servo — Trix gripper cyan
  sensor:    '#FF7104',  // Sensors — Trix sensor orange
  subo:      '#8726F6',  // SUBO — Trix basic purple
  motors:    '#2926DC',  // Motors — Trix wheels blue
  lights:    '#D97706',  // Lights & Sound — amber
  display:   '#FF12A0',  // Screen — Trix display pink
  robot:     '#0E9AAA',  // Walking robot — Trix walker teal
  timing:    '#2FADE7',  // Timing — Trix sky
  serial:    '#4787FF',  // Serial — Trix input blue
  logic:     '#FF0CD2',  // Logic — Trix logic magenta
  loops:     '#1ECE21',  // Loops — Trix loop green
  math:      '#0E9BD8',  // Math — Trix maths blue
  text:      '#C2187A',  // Text — deep pink
  variables: '#FF2C11',  // Variables — Trix variable red
  procedures:'#8726F6',
}

// Category → [pack icon, its selected variant] (see trixIcons.js).
const CATEGORY_ICONS = {
  basic:     ['basic', 'basicSel'],
  io:        ['io', 'ioSel'],
  servo:     ['gripper', 'gripperSel'],
  sensor:    ['sensor', 'sensorSel'],
  subo:      ['chipTile', null],
  motors:    ['wheels', 'wheelsSel'],
  lights:    ['bulb', null],
  display:   ['display', 'displaySel'],
  robot:     ['walker', 'walkerSel'],
  timing:    ['clock', null],
  serial:    ['input', 'inputSel'],
  logic:     ['logic', 'logicSel'],
  loops:     ['loop', 'loopSel'],
  math:      ['math', 'mathSel'],
  text:      ['textTile', null],
  variables: ['variable', 'variableSel'],
}

// Timing has no icon in the pack — a clock drawn in the same tile style.
const CLOCK = {
  viewBox: '0 0 64 64',
  body: `<rect width="64" height="64" rx="8" fill="${BLOCK_COLOURS.timing}"/><circle cx="32" cy="32" r="17" stroke="white" stroke-width="5"/><path d="M32 22v11l7 5" stroke="white" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
}
const CLOCK_SEL = {
  viewBox: '0 0 64 64',
  body: `<rect x="2.5" y="2.5" width="59" height="59" rx="8" fill="white" stroke="${BLOCK_COLOURS.timing}" stroke-width="5"/><circle cx="32" cy="32" r="17" stroke="${BLOCK_COLOURS.timing}" stroke-width="5"/><path d="M32 22v11l7 5" stroke="${BLOCK_COLOURS.timing}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
}

// Drawn tiles (same style) for categories the pack has no icon for.
const tile = (bg, glyph, sel) => ({ viewBox: '0 0 64 64', body: (sel
  ? `<rect x="2.5" y="2.5" width="59" height="59" rx="8" fill="white" stroke="${bg}" stroke-width="5"/>`
  : `<rect width="64" height="64" rx="8" fill="${bg}"/>`) + glyph(sel ? bg : 'white') })
const BULB = (c) => `<path d="M32 13a13 13 0 0 0-8 23.3c1.6 1.3 2.5 3 2.5 4.9V43h11v-1.8c0-1.9.9-3.6 2.5-4.9A13 13 0 0 0 32 13z" stroke="${c}" stroke-width="4.5" stroke-linejoin="round"/><path d="M26.5 49h11M28.5 54h7" stroke="${c}" stroke-width="4.5" stroke-linecap="round"/>`
const TXT = (c) => `<path d="M17 47l10-30h3l10 30M20.5 37h16" stroke="${c}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M42 33.5c1.5-2 3.5-3 6-3 3.6 0 5.5 2.2 5.5 5.6V47m0-6.5c-1.6-1.4-3.6-2-5.8-2-3.4 0-5.7 1.7-5.7 4.4 0 2.6 2 4.2 5 4.2 2.8 0 5-1.2 6.5-3" stroke="${c}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`
const CHIP = (c) => `<rect x="18" y="18" width="28" height="28" rx="4" stroke="${c}" stroke-width="4.5"/><rect x="26" y="26" width="12" height="12" rx="2" fill="${c}"/><path d="M25 18v-7M32 18v-7M39 18v-7M25 53v-7M32 53v-7M39 53v-7M18 25h-7M18 32h-7M18 39h-7M53 25h-7M53 32h-7M53 39h-7" stroke="${c}" stroke-width="4" stroke-linecap="round"/>`
const DRAWN = {
  chipTile: tile(BLOCK_COLOURS.subo, CHIP), chipTileSel: tile(BLOCK_COLOURS.subo, CHIP, true),
  bulb: tile(BLOCK_COLOURS.lights, BULB), bulbSel: tile(BLOCK_COLOURS.lights, BULB, true),
  textTile: tile(BLOCK_COLOURS.text, TXT), textTileSel: tile(BLOCK_COLOURS.text, TXT, true),
}
// Catalogue sections (parts/definePart.js PART_CATEGORIES) — one drawn glyph
// each, tiled in the section's own colour. Keys are the PART_CATEGORIES keys.
const sw = (c, w = 4.5) => `stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" fill="none"`
const PART_GLYPHS = {
  mcu: CHIP,
  basic: (c) => `<path d="M8 32h9l3-8 5 16 5-16 5 16 5-16 5 16 3-8h8" ${sw(c)}/>`,
  semis: (c) => `<path d="M10 32h14M42 32h12M42 19v26" ${sw(c)}/><path d="M24 19v26l18-13z" fill="${c}" ${sw(c, 3)}/>`,
  input: (c) => `<rect x="11" y="21" width="42" height="22" rx="11" ${sw(c)}/><circle cx="42" cy="32" r="6.5" fill="${c}"/>`,
  sensors: (c) => `<circle cx="32" cy="32" r="4.5" fill="${c}"/><path d="M24 24a11.5 11.5 0 0 0 0 16M40 24a11.5 11.5 0 0 1 0 16M17 17a21 21 0 0 0 0 30M47 17a21 21 0 0 1 0 30" ${sw(c)}/>`,
  lights: BULB,
  displays: (c) => `<rect x="11" y="15" width="42" height="27" rx="3.5" ${sw(c)}/><path d="M24 51h16M32 42v9" ${sw(c)}/>`,
  actuators: (c) => `<circle cx="32" cy="32" r="13" ${sw(c)}/><circle cx="32" cy="32" r="4" fill="${c}"/><path d="M32 13v-4M32 55v-4M13 32H9M55 32h-4M18.6 18.6l-2.8-2.8M48.2 48.2l-2.8-2.8M18.6 45.4l-2.8 2.8M48.2 15.8l-2.8 2.8" ${sw(c)}/>`,
  ics: (c) => `<rect x="21" y="13" width="22" height="38" rx="3" ${sw(c)}/><path d="M28 13a4 4 0 0 0 8 0" ${sw(c, 3)}/><path d="M21 21h-7M21 29h-7M21 37h-7M21 45h-7M43 21h7M43 29h7M43 37h7M43 45h7" ${sw(c, 4)}/>`,
  drivers: (c) => `<circle cx="32" cy="32" r="6" fill="${c}"/><path d="M15 32a17 17 0 0 1 29-12M49 32a17 17 0 0 1-29 12" ${sw(c)}/><path d="M45 12v9h-9M19 52v-9h9" ${sw(c)}/>`,
  power: (c) => `<rect x="10" y="21" width="38" height="22" rx="3.5" ${sw(c)}/><path d="M53 28v8" ${sw(c, 5)}/><path d="M31 25l-6 8h8l-6 8" ${sw(c, 4)}/>`,
  breadboards: (c) => `<rect x="10" y="14" width="44" height="36" rx="3.5" ${sw(c)}/>` +
    [21, 29, 37, 45].flatMap((x) => [24, 32, 40].map((y) => `<circle cx="${x - 1}" cy="${y}" r="2.4" fill="${c}"/>`)).join(''),
  instruments: (c) => `<path d="M12 44a20 20 0 0 1 40 0" ${sw(c)}/><path d="M32 44l10-13" ${sw(c)}/><circle cx="32" cy="44" r="4" fill="${c}"/><path d="M12 51h40" ${sw(c)}/>`,
  comms: (c) => `<path d="M32 31v22" ${sw(c)}/><circle cx="32" cy="27" r="4.5" fill="${c}"/><path d="M24 19a11 11 0 0 0 0 16M40 19a11 11 0 0 1 0 16M17 12a21 21 0 0 0 0 30M47 12a21 21 0 0 1 0 30" ${sw(c)}/>`,
}
for (const { key, color } of PART_CATEGORIES) {
  const glyph = PART_GLYPHS[key] ?? CHIP
  DRAWN[`part_${key}`] = tile(color, glyph)
  DRAWN[`part_${key}Sel`] = tile(color, glyph, true)
}

/** Toolbox-category cssconfig for a catalogue section (parts/definePart.js). */
export const trixPartCategory = (key) => ({
  cssconfig: { icon: `blocklyTreeIcon trixCat trixCat-part_${key}` },
})

const iconDef = (key) =>(key === 'clock' ? CLOCK : key === 'clockSel' ? CLOCK_SEL : DRAWN[key] ?? TRIX_ICONS[key])
const dataUri = (def) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${def.viewBox}" fill="none">${def.body.replace(/var\(--trix-ink\)/g, '#000')}</svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

/** Toolbox-category cssconfig for a Trix category (icon tile + selected variant). */
export const trixCategory = (key) => ({
  categorystyle: `${key}_category`,
  cssconfig: { icon: `blocklyTreeIcon trixCat trixCat-${key}` },
})

let cssInjected = false
function injectCategoryCss() {
  if (cssInjected || typeof document === 'undefined') return
  cssInjected = true
  let css = ''
  for (const [key, [icon, sel]] of Object.entries(CATEGORY_ICONS)) {
    css += `.trixCat-${key}{background-image:${dataUri(iconDef(icon))}}\n`
  }
  for (const { key } of PART_CATEGORIES) {
    css += `.trixCat-part_${key}{background-image:${dataUri(iconDef(`part_${key}`))}}\n`
  }
  const el = document.createElement('style')
  el.dataset.trix = 'blockly-categories'
  el.textContent = css
  document.head.appendChild(el)
}

let theme = null
export function getTrixTheme() {
  injectCategoryCss()
  if (theme) return theme
  const s = (c) => ({ colourPrimary: c, colourSecondary: c, colourTertiary: shade(c), hat: '' })
  theme = Blockly.Theme.defineTheme('trix', {
    base: Blockly.Themes.Classic,
    blockStyles: {
      logic_blocks: s(BLOCK_COLOURS.logic),
      loop_blocks: s(BLOCK_COLOURS.loops),
      math_blocks: s(BLOCK_COLOURS.math),
      text_blocks: s(BLOCK_COLOURS.text),
      list_blocks: s(BLOCK_COLOURS.text),
      variable_blocks: s(BLOCK_COLOURS.variables),
      variable_dynamic_blocks: s(BLOCK_COLOURS.variables),
      procedure_blocks: s(BLOCK_COLOURS.procedures),
      colour_blocks: s(BLOCK_COLOURS.sensor),
    },
    categoryStyles: Object.fromEntries(Object.keys(CATEGORY_ICONS).map((k) => [`${k}_category`, { colour: BLOCK_COLOURS[k] }])),
    componentStyles: {
      workspaceBackgroundColour: '#ffffff',
      toolboxBackgroundColour: '#ffffff',
      toolboxForegroundColour: '#191919',
      flyoutBackgroundColour: '#EDEDF0',
      flyoutForegroundColour: '#191919',
      flyoutOpacity: 1,
      scrollbarColour: '#c4c7cf',
      insertionMarkerColour: '#191919',
      insertionMarkerOpacity: 0.25,
      cursorColour: '#191919',
    },
    fontStyle: { family: "'Inter', system-ui, sans-serif", weight: '500', size: 13 },
    startHats: true,
  })
  return theme
}

// Darker edge for a block colour (zelos draws it as the outline).
function shade(hex) {
  const n = parseInt(hex.slice(1), 16)
  const d = (v) => Math.max(0, Math.round(v * 0.78))
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => d(v).toString(16).padStart(2, '0')).join('')
}
