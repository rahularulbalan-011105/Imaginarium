import * as THREE from 'three'

// What a robot stands on in a preview: its painted start square, as in the
// arena, and a soft shadow under it. Everything goes into `own` so the preview
// can dispose it when it closes.
export function makePlatform(r, color, own) {
  const g = new THREE.Group()
  const flat = (geo, mat, y) => {
    const m = new THREE.Mesh(geo, mat)
    m.rotation.x = -Math.PI / 2
    m.position.y = y
    own.push(geo, mat)
    g.add(m)
  }
  const side = r * 1.9
  flat(new THREE.PlaneGeometry(side, side), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }), -r * 0.02)

  const c = document.createElement('canvas'); c.width = c.height = 128
  const x = c.getContext('2d'), fade = x.createRadialGradient(64, 64, 8, 64, 64, 64)
  fade.addColorStop(0, 'rgba(0,0,0,.5)'); fade.addColorStop(1, 'rgba(0,0,0,0)')
  x.fillStyle = fade; x.fillRect(0, 0, 128, 128)
  const tex = new THREE.CanvasTexture(c)
  own.push(tex)
  flat(new THREE.PlaneGeometry(r * 1.8, r * 1.8), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }), -r * 0.01)
  return { group: g }
}
