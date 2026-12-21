import * as THREE from 'three'
import { makeCrowd } from './cageCrowd.js'
import { ArenaHazards, HAZARD, padSize } from '../../combat/arenaHazards.js'

// ─────────────────────────────────────────────────────────────────────────────
// The Cage — how it LOOKS: a televised steel combat box. Scuffed dark floor with
// a blue and a red start square, a painted centre mark, saw slots, yellow ribbed
// bumpers under tall clear walls, a crew booth, a standing crowd in the dark.
//
// Drawing only. Solid shapes come from cageBlocks() (combat/arenaLayout.js), the
// saws' and screws' behaviour from combat/arenaHazards.js; both are shared with
// the battle server. env.setHazards(ms) poses the blades for a moment of the round.
// Called by ArenaEnvironment.build, which owns saving, restoring and disposal.
// ─────────────────────────────────────────────────────────────────────────────

const K = {
  bg: 0x05060a, floor: '#222426', blue: '#2a86ad', red: '#94182a', yellow: '#dcb516', white: '#d3d7d9',
  black: 0x0c0d10, frame: 0x15171b, bumper: 0xe2b70c,
}

export function buildCage(env, { scene, renderer, plan, wallH, wallT, fixtures, own, tex, std, basic, rng, canvas }) {
  const half = plan.half, g = env.group, far = Math.max(1, half / 26), rt = Math.sqrt(far)
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3()
  const box = own(new THREE.BoxGeometry(1, 1, 1))
  const add = (mesh, x, y, z, parent = g) => { mesh.position.set(x, y, z); parent.add(mesh); return mesh }
  const cube = (mat, sx, sy, sz, x, y, z, parent) => { const m = add(new THREE.Mesh(box, mat), x, y, z, parent); m.scale.set(sx, sy, sz); return m }
  const many = (geo, mat, list, parent = g) => {   // list: [x, y, z, sx, sy, sz, yaw]
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length))
    m.count = list.length
    list.forEach(([x, y, z, sx = 1, sy = 1, sz = 1, yaw = 0], i) => m.setMatrixAt(i, M.compose(P.set(x, y, z), Q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw), S.set(sx, sy, sz))))
    m.frustumCulled = false
    parent.add(m)
    return m
  }
  const hazards = new ArenaHazards(plan)

  scene.background = new THREE.Color(K.bg)
  scene.fog = new THREE.Fog(K.bg, 80 * far, 200 * far)
  if (renderer) {
    renderer.toneMappingExposure = 1.1
    scene.environment = own(lampReflections(renderer)).texture     // what steel, rubber and the floor reflect
    scene.environmentIntensity = 0.55
  }

  // ── Floor: worn, rubbed-down steel that catches the lamps ──
  const size = half * 2
  const grain = canvas(1024, 1024), wear = tex(paintWear(grain, rng), { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, colorSpace: THREE.NoColorSpace })
  wear.repeat.set(4, 4)
  const floor = new THREE.Mesh(own(new THREE.PlaneGeometry(size, size)), std({ map: tex(paintFloor({ plan, fixtures, slots: hazards.slots, rng, canvas })), roughnessMap: wear, roughness: 0.92, bumpMap: wear, bumpScale: 0.6, metalness: 0.3 }))
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true
  add(floor, 0, 0, 0)
  const dark = std({ color: K.black, roughness: 0.75, metalness: 0.3 })
  cube(dark, size + 1, 4 * far, size + 1, 0, -2 * far - 0.03, 0)
  const hallFloor = new THREE.Mesh(own(new THREE.CircleGeometry(190 * far, 40)), std({ color: 0x08090c, roughness: 0.95 }))
  hallFloor.rotation.x = -Math.PI / 2; add(hallFloor, 0, -0.6, 0)

  // Mouse aim: the floor plane and four full-height wall boxes, never drawn.
  const unseen = own(new THREE.MeshBasicMaterial({ visible: false }))
  const aim = new THREE.Mesh(own(new THREE.PlaneGeometry(size, size)), unseen)
  aim.rotation.x = -Math.PI / 2; aim.userData.isAimPlane = true; add(aim, 0, 0, 0)
  env.aimTargets = [aim]

  // ── Walls: kick plate, yellow ribbed bumper, clear panes in a black frame ──
  const kickH = wallH * 0.42, bumpH = wallH * 0.3, glassTop = wallH + 8 * rt
  const frame = std({ color: K.frame, roughness: 0.42, metalness: 0.6 })
  const yellow = std({ color: K.bumper, roughness: 0.48, metalness: 0.05 })
  const glass = std({ color: 0x9fc0d8, transparent: true, opacity: 0.09, roughness: 0.04, metalness: 0.6, envMapIntensity: 1.6, depthWrite: false, side: THREE.DoubleSide })
  const ribs = [], posts = [], beams = [], bolts = []
  const ribStep = 0.62 * far, face = half - wallT / 2
  const SIDES = [['z', -1, '-z'], ['z', 1, '+z'], ['x', -1, '-x'], ['x', 1, '+x']]
  // u runs along the side, `out` is the distance from the middle
  const at = (axis, sgn, u, y, out) => (axis === 'z' ? [u, y, sgn * out] : [sgn * out, y, u])
  const yawOf = (axis, sgn) => (axis === 'z' ? (sgn < 0 ? 0 : Math.PI) : sgn < 0 ? Math.PI / 2 : -Math.PI / 2)   // faces the middle
  const nPost = Math.round(size / (6.5 * rt))
  for (const [axis, sgn] of SIDES) {
    const span = (t, y0, y1, d, mat) => cube(mat, axis === 'z' ? t : d, y1 - y0, axis === 'z' ? d : t, ...at(axis, sgn, 0, (y0 + y1) / 2, half))
    span(size + wallT, 0, kickH, wallT, dark)
    env.aimTargets.push(span(size, 0, wallH, wallT, unseen))
    const pane = new THREE.Mesh(box, glass)
    pane.scale.set(axis === 'z' ? size : 0.08, glassTop - kickH, axis === 'z' ? 0.08 : size)
    add(pane, ...at(axis, sgn, 0, (glassTop + kickH) / 2, half + 0.1))
    for (let u = -half + ribStep / 2; u < half; u += ribStep) ribs.push([...at(axis, sgn, u, bumpH / 2 + 0.04, face), ribStep * 0.47, bumpH, ribStep * 0.47])
    for (let i = 0; i <= nPost; i++) {
      const u = -half + (size * i) / nPost
      posts.push([...at(axis, sgn, u, glassTop / 2, half + 0.4), 0.36 * rt, glassTop, 0.5 * rt])
      for (let y = kickH + 1; y < glassTop; y += 2 * rt) bolts.push([...at(axis, sgn, u, y, half + 0.4 - 0.27 * rt), 0.1 * rt, 0.1 * rt, 0.1 * rt])
    }
    for (const y of [kickH + 0.1, wallH + 2.6 * rt, glassTop]) beams.push([...at(axis, sgn, 0, y, half + 0.4), size + 1, 0.24 * rt, 0.34, axis === 'z' ? 0 : Math.PI / 2])
  }
  many(own(new THREE.CylinderGeometry(1, 1, 1, 10)), yellow, ribs)
  many(box, frame, posts); many(box, frame, beams)
  many(own(new THREE.SphereGeometry(1, 6, 4)), std({ color: 0x7d838a, roughness: 0.35, metalness: 0.8 }), bolts)

  // ── Floor screws, their housings, and the saws ──
  const screws = buildFixtures({ fixtures, add, own, tex, std, yellow, dark, rng, canvas })
  const saws = buildSaws({ hazards, add, own, std, basic })
  env.setHazards = (t) => {
    // Flights turn the way they drag: outward along the wall.
    for (const s of screws) s.mesh.rotation.z = -s.sz * (t / 1000) * HAZARD.spin.screw
    for (const s of saws) {
      const { up, warn } = hazards.state(t, s.slot)
      s.blade.visible = up > 0
      s.blade.position.y = -s.slot.r * 1.05 + up * s.slot.r * 1.05
      s.blade.rotation.z = -(t / 1000) * HAZARD.spin.saw
      s.light.visible = warn && (up > 0 || Math.floor(t / 120) % 2 === 0)
    }
  }
  env.setHazards(0)

  // ── The crowd, the booth and the lights, one group a side ──
  env._sides = {}
  env._overhead = []
  const rand = rng(19), lamp = basic({ color: 0xf4f8ff, toneMapped: false })
  const people = makeCrowd({ own, std, rand, scale: far })
  const DARK = [0x101217, 0x181b22, 0x0d0e12, 0x20232b, 0x2a2d35, 0x3a3d44], RED = [0xa3141f, 0x7d1019, 0xc02330, 0x15171c], BLUE = [0x16527a, 0x1e6d9c, 0x101217, 0x20232b]
  const boothW = Math.min(size * 0.42, 22 * far)
  const neon = { '-z': tex(paintNeon(canvas, '#cfe4ff', '#5aa6ff')), '+z': tex(paintNeon(canvas, '#cfe4ff', '#5aa6ff')), '-x': tex(paintNeon(canvas, '#bfeaff', '#18a0e8')), '+x': tex(paintNeon(canvas, '#ffd0d4', '#ff2438')) }
  // Light shafts: soft at their edges, and gone close to the camera (a flat cone shows as hard triangles).
  const beamMat = own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying float vY; varying vec3 vN, vP; void main() { vY = uv.y; vec4 p = modelViewMatrix * vec4(position, 1.0); vP = p.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * p; }',
    fragmentShader: 'varying float vY; varying vec3 vN, vP; void main() { float edge = abs(dot(normalize(vN), normalize(vP))); gl_FragColor = vec4(vec3(0.75, 0.83, 0.92) * 0.12 * vY * vY * edge * edge * smoothstep(' + (half * 0.5).toFixed(1) + ', ' + (half * 1.1).toFixed(1) + ', -vP.z), 1.0); }',
  }))
  const beamGeo = own(new THREE.CylinderGeometry(0.7 * rt, 7 * far, 1, 24, 1, true))
  for (const [axis, sgn, key] of SIDES) {
    const side = new THREE.Group(); side.name = 'venue' + key; env._sides[key] = side; g.add(side)
    const fans = [], steps = [], rails = [], along = axis === 'z' ? 0 : Math.PI / 2, facing = yawOf(axis, sgn)
    for (let k = 0; k < 5; k++) {
      const out = half + (3.2 + k * 2.3) * far, y = (k * 1.25 + 0.4) * far, len = size + k * 3 * far
      steps.push([...at(axis, sgn, 0, y / 2 - 0.3, out), len, y + 0.6, 2.3 * far, along])
      rails.push([...at(axis, sgn, 0, y + 0.02, out - 1.1 * far), len, 0.06 * far, 0.06 * far, along])
      for (let u = -len / 2 + 1; u < len / 2 - 1; u += (0.95 + rand() * 0.75) * far) {
        if (key === '-z' && Math.abs(u) < boothW / 2 + far) continue
        fans.push([...at(axis, sgn, u, y, out + (rand() - 0.5) * far), facing])
      }
    }
    many(box, dark, steps, side)
    many(box, basic({ color: key === '+x' ? 0x7a1020 : key === '-x' ? 0x0f5580 : 0x3a4654 }), rails, side)
    people(fans, side, key === '+x' ? [...RED, ...DARK] : key === '-x' ? [...BLUE, ...DARK] : [...DARK, ...DARK, 0x7d1019, 0x16527a])
    // Work lights behind the stands, lamps on the truss, and the haze they light.
    const y = glassTop + 7 * rt, lows = [], tops = [], cans = []
    for (let i = 0; i < 7; i++) lows.push([...at(axis, sgn, -half + (size * (i + 0.5)) / 7, 8.6 * far, half + 14.5 * far), 1.8 * far, 0.22 * far, 0.2, along])
    for (let i = 0; i < 8; i++) {
      const u = -half + (size * (i + 0.5)) / 8
      tops.push([...at(axis, sgn, u, y - 0.62 * rt, half + 2), 1.5 * rt, 0.12, 0.9 * rt, along]); cans.push([...at(axis, sgn, u, y - 0.2 * rt, half + 2), 1.8 * rt, 0.8 * rt, 1.2 * rt, along])
    }
    many(box, lamp, lows, side)
    env._overhead.push(many(box, lamp, tops, side), many(box, dark, cans, side), many(box, frame, [[...at(axis, sgn, 0, y, half + 2), size + 6, 0.45, 0.45, along], [...at(axis, sgn, 0, y + 1.5, half + 2), size + 6, 0.3, 0.3, along]], side))
    for (const u of [-0.55, 0, 0.55]) {
      const shaft = new THREE.Mesh(beamGeo, beamMat), top = P.set(...at(axis, sgn, u * half, y, half + 2)).clone(), low = new THREE.Vector3(...at(axis, sgn, u * half * 0.7, 0, half * 0.45))
      shaft.position.copy(top).add(low).multiplyScalar(0.5); shaft.scale.y = top.distanceTo(low)
      shaft.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, top.sub(low).normalize())
      side.add(shaft); env._overhead.push(shaft)
    }
    // Neon signs in the dark behind the crowd.
    const sign = basic({ map: neon[key], transparent: true, toneMapped: false, depthWrite: false })
    const signGeo = own(new THREE.PlaneGeometry(20 * far, 10 * far))
    for (const u of [-0.62, 0.62]) add(new THREE.Mesh(signGeo, sign), ...at(axis, sgn, u * half, 13.5 * far, half + 15 * far), side).rotation.y = facing
  }

  // Crew booth over the far wall: lit from inside, screens at the back, crew at the glass.
  const by = wallH + 0.9 * far, bh = 4 * far, bz = -half - 2.6 * far, booth = env._sides['-z']
  cube(dark, boothW, 0.4 * far, 4.4 * far, 0, by - 0.2 * far, bz, booth)
  cube(frame, boothW + far, 0.6 * far, 4.8 * far, 0, by + bh, bz, booth)
  cube(std({ color: 0x1c2026, roughness: 0.8 }), boothW, bh, 0.3, 0, by + bh / 2, bz - 2 * far, booth)
  many(box, frame, [-1, -0.67, -0.33, 0, 0.33, 0.67, 1].map(t => [t * boothW / 2, by + bh / 2, bz + 2.2 * far, 0.2 * far, bh, 0.2 * far]), booth)
  many(box, lamp, [-0.3, 0.3].map(t => [t * boothW, by + bh - 0.4 * far, bz, boothW * 0.3, 0.1 * far, 0.3 * far]), booth)
  many(box, basic({ color: 0x2f7fb8, toneMapped: false }), [-0.38, -0.13, 0.13, 0.38].map(t => [t * boothW, by + bh * 0.62, bz - 1.8 * far, boothW * 0.17, bh * 0.36, 0.1]), booth)
  const inBooth = (ts, shirts) => people(ts.map(t => [t * boothW, by, bz + 0.9 * far, 0]), booth, shirts, 0)
  inBooth([-0.43, -0.37, -0.28], DARK); inBooth([-0.08, 0.03, 0.12], [0xe6e8ea, 0x15171c]); inBooth([0.24, 0.31, 0.38, 0.44], RED)
  // The booth's glass is a lean-out window: angled panes above the name.
  const front = new THREE.Mesh(own(new THREE.PlaneGeometry(boothW, bh)), glass)
  add(front, 0, by + bh / 2, bz + 2.35 * far, booth)

  // Scoreboards over both ends (ArenaEnvironment redraws them).
  const [bc, bctx] = canvas(1024, 512)
  env._board = { cv: bc, ctx: bctx, tex: tex(bc), player: 'YOU', enemy: 'ENEMY', t: -1 }
  env._drawBoard(0)
  const screenMat = basic({ map: env._board.tex, toneMapped: false }), screenGeo = own(new THREE.PlaneGeometry(13 * rt, 6.5 * rt))
  for (const [key, sgn] of [['-x', -1], ['+x', 1]]) {
    const y = glassTop + 3.4 * rt, x = sgn * (half + 6)
    cube(dark, 0.5, 7.2 * rt, 13.7 * rt, x + sgn * 0.3, y, 0, env._sides[key])
    add(new THREE.Mesh(screenGeo, screenMat), x, y, 0, env._sides[key]).rotation.y = yawOf('x', sgn)
  }

  // ── Light: hard white pools from the truss, a red and a blue wash at the ends ──
  g.add(new THREE.HemisphereLight(0xb9cbe6, 0x1a1c20, 0.32))
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const s = new THREE.SpotLight(sx < 0 ? 0xeaf3ff : 0xfff2ea, 1.35, 0, 0.62, 0.85, 0)
    s.position.set(sx * half * 0.85, glassTop + 16 * rt, sz * half * 0.85)
    s.target.position.set(sx * half * 0.28, 0, sz * half * 0.22)
    g.add(s, s.target)
  }
  for (const [x, c] of [[-1, 0x2090e0], [1, 0xe0203a]]) for (const z of [-0.6, 0.6]) { const p = new THREE.PointLight(c, 70 * far * far, 30 * far, 2); p.position.set(x * (half - 2), 5 * rt, z * half); g.add(p) }
}

/** The arena's lamps as a reflection map: long bright tubes in a dark room. */
function lampReflections(renderer) {
  const room = new THREE.Scene(), geo = new THREE.BoxGeometry(), mats = []
  const put = (color, k, x, y, z, sx, sy, sz, side = THREE.FrontSide) => { const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side }); mats.push(m); const b = new THREE.Mesh(geo, m); b.position.set(x, y, z); b.scale.set(sx, sy, sz); room.add(b) }
  put(0x20242b, 1, 0, 4, 0, 30, 16, 30, THREE.BackSide)
  put(0x16171a, 1, 0, -3.9, 0, 29, 0.2, 29)
  for (let i = -2; i <= 2; i++) { put(0xf2f7ff, 14, i * 5, 11, -9, 2.6, 0.2, 0.7); put(0xf2f7ff, 14, i * 5, 11, 9, 2.6, 0.2, 0.7); put(0xf2f7ff, 8, i * 5, 11, 0, 0.6, 0.2, 5) }
  put(0x1c8fe0, 5, -14, 2, 0, 0.2, 1.4, 18); put(0xe0203a, 5, 14, 2, 0, 0.2, 1.4, 18)
  put(0xe2b70c, 1.4, 0, -2.6, -14, 28, 1.6, 0.2); put(0xe2b70c, 1.4, 0, -2.6, 14, 28, 1.6, 0.2)
  const gen = new THREE.PMREMGenerator(renderer), target = gen.fromScene(room, 0.02)
  gen.dispose(); geo.dispose(); for (const m of mats) m.dispose()
  return target
}

function buildSaws({ hazards, add, own, std, basic }) {
  if (!hazards.slots.length) return []
  const r = hazards.slots[0].r, teeth = 20, shape = new THREE.Shape()
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2, b = ((i + 0.75) / teeth) * Math.PI * 2
    shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.86); shape.lineTo(Math.cos(b) * r, Math.sin(b) * r)
  }
  shape.closePath()
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2, h = new THREE.Path(); h.absarc(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5, r * 0.13, 0, Math.PI * 2, true); shape.holes.push(h) }
  const t = r * 0.09, geo = own(new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false }).translate(0, 0, -t / 2))
  const steel = std({ color: 0xc3c9cf, roughness: 0.22, metalness: 0.9, envMapIntensity: 1.6 }), glow = basic({ color: 0xff2a1c, toneMapped: false })
  return hazards.slots.map((slot) => {
    const blade = add(new THREE.Mesh(geo, steel), slot.x, -r, slot.z); blade.castShadow = true
    const light = add(new THREE.Mesh(own(new THREE.RingGeometry(1, 1.12, 4, 1, Math.PI / 4)), glow), slot.x, 0.03, slot.z)
    light.rotation.x = -Math.PI / 2; light.scale.set(slot.w * 0.74, slot.d * 0.78, 1)
    return { slot, blade, light }
  })
}

function buildFixtures({ fixtures, add, own, tex, std, yellow, dark, rng, canvas }) {
  const lidTex = tex(paintSteel(canvas, rng), { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping }); lidTex.repeat.set(0.14, 0.14)
  const plate = std({ map: lidTex, roughness: 0.42, metalness: 0.45 }), steel = std({ color: 0xaab0b6, roughness: 0.3, metalness: 0.88, envMapIntensity: 1.5, side: THREE.DoubleSide }), red = std({ color: 0xb01626, roughness: 0.5, metalness: 0.1 })
  const made = {}, turning = [], M = new THREE.Matrix4()
  const once = (key, make) => (made[key] ||= own(make()))
  const row = (geo, mat, spots) => { const m = new THREE.InstancedMesh(geo, mat, spots.length); spots.forEach((p, i) => m.setMatrixAt(i, M.makeTranslation(...p))); m.frustumCulled = false; m.castShadow = true; add(m, 0, 0, 0) }
  for (const f of fixtures) {
    const { x: hx, y: hy, z: hz } = f.half, h = hy * 2, cut = Math.min(hx, hz) * 0.5
    if (f.kind === 'screw') {
      const r = Math.min(hy, hx) * 0.98, len = hz * 2, spin = new THREE.Group()
      const shaft = new THREE.Mesh(once('shaft', () => new THREE.CylinderGeometry(r * 0.44, r * 0.44, len, 20).rotateX(Math.PI / 2)), steel), flight = new THREE.Mesh(once('flight' + f.sz, () => helix(r * 0.4, r, len, r * 1.3, f.sz)), steel)
      shaft.castShadow = flight.castShadow = true
      spin.add(shaft, flight); add(spin, f.center.x - f.sx * (hx - r), r + 0.04, f.center.z)
      turning.push({ mesh: spin, sz: f.sz })
      add(new THREE.Mesh(once('bed', () => new THREE.BoxGeometry(hx * 2, 0.14, len)), dark), f.center.x, 0.07, f.center.z).receiveShadow = true
      continue
    }
    // Housing: its two inner corners cut off, a worn steel lid with a red toothed rim, ribbed yellow sides.
    const outline = (grow = 0) => {
      const a = hx + grow, b = hz + grow
      return new THREE.Shape([[-a, -b], [a - cut, -b], [a, -b + cut], [a, b - cut], [a - cut, b], [-a, b]].map(p => new THREE.Vector2(...p)))
    }
    const slab = (key, grow, height, bevel = 0) => once(key, () => new THREE.ExtrudeGeometry(outline(grow - bevel), { depth: height, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 }).rotateX(-Math.PI / 2))
    const place = (geo, mat, y) => { const m = add(new THREE.Mesh(geo, mat), f.center.x, y, f.center.z); if (f.sx > 0) m.rotation.y = Math.PI; m.castShadow = m.receiveShadow = true }
    const w = h * 0.13
    place(slab('body', -0.16, h - w * 1.5), yellow, 0)
    place(slab('sill', -0.06, h * 0.17), dark, h * 0.55)
    place(slab('trim', -0.05, h * 0.08), red, h * 0.76)
    place(slab('lid', -0.02, w * 0.4, w * 0.3), plate, h - w * 0.7)
    // The rim, walked round the floor-facing sides: [x out from the wall, z]
    const rim = [[-hx, -hz], [hx - cut, -hz], [hx, -hz + cut], [hx, hz - cut], [hx - cut, hz], [-hx, hz]], walk = (step, inset) => {
      const out = [], k = (hx - inset) / hx
      for (let i = 0; i + 1 < rim.length; i++) { const [a, b] = [rim[i], rim[i + 1]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let j = 0; j < n; j++) out.push([(a[0] + ((b[0] - a[0]) * j) / n) * k, (a[1] + ((b[1] - a[1]) * j) / n) * k]) }
      return out
    }
    const world = ([x, z], y) => [f.center.x - f.sx * x, y, f.center.z + z], rr = h * 0.055
    row(once('rib', () => new THREE.CylinderGeometry(rr, rr, h * 0.54, 8)), yellow, walk(rr * 2.1, rr).map(p => world(p, h * 0.27)))
    row(once('tooth', () => new THREE.ConeGeometry(h * 0.05, h * 0.13, 4)), red, walk(h * 0.11, h * 0.04).map(p => world(p, h * 0.87)))
    row(once('bolt', () => new THREE.CylinderGeometry(h * 0.045, h * 0.045, h * 0.05, 6)), steel, walk(h * 0.75, hx * 0.22).map(p => world(p, h + h * 0.005)))
  }
  return turning
}

/** The thread of a screw lying along z: a ribbon wound from r0 out to r1. hand ±1 = which way it winds. */
function helix(r0, r1, len, pitch, hand) {
  const n = Math.ceil((len / pitch) * 28), pos = [], idx = [], t = pitch * 0.075
  for (const d of [-t, t]) for (let i = 0; i <= n; i++) {
    const a = hand * (i / 28) * Math.PI * 2, z = Math.max(-len / 2, Math.min(len / 2, -len / 2 + (len * i) / n + d))
    for (const r of [r0, r1]) pos.push(Math.cos(a) * r, Math.sin(a) * r, z)
  }
  const row = (n + 1) * 2
  for (let i = 0; i < n; i++) {
    const a = i * 2, b = a + row
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2, b, b + 2, b + 1, b + 1, b + 2, b + 3, a + 1, b + 1, a + 3, a + 3, b + 1, b + 3)
  }
  const ind = new THREE.BufferGeometry()
  ind.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); ind.setIndex(idx)
  const g = ind.toNonIndexed(); ind.dispose(); g.computeVertexNormals()     // hard edges
  return g
}

// ── Painted surfaces ─────────────────────────────────────────────────────────
function paintNeon(canvas, core, glow) {
  const [cv, ctx] = canvas(1024, 512)
  ctx.lineCap = ctx.lineJoin = 'round'; ctx.shadowColor = glow
  const stroke = (draw) => { for (const [w, b, c] of [[20, 44, glow], [12, 22, glow], [6, 6, core]]) { ctx.lineWidth = w; ctx.shadowBlur = b; ctx.strokeStyle = c; ctx.beginPath(); draw(); ctx.stroke() } }
  // a robot's head in tube light
  ctx.translate(512, 256); ctx.scale(1.55, 1.55); ctx.translate(-512, -145)
  stroke(() => { ctx.roundRect(392, 90, 240, 170, 34); ctx.moveTo(512, 90); ctx.lineTo(512, 46); ctx.moveTo(526, 34); ctx.arc(512, 34, 14, 0, 7); ctx.moveTo(474, 165); ctx.arc(452, 165, 22, 0, 7); ctx.moveTo(594, 165); ctx.arc(572, 165, 22, 0, 7); ctx.moveTo(462, 222); ctx.lineTo(562, 222) })
  return cv
}

function paintSteel(canvas, rng) {
  const [cv, ctx] = canvas(512, 512), r = rng(83)
  ctx.fillStyle = '#a3a8ad'; ctx.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 1400; i++) { ctx.fillStyle = r() < 0.5 ? 'rgba(235,240,245,.10)' : 'rgba(30,34,40,.12)'; ctx.fillRect(r() * 512, r() * 512, 20 + r() * 160, 1) }
  for (let i = 0; i < 70; i++) { ctx.strokeStyle = r() < 0.6 ? `rgba(25,28,32,${0.2 + r() * 0.4})` : 'rgba(245,248,250,.45)'; ctx.lineWidth = 0.6 + r() * 2; const x = r() * 512, y = r() * 512, a = r() * 7, l = 20 + r() * 110; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke() }
  return cv
}

/** Roughness and bump in one: mid grey, polished tracks (dark), gouges (light). */
function paintWear([cv, ctx], rng) {
  const r = rng(61), S = 1024
  ctx.fillStyle = '#8c8c8c'; ctx.fillRect(0, 0, S, S)
  for (let i = 0; i < 90; i++) { const x = r() * S, y = r() * S, rad = 40 + r() * 150, v = r() < 0.55 ? 60 : 190, gr = ctx.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, `rgba(${v},${v},${v},.35)`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`); ctx.fillStyle = gr; ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2) }
  for (let i = 0; i < 16000; i++) { const v = 90 + Math.floor(r() * 110); ctx.fillStyle = `rgba(${v},${v},${v},.5)`; ctx.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2) }
  for (let i = 0; i < 260; i++) { const v = r() < 0.5 ? 45 : 225; ctx.strokeStyle = `rgba(${v},${v},${v},${0.2 + r() * 0.5})`; ctx.lineWidth = 0.5 + r() * 2.4; ctx.beginPath(); const a = r() * 7; ctx.arc(r() * S, r() * S, 20 + r() * 220, a, a + 0.15 + r() * 0.7); ctx.stroke() }
  return cv
}

function paintFloor({ plan, fixtures, slots, rng, canvas }) {
  const half = plan.half, S = half > 30 ? 4096 : 2048, [cv, ctx] = canvas(S, S), k = S / (half * 2), c = S / 2, r = rng(47), z = half / 26
  const X = (x) => c + x * k
  ctx.fillStyle = K.floor; ctx.fillRect(0, 0, S, S)
  for (let i = 0; i < 300; i++) {
    const x = r() * S, y = r() * S, rad = (1 + r() * 5) * z * k, gr = ctx.createRadialGradient(x, y, 0, x, y, rad), v = r() < 0.6 ? '8,9,11' : '104,110,116'
    gr.addColorStop(0, `rgba(${v},${0.05 + r() * 0.12})`); gr.addColorStop(1, `rgba(${v},0)`)
    ctx.fillStyle = gr; ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }
  // plate seams, screw heads along them, and the long white boundary
  ctx.strokeStyle = 'rgba(5,6,7,.75)'; ctx.lineWidth = 0.06 * z * k
  for (let i = -3; i <= 3; i++) { const p = X((i * half) / 3.5); ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, S); ctx.moveTo(0, p); ctx.lineTo(S, p); ctx.stroke() }
  ctx.fillStyle = 'rgba(120,126,132,.5)'
  for (let i = -3; i <= 3; i++) for (let u = -half; u < half; u += half / 14) for (const [a, b] of [[(i * half) / 3.5 + 0.28 * z, u], [u, (i * half) / 3.5 + 0.28 * z]]) { ctx.beginPath(); ctx.arc(X(a), X(b), 0.06 * z * k, 0, 7); ctx.fill() }
  const q = half * 0.72
  ctx.strokeStyle = 'rgba(205,210,214,.4)'; ctx.lineWidth = 0.09 * z * k; ctx.strokeRect(X(-q), X(-q), q * 2 * k, q * 2 * k)

  // start squares: blue is yours, red is theirs
  const pads = [0, 1].map(i => ({ x: plan.spawns[i].x, w: padSize(plan, i), fill: i ? K.red : K.blue }))
  for (const p of pads) { ctx.fillStyle = p.fill; ctx.fillRect(X(p.x - p.w / 2), X(-p.w / 2), p.w * k, p.w * k) }

  // centre mark: a blue and a red block C, back to back, with the name along one side
  const inner = Math.min(...pads.map(p => Math.abs(p.x) - p.w / 2)), m = Math.min(half * 0.27, Math.max(inner * 0.92, half * 0.14))
  const blockC = (dir, fill) => {
    const w = m, h = m * 1.12, t = m * 0.3, y0 = X(-h / 2), R = m * 0.14 * k
    ctx.save(); ctx.translate(c, 0); ctx.scale(dir, 1)
    ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(0, y0, w * k, h * k, [0, R, R, 0]); ctx.fill()
    ctx.fillStyle = K.floor; ctx.fillRect(t * 1.05 * k, y0 + t * k, w * k, (h - t * 2) * k)
    ctx.restore()
  }
  blockC(-1, K.blue); blockC(1, K.red)

  // small round floor anchors
  const blocked = (x, y, w) => pads.some(p => Math.abs(x - p.x) < p.w / 2 + w && Math.abs(y) < p.w / 2 + w) || fixtures.some(f => Math.abs(x - f.center.x) < f.half.x + w && Math.abs(y - f.center.z) < f.half.z + w)
  for (const [px, py] of [[0, 0.62], [0, -0.62], [0.42, 0.42], [-0.42, 0.42], [0.42, -0.42], [-0.42, -0.42], [0.5, 0.62], [-0.5, 0.62], [0.5, -0.62], [-0.5, -0.62], [0.13, 0.36], [-0.13, 0.36]]) {
    const x = px * half, y = py * half, rad = half * 0.013
    if (blocked(x, y, rad * 2)) continue
    ctx.fillStyle = K.yellow; ctx.beginPath(); ctx.arc(X(x), X(y), rad * k, 0, 7); ctx.fill()
    ctx.fillStyle = '#17181a'; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(X(x), X(y), rad * 0.72 * k, i * 2.094, i * 2.094 + 1.15); ctx.arc(X(x), X(y), rad * 0.25 * k, i * 2.094 + 1.15, i * 2.094, true); ctx.fill() }
  }

  // wear: tyre arcs, gouges, scraped paint. Thickest where robots start and meet.
  ctx.lineCap = 'round'
  const busy = [[0, m * 1.2], ...pads.map(p => [p.x, p.w * 0.6])]
  for (let i = 0; i < 620; i++) {
    const a = r() * 7, rad = (1.5 + r() * 9) * z * k, spot = r() < 0.55 ? busy[Math.floor(r() * 3)] : null
    const x = spot ? X(spot[0] + (r() - 0.5) * spot[1] * 2) : r() * S, y = spot ? X((r() - 0.5) * spot[1] * 1.7) : r() * S
    ctx.strokeStyle = r() < 0.75 ? `rgba(6,7,8,${0.25 + r() * 0.5})` : `rgba(165,171,176,${0.1 + r() * 0.28})`
    ctx.lineWidth = (0.015 + r() * r() * 0.16) * z * k
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * rad, y + Math.sin(a) * rad, rad, a + Math.PI - 0.1 - r() * 0.5, a + Math.PI + r() * 0.4); ctx.stroke()
  }
  // paint flaked back to the floor, and grit
  for (let i = 0; i < 500; i++) { const [sx, sw] = busy[i % 3]; ctx.fillStyle = `rgba(34,36,38,${0.4 + r() * 0.5})`; ctx.fillRect(X(sx + (r() - 0.5) * sw * 1.8), X((r() - 0.5) * sw * 1.6), (0.05 + r() * 0.5) * z * k, (0.02 + r() * 0.09) * z * k) }
  for (let i = 0; i < 2200; i++) { ctx.fillStyle = r() < 0.6 ? 'rgba(6,7,8,.5)' : 'rgba(190,196,200,.28)'; ctx.fillRect(r() * S, r() * S, 1 + r() * 0.1 * z * k, 1 + r() * 0.04 * z * k) }

  // saw slots: yellow outline, dark slats either side of the blade's cut
  for (const s of slots) {
    const x0 = X(s.x - s.w / 2), y0 = X(s.z - s.d / 2), W = s.w * k, H = s.d * k
    ctx.fillStyle = '#0c0d0f'; ctx.fillRect(x0, y0, W, H)
    ctx.fillStyle = '#2b2d31'; for (const v of [0.12, 0.28, 0.64, 0.8]) ctx.fillRect(x0 + W * 0.08, y0 + H * v, W * 0.84, H * 0.09)
    ctx.fillStyle = '#000'; ctx.fillRect(x0 + W * 0.05, y0 + H * 0.44, W * 0.9, H * 0.12)
    ctx.strokeStyle = K.yellow; ctx.lineWidth = Math.max(2, s.w * 0.055 * k); ctx.strokeRect(x0, y0, W, H)
  }
  // dirt and shade gathered at the foot of the walls and the housings, with the bumper's yellow bounced into it
  const edge = (x, y, w, h, dx, dy, len, rgb, a) => { const gr = ctx.createLinearGradient(x, y, x + dx * len, y + dy * len); gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`); ctx.fillStyle = gr; ctx.fillRect(dx < 0 ? x - len : x, dy < 0 ? y - len : y, w || len, h || len) }
  for (const [len, rgb, a] of [[half * 0.13 * k, '190,150,20', 0.2], [half * 0.035 * k, '0,0,0', 0.75]]) { edge(0, 0, S, 0, 0, 1, len, rgb, a); edge(0, S, S, 0, 0, -1, len, rgb, a); edge(0, 0, 0, S, 1, 0, len, rgb, a); edge(S, 0, 0, S, -1, 0, len, rgb, a) }
  for (const f of fixtures) { ctx.save(); ctx.shadowColor = '#000'; ctx.shadowBlur = 0.9 * z * k; ctx.fillStyle = 'rgba(0,0,0,.8)'; ctx.fillRect(X(f.center.x - f.half.x), X(f.center.z - f.half.z), f.half.x * 2 * k, f.half.z * 2 * k); ctx.restore() }
  return cv
}
