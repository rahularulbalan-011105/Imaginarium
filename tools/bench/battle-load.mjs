// How many battles can one server carry? Fills rooms with real matches, every
// player driving and using a weapon, and reports what the server says it cost.
//   npm run build:server && node tools/bench/battle-load.mjs [rooms] [seconds]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import * as THREE from 'three'
import { io } from 'socket.io-client'
const ROOMS = +process.argv[2] || 5, SECS = +process.argv[3] || 12, PORT = 8811, URL = `http://127.0.0.1:${PORT}`
const HULLS = JSON.parse(fs.readFileSync('src/combat/weaponHulls.json')), half = { x: 2.4, y: 0.8, z: 2.8 }
const bot = (w) => {
  let rear = -1e9; for (const r of Object.values(HULLS[w])) for (const h of r) for (let i = 0; i < h.length; i += 3) rear = Math.max(rear, h[i])
  const F = new THREE.Matrix4().makeTranslation(0, -half.y + 0.12, half.z + rear * 0.5).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)).multiply(new THREE.Matrix4().makeScale(0.5, 0.5, 0.5)).toArray()
  const z = { x: 0, y: 0, z: 0 }
  return { schema: 1, rootId: 'c', name: w, bonds: [], attachments: {}, parts: [{ id: 'c', name: 'c', type: 'box', position: { x: 0, y: 1, z: 0 }, rotation: z, scale: half, physics: { material: 'plastic' } }, { id: 'w', name: w, type: 'csg', position: z, rotation: z, scale: { x: 0.5, y: 0.5, z: 0.5 }, weaponId: w }], body: { half, comY: 0, weapons: [{ weaponId: w, frames: Object.fromEntries(Object.keys(HULLS[w]).map(r => [r, F])) }], parts: [{ id: 'c', c: z, h: half }] } }
}
const srv = spawn(process.execPath, ['server/dist/server.mjs'], { env: { ...process.env, PORT, LOG_LEVEL: 'quiet' }, stdio: 'ignore' })
const wait = (ms) => new Promise(r => setTimeout(r, ms)), ask = (s, e, p = {}) => new Promise(r => s.emit(e, p, r))
for (let i = 0; i < 40; i++) { try { await fetch(`${URL}/health`); break } catch { await wait(250) } }
let bytes = 0, snaps = 0, playing = 0
const mk = () => { const s = io(URL, { transports: ['websocket'], auth: { playerId: `bench-${Math.random()}-${Math.random()}`, protocol: 5 }, forceNew: true }); s.on('s:loadout', l => s.emit('c:loaded', { match: l.match, arena: l.arena.id })); s.on('s:snapshot', (x) => { if (!s.go) { s.go = true; playing++ } snaps++; bytes += JSON.stringify(x).length }); return s }
const all = [], names = Object.keys(HULLS)
for (let i = 0; i < ROOMS; i++) {
  const a = mk(), b = mk(); all.push(a, b)
  const m = await ask(a, 'c:createRoom'); if (!m.ok) { console.log(m.reason); break }
  await ask(b, 'c:joinRoom', { code: m.code })
  for (const [s, w] of [[a, names[(i * 2) % 12]], [b, names[(i * 2 + 1) % 12]]]) await ask(s, 'c:submitRobot', { robot: bot(w) })
  await ask(a, 'c:setMode', { mode: 'COMBINED' }); await ask(b, 'c:setMode', { mode: 'COMBINED' })
  await ask(a, 'c:setReady'); await ask(b, 'c:setReady')
}
await wait(5000)
let q = 0; const t = setInterval(() => { q++; for (const s of all) { s.emit('c:input', { fwd: Math.sin(q / 40) > -0.3 ? 1 : -1, turn: Math.sin(q / 25), seq: q }); if (q % 45 === 0) s.emit('c:action', { slot: 0, action: ['spin', 'strike', 'flip', 'disc', 'lift', 'close', 'grab'][q / 45 % 7 | 0], phase: 'press' }) } }, 33)
const cpu0 = (await (await fetch(`${URL}/metrics`)).json()).cpuSeconds; bytes = snaps = 0; const t0 = Date.now()
await wait(SECS * 1000); clearInterval(t)
const r = await (await fetch(`${URL}/metrics`)).json(), el = (Date.now() - t0) / 1000
console.log(JSON.stringify({ rooms: ROOMS, playing, liveMatches: r.liveMatches, tickMs: r.tickMs, worstTickMs: r.worstTickMs, cpuPercentOfOneCore: Math.round((r.cpuSeconds - cpu0) / el * 100), memoryMb: r.memoryMb, snapshotsPerSecondEach: Math.round(snaps / el / all.length), downKBperSecondEach: +(bytes / el / all.length / 1024).toFixed(1), errors: r.errors }))
for (const s of all) s.close(); srv.kill(); process.exit(0)
