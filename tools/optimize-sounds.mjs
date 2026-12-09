#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// optimize-sounds — assets-src/sounds/*.mp3 → public/sounds/*.mp3
//
// The same arrangement as optimize-models: assets-src holds the editable source
// of truth, public/ holds what ships. Run `npm run optimize:sounds` after
// replacing a source file.
//
// What it does, and why:
//  · MONO. ArenaAudio mixes every voice through one master gain with no panner,
//    so a stereo image is bytes that can never be heard. Halves the file.
//  · 96 kbps. These are short, noisy, transient-heavy combat sounds auditioned
//    against engine hum and physics clatter. The 256 kbps sources are mastering
//    bitrates; nothing above ~96k survives the mix.
//  · Trim leading/trailing DIGITAL SILENCE only (-45 dB). Leading silence in a
//    weapon sample is a latency bug: the shotgun source sat quiet for 260 ms,
//    which is a quarter second between the trigger and the bang. Low-level
//    content (the flamethrower's igniter hiss) is well above this floor and is
//    deliberately kept — the flame's loop window skips it in code instead.
//
// It does NOT normalise or compress: the levels are the author's, and per-event
// gain is set in ArenaAudio where it can be balanced against everything else.
// ─────────────────────────────────────────────────────────────────────────────

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readdir, mkdir, stat } from 'node:fs/promises'
import { join, basename } from 'node:path'

const run = promisify(execFile)
const SRC = 'assets-src/sounds'
const OUT = 'public/sounds'
const BITRATE = '96k'
const SILENCE_FLOOR = '-45dB'

const kb = (n) => `${(n / 1024).toFixed(1)} KB`

// Trim from the head, reverse, trim from the (now) head, reverse back.
const TRIM = [
  `silenceremove=start_periods=1:start_threshold=${SILENCE_FLOOR}:start_silence=0.005`,
  'areverse',
  `silenceremove=start_periods=1:start_threshold=${SILENCE_FLOOR}:start_silence=0.02`,
  'areverse',
].join(',')

async function main() {
  const only = process.argv.slice(2)
  await mkdir(OUT, { recursive: true })

  let files
  try {
    files = (await readdir(SRC)).filter((f) => /\.(mp3|wav|ogg|m4a)$/i.test(f))
  } catch {
    console.error(`No ${SRC}/ directory — nothing to optimize.`)
    process.exit(1)
  }
  if (only.length) {
    const want = only.map((a) => basename(a).replace(/\.\w+$/, '').toLowerCase())
    files = files.filter((f) => want.includes(basename(f).replace(/\.\w+$/, '').toLowerCase()))
  }
  if (!files.length) { console.error('No matching source sounds.'); process.exit(1) }

  let before = 0, after = 0
  for (const f of files) {
    const src = join(SRC, f)
    const dst = join(OUT, basename(f).replace(/\.\w+$/, '') + '.mp3')
    // Never re-encode UP: a 64 kbps source gets no better by being stored at
    // 96, it just gets bigger.
    let rate = BITRATE
    try {
      const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=bit_rate', '-of', 'csv=p=0', src])
      const kbps = Math.round(parseInt(stdout.trim(), 10) / 1000)
      if (Number.isFinite(kbps) && kbps > 0) rate = `${Math.min(96, kbps)}k`
    } catch { /* unknown source bitrate — use the default */ }
    try {
      await run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-ac', '1', '-b:a', rate, '-af', TRIM, dst])
    } catch (e) {
      console.error(`✖ ${f} — ffmpeg failed. Is ffmpeg on PATH?\n  ${e.message.split('\n')[0]}`)
      process.exit(1)
    }
    const a = (await stat(src)).size, b = (await stat(dst)).size
    before += a; after += b
    console.log(`✓ ${basename(dst).padEnd(24)} ${kb(a).padStart(9)} → ${kb(b).padStart(9)}`)
  }
  console.log(`\n${files.length} file(s): ${kb(before)} → ${kb(after)} (${Math.round((1 - after / before) * 100)}% smaller)`)
  console.log('Reminder: playback offsets/loop points live in src/managers/arena/ArenaAudio.js —')
  console.log('re-check them if a source file was replaced rather than re-encoded.')
}

main()
