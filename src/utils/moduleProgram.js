// ─────────────────────────────────────────────────────────────────────────────
// The program side of the Build blocks presets (utils/buildModules.js).
//
// A preset's program is made of blocks. Each module brings a few top-level
// blocks for setup() and loop(); this file stacks the modules of one robot into
// a single workspace, so the Blocks tab and the C++ tab always agree.
//
// Every block a module adds carries `data: "module:<key>:<rank>"`. The rank
// orders loop(): the base picks a speed (0), sensors change it (10…50), and the
// motor block uses it (90) before the pause (99). Blocks a person added are
// never touched.
//
// In a module's blocks "@NAME" is a pin (the module's own name for it) and
// "$name" is a variable; both are filled in when the module joins a robot.
// Pure functions, no stores.
// ─────────────────────────────────────────────────────────────────────────────

const clone = (v) => JSON.parse(JSON.stringify(v))
const DRIVE = 'part_l298n_drive'
/** Variables shared by every module of a robot: the wheel speeds. */
const SHARED = new Set(['left', 'right'])

/** A statement chain (block → next → …) as a flat list, and back. */
export function chainToList(first) {
  const out = []
  for (let b = first; b; b = b.next?.block) { const { next, ...own } = b; out.push(own) }
  return out
}
export function listToChain(list) {
  let head = null
  for (let i = list.length - 1; i >= 0; i--) head = { ...list[i], ...(head ? { next: { block: head } } : {}) }
  return head
}

/** Fill a module's pins and variable names into its blocks. `suffix` keeps two copies apart. */
export function fillBlocks(blocks, pins, suffix = '') {
  const names = new Set()
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    if (typeof v !== 'string') return v
    if (v[0] === '@') {
      if (pins[v.slice(1)] == null) throw new Error(`no pin for ${v}`)
      return pins[v.slice(1)]
    }
    if (v[0] === '$') {
      const name = SHARED.has(v.slice(1)) ? v.slice(1) : v.slice(1) + suffix
      names.add(name)
      return name                       // a variable's id is its name
    }
    return v
  }
  return { blocks: walk(clone(blocks)), names: [...names] }
}

const rankOf = (b) => { const m = /^module:.*:(\d+)$/.exec(b.data ?? ''); return m ? +m[1] : null }
const setupLoopOf = (json) => (json?.blocks?.blocks ?? []).find((b) => b.type === 'arduino_setup_loop') ?? null

/** Does this program end by driving the wheels from the `left` / `right` speeds? */
export function hasDriveBlock(json) {
  const top = setupLoopOf(json)
  if (!top) return false
  const speed = (b, k) => { const i = b.inputs?.[k]; const v = i?.block ?? i?.shadow; return v?.type === 'variables_get' ? v.fields?.VAR?.id : null }
  const ids = Object.fromEntries((json.variables ?? []).map((v) => [v.name, v.id]))
  return chainToList(top.inputs?.LOOP?.block).some((b) => b.type === DRIVE && ids.left && speed(b, 'LEFT') === ids.left && speed(b, 'RIGHT') === ids.right)
}

/** Where a new block of this rank goes in loop(). */
function slotFor(list, rank) {
  let after = -1
  list.forEach((b, i) => { const r = rankOf(b); if (r != null && r <= rank) after = i })
  const later = list.findIndex((b, i) => i > after && rankOf(b) != null && rankOf(b) > rank)
  if (later >= 0) return later
  if (after >= 0) return after + 1
  const drive = list.findIndex((b) => b.type === DRIVE)
  return drive >= 0 ? drive : list.length
}

/**
 * Add a module's blocks to a workspace.
 * @param json     saved Blockly workspace, or null for a new program
 * @param program  { rank, setup, loop, drive, bench } lists of blocks (see the header)
 * @param opts     { key, pins, suffix, bench } — bench: the module on its own stand
 * @returns a new workspace JSON
 */
export function addModuleBlocks(json, program, { key, pins, suffix = '', bench = false }) {
  const ws = json ? clone(json) : { blocks: { languageVersion: 0, blocks: [] } }
  ws.blocks ??= { languageVersion: 0, blocks: [] }
  ws.blocks.blocks ??= []
  let top = setupLoopOf(ws)
  if (!top) { top = { type: 'arduino_setup_loop', x: 40, y: 40 }; ws.blocks.blocks.push(top) }
  top.inputs ??= {}
  // Blocks left behind by the same module (its parts were deleted) are replaced, not doubled.
  const others = (b) => !String(b.data ?? '').startsWith(`module:${key}:`)
  const setup = chainToList(top.inputs.SETUP?.block).filter(others), loop = chainToList(top.inputs.LOOP?.block).filter(others)
  const names = new Set()
  const put = (list, blocks, rank, at) => {
    const filled = fillBlocks(blocks ?? [], pins, suffix)
    filled.names.forEach((n) => names.add(n))
    for (const b of filled.blocks) {
      const { rank: own, ...block } = b
      if (list === setup && b.type === 'arduino_serial_begin' && setup.some((x) => x.type === b.type)) continue   // Serial opens once
      const r = own ?? rank
      list.splice(at ? at(r) : list.length, 0, { ...block, data: `module:${key}:${r}` })
    }
  }
  const driven = !bench && hasDriveBlock(ws)
  put(setup, program.setup, program.rank)
  const inLoop = (r) => slotFor(loop, r)
  put(loop, program.loop, program.rank, inLoop)
  if (driven) put(loop, program.drive, program.rank, inLoop)
  if (bench) put(loop, program.bench, program.rank, inLoop)
  if (setup.length) top.inputs.SETUP = { block: listToChain(setup) }
  if (loop.length) top.inputs.LOOP = { block: listToChain(loop) }
  // Blocks refer to a variable by id; a person's own variable of the same name keeps its id.
  ws.variables ??= []
  const idOf = new Map()
  for (const name of names) {
    let v = ws.variables.find((x) => x.name === name)
    if (!v) { v = { name, id: name }; ws.variables.push(v) }
    idOf.set(name, v.id)
  }
  const relink = (b) => {
    if (!b || typeof b !== 'object') return
    if (typeof b.fields?.VAR === 'string') b.fields.VAR = { id: idOf.get(b.fields.VAR) ?? b.fields.VAR }
    for (const v of Object.values(b)) if (v && typeof v === 'object') relink(v)
  }
  relink(top)
  if (!ws.variables.length) delete ws.variables
  return ws
}
