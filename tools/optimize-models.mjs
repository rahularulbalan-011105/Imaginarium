// Build the runtime GLBs in public/models/ from the source GLBs in assets-src/models/.
//
//   node tools/optimize-models.mjs            (all models)
//   node tools/optimize-models.mjs servo subo (just these)
//
// Pipeline per model (glTF-Transform CLI via npx — a dev-time tool, not an app dependency):
//   0. metalrough  ONLY for sources using KHR_materials_pbrSpecularGlossiness. three.js
//                  dropped that extension, so such materials load as the glTF default
//                  (white, metalness 1, roughness 1) and render PURE BLACK without an
//                  env map — which is exactly how the ESP32 first appeared.
//   1. prune      drop unused vertex attributes (e.g. the Arduino had 9 UV sets/vertex)
//   2. resize     cap textures at 1024² (2048² board textures cost ~22 MB of VRAM each)
//   3. webp       re-encode textures as WebP (smaller download, same GPU format)
//   4. meshopt    meshopt compression + quantisation (16-bit positions: ~1e-5 of the
//                 model size — pin anchoring/horn detection read world-space boxes, which
//                 are unchanged within that tolerance)
// The runtime loader registers three's MeshoptDecoder (modelLoader.js).
// Keep the originals in assets-src/models/ — they are the editable source of truth.
//
// OPT-IN  --simplify[=0.0005]   weld + meshoptimizer simplify before compression, with a
//   max deviation of that fraction of each mesh's size (borders locked). Measured at
//   0.0005: subo 166k→85k tris, free_wheels 146k→50k, oled 77k→8k, dht11 75k→43k,
//   buzzer 26k→10k. Off by default because it changes how the models look (slightly);
//   check the result visually (pins / LED matrix on SUBO, rotor on wheels) before shipping.
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'

const SRC = 'assets-src/models'
const OUT = 'public/models'
const CLI = ['-y', '@gltf-transform/cli@4']
const simplifyArg = process.argv.find(a => a.startsWith('--simplify'))
const simplifyError = simplifyArg ? (Number(simplifyArg.split('=')[1]) || 0.0005) : 0
const only = process.argv.slice(2).filter(a => !a.startsWith('--'))

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const run = (...args) => execFileSync(npx, [...CLI, ...args], { stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' })

mkdirSync(OUT, { recursive: true })
const tmp = join(tmpdir(), 'constructa-models')
mkdirSync(tmp, { recursive: true })

// Textures whose print must stay readable up close: { model: image index }. That
// one image keeps up to 2048² (higher WebP quality); the others are capped as usual.
const SHARP = { arduino_uno: 4 }   // the Uno's silkscreen + header labels

// Copy a GLB, naming every image except `keep` 'small' (resize --pattern needs names).
function tagImages(file, out, keep) {
  const buf = readFileSync(file)
  const len = buf.readUInt32LE(12)
  const json = JSON.parse(buf.slice(20, 20 + len))
  json.images.forEach((img, i) => { img.name = i === keep ? 'print' : 'small' })
  let text = Buffer.from(JSON.stringify(json))
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)])
  const head = Buffer.from(buf.slice(0, 20))
  const rest = buf.slice(20 + len)
  head.writeUInt32LE(20 + text.length + rest.length, 8)
  head.writeUInt32LE(text.length, 12)
  writeFileSync(out, Buffer.concat([head, text, rest]))
}

// True when a GLB's JSON chunk declares the dead spec/gloss extension.
function usesSpecGloss(file) {
  const buf = readFileSync(file)
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) return false   // not a GLB
  const jsonLen = buf.readUInt32LE(12)
  return buf.slice(20, 20 + jsonLen).includes('KHR_materials_pbrSpecularGlossiness')
}

const files = readdirSync(SRC).filter(f => f.endsWith('.glb') && (!only.length || only.includes(basename(f, '.glb'))))
let before = 0, after = 0
for (const f of files) {
  let src = join(SRC, f)
  const name = basename(f, '.glb')
  const a = join(tmp, `${name}.1.glb`), b = join(tmp, `${name}.2.glb`), c = join(tmp, `${name}.3.glb`)
  let mr = null
  if (usesSpecGloss(src)) {
    mr = join(tmp, `${name}.0.glb`)
    run('metalrough', src, mr)
    console.log(`${f.padEnd(24)} spec/gloss → metal/rough (three.js no longer reads KHR_materials_pbrSpecularGlossiness)`)
    src = mr
  }
  const sharp = SHARP[name]
  let tagged = null
  if (sharp !== undefined) {
    tagged = join(tmp, `${name}.t.glb`)
    tagImages(src, tagged, sharp)
    src = tagged
  }
  if (simplifyError) {
    const w = join(tmp, `${name}.w.glb`), s = join(tmp, `${name}.s.glb`)
    run('weld', src, w)
    run('simplify', w, s, '--ratio', '0', '--error', String(simplifyError), '--lock-border', 'true')
    run('prune', s, a, '--keep-attributes', 'false')
    for (const t of [w, s]) if (existsSync(t)) rmSync(t)
  } else run('prune', src, a, '--keep-attributes', 'false')
  run('resize', a, b, '--width', '1024', '--height', '1024', ...(tagged ? ['--pattern', 'small'] : []))
  run('webp', b, c, ...(tagged ? ['--quality', '92'] : []))
  run('meshopt', c, join(OUT, f), '--level', 'medium',
    '--quantize-position', '16', '--quantize-normal', '10', '--quantize-texcoord', '12')
  const s0 = statSync(join(SRC, f)).size, s1 = statSync(join(OUT, f)).size
  before += s0; after += s1
  console.log(`${f.padEnd(24)} ${(s0 / 1024).toFixed(0).padStart(6)} KB → ${(s1 / 1024).toFixed(0).padStart(6)} KB  (${(100 * s1 / s0).toFixed(0)}%)`)
  for (const t of [a, b, c, mr, tagged]) if (t && existsSync(t)) rmSync(t)
}
console.log(`TOTAL ${(before / 1048576).toFixed(1)} MB → ${(after / 1048576).toFixed(1)} MB`)
