import * as Blockly from 'blockly'
import { TRIX_ICONS } from '../components/ui/trixIcons.js'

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
const iconDef = (key) => (key === 'clock' ? CLOCK : key === 'clockSel' ? CLOCK_SEL : DRAWN[key] ?? TRIX_ICONS[key])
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
