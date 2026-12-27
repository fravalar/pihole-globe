import * as THREE from 'three'
import { toXYZ } from './geo'
import { landMask } from './land'

/** Colores que usa la Tierra: puntos (tinta), cuerpo oscuro (fondo) y resplandor del limbo (acento). */
export interface EarthColors {
  accent: string
  ink: string
  ground: string
}

/** Textura redonda y suave para los puntos. */
export function dotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.55, 'rgba(255,255,255,1)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

/** Tierra de puntos + esfera interior + halo de atmósfera. Devuelve lo que hay que liberar. */
export function buildEarth(
  scene: THREE.Scene,
  tex: THREE.Texture,
  c: EarthColors,
): { dispose(): void }[] {
  const isLand = landMask()
  const N = 42000
  const pts: number[] = []
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2
    const lat = Math.asin(y) * (180 / Math.PI)
    const lon = (((i * golden) % (Math.PI * 2)) * 180) / Math.PI - 180
    if (isLand(lat, lon)) pts.push(...toXYZ(lat, lon, 1))
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  const mat = new THREE.PointsMaterial({
    color: new THREE.Color(c.ink),
    size: 0.012,
    map: tex,
    transparent: true,
    opacity: 0.85,
    alphaTest: 0.2,
    depthWrite: false,
    sizeAttenuation: true,
  })
  scene.add(new THREE.Points(geo, mat))

  // esfera oscura interior: oculta los puntos del lado trasero y da cuerpo al globo
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.985, 48, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(c.ground) }),
  )
  scene.add(core)

  // halo de atmósfera: resplandor del limbo en el color de acento
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(1.14, 48, 32),
    new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: { c: { value: new THREE.Color(c.accent) } },
      vertexShader:
        'varying vec3 n; void main(){ n = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader:
        'uniform vec3 c; varying vec3 n; void main(){ float i = pow(max(0.0, 0.62 - dot(n, vec3(0.0, 0.0, 1.0))), 3.0); gl_FragColor = vec4(c * i * 0.9, i); }',
    }),
  )
  scene.add(halo)
  return [
    geo,
    mat,
    core.geometry,
    core.material as THREE.Material,
    halo.geometry,
    halo.material as THREE.Material,
  ]
}
