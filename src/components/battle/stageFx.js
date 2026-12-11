import * as THREE from 'three'

// The battle stage floor for a robot preview: an eight-sided plinth with a lit
// edge, two rings of dashes turning against each other, and embers drifting up.
// Everything goes into `own` so the preview can dispose it when it closes.
export function makePlatform(r, color, own, accent = 0xf97316) {
  const g = new THREE.Group()
  const baseG = new THREE.CylinderGeometry(r * 1.0, r * 1.1, r * 0.1, 8)
  baseG.rotateY(Math.PI / 8)
  const baseM = new THREE.MeshStandardMaterial({ color: 0x1b2128, roughness: 0.45, metalness: 0.7 })
  const edgeG = new THREE.EdgesGeometry(baseG), edgeM = new THREE.LineBasicMaterial({ color })
  const base = new THREE.Mesh(baseG, baseM); base.position.y = -r * 0.055
  const edge = new THREE.LineSegments(edgeG, edgeM); edge.position.y = -r * 0.055
  const topG = new THREE.CircleGeometry(r * 0.78, 48), topM = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.1 })
  const top = new THREE.Mesh(topG, topM); top.rotation.x = -Math.PI / 2; top.position.y = 0.01
  own.push(baseG, baseM, edgeG, edgeM, topG, topM)
  g.add(base, edge, top)

  const dashRing = (radius, n, c, w, h) => {
    const ring = new THREE.Group()
    const dg = new THREE.BoxGeometry(w, h, h * 1.4), dm = new THREE.MeshBasicMaterial({ color: c })
    own.push(dg, dm)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, d = new THREE.Mesh(dg, dm)
      d.position.set(Math.cos(a) * radius, 0, Math.sin(a) * radius); d.rotation.y = -a
      ring.add(d)
    }
    ring.position.y = r * 0.02
    return ring
  }
  const ringA = dashRing(r * 1.22, 28, color, r * 0.16, r * 0.012)
  const ringB = dashRing(r * 1.38, 14, accent, r * 0.24, r * 0.012)
  g.add(ringA, ringB)

  const N = 44, pos = new Float32Array(N * 3), spd = new Float32Array(N)
  const seed = (i, fresh) => {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r * 1.05
    pos[i * 3] = Math.cos(a) * d; pos[i * 3 + 2] = Math.sin(a) * d
    pos[i * 3 + 1] = fresh ? Math.random() * r * 2.2 : 0
    spd[i] = r * (0.12 + Math.random() * 0.3)
  }
  for (let i = 0; i < N; i++) seed(i, true)
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  const pm = new THREE.PointsMaterial({ color: accent, size: r * 0.06, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending })
  own.push(pg, pm)
  g.add(new THREE.Points(pg, pm))

  return {
    group: g,
    update(dt, t, still) {
      if (still) return
      ringA.rotation.y += dt * 0.5
      ringB.rotation.y -= dt * 0.8
      topM.opacity = 0.08 + Math.sin(t * 2.2) * 0.04
      for (let i = 0; i < N; i++) {
        pos[i * 3 + 1] += spd[i] * dt
        pos[i * 3] += Math.sin(t + i) * dt * r * 0.05
        if (pos[i * 3 + 1] > r * 2.2) seed(i, false)
      }
      pg.attributes.position.needsUpdate = true
    },
  }
}
