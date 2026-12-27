import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CATEGORY_COLOR } from './catalog'
import { buildEarth, dotTexture } from './earth'
import { toXYZ } from './geo'
import {
  arcVisibility,
  type ArcFilter,
  FADE,
  GlobeModel,
  MAX_ARCS,
  SEG,
  type ArcTone,
  type CountryStat,
  type RingTone,
} from './model'
import { bindTip } from './tip'

export interface GlobeColors {
  ground: string
  ink: string
  accent: string
  mint: string
}

export interface GlobeSceneOpts {
  colors: GlobeColors
  reduced: boolean
  onPickCountry: (cc: string | null) => void
  /** nombre legible de un país para tooltips */
  countryName: (cc: string) => string
  /** texto del tooltip de una etiqueta: "ES: 12 consultas" */
  labelText: (cc: string | 'home', n: number) => string
  /** texto de la etiqueta del destino de los arcos (traducido) */
  homeName: () => string
}

const DIST = 3.7
const POOL = 96
const TRAIL = 0.4
const PICK_PX = 20
const LABELS = 12
const MAX_DOTS = 400

const RING_VS = `
attribute float aBirth; attribute float aStr; attribute vec3 aColor; uniform float uTime; uniform float uPx; varying float vA; varying vec3 vC; varying float vS;
void main(){
  float a = clamp((uTime - aBirth) / 1.8, 0.0, 1.0);
  vA = 1.0 - a; vC = aColor; vS = aStr;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = (0.03 + 0.17 * a) * uPx / -mv.z;
  gl_Position = projectionMatrix * mv;
}`
const RING_FS = `
varying float vA; varying vec3 vC; varying float vS;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float ring = smoothstep(0.2, 0.0, abs(d - 0.8));
  float core = smoothstep(0.4, 0.0, d) * vA * vA;
  float al = (ring * vA + core) * vS;
  if (al < 0.01) discard;
  gl_FragColor = vec4(vC, min(1.0, al));
}`

const RING_STRENGTH: Record<RingTone, number> = { blocked: 1, neutral: 0.4, severe: 1 }

/** Globo de consultas DNS: arcos con cometa por categoría, anillos de impacto, actividad por país y etiquetas con nº de consultas. */
export class GlobeScene {
  /** filtro vigente (lo fija la vista) */
  filter: ArcFilter = { clients: [], category: null, cc: null }
  /** congela la simulación (la cámara sigue siendo movible) */
  paused = false
  /** giro automático del globo (interruptor del usuario) */
  rotate = true
  /** multiplicador de tiempo: 1, 2 o 3 */
  speed = 1

  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20)
  private controls: OrbitControls
  private tex = dotTexture()
  private disposables: { dispose(): void }[] = [this.tex]

  private arcPos = new Float32Array(MAX_ARCS * SEG * 2 * 3)
  private arcCol = new Float32Array(MAX_ARCS * SEG * 2 * 4)
  private arcs: THREE.LineSegments
  private headPos = new Float32Array(MAX_ARCS * 3)
  private headCol = new Float32Array(MAX_ARCS * 4)
  private heads: THREE.Points
  private alphaAt = new Float32Array(SEG + 1)

  private ringPos = new Float32Array(POOL * 3)
  private ringBirth = new Float32Array(POOL).fill(-100)
  private ringStr = new Float32Array(POOL)
  private ringCol = new Float32Array(POOL * 3)
  private ringGeo: THREE.BufferGeometry
  private ringMat: THREE.ShaderMaterial
  private ringI = 0
  private pulseAt = 0

  private dotPos = new Float32Array(MAX_DOTS * 3)
  private dotCol = new Float32Array(MAX_DOTS * 4)
  private dotGeo: THREE.BufferGeometry
  private dotList: CountryStat[] = []
  private selDot: THREE.Points
  private homeDot: THREE.Points
  private homeLabel: HTMLButtonElement

  private tones: Record<ArcTone | RingTone, THREE.Color>
  private ink: THREE.Color
  private accent: THREE.Color

  private selected: string | null = null
  private clock = 0
  private lastSlow = 0
  private labelEls = new Map<string, HTMLButtonElement>()
  private labelN = new Map<string, number>()
  private labelOn: string[] = []
  private unbind: (() => void)[] = []

  private raf = 0
  private last = 0
  private running = false
  private pointer: { x: number; y: number } | null = null
  private down: { x: number; y: number } | null = null
  private resumeTimer = 0
  private focusT = 1
  private focusFrom = new THREE.Vector3()
  private ro: ResizeObserver
  private v = new THREE.Vector3()
  /** fps medio de los últimos ~60 fotogramas (para medir) */
  fps = 0

  constructor(
    private canvas: HTMLCanvasElement,
    private labels: HTMLElement,
    readonly model: GlobeModel,
    private opts: GlobeSceneOpts,
  ) {
    const col = opts.colors
    this.ink = new THREE.Color(col.ink)
    this.accent = new THREE.Color(col.accent)
    this.tones = {
      ads: new THREE.Color(CATEGORY_COLOR.ads),
      tracking: new THREE.Color(CATEGORY_COLOR.tracking),
      malware: new THREE.Color(CATEGORY_COLOR.malware),
      telemetry: new THREE.Color(CATEGORY_COLOR.telemetry),
      other: new THREE.Color(CATEGORY_COLOR.other),
      severe: this.accent.clone(),
      blocked: new THREE.Color(col.mint),
      neutral: this.ink.clone(),
    }
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
    this.renderer.setClearColor(0x000000, 0)
    this.aimAtHome()

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enablePan = false
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.zoomSpeed = 0.7
    this.controls.minDistance = 1.7
    this.controls.maxDistance = 6
    this.controls.minPolarAngle = Math.PI * 0.12
    this.controls.maxPolarAngle = Math.PI * 0.88
    this.controls.autoRotate = !opts.reduced
    this.controls.autoRotateSpeed = 0.4
    this.controls.addEventListener('start', () => {
      this.controls.autoRotate = false
      this.focusT = 1
      clearTimeout(this.resumeTimer)
    })
    this.controls.addEventListener('end', () => {
      if (opts.reduced) return
      clearTimeout(this.resumeTimer)
      this.resumeTimer = window.setTimeout(() => {
        if (!this.selected) this.controls.autoRotate = this.rotate
      }, 4000)
    })

    this.disposables.push(...buildEarth(this.scene, this.tex, col))

    // puntos de país: más rojos y brillantes cuanto más activos
    this.dotGeo = new THREE.BufferGeometry()
    this.dotGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.dotPos, 3).setUsage(THREE.DynamicDrawUsage),
    )
    this.dotGeo.setAttribute(
      'color',
      new THREE.BufferAttribute(this.dotCol, 4).setUsage(THREE.DynamicDrawUsage),
    )
    const dotMat = new THREE.PointsMaterial({
      size: 0.028,
      map: this.tex,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.1,
      depthWrite: false,
      sizeAttenuation: true,
    })
    const dots = new THREE.Points(this.dotGeo, dotMat)
    dots.frustumCulled = false
    this.scene.add(dots)
    this.disposables.push(this.dotGeo, dotMat)

    // país seleccionado
    const selGeo = new THREE.BufferGeometry()
    selGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(3), 3).setUsage(THREE.DynamicDrawUsage),
    )
    const selMat = new THREE.PointsMaterial({
      color: this.ink,
      size: 0.075,
      map: this.tex,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      sizeAttenuation: true,
    })
    this.selDot = new THREE.Points(selGeo, selMat)
    this.selDot.frustumCulled = false
    this.selDot.visible = false
    this.scene.add(this.selDot)
    this.disposables.push(selGeo, selMat)

    // casa: destino de todos los arcos
    const homeGeo = new THREE.BufferGeometry()
    homeGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(3), 3).setUsage(THREE.DynamicDrawUsage),
    )
    const homeMat = new THREE.PointsMaterial({
      color: this.ink,
      size: 0.05,
      map: this.tex,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      sizeAttenuation: true,
    })
    this.homeDot = new THREE.Points(homeGeo, homeMat)
    this.homeDot.frustumCulled = false
    this.scene.add(this.homeDot)
    this.disposables.push(homeGeo, homeMat)
    this.homeLabel = this.makeLabel('home', this.opts.homeName())
    this.setHome()

    // arcos
    const arcGeo = new THREE.BufferGeometry()
    arcGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.arcPos, 3).setUsage(THREE.DynamicDrawUsage),
    )
    arcGeo.setAttribute(
      'color',
      new THREE.BufferAttribute(this.arcCol, 4).setUsage(THREE.DynamicDrawUsage),
    )
    const arcMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    })
    this.arcs = new THREE.LineSegments(arcGeo, arcMat)
    this.arcs.frustumCulled = false
    this.scene.add(this.arcs)
    this.disposables.push(arcGeo, arcMat)

    // cabeza del cometa
    const headGeo = new THREE.BufferGeometry()
    headGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.headPos, 3).setUsage(THREE.DynamicDrawUsage),
    )
    headGeo.setAttribute(
      'color',
      new THREE.BufferAttribute(this.headCol, 4).setUsage(THREE.DynamicDrawUsage),
    )
    const headMat = new THREE.PointsMaterial({
      size: 0.035,
      map: this.tex,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.05,
      depthWrite: false,
      sizeAttenuation: true,
    })
    this.heads = new THREE.Points(headGeo, headMat)
    this.heads.frustumCulled = false
    this.scene.add(this.heads)
    this.disposables.push(headGeo, headMat)

    // anillos de impacto
    this.ringGeo = new THREE.BufferGeometry()
    this.ringGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.ringPos, 3).setUsage(THREE.DynamicDrawUsage),
    )
    this.ringGeo.setAttribute(
      'aBirth',
      new THREE.BufferAttribute(this.ringBirth, 1).setUsage(THREE.DynamicDrawUsage),
    )
    this.ringGeo.setAttribute(
      'aStr',
      new THREE.BufferAttribute(this.ringStr, 1).setUsage(THREE.DynamicDrawUsage),
    )
    this.ringGeo.setAttribute(
      'aColor',
      new THREE.BufferAttribute(this.ringCol, 3).setUsage(THREE.DynamicDrawUsage),
    )
    this.ringMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: { value: 0 }, uPx: { value: 600 } },
      vertexShader: RING_VS,
      fragmentShader: RING_FS,
    })
    const rings = new THREE.Points(this.ringGeo, this.ringMat)
    rings.frustumCulled = false
    this.scene.add(rings)
    this.disposables.push(this.ringGeo, this.ringMat)

    canvas.addEventListener('pointerdown', this.onDown)
    canvas.addEventListener('pointerup', this.onUp)
    canvas.addEventListener('pointermove', this.onMove)
    canvas.addEventListener('pointerleave', this.onLeave)
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(canvas)
    this.resize()
  }

  /** Cámara inicial mirando a casa, algo elevada. */
  private aimAtHome(): void {
    const h = this.model.home
    const u = toXYZ(Math.max(-30, Math.min(55, h.lat)) * 0.5 + 12, h.lon, 1)
    this.camera.position.set(u[0] * DIST, u[1] * DIST, u[2] * DIST)
  }

  /** Recoloca el marcador de casa tras cambiar `model.home`. */
  setHome(): void {
    const h = this.model.home
    this.homeDot.geometry.attributes.position!.array.set(toXYZ(h.lat, h.lon, 1.006))
    this.homeDot.geometry.attributes.position!.needsUpdate = true
  }

  /** Activa o detiene el giro automático; arrastrar o seleccionar un país no lo reactiva si está apagado. */
  setRotate(on: boolean): void {
    this.rotate = on
    clearTimeout(this.resumeTimer)
    this.controls.autoRotate = on && !this.opts.reduced && !this.selected
  }

  setSelected(cc: string | null): void {
    if (cc === this.selected) return
    this.selected = cc
    this.pulseAt = -10
    const c = cc ? this.model.countries.get(cc) : undefined
    this.selDot.visible = !!c
    if (c) {
      this.selDot.geometry.attributes.position!.array.set(toXYZ(c.lat, c.lon, 1.006))
      this.selDot.geometry.attributes.position!.needsUpdate = true
      this.controls.autoRotate = false
      clearTimeout(this.resumeTimer)
      this.focusFrom.copy(this.camera.position).normalize()
      this.focusT = this.opts.reduced ? 1 : 0
    } else if (!this.opts.reduced) {
      this.resumeTimer = window.setTimeout(() => {
        this.controls.autoRotate = this.rotate
      }, 3000)
    }
  }

  resize(): void {
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.fov =
      w / h >= 1 ? 40 : (2 * Math.atan(Math.tan((40 * Math.PI) / 360) / (w / h)) * 180) / Math.PI
    this.camera.updateProjectionMatrix()
    this.ringMat.uniforms.uPx!.value =
      (h * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360))
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.frame)
  }

  stop(): void {
    this.running = false
    cancelAnimationFrame(this.raf)
  }

  private frame = (now: number): void => {
    if (!this.running) return
    this.raf = requestAnimationFrame(this.frame)
    const real = Math.min(now - this.last, 100)
    this.last = now
    if (real > 0) this.fps = this.fps ? this.fps * 0.95 + (1000 / real) * 0.05 : 1000 / real
    const dt = this.paused ? 0 : real * this.speed
    this.clock += dt / 1000
    this.model.update(dt)
    this.ringMat.uniforms.uTime!.value = this.clock

    this.drainImpacts()
    this.pulseOrigin()
    this.drawArcs()
    if (now - this.lastSlow > 300) {
      this.lastSlow = now
      this.slow()
    }
    if (this.focusT < 1 && this.selected) this.focusStep(real)
    this.controls.rotateSpeed = 0.55 * Math.min(1, (this.camera.position.length() - 1) / 2.7)
    this.controls.update()
    this.placeLabels()
    this.hover()
    this.renderer.render(this.scene, this.camera)
  }

  private addRing(pos: [number, number, number], c: THREE.Color, strength: number): void {
    const i = this.ringI++ % POOL
    this.ringPos.set(pos, i * 3)
    this.ringBirth[i] = this.clock
    this.ringStr[i] = strength
    this.ringCol[i * 3] = c.r
    this.ringCol[i * 3 + 1] = c.g
    this.ringCol[i * 3 + 2] = c.b
    for (const k of ['position', 'aBirth', 'aStr', 'aColor'])
      this.ringGeo.attributes[k]!.needsUpdate = true
  }

  /** Con un país seleccionado emite un anillo en bucle sobre él para localizar el origen en el globo. */
  private pulseOrigin(): void {
    if (!this.selected || this.opts.reduced || this.paused || this.clock - this.pulseAt < 0.9)
      return
    this.pulseAt = this.clock
    const c = this.model.countries.get(this.selected)
    if (c) this.addRing(toXYZ(c.lat, c.lon, 1.006), this.ink, 0.7)
  }

  /** Cada llegada abre un anillo expansivo en casa: menta si se bloqueó, neutro si pasó, acento si era grave y pasó. */
  private drainImpacts(): void {
    const list = this.model.impacts
    if (!list.length) return
    const home = toXYZ(this.model.home.lat, this.model.home.lon, 1.006)
    for (const a of list) {
      if (arcVisibility(this.filter, a) === 0) continue
      this.addRing(home, this.tones[a.ring], RING_STRENGTH[a.ring])
    }
    list.length = 0
  }

  private drawArcs(): void {
    let n = 0
    let hn = 0
    const al = this.alphaAt
    for (const a of this.model.active) {
      if (n >= MAX_ARCS) break
      const vis = arcVisibility(this.filter, a)
      if (vis === 0) continue
      const c = this.tones[a.tone]
      const h = Math.max(0, Math.min(1, a.age / a.travel))
      const fade = Math.max(0, 1 - Math.max(0, a.age - a.travel) / FADE)
      const k = fade * vis
      for (let i = 0; i <= SEG; i++) {
        const t = i / SEG
        al[i] = (0.06 + 0.94 * (t <= h ? Math.max(0, 1 - (h - t) / TRAIL) : 0)) * k
      }
      const p = a.path
      const base = n * SEG * 2
      for (let s = 0; s < SEG; s++) {
        const o = base + s * 2
        const po = o * 3
        const q = s * 3
        this.arcPos[po] = p[q]!
        this.arcPos[po + 1] = p[q + 1]!
        this.arcPos[po + 2] = p[q + 2]!
        this.arcPos[po + 3] = p[q + 3]!
        this.arcPos[po + 4] = p[q + 4]!
        this.arcPos[po + 5] = p[q + 5]!
        const co = o * 4
        this.arcCol[co] = c.r
        this.arcCol[co + 1] = c.g
        this.arcCol[co + 2] = c.b
        this.arcCol[co + 3] = al[s]!
        this.arcCol[co + 4] = c.r
        this.arcCol[co + 5] = c.g
        this.arcCol[co + 6] = c.b
        this.arcCol[co + 7] = al[s + 1]!
      }
      n++
      if (h < 1) {
        const q = Math.round(h * SEG) * 3
        this.headPos[hn * 3] = p[q]!
        this.headPos[hn * 3 + 1] = p[q + 1]!
        this.headPos[hn * 3 + 2] = p[q + 2]!
        const ho = hn * 4
        this.headCol[ho] = c.r
        this.headCol[ho + 1] = c.g
        this.headCol[ho + 2] = c.b
        this.headCol[ho + 3] = vis
        hn++
      }
    }
    this.arcs.geometry.setDrawRange(0, n * SEG * 2)
    this.arcs.geometry.attributes.position!.needsUpdate = true
    this.arcs.geometry.attributes.color!.needsUpdate = true
    this.heads.geometry.setDrawRange(0, hn)
    this.heads.geometry.attributes.position!.needsUpdate = true
    this.heads.geometry.attributes.color!.needsUpdate = true
  }

  /** A ~3 Hz: actividad de cada país (color del punto) y textos de las etiquetas. */
  private slow(): void {
    const countries = this.model.countries
    if (countries.size !== this.dotList.length) {
      this.dotList = [...countries.values()].slice(0, MAX_DOTS)
      this.dotList.forEach((c, i) => this.dotPos.set(toXYZ(c.lat, c.lon, 1.004), i * 3))
      this.dotGeo.attributes.position!.needsUpdate = true
      this.dotGeo.setDrawRange(0, this.dotList.length)
    }
    const tmp = new THREE.Color()
    this.dotList.forEach((c, i) => {
      const r = Math.min(1, c.recent / 6)
      tmp.copy(this.ink).lerp(this.accent, Math.min(1, r * 1.6))
      const keep = !this.selected || c.cc === this.selected
      this.dotCol.set(
        [tmp.r, tmp.g, tmp.b, (0.3 + 0.7 * Math.min(1, r * 1.4)) * (keep ? 1 : 0.22)],
        i * 4,
      )
    })
    this.dotGeo.attributes.color!.needsUpdate = true

    const top = this.model.topCountries(LABELS).map((c) => c.cc)
    if (this.selected && !top.includes(this.selected)) top.push(this.selected)
    this.labelOn = top
    for (const [cc, el] of this.labelEls)
      if (cc !== 'home' && !top.includes(cc)) el.style.display = 'none'
    for (const cc of top) {
      const s = countries.get(cc)
      if (!s) continue
      const el = this.labelEls.get(cc) ?? this.makeLabel(cc, cc)
      el.style.setProperty('--risk', Math.min(1, s.recent / 6).toFixed(2))
      el.classList.toggle('gl-sel', cc === this.selected)
      el.setAttribute('aria-label', this.opts.labelText(cc, s.count))
      this.bump(cc, el, s.count)
    }
    this.homeLabel.setAttribute('aria-label', this.opts.labelText('home', this.model.total))
    this.bump('home', this.homeLabel, this.model.total)
  }

  private makeLabel(cc: string, text: string): HTMLButtonElement {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = cc === 'home' ? 'gl-label gl-home' : 'gl-label'
    el.dataset.cc = cc
    el.innerHTML = `<i class="gl-dot"></i><b></b><span class="gl-n">0</span>`
    el.querySelector('b')!.textContent = text
    if (cc === 'home') el.tabIndex = -1
    else el.addEventListener('click', () => this.opts.onPickCountry(cc))
    this.unbind.push(bindTip(el, () => el.getAttribute('aria-label') ?? ''))
    this.labels.appendChild(el)
    this.labelEls.set(cc, el)
    return el
  }

  private bump(cc: string, el: HTMLElement, n: number): void {
    if (this.labelN.get(cc) === n) return
    this.labelN.set(cc, n)
    el.querySelector('.gl-n')!.textContent = String(n)
    if (this.opts.reduced) return
    el.classList.remove('gl-bump')
    void el.offsetWidth
    el.classList.add('gl-bump')
  }

  private placeLabels(): void {
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    const front = 1 / this.camera.position.length() + 0.05
    const cam = this.v.copy(this.camera.position).normalize()
    const p = new THREE.Vector3()
    const place = (el: HTMLElement, lat: number, lon: number, dy = '-135%') => {
      const u = toXYZ(lat, lon, 1)
      if (u[0] * cam.x + u[1] * cam.y + u[2] * cam.z <= front) {
        el.style.display = 'none'
        return
      }
      p.set(u[0] * 1.03, u[1] * 1.03, u[2] * 1.03).project(this.camera)
      el.style.display = ''
      el.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px) translate(-50%, ${dy})`
    }
    for (const cc of this.labelOn) {
      const c = this.model.countries.get(cc)
      const el = this.labelEls.get(cc)
      if (c && el) place(el, c.lat, c.lon)
    }
    place(this.homeLabel, this.model.home.lat, this.model.home.lon, '45%')
  }

  private focusStep(dt: number): void {
    const c = this.selected ? this.model.countries.get(this.selected) : undefined
    if (!c) return
    this.focusT = Math.min(1, this.focusT + dt / 1100)
    const e = 1 - Math.pow(1 - this.focusT, 3)
    const u = toXYZ(c.lat, c.lon, 1)
    const target = this.v.set(u[0], Math.max(-0.7, Math.min(0.7, u[1])), u[2]).normalize()
    const dir = new THREE.Vector3().lerpVectors(this.focusFrom, target, e).normalize()
    this.camera.position.copy(dir.multiplyScalar(this.camera.position.length()))
  }

  /** País más cercano al punto de pantalla, solo del hemisferio visible. */
  private nearest(px: number, py: number): string | null {
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    const front = 1 / this.camera.position.length() + 0.02
    const cam = this.v.copy(this.camera.position).normalize()
    const p = new THREE.Vector3()
    let best: string | null = null
    let bd = PICK_PX * PICK_PX
    for (const c of this.dotList) {
      const u = toXYZ(c.lat, c.lon, 1.004)
      if (u[0] * cam.x + u[1] * cam.y + u[2] * cam.z < front) continue
      p.set(u[0], u[1], u[2]).project(this.camera)
      const dx = ((p.x + 1) / 2) * w - px
      const dy = ((1 - p.y) / 2) * h - py
      const d = dx * dx + dy * dy
      if (d < bd) {
        bd = d
        best = c.cc
      }
    }
    return best
  }

  private hover(): void {
    if (!this.pointer || this.down) return
    this.canvas.style.cursor = this.nearest(this.pointer.x, this.pointer.y) ? 'pointer' : 'grab'
  }

  private local(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  private onDown = (e: PointerEvent): void => {
    this.down = this.local(e)
    this.canvas.style.cursor = 'grabbing'
  }
  private onMove = (e: PointerEvent): void => {
    this.pointer = this.local(e)
  }
  private onLeave = (): void => {
    this.pointer = null
  }
  private onUp = (e: PointerEvent): void => {
    const d = this.down
    this.down = null
    this.canvas.style.cursor = 'grab'
    if (!d) return
    const p = this.local(e)
    if (Math.hypot(p.x - d.x, p.y - d.y) > 5) return
    this.opts.onPickCountry(this.nearest(p.x, p.y))
  }

  dispose(): void {
    this.stop()
    clearTimeout(this.resumeTimer)
    this.ro.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onDown)
    this.canvas.removeEventListener('pointerup', this.onUp)
    this.canvas.removeEventListener('pointermove', this.onMove)
    this.canvas.removeEventListener('pointerleave', this.onLeave)
    this.unbind.forEach((u) => u())
    for (const el of this.labelEls.values()) el.remove()
    this.labelEls.clear()
    this.controls.dispose()
    this.disposables.forEach((d) => d.dispose())
    this.renderer.dispose()
  }
}
